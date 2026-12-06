/**
 * WHAT THE STUDENT ASKED TO EMPHASISE IN A REFERENCE PDF LECTURE (production feedback, 2026-12-05).
 *
 * A student uploaded a textbook section on hashing and asked the chat planner to stress "the table and the
 * formula". The chat kept that in `slots.focus`, but the PDF lecture's scope is built only from the source's
 * breadth (whole / question / pages), so the 4-board lecture gave an overview, the table, a topic the pages
 * barely mention (quadratic probing) and the integral one board each: "the revision slides, the basic concept
 * and this deeper part … were all given about the same amount of emphasis".
 *
 * The emphasis now travels on its own field, `emphasis`, from the chat plan (LearnPage) to the outline planner
 * (app/api/plan-lesson, mode "outline") and the lecture route (app/api/progressive-lectures). It applies only to
 * a REFERENCE lecture on the whole document or on chosen pages: the owner's rule is that reference mode teaches
 * the whole document unless a question was asked (a question keeps its own parts), and strict mode is never
 * changed. The whole document is still covered — the emphasised parts get about two-thirds of the boards and are
 * worked step by step, the rest is covered briefly. No emphasis: every helper here returns nothing, and the
 * requests and prompts are exactly as before.
 *
 * Pure: shared by the page, the routes and the tests (lib/anim/pdfEmphasis.test.ts).
 */

import type { SourceScope } from "./sourceScope";
import type { PlannerSlots } from "./planner/types";
import type { TeachingChoice } from "./teachingQuestions";

/** At most this many emphasised parts (the chat's focus slot holds at most five too). */
export const MAX_EMPHASIS = 5;
const MAX_EMPHASIS_CHARS = 80;

/** Words that point at the whole document rather than at a part of it. */
const WHOLE_WORDS = /^(?:the\s+)?(?:whole|entire|full|complete)\b|^(?:everything|all)\b|^(?:none|nothing|n\/a|null|unknown)$/i;

/**
 * An emphasis list made safe: strings only, one line each, at most 80 characters, no duplicates (ignoring
 * case), no "the whole thing", at most five. Anything else is dropped, never thrown on.
 */
export function cleanEmphasis(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const text = item.replace(/\s+/g, " ").trim().replace(/[.;:!?,]+$/, "").trim().slice(0, MAX_EMPHASIS_CHARS).trim();
    if (!text || WHOLE_WORDS.test(text)) continue;
    // "the table" and "table" are one part (e2e 2026-12-05: the list came back as table, formula, the table, the formula).
    const key = text.toLowerCase().replace(/^(?:the|a|an|my|its)\s+/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_EMPHASIS) break;
  }
  return out;
}

/** "emphasis on the table", "focus on X", "stress X", "more time on X" in the student's own words. */
// emphasis shud be on the table and on the formula mostly, the rest just quickly (the production prompt, 2026-12-05).
const EMPHASIS_PHRASE = /\b(?:emphasi[sz]e|emphasis\s+(?:[a-z']+\s+){0,3}on|focus(?:ing)?\s+(?:[a-z']+\s+){0,2}on|stress(?:ing)?|concentrate\s+on|more\s+time\s+on|mainly\s+on|especially)\s+(.+)$/i;

/** The part of a note or a brief scope that names what to stress, or "". */
function stressedIn(text: string): string {
  const m = EMPHASIS_PHRASE.exec(text.replace(/\s+/g, " ").trim());
  if (!m) return "";
  // The stressed part ends where the sentence turns to the rest ("…, the rest just quickly", "but …").
  return m[1].split(/[.;!?]|,\s*(?:the rest|everything else|but)\b|\s+(?:but|while)\s+|\bthe rest\b/i)[0]
    .replace(/\s+(?:mostly|mainly|please|plz|pls|thanks)\b.*$/i, "").replace(/[,\s]+$/, "").trim();
}

/**
 * The emphasis a chat plan asked for, for a REFERENCE lecture on an attached file's whole text or chosen pages.
 * Read from: the focus slot ("parts to stress"); the old card's "focus" teaching answers, when the card asked
 * one; the card's intent brief, when its scope names a part to stress; and a note in the student's words that
 * says what to stress. A strict source, a question scope or no file: none (those keep today's behaviour).
 */
