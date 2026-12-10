import type OpenAI from "openai";
import { costFor } from "../modelPricing";
import { canvasSentences } from "./plan";
import { BOARD_TEMPLATE_KINDS, TEMPLATE_INFO, boardTemplatesOn, compositionHint, eligible, enforceTemplateRules, isBoardTemplateKind } from "./boardTemplates";
import type { BoardTemplateChoice, BoardTemplateKind, CanvasPlanBeat } from "./types";

/**
 * THE BOARD DIRECTOR (owner, 2026-12-10: "implement all these with no compromise on quality with an agent deciding
 * which one to choose in any situation"). One small call per typed lecture, after the picture agent has chosen the
 * pictures: it reads every board and chooses how each WHOLE board is composed and revealed (lib/canvas/boardTemplates.ts
 * — drawn as spoken, picture drawn on, full-screen opener, callouts, key idea, timeline, big number, quote, or as the
 * board is), and writes the few words a content template shows, in the narration's own words.
 *
 * Code then makes the choices lawful (eligible for the board, limits per lecture, never twice in a row) and, when the
 * board is written, checks every word, date, number and quote against the final narration
 * (boardTemplates.finalizeTemplate). Fails open: no reply, a bad reply or an error leaves every board as planned.
 */

/** On unless BOARD_TEMPLATES=off or BOARD_DIRECTOR=off. */
export function boardDirectorOn(env: Record<string, string | undefined> = process.env): boolean {
  return boardTemplatesOn(env) && env.BOARD_DIRECTOR !== "off";
}

const MODEL = process.env.BOARD_DIRECTOR_MODEL ?? "gpt-5.6-luna";

const PROMPT = `You direct how each board of a narrated lecture is composed and revealed. A board is what the student
sees while the teacher, Aria, says its narration; everything on it appears when its words are said. For each board,
choose ONE template, or "standard" to keep the board as it is planned.

TEMPLATES:
${BOARD_TEMPLATE_KINDS.map((k) => `- "${k}" — ${TEMPLATE_INFO[k].name}: ${TEMPLATE_INFO[k].look}. USE WHEN ${TEMPLATE_INFO[k].useWhen}. AVOID WHEN ${TEMPLATE_INFO[k].avoidWhen}.`).join("\n")}
- "standard" — the board as planned.

HOW TO CHOOSE. Choose by what the board teaches, never for variety's sake. Ask these in order, for every board:
1. Is the board's content one of these? Then it takes that template, even when it is planned as a diagram:
   - the narration gives THREE OR MORE DATED events (years or dates said aloud) → "timeline";
   - the board's point is ONE striking number the narration says (a speed, a distance, a total, a rate) → "big-number";
   - the narration reads out a quotation or a law's exact wording, word for word, naming who said it → "quote";
   - the board's point is ONE claim, definition or takeaway (it sums up, or says "remember this") → "key-idea".
2. A picture board: "opener" for the FIRST picture board of the lecture (board 1 or 2) when the picture shows a scene,
   place or event that sets the scene; "drawn-on" when the board is about the PARTS of one thing (anatomy, a cell, a
   machine); "callouts" when the picture is the lesson and several of its parts are named; otherwise "standard" (the
   picture still moves with the narration).
3. Any other diagram board (flow, figure, diagram, compare, scene, sequence, states) whose narration names its parts →
   "drawn": watching a diagram being drawn as it is explained helps a learner more than seeing it finished.
- Each board lists the templates it may use. Never choose another.
- Limits: at most 2 openers, 1 key-idea per 4 boards, 2 each of timeline, big-number, quote and drawn-on, 3 callouts;
  never the same template on two boards in a row (except "drawn").

THE WORDS A TEMPLATE SHOWS come from the narration ONLY — never a fact, date, number or name it does not say:
- "opener": "subtitle": up to 8 words.
- "key-idea": "lines": 2 or 3 short lines (at most 6 words each) stating the claim in the narration's words;
  "marks": 1 or 2 key phrases copied from the lines, each {"phrase", "style": "underline" or "circle"}.
- "timeline": "events": 3 to 6 events IN TIME ORDER, earliest first {"date": a point in time with its number, month or
  era, exactly as Aria says it (e.g. "1914", "28 June 1914", "13.8 billion years ago"), "label": at most 5 words}.
- "big-number": "said": the number exactly as Aria says it (e.g. "one hundred thousand", "1.5 million", "45%");
  "label": what it counts, at most 6 words; "working": optional, at most 8 words, only if the narration says how it is reached.
- "quote": "text": the quotation exactly as Aria reads it; "who": the person, as named; "source": optional, as said.

Reply as JSON: {"boards":[{"id":"...","template":"...","why":"a few words", ...the template's fields}]}`;

/** What the director reads about one board. */
function describe(beat: CanvasPlanBeat, index: number, total: number): string {
  const may = BOARD_TEMPLATE_KINDS.filter((k) => eligible(k, beat));
  const said = canvasSentences(beat.script ?? "").slice(0, 10).join(" ").slice(0, 1100);
  return [
    `id: ${beat.id} (board ${index + 1} of ${total})`,
    `title: ${beat.title}`,
    `planned: ${beat.stage === "illustration" ? "a picture" : `a ${beat.stage} board`}`,
    beat.brief ? `brief: ${beat.brief.slice(0, 240)}` : "",
    `may use: ${[...may, "standard"].join(", ")}`,
    said ? `Aria says: ${said}` : "",
  ].filter(Boolean).join("\n");
}

