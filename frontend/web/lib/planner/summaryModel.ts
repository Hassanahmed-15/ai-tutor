import "server-only";
import type OpenAI from "openai";
import { costFor } from "@/lib/modelPricing";
import { plannerClient } from "./server";
import type { RephraseFn } from "./summaryWording";

/**
 * The real rewriter for the ready card's line (lib/planner/summaryWording.ts): one gpt-4o-mini call, JSON in and out —
 * the cheapest model the planning screens already use for small jobs (plan-lesson's clarify, word help). About 250
 * tokens in and 60 out, so ~$0.0001 a plan. Spend is logged by createOpenAI like every planner call.
 */
export const summaryModel = () => process.env.PLANNER_SUMMARY_MODEL ?? "gpt-4o-mini";

const PROMPT = `You tidy the student's own words on a lesson plan card. You get JSON with some of these keys:
"topic" (what the lesson is about), "focus" (a list of things to focus on), "question" (the student's question about their file).
Rewrite EACH value so it reads clearly and briefly, with the SAME meaning:
- fix spelling, grammar and capitals; drop filler and requests ("explain", "teach me", "focus on", "plz", "I want");
- never add facts, examples or detail, never answer, never change the subject;
- keep every technical term, name and number exactly, and every figure, page, table, section or chapter reference ("Figure 5.11", "page 12");
- the topic is a short title; each focus item a short phrase; a question may stay a question.
Reply with JSON only: the same keys, and the same number of focus items in the same order.`;

export function openAiRephrase(client: OpenAI = plannerClient(), model = summaryModel()): RephraseFn {
  return async (phrases, signal) => {
    const res = await client.chat.completions.create(
      {
        model,
        messages: [{ role: "system", content: PROMPT }, { role: "user", content: JSON.stringify(phrases) }],
        response_format: { type: "json_object" },
        temperature: 0,
        max_tokens: 300,
      },
      // The caller stops waiting after REPHRASE_MS: no SDK retries behind its back.
      { signal, maxRetries: 0 },
    );
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(res.choices[0]?.message?.content ?? "");
    } catch {
      parsed = null;
    }
    return { phrases: parsed, costUsd: costFor(model, res.usage) };
  };
}