export function emphasisFromChatPlan(slots: Pick<PlannerSlots, "focus" | "card" | "source" | "notes">, teaching: TeachingChoice[] = [], studentLines: readonly string[] = []): string[] {
  const source = slots.source;
  if (!source || source.fidelity === "strict" || source.scope?.kind === "question") return [];
  const items: string[] = [...(slots.focus ?? [])];
  for (const choice of teaching) {
    if (choice.kind !== "focus") continue;
    items.push(...(choice.values.length ? choice.values : choice.answer.split(/,\s*/)));
  }
  const brief = slots.card?.brief;
  const briefScope = brief && typeof brief.scope === "string" && brief.goal !== "question" ? brief.scope.trim() : "";
  if (briefScope) {
    // toBrief's own wording ("the whole topic, stressing …") or the intent's ("just the heart").
    const stressed = stressedIn(briefScope);
    if (stressed) items.push(...splitList(stressed));
    else if (!WHOLE_WORDS.test(briefScope)) items.push(briefScope);
  }
  // The student's own chat lines too: a later chip ("Whole section") must not wipe an emphasis they typed (e2e, 2026-12-05).
  for (const note of [...(slots.notes ?? []), ...studentLines]) {
    const stressed = stressedIn(note);
    if (stressed) items.push(...splitList(stressed));
  }
  return cleanEmphasis(items);
}

/** "the table and the formula" → ["the table", "the formula"]; "a, b and c" → three. */
function splitList(text: string): string[] {
  return text.split(/\s*(?:,|;|\band\b|&)\s*/i).map((s) => s.trim().replace(/^(?:on|about)\s+/i, "")).filter(Boolean);
}

/** A section breadth that is chosen pages ("pages 3, 4"), as LearnPage startFromChatPlan writes a pages scope. */
const PAGES_FOCUS = /^pages?\s+\d[\d\s,–-]*$/i;

/**
 * Whether an emphasis may shape this lecture: a REFERENCE source taught whole or on chosen pages. A question
 * (any other section focus) keeps its own parts; strict is never changed.
 */
export function emphasisApplies(scope: SourceScope | null | undefined): boolean {
  if (!scope || scope.fidelity !== "reference") return false;
  return scope.breadth.kind === "whole" || (scope.breadth.kind === "section" && PAGES_FOCUS.test(scope.breadth.focus.trim()));
}

/** The request field: `{ emphasis }` only for a reference whole/pages lecture with something to stress, else `{}`. */
export function emphasisField(scope: SourceScope | null | undefined, emphasis: readonly string[] | null | undefined): { emphasis?: string[] } {
  const list = cleanEmphasis(emphasis ?? []);
  return list.length && emphasisApplies(scope) ? { emphasis: list } : {};
}

const quoted = (list: string[]) => list.map((e) => `"${e}"`).join(", ");

/**
 * The outline planner's rule for an emphasis, appended to its user message (app/api/plan-lesson, mode
 * "outline"). Empty when there is none, so the prompt is exactly as before.
 */
export function emphasisOutlineInstruction(emphasis: readonly string[]): string {
  const list = cleanEmphasis([...emphasis]);
  if (!list.length) return "";
  return (
    `\n\nWHAT THE STUDENT ASKED TO EMPHASISE: ${quoted(list)}. The lesson still covers the whole selected document, but NOT evenly:` +
    `\n- About TWO-THIRDS of the subtopics (round up) teach the emphasised parts. Find each one in the document (e.g. "the table" is the document's own table or figure of values, "the formula" its own equation) and give it as many consecutive subtopics as its steps need, usually two, each worked step by step with the document's own numbers: a table is built row by row (each entry placed, each collision and where it ends up); a formula is taken apart term by term (what each symbol stands for and why it is there), then worked once with a real number. Consecutive subtopics on one emphasised part are not repetition: each adds the next step.` +
    `\n- Each emphasised subtopic names its emphasised part in its title or caption, and its caption says what is worked through (which rows, which terms, which number).` +
    `\n- The rest of the document gets the remaining subtopics, about one-third, each covered briefly: its essential idea in a few lines, no worked detail. Group related parts into one brief subtopic rather than giving each its own.` +
    `\n- Nothing gets a subtopic of its own unless the selected pages actually teach it: a topic the pages only mention in passing (a name, one sentence, a pointer to a later section or chapter) is at most a phrase in another subtopic's caption.` +
    `\n- When the student's parts are listed above, this decides how much each gets: an emphasised part may take consecutive subtopics (each carrying that part's status), and every other part keeps one brief subtopic.` +
    `\n- For example, with 6 subtopics: 4 work the emphasised parts step by step and 2 cover everything else briefly.`
  );
}