async function jsonCall(openai: OpenAI, system: string, user: string, maxTokens: number): Promise<{ json: unknown; costUsd: number }> {
  const res = await openai.chat.completions.create({
    model: MODEL,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_object" },
    max_completion_tokens: maxTokens,
    reasoning_effort: "low",
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  return { json: JSON.parse(res.choices[0]?.message?.content ?? "{}"), costUsd: costFor(MODEL, res.usage) };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/** One board's reply as a choice, or null for "standard" and anything unreadable. */
export function readChoice(raw: Record<string, unknown>): BoardTemplateChoice | null {
  const kind = raw.template;
  if (!isBoardTemplateKind(kind)) return null;
  const why = str(raw.why, 140) || undefined;
  const w = why ? { why } : {};
  switch (kind as BoardTemplateKind) {
    case "drawn": return { kind: "drawn", ...w };
    case "drawn-on": return { kind: "drawn-on", ...w };
    case "callouts": return { kind: "callouts", ...w };
    case "opener": {
      const subtitle = str(raw.subtitle, 90);
      return subtitle ? { kind: "opener", subtitle, ...w } : null;
    }
    case "key-idea": {
      const lines = strs(raw.lines, 3, 60);
      const marks = (Array.isArray(raw.marks) ? raw.marks : []).flatMap((m) => {
        const r = (m ?? {}) as Record<string, unknown>;
        const phrase = str(r.phrase, 40);
        return phrase ? [{ phrase, style: r.style === "circle" ? ("circle" as const) : ("underline" as const) }] : [];
      }).slice(0, 3);
      return lines.length ? { kind: "key-idea", lines, marks, ...w } : null;
    }
    case "timeline": {
      const events = (Array.isArray(raw.events) ? raw.events : []).flatMap((e) => {
        const r = (e ?? {}) as Record<string, unknown>;
        const date = str(r.date, 40);
        const label = str(r.label, 60);
        return date && label ? [{ date, label }] : [];
      }).slice(0, 6);
      return events.length ? { kind: "timeline", events, ...w } : null;
    }
    case "big-number": {
      const said = str(raw.said, 40);
      const label = str(raw.label, 60);
      const working = str(raw.working, 80) || undefined;
      return said && label ? { kind: "big-number", said, label, ...(working ? { working } : {}), ...w } : null;
    }
    case "quote": {
      const text = str(raw.text, 400);
      const who = str(raw.who, 60);
      const source = str(raw.source, 80) || undefined;
      return text && who ? { kind: "quote", text, who, ...(source ? { source } : {}), ...w } : null;
    }
  }
}

export type DirectorDecision = { id: string; template: string; why: string; kept: boolean };

/**
 * The director's choices applied to a typed lecture's plan: each board gets its `boardTemplate` (lawful by
 * enforceTemplateRules), and a picture board's brief asks for the composition its template needs.
 */
export async function directBoards(openai: OpenAI, topic: string, beats: CanvasPlanBeat[]): Promise<{ beats: CanvasPlanBeat[]; costUsd: number; log: string; decisions?: DirectorDecision[] }> {
  if (!beats.length) return { beats, costUsd: 0, log: "no boards" };
  let costUsd = 0;
  let replies: Array<Record<string, unknown>>;
  try {
    const user = `LECTURE: ${topic}\n\nBOARDS:\n${beats.map((b, i) => describe(b, i, beats.length)).join("\n\n")}`;
    const reply = await jsonCall(openai, PROMPT, user, 5000);
    costUsd = reply.costUsd;
    const json = reply.json as { boards?: unknown[] };
    replies = (Array.isArray(json?.boards) ? json.boards : []).map((r) => (r ?? {}) as Record<string, unknown>);
  } catch (error) {
    return { beats, costUsd, log: `director failed (${(error as Error).message.slice(0, 80)}) — boards as planned` };
  }
  const chosen = new Map<string, BoardTemplateChoice>();
  for (const r of replies) {
    if (typeof r.id !== "string" || !beats.some((b) => b.id === r.id)) continue;
    const c = readChoice(r);
    if (c) chosen.set(r.id, c);
  }
  const { beats: lawful, dropped } = enforceTemplateRules(beats, chosen);
  // A picture template needs a picture composed for it: the picture's brief says so before it is drawn.
  const out = lawful.map((b) => (b.boardTemplate && b.stage === "illustration" ? { ...b, brief: `${b.brief ?? ""}${compositionHint(b.boardTemplate.kind)}`.trim() } : b));
  const decisions: DirectorDecision[] = beats.map((b) => {
    const r = replies.find((x) => x.id === b.id);
    const kept = out.find((x) => x.id === b.id)?.boardTemplate;
    return { id: b.id, template: typeof r?.template === "string" ? r.template : "-", why: str(r?.why, 120), kept: Boolean(kept) };
  });
  const summary = out.map((b) => `#${b.id} ${b.boardTemplate?.kind ?? "standard"}`).join(", ");
  return { beats: out, costUsd, log: `${summary}${dropped.length ? ` · refused: ${dropped.join(" | ")}` : ""}`, decisions };
}
