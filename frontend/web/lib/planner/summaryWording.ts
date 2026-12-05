/**
 * THE PLAN STRIP IN CLEAR WORDS. The "ready" card's line (planSummary, lib/planner/worksheet.ts) pastes the student's
 * own words into it — the topic, the focus items, a question asked of a file — so "explain hashing, focus on table and
 * formula plz" came back exactly as typed. One small model call (lib/planner/summaryModel.ts) rewrites ONLY those
 * phrases; code puts them back in their places, so code's own words (level, goal, teacher, "with notes.pdf as a
 * reference") never change. The plan's slots are not touched: the lesson is still built from the student's words.
 *
 * Anything doubtful keeps the student's wording: no rewriter, no student phrases, a failed or slow call (REPHRASE_MS),
 * or a phrase that comes back empty, much longer, with a number lost or added, or with the strip's separator in it.
 *
 * Pure apart from the injected rewriter: no "server-only", relative imports only (the tests fake the rewriter).
 */
import { planSummary, summaryPhrases, type SummaryPhrases } from "./worksheet";
import type { Attachment, PlannerSlots } from "./types";

/** The rewrite waits this long at most; the strip is shown with the student's words after that. */
export const REPHRASE_MS = 2_000;

/** One rewrite: the phrases in (summaryPhrases' JSON shape), the model's parsed JSON out (unchecked), and its cost. */
export type RephraseFn = (phrases: SummaryPhrases, signal: AbortSignal) => Promise<{ phrases: unknown; costUsd: number }>;

export function hasStudentPhrases(p: SummaryPhrases): boolean {
  return Boolean(p.topic?.trim() || p.focus?.some((f) => f.trim()) || p.question?.trim());
}

/** Every number in a phrase ("Figure 5.11", "chapter 3", "page 12"): a rewrite keeps them all and adds none. */
const numbersIn = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).sort();

/** One rewritten phrase, tidied, or null when it is not fit to show in place of the original. */
export function acceptPhrase(original: string, got: unknown): string | null {
  if (typeof got !== "string" || /[\r\n{}<>`]/.test(got)) return null;
  const s = got.replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "").replace(/[.;,:]+$/, "").trim();
  if (!s || s.includes("·")) return null;
  if (s.length > Math.ceil(original.trim().length * 1.5) + 20) return null;
  if (numbersIn(s).join(" ") !== numbersIn(original).join(" ")) return null;
  return s;
}

/** The model's reply checked phrase by phrase: each bad one keeps the original; null when nothing usable came back. */
export function acceptRephrased(original: SummaryPhrases, got: unknown): SummaryPhrases | null {
  if (!got || typeof got !== "object" || Array.isArray(got)) return null;
  const g = got as Record<string, unknown>;
  const out: SummaryPhrases = {};
  let used = false;
  if (original.topic) {
    const t = acceptPhrase(original.topic, g.topic);
    if (t) { out.topic = t; used = true; }
  }
  if (original.focus?.length && Array.isArray(g.focus) && g.focus.length === original.focus.length) {
    const items = original.focus.map((o, i) => acceptPhrase(o, (g.focus as unknown[])[i]));
    if (items.some(Boolean)) used = true;
    out.focus = items.map((x, i) => x ?? original.focus![i]);
  }
  if (original.question) {
    const q = acceptPhrase(original.question, g.question);
    if (q) { out.question = q; used = true; }
  }
  return used ? out : null;
}

/**
 * The ready card's line, its student-worded phrases rewritten when a rewriter is given and answers in time; else
 * exactly planSummary(slots, attachments). The call is made only when the line has student words in it.
 */
export async function polishedSummary(
  slots: PlannerSlots,
  attachments: Attachment[],
  rephrase: RephraseFn | undefined,
  ms: number = REPHRASE_MS,
): Promise<{ summary: string; costUsd: number; rewritten: boolean }> {
  const plain = planSummary(slots, attachments);
  const phrases = summaryPhrases(slots);
  if (!rephrase || !hasStudentPhrases(phrases)) return { summary: plain, costUsd: 0, rewritten: false };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), ms); });
    const got = await Promise.race([rephrase(phrases, controller.signal), timeout]);
    if (got === "timeout") {
      controller.abort();
      console.warn(`[planner] plan summary rewrite timed out after ${ms} ms: the student's words are shown`);
      return { summary: plain, costUsd: 0, rewritten: false };
    }
    const costUsd = typeof got?.costUsd === "number" && Number.isFinite(got.costUsd) ? got.costUsd : 0;
    const words = acceptRephrased(phrases, got?.phrases);
    if (!words) {
      console.warn("[planner] plan summary rewrite unusable: the student's words are shown");
      return { summary: plain, costUsd, rewritten: false };
    }
    return { summary: planSummary(slots, attachments, words), costUsd, rewritten: true };
  } catch (err) {
    console.warn("[planner] plan summary rewrite failed:", err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
    return { summary: plain, costUsd: 0, rewritten: false };
  } finally {
    clearTimeout(timer);
  }
}