/**
 * The whole-document coverage rewrite (app/api/plan-lesson coverChecklist) folds missing sections into the
 * outline; with an emphasis it must fold them into the brief subtopics, not grow the outline back to equal
 * weight. Empty when there is no emphasis.
 */
export function emphasisCoverageNote(emphasis: readonly string[]): string {
  const list = cleanEmphasis([...emphasis]);
  if (!list.length) return "";
  return ` The student asked to emphasise ${quoted(list)}: keep the subtopics on those exactly as they are, and fold each missing section into one of the OTHER, brief subtopics (name it in that subtopic's caption, in a few words). Add a subtopic for a missing section only if no brief subtopic fits, and never for one the pages only mention in passing.`;
}

/* ── the guard, where the plan comes back ─────────────────────────────────────────────────────────────── */

const STOP = new Set([
  "the", "and", "for", "with", "this", "that", "these", "those", "from", "into", "about", "also", "more", "most",
  "part", "parts", "section", "sections", "page", "pages", "whole", "topic", "especially", "emphasis", "focus",
  "their", "them", "they", "what", "which", "where", "when", "then", "than", "each", "every", "some", "very",
  "uploaded", "document", "chapter",
]);
/** Words a title uses for any part, so they say nothing about whether the pages teach it. */
const GENERIC = new Set([
  "overview", "introduction", "intro", "summary", "basic", "basics", "recap", "review", "idea", "ideas", "concept",
  "concepts", "example", "examples", "worked", "work", "step", "steps", "build", "building", "map", "key", "main",
  "understanding", "understand", "how", "why", "works", "using", "use", "analysis", "putting", "together", "brief",
  "core", "definition", "definitions", "explained", "explaining", "first", "second", "final", "look", "deeper",
]);
/** Words that name the same kind of thing for matching: "the formula" is also its equation or integral. */
const ALSO: Record<string, string[]> = {
  formula: ["equation", "integral", "expression"],
  equation: ["formula", "integral", "expression"],
  table: ["figure"],
};

function stem(word: string): string {
  return word.replace(/ies$/, "y").replace(/(?:ing|ation)s?$/, "").replace(/(?<!s)s$/, "");
}

function stems(text: string, generic = false): string[] {
  return (text.toLowerCase().match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !STOP.has(w) && (generic || !GENERIC.has(w)))
    .map(stem)
    .filter((w) => w.length >= 3);
}

/** Each emphasis item's words, widened by ALSO ("formula" also matches "equation"). */
function emphasisWords(emphasis: readonly string[]): Set<string>[] {
  return cleanEmphasis([...emphasis]).map((item) => {
    const own = stems(item, true);
    return new Set([...own, ...own.flatMap((w) => (ALSO[w] ?? []).map(stem))]);
  });
}

/** The subtopics (by index) whose title or caption names an emphasised part. */
export function emphasisedSubtopics(subtopics: ReadonlyArray<{ title: string; caption?: string }>, emphasis: readonly string[]): Set<number> {
  const wanted = emphasisWords(emphasis).filter((w) => w.size > 0);
  const out = new Set<number>();
  if (!wanted.length) return out;
  subtopics.forEach((s, i) => {
    const have = new Set(stems(`${s.title} ${s.caption ?? ""}`, true));
    if (wanted.some((w) => [...w].some((x) => have.has(x)))) out.add(i);
  });
  return out;
}

export type EmphasisPlanCheck = {
  /** Indices of the subtopics on an emphasised part. */
  emphasised: number[];
  /** Their share of all subtopics (0 when there are none). */
  share: number;
  /** At least half the subtopics are on the emphasised parts (the prompt asks for about two-thirds). */
  enough: boolean;
  /** Titles of other subtopics whose own words the document hardly uses: likely a topic it only mentions in passing. */
  passing: string[];
};

