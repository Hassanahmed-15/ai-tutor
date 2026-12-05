import "server-only";
import { planOptions } from "@/lib/practice/generate";
import type { IntakePart } from "@/lib/intake";
import type { TeachingQuestion } from "@/lib/teachingQuestions";
import type { StudentCard } from "@/lib/studentCard";
import { topicPartsFor } from "./server";
import { postToSelf, selfTargets } from "./selfCall";
import type { CardSources } from "./agent";

/**
 * WHERE THE OLD CARD'S QUESTIONS COME FROM (lib/planner/card.ts). The very writers the card used, not copies:
 *   - "Which one?" — /api/plan-lesson mode "clarify" (topic = the request, as startTypedCard sent it);
 *   - the parts and their checks — lib/intakeParts.ts (plan-lesson mode "intake" runs the same function);
 *   - the goal question and the brief — mode "intent";
 *   - how to teach it — mode "teaching";
 *   - a practice test's levels, topics and suggestion — lib/practice/generate.ts planOptions.
 * The plan-lesson modes are called over HTTP on this same server with the student's own cookie, so their prompts,
 * models, profile reading and spend logging are exactly the card's. In production they go to the server's own address
 * (not out through the public one and back), with one retry and the public origin as the fallback (lib/planner/selfCall.ts).
 */
export function cardSourcesFor(opts: { origin: string; cookie: string | null; spendTag: string | null; card: StudentCard | null; learner?: unknown }): CardSources {
  const targets = selfTargets(opts.origin);
  const headers: Record<string, string> = { ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.spendTag ? { "x-aria-spend": opts.spendTag } : {}) };
  const planLesson = (body: Record<string, unknown>): Promise<Record<string, unknown> | null> =>
    postToSelf({ label: `plan-lesson ${String(body.mode)}`, path: "/api/plan-lesson", targets, body, headers });
  const cost = (d: Record<string, unknown> | null) => (typeof d?.costUsd === "number" ? d.costUsd : 0);
  const learnerField = opts.learner && typeof opts.learner === "object" ? { learnerBasics: opts.learner } : {};
  const parts = topicPartsFor(opts.card);

  return {
    async lesson({ request, topic, slots, attachment, typed }) {
      const [clarify, got, intent] = await Promise.all([
        typed ? planLesson({ mode: "clarify", topic: request }) : Promise.resolve(null),
        parts(typed ? request : topic, { request, slots, ...(attachment ? { attachment } : {}) }).catch(() => ({ parts: [] as IntakePart[], costUsd: 0 })),
        typed ? planLesson({ mode: "intent", topic, request, exchanges: [], ...learnerField }) : Promise.resolve(null),
      ]);
      const q = clarify && clarify.ambiguous === true && Array.isArray(clarify.questions) ? (clarify.questions[0] as { question?: string; options?: string[] } | undefined) : undefined;
      const asked = intent && intent.complete === false && intent.question && typeof intent.question === "object" ? (intent.question as { question?: string; options?: string[] }) : null;
      return {
        sources: {
          topic,
          meaning: q?.question && Array.isArray(q.options) && q.options.length >= 2 ? { question: q.question, options: q.options.map(String) } : null,
          parts: got.parts,
          goal: asked?.question && Array.isArray(asked.options) && asked.options.length >= 2 ? { question: asked.question, options: asked.options.map(String) } : null,
          brief: intent?.brief && typeof intent.brief === "object" ? (intent.brief as Record<string, unknown>) : null,
        },
        costUsd: cost(clarify) + got.costUsd + cost(intent),
      };
    },
    async reparts({ topic, request, slots }) {
      const got = await parts(topic, { request, slots }).catch(() => ({ parts: [] as IntakePart[], costUsd: 0 }));
      return got;
    },
    async teaching({ topic, request, document }) {
      const data = await planLesson({ mode: "teaching", topic, request, ...(document ? { document: true } : {}) });
      return { questions: Array.isArray(data?.questions) ? (data!.questions as TeachingQuestion[]) : [], costUsd: cost(data) };
    },
    async intent({ topic, request, exchanges }) {
      const data = await planLesson({ mode: "intent", topic, request, exchanges, ...learnerField });
      return { brief: data?.brief && typeof data.brief === "object" ? (data.brief as Record<string, unknown>) : null, costUsd: cost(data) };
    },
    async practice({ topic, level }) {
      return planOptions(topic, level);
    },
  };
}
