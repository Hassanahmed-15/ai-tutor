import type OpenAI from "openai";
import { costFor } from "../modelPricing";
import { canvasSentences } from "./plan";
import { compositionHint } from "./boardTemplates";
import type { CanvasPlanBeat } from "./types";

/**
 * EVERY LECTURE OPENS ON AN INTRODUCTION (owner, 2026-12-10: "every lec should start with introductory slide ensure
 * this"). A typed lecture in the standard look gets a first board of its own: one picture that sets the scene, filling
 * the board, the lecture's title written over it and a subtitle in Aria's words (the "opener" board template,
 * lib/canvas/boardTemplates.ts), while she says three short sentences: why it matters, what the lecture will cover,
 * and that we begin. It is added in front of the planned boards, so no lecture loses its own first board (an IELTS
 * agenda map, a worked equation, a code listing).
 *
 * One small model call writes it from the plan (the topic and each board's title and first sentence); every word of
 * the subtitle must be in the narration, as for every opener. Fails open: no reply or a bad one leaves the plan as it
 * was. Off with INTRO_BOARD=off.
 */

export function introBoardOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.INTRO_BOARD !== "off";
}

const MODEL = process.env.INTRO_BOARD_MODEL ?? "gpt-5.6-luna";

const PROMPT = `You write the INTRODUCTION board of a narrated lecture: the first thing the student sees and hears.
The board is one picture filling the screen with the lecture's title over it; the teacher, Aria, says three sentences.
Write, in plain words the student's level can follow:
- "title": the lecture's title, at most 7 words, in title case.
- "script": exactly 3 spoken sentences, at most 60 words in all, each ending with a full stop:
  1. why this topic matters, or a vivid everyday situation where it shows up;
  2. what this lecture will cover — name two or three of its parts in plain words, in the order the boards teach them;
  3. a short line that starts the lesson ("Let's begin with …", naming the first part).
  Never a fact, number or name the boards do not already say. Never a question. Never "Welcome".
- "subtitle": 4 to 8 words copied word for word from your script (it is written under the title as she says it).
- "picture": one sentence describing a real scene that sets the scene for the topic: concrete people, places or
  objects, no words, letters, numbers, labels, charts or screens with text in it.
Reply as JSON: {"title": "...", "script": "...", "subtitle": "...", "picture": "..."}`;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();

/** The reply made into a board, or null when it breaks a rule (code checks what the prompt asks). */
export function introFromReply(raw: Record<string, unknown>, first: CanvasPlanBeat | undefined): CanvasPlanBeat | null {
  const title = str(raw.title, 70);
  const script = str(raw.script, 600);
  const subtitle = str(raw.subtitle, 80).replace(/[.!?]+$/, "");
  const picture = str(raw.picture, 300);
  const sentences = canvasSentences(script);
  if (!title || !picture || sentences.length < 2 || sentences.length > 4) return null;
  if (sentences.some((s) => /\?\s*$/.test(s))) return null;
  if (script.split(/\s+/).length > 75) return null;
  const sub = subtitle && norm(script).includes(norm(subtitle)) ? subtitle : "";
  return {
    id: "intro",
    title,
    script,
    stage: "illustration",
    brief: `${picture} No words, letters, numbers or labels anywhere in the picture.${compositionHint("opener")}`,
    objects: [],
    inside: null,
    carry: [],
    interaction: null,
    overview: false,
    visualType: "thing",
    ...(first?.subject ? { subject: first.subject } : {}),
    ...(first?.audience ? { audience: first.audience } : {}),
    ...(sub ? { boardTemplate: { kind: "opener" as const, subtitle: sub, why: "every lecture opens on its introduction" } } : {}),
  };
}

/** The plan with its introduction in front (boards numbered again, b1 the introduction), or as it was. */
export function withIntroBoard(beats: CanvasPlanBeat[], intro: CanvasPlanBeat): CanvasPlanBeat[] {
  const out = [intro, ...beats];
  const ids = new Map<string, string>();
  const renumbered = out.map((b, i) => {
    ids.set(b.id, `b${i + 1}`);
    return { ...b, id: `b${i + 1}` };
  });
  return renumbered.map((b) => (b.inside ? { ...b, inside: { ...b.inside, beat: ids.get(b.inside.beat) ?? b.inside.beat } } : b));
}

/** Does this plan already open on an introduction we made? */
export function opensOnIntro(beats: CanvasPlanBeat[]): boolean {
  return beats[0]?.boardTemplate?.kind === "opener" && beats[0].stage === "illustration";
}

/**
 * The introduction written for this plan and put in front of it. Fails open (the plan as it was) on any error, a bad
 * reply, or a plan that already opens on an opener picture.
 */
export async function addIntroBoard(openai: OpenAI, topic: string, beats: CanvasPlanBeat[]): Promise<{ beats: CanvasPlanBeat[]; costUsd: number; log: string }> {
  if (!beats.length) return { beats, costUsd: 0, log: "no boards" };
  if (opensOnIntro(beats)) return { beats, costUsd: 0, log: "already opens on its picture" };
  const user = [
    `LECTURE: ${topic}`,
    "BOARDS, in teaching order:",
    ...beats.map((b, i) => `${i + 1}. ${b.title} — ${canvasSentences(b.script ?? "")[0] ?? ""}`.slice(0, 260)),
  ].join("\n");
  try {
    const res = await openai.chat.completions.create({
      model: MODEL,
      messages: [{ role: "system", content: PROMPT }, { role: "user", content: user }],
      response_format: { type: "json_object" },
      max_completion_tokens: 2000,
      reasoning_effort: "low",
    } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
    const costUsd = costFor(MODEL, res.usage);
    const intro = introFromReply(JSON.parse(res.choices[0]?.message?.content ?? "{}") as Record<string, unknown>, beats[0]);
    if (!intro) return { beats, costUsd, log: "the introduction broke a rule — boards as planned" };
    return { beats: withIntroBoard(beats, intro), costUsd, log: `"${intro.title}" — ${canvasSentences(intro.script).length} sentences${intro.boardTemplate ? "" : ", no subtitle"}` };
  } catch (error) {
    return { beats, costUsd: 0, log: `failed (${(error as Error).message.slice(0, 80)}) — boards as planned` };
  }
}