/**
 * THE GUARD, where the outline comes back. Boards are planned one per subtopic, so the subtopics' share IS
 * the boards' share. It reports, it does not rewrite: a word match can miss a subtopic that is on an
 * emphasised part under other words, and a wrongly cut or relabelled board would cost more than a log line.
 */
export function checkEmphasisPlan(subtopics: ReadonlyArray<{ title: string; caption?: string }>, emphasis: readonly string[], documentText = ""): EmphasisPlanCheck {
  const marked = emphasisedSubtopics(subtopics, emphasis);
  const emphasised = [...marked].sort((a, b) => a - b);
  const share = subtopics.length ? emphasised.length / subtopics.length : 0;
  const passing: string[] = [];
  if (documentText.trim()) {
    const counts = new Map<string, number>();
    for (const w of stems(documentText)) counts.set(w, (counts.get(w) ?? 0) + 1);
    subtopics.forEach((s, i) => {
      if (marked.has(i)) return;
      // A specific word of its title (six letters or more) that the document uses only once or twice: mentioned,
      // not taught ("quadratic probing, described next"). A word it never uses is the planner's own wording, not a sign.
      const own = [...new Set(stems(s.title))].filter((w) => w.length >= 6);
      if (own.some((w) => { const n = counts.get(w) ?? 0; return n >= 1 && n <= 2; })) passing.push(s.title);
    });
  }
  return { emphasised, share, enough: subtopics.length > 0 && share >= 0.5, passing };
}

/**
 * THE EMPHASIS REWRITE (owner, 2026-12-05: the prompt alone did not hold — a test outline gave 2 of 6 subtopics to "the
 * table" and "the formula" and two to quadratic probing, which the pages name in one sentence; and word matching cannot
 * tell which subtopics are on "the table" in a hashing lesson, where every caption says "hash table"). One model call
 * rewrites the outline and marks each subtopic `emphasised`; code then checks the answer (`acceptEmphasisRewrite`).
 */
export function emphasisRewriteRequest(outline: { topic: string; subtopics: ReadonlyArray<{ title: string; caption?: string; reason?: string; status?: string }> }, emphasis: readonly string[], passing: readonly string[], refused: readonly string[] = []): string {
  const n = outline.subtopics.length;
  const want = Math.ceil((n * 2) / 3);
  const current = { topic: outline.topic, subtopics: outline.subtopics.map((s) => ({ title: s.title, caption: s.caption, reason: s.reason, ...(s.status ? { status: s.status } : {}) })) };
  return [
    `Current outline:\n${JSON.stringify(current)}`,
    "",
    `Requested change: "The student asked to emphasise ${quoted(cleanEmphasis([...emphasis]))} of their document. Rewrite the outline so that ${want} of its ${n} subtopics (about two-thirds) teach exactly those parts, step by step with the document's own numbers: find each emphasised part in the document ("the table" is the document's own table or figure of values, "the formula" its own formula or equation) and give it consecutive subtopics that each add the next step — a table built row by row, a formula taken apart term by term and then worked once with a real number. The other ${n - want} subtopic(s) cover the rest of the document briefly, related parts grouped together.${passing.length ? ` These subtopics may be on something the pages only mention in passing — check each against the document, and remove it (at most a phrase in another caption) only if the pages do not actually teach it: ${passing.map((t) => `"${t}"`).join(", ")}.` : ""} Nothing the pages only mention in passing gets a subtopic. Keep the document's order, ${n} subtopics in total, and every subtopic's "status" (one you add takes the status of the part it teaches, else "new")."`,
    "",
    ...(refused.length ? [`Your last answer was refused: ${refused.join("; ")}. Fix exactly that.`, ""] : []),
    `Return JSON {"mentionedOnly": [topics the document only names or defers to another section, without teaching them], "topic": string, "subtopics": [{"title", "caption", "reason", "status"?, "teaches": one of ${quoted(cleanEmphasis([...emphasis]))} exactly as written, or null}]}. Every emphasised part is taught by at least one subtopic, and no subtopic is on a topic in "mentionedOnly".`,
  ].join("\n");
}

const keyOf = (s: string) => s.toLowerCase().replace(/^(?:the|a|an|my|its)\s+/, "").replace(/\s+/g, " ").trim();

/**
 * The rewrite's answer is kept only when it does what was asked: 3-14 subtopics; at least half teaching an emphasised
 * part, by the model's own "teaches"; EVERY emphasised part taught by at least one (e2e, 2026-12-05: "the formula" got
 * two subtopics and "the table" none); no subtopic titled on a topic the model itself said the pages only mention
 * ("mentionedOnly": all of that topic's words of four letters or more in the title); and the statuses carried.
 * Refused: the reasons, for one more try.
 */
export function acceptEmphasisRewrite<T extends { title: string; caption?: string; status?: string }>(
  raw: unknown,
  before: readonly T[],
  emphasis: readonly string[],
): { ok: true; subtopics: T[]; emphasised: number } | { ok: false; reasons: string[] } {
  const obj = raw && typeof raw === "object" ? (raw as { subtopics?: unknown; mentionedOnly?: unknown }) : null;
  const list = obj && Array.isArray(obj.subtopics) ? obj.subtopics : null;
  if (!list) return { ok: false, reasons: ["no subtopics came back"] };
  const rows = list.filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object" && typeof (s as { title?: unknown }).title === "string" && Boolean(((s as { title: string }).title).trim()));
  if (rows.length < 3 || rows.length > 14) return { ok: false, reasons: [`${rows.length} subtopics (3 to 14 are allowed)`] };
  const items = cleanEmphasis([...emphasis]);
  const itemOf = (v: unknown): string | null => {
    if (typeof v !== "string" || !v.trim()) return null;
    const k = keyOf(v);
    return items.find((it) => { const ik = keyOf(it); return k === ik || k.includes(ik) || ik.includes(k); }) ?? null;
  };
  const taught = rows.map((r) => itemOf(r.teaches));
  const emphasised = taught.filter(Boolean).length;
  const reasons: string[] = [];
  if (emphasised * 2 < rows.length) reasons.push(`only ${emphasised} of ${rows.length} subtopics teach an emphasised part (at least ${Math.ceil(rows.length / 2)}, about two-thirds)`);
  // Every emphasised item gets a subtopic — as many as the lesson has room for: four items in a four-part lesson
  // cannot each have one and leave the rest any (e2e, 2026-12-06: two missed checks joined two asked parts).
  const untaught = items.filter((it) => !taught.includes(it));
  const room = Math.min(items.length, Math.ceil((rows.length * 2) / 3));
  if (items.length - untaught.length < room) reasons.push(`no subtopic teaches ${quoted(untaught)}`);
  const mentioned = Array.isArray(obj?.mentionedOnly) ? (obj!.mentionedOnly as unknown[]).filter((m): m is string => typeof m === "string" && Boolean(m.trim())) : [];
  for (const m of mentioned) {
    const words = (m.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    if (!words.length) continue;
    const on = rows.find((r) => { const t = String(r.title).toLowerCase(); return words.every((w) => t.includes(w)); });
    if (on) reasons.push(`"${String(on.title)}" is on ${m}, which the pages only mention`);
  }
  if (reasons.length) return { ok: false, reasons };
  const statusOf = new Map(before.map((s) => [s.title.trim().toLowerCase(), s.status]));
  const marked = before.some((s) => s.status);
  const subtopics = rows.map((r) => {
    const { teaches: _t, emphasised: _e, ...rest } = r;
    void _t; void _e;
    const s = rest as unknown as T;
    return marked && !s.status ? ({ ...s, status: statusOf.get(s.title.trim().toLowerCase()) ?? "new" } as T) : s;
  });
  return { ok: true, subtopics, emphasised };
}

/** One log line for the guard's findings. */
export function emphasisPlanLog(check: EmphasisPlanCheck, total: number, emphasis: readonly string[]): string {
  const head = `[plan] emphasis ${quoted(cleanEmphasis([...emphasis]))}: ${check.emphasised.length}/${total} subtopics on it`;
  const low = check.enough ? "" : " — FEWER THAN HALF (asked for about two-thirds)";
  const passing = check.passing.length ? `; maybe only mentioned in passing: ${check.passing.map((t) => `"${t}"`).join(", ")}` : "";
  return `${head}${low}${passing}`;
}
