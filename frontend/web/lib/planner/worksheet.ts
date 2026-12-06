/**
 * THE CHAT PLANNER'S WORKSHEET (docs/chat-planner.md): the plan is a typed object kept by CODE, not by the model —
 * the slot-filling pattern. The model only proposes values (set_plan); this file validates them, says which of the
 * owner's must-haves are still open, fills sensible defaults on "Start now", writes the plan strip, and turns the
 * finished plan into what the existing builders already read (teaching choices, the brief, the intake parts, the
 * practice exam plan, the source scope).
 *
 * Pure (no network, relative imports only): the agent, the routes, the client and the tests share it.
 *
 * Must-haves (owner 2026-11-29), by mode:
 *   lesson:   topic · level (or exam) · goal · known · teacher · practice · and, when a file teaches: source, fidelity, scope
 *   practice: topic · level (or exam) · goal · count · difficulty · and, when a file is attached: how it is used
 *             (example questions → exampleAttachmentId; material to test on → source + scope)
 * A PRACTICE TEST DOES NOT ASK WHAT THE STUDENT KNOWS (our call, 2026-11-29): the test itself finds that out, and the
 * exam writer has no use for a part-by-part profile. A weak spot the student names goes into `focus` instead. Nor
 * does it ask for a teacher (no teacher speaks in a practice test), or strict vs reference (questions written from
 * material always stay inside it: lib/practice/source.ts).
 */
import type { LessonBrief } from "../webSources";
import type { PartReading } from "../learnerProfile";
import type { SourceScope } from "../sourceScope";
import type { TeachingChoice } from "../teachingQuestions";
import type { StudentCard } from "../studentCard";
import type { ExamPlan, PracticeSource } from "../practice/types";
import { mixFor } from "../practice/rules";
import { TEACHERS } from "../teachers";
import type { Attachment, ChipAbout, KnownPart, MustHave, PlannerMode, PlannerOption, PlannerSlots, PlannerUi, SourceScopeSlot, TeacherKey } from "./types";

/**
 * A teacher as the planner describes them. "Strict" is the file option's word (stick strictly to the pages), so Kai's
 * "Strict and focused" reads "Focused and no-nonsense" here (QA 2026-11-29: Aria called a typed lesson "strict").
 */
export function plannerTrait(t: { trait: string }): string {
  return /\bstrict\b/i.test(t.trait) ? "Focused and no-nonsense" : t.trait;
}

export const GOALS = ["understand", "exam", "homework", "revise", "curious"] as const;
export const TEACHER_KEYS: TeacherKey[] = ["aria", "zara", "kai"];
export const PRACTICE_LEVELS = ["none", "some", "lots"] as const;
export const DEPTHS = ["overview", "balanced", "deep"] as const;
export const STYLES = ["practical", "conceptual", "visual", "mixed"] as const;
export const DIFFICULTY = ["easy", "balanced", "hard"] as const;
export const QUESTION_STYLES = ["mcq", "short", "worked"] as const;
export const MIN_QUESTIONS = 3;
export const MAX_QUESTIONS = 15;
export const DEFAULT_QUESTIONS = 6;
export const MAX_NOTES = 8;
export const MAX_FOCUS = 6;
export const MAX_KNOWN_PARTS = 10;
export const EXCERPT_MAX = 4000;
export const SOURCE_TEXT_MAX = 8000;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return (list as readonly string[]).includes(s) ? (s as T) : undefined;
};
const EMPTY = /^(?:null|none given|unknown|n\/a|not sure|-)$/i;

function strings(v: unknown, maxItems: number, maxLen: number): string[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const s = text(item, maxLen);
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanKnown(v: unknown): PlannerSlots["known"] | undefined {
  if (!isRec(v)) return undefined;
  const parts: KnownPart[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(v.parts) ? v.parts : []) {
    if (!isRec(p)) continue;
    const label = text(p.label, 60);
    const status = oneOf(p.status, ["known", "shaky", "new"] as const);
    if (!label || !status || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    parts.push({ label, status });
    if (parts.length >= MAX_KNOWN_PARTS) break;
  }
  const allNew = v.allNew === true || (parts.length > 0 && parts.every((p) => p.status === "new") && v.allNew !== false);
  if (!allNew && !parts.length) return undefined;
  return { allNew, parts };
}

function cleanScope(v: unknown): SourceScopeSlot | undefined {
  if (!isRec(v)) return undefined;
  if (v.kind === "whole") return { kind: "whole" };
  if (v.kind === "question") {
    const t = text(v.text, 400);
    return t ? { kind: "question", text: t } : undefined;
  }
  if (v.kind === "pages") {
    const pages = [...new Set((Array.isArray(v.pages) ? v.pages : []).map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 400))].sort((a, b) => a - b).slice(0, 20);
    return pages.length ? { kind: "pages", pages } : undefined;
  }
  return undefined;
}

/**
 * The model's (or the client's) proposed slots, validated and merged onto `prev`. Only valid values are kept; an
 * invalid value leaves the previous one; `null` clears an optional slot. `mode` changes only to a valid mode.
 * `notes` are added to (never replaced), at most 8. With `attachments`, a source or example must name one of them.
 */
export function cleanSlots(raw: unknown, prev: PlannerSlots, attachments?: Attachment[]): PlannerSlots {
  const r: Rec = isRec(raw) ? raw : {};
  const out: PlannerSlots = { ...prev, mode: oneOf(r.mode, ["lesson", "practice"] as const) ?? prev.mode ?? "lesson" };
  const ids = attachments ? new Set(attachments.map((a) => a.id)) : null;
  const known = (id: string) => !ids || ids.has(id);
  const clear = (k: keyof PlannerSlots) => { delete (out as Rec)[k]; };

  const setText = (k: "topic" | "request" | "level" | "exam", max: number) => {
    if (r[k] === null) return clear(k);
    const s = text(r[k], max);
    if (s && !EMPTY.test(s)) out[k] = s;
  };
  setText("topic", 120);
  setText("level", 80);
  setText("exam", 80);
  // The student's first words are kept as they said them; later turns never overwrite them.
  if (!prev.request) setText("request", 500);

  const setEnum = <K extends keyof PlannerSlots>(k: K, list: readonly string[]) => {
    if (r[k] === null) return clear(k);
    const v = oneOf(r[k], list);
    if (v) (out as Rec)[k] = v;
  };
  setEnum("goal", GOALS);
  setEnum("teacher", TEACHER_KEYS);
  setEnum("practice", PRACTICE_LEVELS);
  setEnum("depth", DEPTHS);
  setEnum("style", STYLES);
  setEnum("difficulty", DIFFICULTY);
  // "medium" and "mixed" are what students and models say for balanced.
  if (r.difficulty === "medium" || r.difficulty === "mixed") out.difficulty = "balanced";

  if (r.known === null) clear("known");
  else if (r.known !== undefined) {
    const k = cleanKnown(r.known);
    if (k) out.known = k;
  }

  if (r.focus === null) clear("focus");
  else if (r.focus !== undefined) {
    const f = strings(r.focus, MAX_FOCUS, 80);
    if (f.length) out.focus = f;
  }

  if (r.code === null) clear("code");
  else {
    const c = text(r.code, 24).toLowerCase();
    if (c && /^[a-z0-9+#. -]+$/.test(c)) out.code = c === "no code" || c === "no" ? "none" : c;
  }

  if (r.source === null) clear("source");
  else if (isRec(r.source)) {
    const s = r.source;
    const id = text(s.attachmentId, 80) || prev.source?.attachmentId || "";
    if (id && known(id)) {
      const same = prev.source?.attachmentId === id ? prev.source : undefined;
      const fidelity = oneOf(s.fidelity, ["strict", "reference"] as const) ?? same?.fidelity;
      const scope = cleanScope(s.scope) ?? same?.scope;
      out.source = { attachmentId: id, ...(fidelity ? { fidelity } : {}), ...(scope ? { scope } : {}) };
    }
  }

  if (r.count === null) clear("count");
  else if (r.count !== undefined) {
    const n = Math.round(Number(r.count));
    if (Number.isFinite(n) && n > 0) out.count = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, n));
  }

  if (r.styles === null) clear("styles");
  else if (r.styles !== undefined) {
    const list = (Array.isArray(r.styles) ? r.styles : [r.styles]).map((s) => oneOf(s, QUESTION_STYLES)).filter((s): s is (typeof QUESTION_STYLES)[number] => Boolean(s));
    if (list.length) out.styles = QUESTION_STYLES.filter((s) => list.includes(s));
  }

  if (r.minutes === null) out.minutes = null;
  else if (r.minutes !== undefined) {
    const m = Math.round(Number(r.minutes));
    if (Number.isFinite(m) && m > 0) out.minutes = Math.max(5, Math.min(180, m));
  }

  if (r.exampleAttachmentId === null) clear("exampleAttachmentId");
  else {
    const id = text(r.exampleAttachmentId, 80);
    if (id && known(id)) out.exampleAttachmentId = id;
  }

  if (r.notes !== undefined) {
    const add = strings(r.notes, MAX_NOTES, 200);
    const merged = strings([...(prev.notes ?? []), ...add], MAX_NOTES, 200);
    if (merged.length) out.notes = merged;
  }

  // A NEW TOPIC IS A NEW LESSON (QA 2026-11-29: "Change topic: how the heart's electrical signals work" kept the old
  // anatomy parts as known, and the outline opened on "Quick recap, you know this"): what they know and what to stress
  // were about the old topic, so they are asked again — unless this same change says them.
  const norm = (t?: string) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (prev.topic && out.topic && norm(prev.topic) !== norm(out.topic)) {
    if (r.known === undefined) delete out.known;
    if (r.focus === undefined) delete out.focus;
    // The old card's questions were written for the old topic too (lib/planner/card.ts): a new card is written.
    delete out.card;
  }

  // A source or example that names an attachment the student no longer has is dropped.
  if (ids) {
    if (out.source && !ids.has(out.source.attachmentId)) delete out.source;
    if (out.exampleAttachmentId && !ids.has(out.exampleAttachmentId)) delete out.exampleAttachmentId;
  }
  // The same file cannot be both the example questions and the material.
  if (out.source && out.exampleAttachmentId === out.source.attachmentId) {
    if (r.exampleAttachmentId !== undefined) delete out.source;
    else delete out.exampleAttachmentId;
  }
  return out;
}

/** An empty worksheet for a mode. */
export function emptySlots(mode: PlannerMode = "lesson"): PlannerSlots {
  return { mode };
}

/**
 * The attachments the lesson (or practice test) is built FROM: every attachment except a student's own answers and,
 * in a practice test, the example questions.
 */
export function teachingAttachments(slots: PlannerSlots, attachments: Attachment[]): Attachment[] {
  return attachments.filter((a) => a.purpose !== "answers" && !(slots.mode === "practice" && (a.purpose === "example-questions" || a.id === slots.exampleAttachmentId)));
}

/** The owner's must-haves still open, in the order the agent should settle them. */
export function missingMustHaves(slots: PlannerSlots, attachments: Attachment[]): MustHave[] {
  const out: MustHave[] = [];
  if (!slots.topic) out.push("topic");
  if (!slots.level && !slots.exam) out.push("level");
  if (!slots.goal) out.push("goal");
  if (slots.mode === "practice") {
    if (!slots.count) out.push("count");
    if (!slots.difficulty) out.push("difficulty");
    const used = attachments.filter((a) => a.purpose !== "answers");
    const unaccounted = used.some((a) => a.id !== slots.exampleAttachmentId && a.id !== slots.source?.attachmentId);
    if (unaccounted) out.push("source");
    if (slots.source && !slots.source.scope) out.push("scope");
    return out;
  }
  if (!slots.known || (!slots.known.allNew && !slots.known.parts.length)) out.push("known");
  if (!slots.teacher) out.push("teacher");
  if (!slots.practice) out.push("practice");
  const teach = teachingAttachments(slots, attachments);
  if (teach.length) {
    if (!slots.source || !teach.some((a) => a.id === slots.source!.attachmentId)) out.push("source");
    if (!slots.source?.fidelity) out.push("fidelity");
    if (!slots.source?.scope) out.push("scope");
  }
  return out;
}

export type DefaultsContext = {
  rememberedTeacher?: string | null;
  learner?: Pick<StudentCard, "level" | "subjectLevel"> | null;
  attachments?: Attachment[];
  /** The teachers this server offers (lib/voices.ts voiceCatalog); all three when not given. */
  teachers?: TeacherKey[];
};

/** The level the profile gives this lesson: the subject's own level, else the student's Study level. */
/** "None of these, it's all new to me" and the like: the chip that means nothing is known yet. */
export const ALL_NEW_CHIP = /^(?:none|all[- ]?new)$|\bnone of (?:these|them|this)\b|\ball new\b|\bnothing yet\b|\bnew to me\b/i;
/** Two part labels name the same part ("Base case" / "base cases"). */
export const sameLabel = (a: string, b: string) => {
  const x = a.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const y = b.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return Boolean(x && y) && (x === y || (x.length > 3 && y.length > 3 && (x.includes(y) || y.includes(x))));
};

/**
 * WHAT THEY KNOW, FROM THE CHIPS THEY TAPPED — saved by code, never re-told by the model (QA 2026-11-29: tapped
 * "Recursive calls" + "Call stack" was saved as "Recursive calls" + "Termination"). Tapped parts are known, the
 * other offered parts new; parts already set from their own words ("base cases confuse me" → shaky) are kept.
 */
export function knownFromChips(prev: PlannerSlots["known"], chosen: string[], offered: string[]): NonNullable<PlannerSlots["known"]> {
  const picked = chosen.filter((c) => !ALL_NEW_CHIP.test(c));
  const parts: KnownPart[] = (prev?.parts ?? []).filter((p) => !offered.some((o) => sameLabel(o, p.label)) || picked.some((c) => sameLabel(c, p.label)))
    .map((p) => (picked.some((c) => sameLabel(c, p.label)) ? { ...p, status: "known" as const } : p));
  for (const o of offered) {
    if (ALL_NEW_CHIP.test(o) || parts.some((p) => sameLabel(p.label, o))) continue;
    parts.push({ label: o.slice(0, 80), status: picked.some((c) => sameLabel(c, o)) ? "known" : "new" });
  }
  for (const c of picked) if (!parts.some((p) => sameLabel(p.label, c))) parts.push({ label: c.slice(0, 80), status: "known" });
  const trimmed = parts.slice(0, MAX_KNOWN_PARTS);
  return { allNew: !trimmed.some((p) => p.status !== "new"), parts: trimmed };
}

/** Chips for "what you know" never offer a part their own words already placed (known or shaky). */
export function withoutPlacedParts(options: PlannerOption[], known: PlannerSlots["known"]): PlannerOption[] {
  const placed = (known?.parts ?? []).filter((p) => p.status !== "new");
  if (!placed.length) return options;
  return options.filter((o) => ALL_NEW_CHIP.test(o.value ?? o.label) || ALL_NEW_CHIP.test(o.label) || !placed.some((p) => sameLabel(p.label, o.label)));
}

/**
 * A level the student never said is not kept beside an exam they named: the model copied the profile's
 * "Undergraduate" next to "IGCSE" (QA 2026-11-29), and the parts were then written at university level.
 */
export function reconcileLevel(slots: PlannerSlots, profile: string | undefined, studentWords: string): PlannerSlots {
  if (!slots.exam || !slots.level || !profile || slots.level !== profile) return slots;
  if (studentWords.toLowerCase().includes(profile.toLowerCase())) return slots;
  return { ...slots, level: slots.exam };
}

/**
 * The level or exam an attached file names (its title, headings, opening text): it counts as the student's own words
 * (QA 2026-11-29: two GCSE/IGCSE PDFs were planned at the profile's "Undergraduate"). lib/lessonIntent.ts curriculumInText.
 */
export function levelFromFiles(attachments: Attachment[], find: (text: string) => string | null): string | undefined {
  for (const a of attachments) {
    const text = [a.title, a.name, ...(a.sections ?? []), (a.excerpt ?? "").slice(0, 2000)].filter(Boolean).join("\n");
    const named = text ? find(text) : null;
    if (named) return named;
  }
  return undefined;
}

/**
 * THE MUST-HAVES ARE ASKED, NOT GUESSED (QA 2026-11-29: in a one-question chat she set "reference" and "a few checks"
 * on her own). A model's strict/reference, quick-check amount or teacher stands only when the student's words (or the
 * chip they tapped) speak of it; otherwise it is dropped and asked.
 */
export function guardInferred(args: Record<string, unknown>, words: string): Record<string, unknown> {
  const out = { ...args };
  const w = words.toLowerCase();
  const src = out.source && typeof out.source === "object" ? { ...(out.source as Record<string, unknown>) } : null;
  if (src && "fidelity" in src && !/\b(strict|strictly|exact|exactly|only (?:what|the)|just (?:what|the)|word for word|stick to|reference|beyond|explain more|more than|own words|add examples)\b/.test(w)) {
    delete src.fidelity;
    out.source = src;
  }
  if ("practice" in out && !/\b(checks?|questions?|quiz(?:zes)?|practi[cs]e|test me|none|no|lots|few|some|many|plenty)\b/.test(w)) delete out.practice;
  if ("teacher" in out && !/\b(aria|zara|kai|teacher|calm|funny|focused|patient)\b/.test(w)) delete out.teacher;
  return out;
}

export function profileLevel(learner: DefaultsContext["learner"]): string | undefined {
  return (learner?.subjectLevel || learner?.level || undefined) ?? undefined;
}

/** A remembered teacher when it is one this server offers; else null. */
export function rememberedTeacherKey(remembered: string | null | undefined, teachers: TeacherKey[] = TEACHER_KEYS): TeacherKey | null {
  const k = oneOf(remembered, TEACHER_KEYS);
  return k && teachers.includes(k) ? k : null;
}

/**
 * "START NOW": every open must-have filled with a sensible default (owner decisions): the teacher is the remembered
 * one, else Aria; practice "some"; known `allNew` when not answered; a file is taught whole, as a reference; a
 * practice test is 6 questions, balanced, every style, untimed. The plan strip then shows what was assumed.
 */
export function defaultsFor(slots: PlannerSlots, ctx: DefaultsContext = {}): PlannerSlots {
  const attachments = ctx.attachments ?? [];
  const out: PlannerSlots = { ...slots };
  const teach = teachingAttachments(out, attachments);
  if (!out.topic) {
    const fromFile = teach[0]?.title || attachments.find((a) => a.purpose !== "answers")?.title;
    const fromRequest = text(out.request, 120);
    out.topic = fromFile || fromRequest || "General revision";
  }
  if (!out.level && !out.exam) out.level = profileLevel(ctx.learner) ?? "General";
  if (!out.goal) out.goal = out.mode === "practice" ? "revise" : "understand";
  if (out.mode === "practice") {
    out.count ??= DEFAULT_QUESTIONS;
    out.difficulty ??= "balanced";
    out.styles ??= [...QUESTION_STYLES];
    if (out.minutes === undefined) out.minutes = null;
    for (const a of attachments.filter((x) => x.purpose !== "answers")) {
      if (a.id === out.exampleAttachmentId || a.id === out.source?.attachmentId) continue;
      if (a.purpose === "example-questions" && !out.exampleAttachmentId) out.exampleAttachmentId = a.id;
      else if (!out.source) out.source = { attachmentId: a.id, scope: { kind: "whole" } };
      else if (!out.exampleAttachmentId) out.exampleAttachmentId = a.id;
    }
    if (out.source && !out.source.scope) out.source = { ...out.source, scope: { kind: "whole" } };
    return out;
  }
  if (!out.known || (!out.known.allNew && !out.known.parts.length)) out.known = { allNew: true, parts: out.known?.parts ?? [] };
  if (!out.teacher) out.teacher = rememberedTeacherKey(ctx.rememberedTeacher, ctx.teachers) ?? "aria";
  out.practice ??= "some";
  if (teach.length) {
    const src = out.source && teach.some((a) => a.id === out.source!.attachmentId) ? out.source : { attachmentId: teach[0].id };
    out.source = { attachmentId: src.attachmentId, fidelity: src.fidelity ?? "reference", scope: src.scope ?? { kind: "whole" } };
  }
  return out;
}

const GOAL_WORDS: Record<NonNullable<PlannerSlots["goal"]>, string> = {
  understand: "to understand it",
  exam: "for an exam",
  homework: "for homework",
  revise: "to revise",
  curious: "out of curiosity",
};

function listWords(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The bits of the plan strip in the STUDENT'S OWN WORDS: the topic, each focus item, and a question asked of a file.
 * Everything else in the strip (level, goal words, teacher, "with notes.pdf as a reference"…) is code's own wording.
 * lib/planner/summaryWording.ts has these reworded for the strip only; the plan itself keeps the student's words.
 */
export type SummaryPhrases = { topic?: string; focus?: string[]; question?: string };

export function summaryPhrases(slots: PlannerSlots): SummaryPhrases {
  const out: SummaryPhrases = {};
  if (slots.topic?.trim()) out.topic = slots.topic;
  if (slots.focus?.length) out.focus = [...slots.focus];
  const scope = slots.source?.scope;
  if (scope?.kind === "question" && scope.text.trim()) out.question = scope.text;
  return out;
}

/**
 * The plan strip as one line: every settled slot, in the order a student reads a plan. `words` puts reworded student
 * phrases in their places (summaryPhrases' keys; a focus list of another length is ignored); code's words never change.
 */
export function planSummary(slots: PlannerSlots, attachments: Attachment[] = [], words: SummaryPhrases = {}): string {
  const bits: string[] = [];
  const topic = slots.topic ? words.topic || slots.topic : "";
  const focus = slots.focus?.length && words.focus?.length === slots.focus.length ? words.focus : slots.focus;
  if (topic) bits.push(topic);
  const who = [slots.exam, slots.level && slots.level !== slots.exam ? slots.level : ""].filter(Boolean).join(", ");
  if (who) bits.push(who);
  if (slots.goal) bits.push(GOAL_WORDS[slots.goal]);
  if (slots.mode === "practice") {
    bits.push(`${slots.count ?? DEFAULT_QUESTIONS} questions`);
    if (slots.difficulty) bits.push(slots.difficulty === "balanced" ? "balanced difficulty" : `mostly ${slots.difficulty}`);
    if (slots.styles?.length && slots.styles.length < QUESTION_STYLES.length) bits.push(slots.styles.map((s) => (s === "mcq" ? "multiple choice" : s === "short" ? "short answer" : "worked")).join(" + "));
    bits.push(slots.minutes ? `${slots.minutes} minutes` : "untimed");
    const ex = attachments.find((a) => a.id === slots.exampleAttachmentId);
    if (ex) bits.push(`in the style of ${ex.name}`);
  } else {
    if (slots.known) {
      const known = slots.known.parts.filter((p) => p.status === "known").map((p) => p.label);
      const shaky = slots.known.parts.filter((p) => p.status === "shaky").map((p) => p.label);
      if (slots.known.allNew || (!known.length && !shaky.length)) bits.push("all new");
      else bits.push([known.length ? `knows ${listWords(known)}` : "", shaky.length ? `shaky on ${listWords(shaky)}` : ""].filter(Boolean).join("; "));
    }
    if (slots.teacher) bits.push(`with ${TEACHERS.find((t) => t.key === slots.teacher)?.name ?? slots.teacher}`);
    if (slots.practice) bits.push(slots.practice === "none" ? "no quick checks" : slots.practice === "lots" ? "lots of quick checks" : "a few quick checks");
    if (slots.depth) bits.push(slots.depth === "overview" ? "a quick overview" : slots.depth === "deep" ? "in depth" : "balanced depth");
    if (slots.style) bits.push(`${slots.style} examples`);
    if (slots.code) bits.push(slots.code === "none" ? "no code" : `code in ${slots.code}`);
  }
  if (focus?.length) bits.push(`focus: ${focus.join(", ")}`);
  if (slots.source) {
    const a = attachments.find((x) => x.id === slots.source!.attachmentId);
    const scope = slots.source.scope;
    const where = !scope ? "" : scope.kind === "whole" ? "the whole of it" : scope.kind === "question" ? `just: ${words.question || scope.text}` : `pages ${scope.pages.join(", ")}`;
    const how = slots.mode === "practice" ? "testing on" : slots.source.fidelity === "strict" ? "strictly from" : slots.source.fidelity === "reference" ? "with" : "from";
    // A reference plan says so (QA 2026-11-29): "with notes.pdf as a reference".
    const tail = slots.mode !== "practice" && slots.source.fidelity === "reference" ? "as a reference" : "";
    bits.push([how, a?.name ?? "your file", tail, where ? `(${where})` : ""].filter(Boolean).join(" "));
  }
  return bits.join(" · ");
}

/* ── fallback questions (code-written: used when the model fails or runs out of rounds) ─────────────────────── */

export type FallbackContext = { attachments: Attachment[]; teachers?: TeacherKey[]; rememberedTeacher?: string | null; parts?: Array<{ label: string; about?: string }> };

/** A question for one must-have, written by code: Aria's line and the chips under it. */
export function fallbackQuestion(name: MustHave, slots: PlannerSlots, ctx: FallbackContext): { reply: string; ui?: PlannerUi } {
  const opts = (question: string, options: PlannerOption[], extra: { multi?: boolean; allowOther?: boolean; about?: ChipAbout } = {}): PlannerUi => ({ kind: "options", question, options, ...extra });
  const topic = slots.topic ?? "this";
  switch (name) {
    case "topic":
      return { reply: slots.mode === "practice" ? "What would you like to practise?" : "What would you like to learn today?" };
    case "level":
      return {
        reply: `Who is this ${slots.mode === "practice" ? "test" : "lesson"} for? Tell me your level or exam, so I pitch it right.`,
        ui: opts("Your level", [
          { label: "Primary school", value: "Primary school" },
          { label: "Secondary school", value: "Secondary school" },
          { label: "GCSE / IGCSE / O Level", value: "GCSE / IGCSE / O Level" },
          { label: "A Level / IB", value: "A Level / IB" },
          { label: "University", value: "Undergraduate" },
        ], { allowOther: true, about: "level" }),
      };
    case "goal":
      return {
        reply: `What is ${topic === "this" ? "this" : `${topic}`} for?`,
        ui: opts("Your goal", [
          { label: "To understand it", value: "understand" },
          { label: "An exam", value: "exam" },
          { label: "Homework", value: "homework" },
          { label: "Revision", value: "revise" },
          { label: "Just curious", value: "curious" },
        ], { allowOther: true, about: "goal" }),
      };
    case "known": {
      const parts = (ctx.parts ?? []).slice(0, 6);
      if (parts.length >= 2) {
        return {
          reply: "Which of these have you met before? Tap any you already know.",
          ui: opts("What you know", [...parts.map((p) => ({ label: p.label, ...(p.about ? { description: p.about } : {}) })), { label: "None of these, it's all new to me", value: "all-new" }], { multi: true, allowOther: true, about: "known" }),
        };
      }
      return {
        reply: `Have you met ${topic} before, or is it all new?`,
        ui: opts("What you know", [
          { label: "It's all new to me", value: "all-new" },
          { label: "I've met some of it", value: "some" },
          { label: "I know it, I need a refresher", value: "refresher" },
        ], { allowOther: true }),
      };
    }
    case "teacher": {
      const avail = TEACHERS.filter((t) => (ctx.teachers ?? TEACHER_KEYS).includes(t.key));
      const remembered = rememberedTeacherKey(ctx.rememberedTeacher, ctx.teachers);
      const ordered = remembered ? [...avail.filter((t) => t.key === remembered), ...avail.filter((t) => t.key !== remembered)] : avail;
      return {
        reply: "Who would you like to learn with?",
        ui: opts("Teacher", ordered.map((t) => ({ label: t.name, description: `${plannerTrait(t)}${t.key === remembered ? " (last time)" : ""}`, value: t.key })), { about: "teacher" }),
      };
    }
    case "practice":
      return {
        reply: "How many quick questions would you like during the lesson?",
        ui: opts("Practice", [
          { label: "None", description: "Just teach me", value: "none" },
          { label: "A few", description: "Brief checks after key ideas", value: "some" },
          { label: "Lots", description: "A quick question after most boards", value: "lots" },
        ], { about: "practice" }),
      };
    case "source": {
      const files = ctx.attachments.filter((a) => a.purpose !== "answers");
      if (slots.mode === "practice") {
        const f = files.find((a) => a.id !== slots.exampleAttachmentId && a.id !== slots.source?.attachmentId) ?? files[0];
        return {
          reply: `How should I use ${f?.name ?? "your file"}?`,
          ui: opts("Your file", [
            { label: "Copy the style of its questions", value: "example-questions" },
            { label: "Test me on what it teaches", value: "teach-from" },
          ]),
        };
      }
      return { reply: "Which file should I teach from?", ui: opts("Your file", files.map((a) => ({ label: a.name, ...(a.title ? { description: a.title } : {}), value: a.id }))) };
    }
    case "fidelity":
      return {
        reply: "Should I stick strictly to your pages, or use them as a reference and explain beyond them?",
        ui: opts("How to use it", [
          { label: "Strictly from the pages", description: "Only what the pages say", value: "strict" },
          { label: "As a reference", description: "Your pages, explained more fully", value: "reference" },
        ]),
      };
    case "scope":
      return {
        reply: "Should I cover the whole thing, or one question or part of it?",
        ui: opts("How much", [
          { label: "The whole thing", value: "whole" },
          { label: "One question or part", description: "Type which one", value: "question" },
        ], { allowOther: true }),
      };
    case "count":
      return {
        reply: "How many questions would you like?",
        ui: opts("Questions", [5, 8, 10, 15].map((n) => ({ label: String(n), value: String(n) })), { allowOther: true, about: "count" }),
      };
    case "difficulty":
      return {
        reply: "How hard should they be?",
        ui: opts("Difficulty", [
          { label: "Mostly easy", value: "easy" },
          { label: "Balanced", value: "balanced" },
          { label: "Exam-hard", value: "hard" },
        ], { about: "difficulty" }),
      };
  }
}

/* ── handoffs: the finished plan in the shapes the existing builders read ─────────────────────────────────── */

const PRACTICE_LABEL = { none: "None", some: "A few", lots: "Lots" } as const;
const DEPTH_LABEL = { overview: "A quick overview", balanced: "Balanced", deep: "A deep explanation" } as const;
const STYLE_LABEL = { practical: "Practical examples", conceptual: "Concepts and reasons", visual: "Visual demonstrations", mixed: "A mix" } as const;

/** The teaching answers as lib/teachingQuestions.ts TeachingChoice[] (values set by code, read by teachingSettings). */
export function toTeachingChoices(slots: PlannerSlots): TeachingChoice[] {
  const out: TeachingChoice[] = [];
  if (slots.practice) out.push({ kind: "practice", question: "How many quick questions would you like during the lesson?", answer: PRACTICE_LABEL[slots.practice], values: [slots.practice] });
  if (slots.depth) out.push({ kind: "depth", question: "How deep should the lesson go?", answer: DEPTH_LABEL[slots.depth], values: [slots.depth] });
  if (slots.focus?.length) out.push({ kind: "focus", question: "Which parts should get more time?", answer: slots.focus.join(", "), values: slots.focus.slice(0, 5) });
  if (slots.style) out.push({ kind: "style", question: "How should the ideas be shown?", answer: STYLE_LABEL[slots.style], values: [slots.style] });
  if (slots.code) out.push({ kind: "code", question: "Should the lesson include code, and in which language?", answer: slots.code === "none" ? "No code" : slots.code, values: [slots.code] });
  if (slots.notes?.length) out.push({ kind: "other", question: "Anything else for this lesson?", answer: slots.notes.join("; ").slice(0, 300), values: [] });
  return out;
}

/** The brief LearnPage keeps in briefRef (lib/webSources.ts LessonBrief): goal, curriculum, level, scope. */
export function toBrief(slots: PlannerSlots): LessonBrief {
  const scope = slots.source?.scope;
  const question = scope?.kind === "question" ? scope.text : "";
  const goal: LessonBrief["goal"] = question ? "question" : slots.goal === "exam" || slots.goal === "revise" ? "exam" : slots.goal ? "understand" : undefined;
  const curriculum = slots.exam ?? slots.level;
  const scopeText = question || (scope?.kind === "pages" ? `pages ${scope.pages.join(", ")}` : slots.focus?.length ? `the whole topic, stressing ${slots.focus.join(", ")}` : "the whole topic");
  return {
    ...(goal ? { goal } : {}),
    ...(curriculum ? { curriculum } : {}),
    ...(slots.level ? { level: slots.level } : {}),
    scope: scopeText,
  };
}

/**
 * The brief with the plan's focus still in it. LearnPage lays the card's intent brief over toBrief, and the intent's
 * own scope ("the whole topic") replaced toBrief's "stressing …": a focus — a part whose quick check was missed
 * (lib/planner/card.ts) or one the student named — never reached a typed lesson's outline (2026-12-06). A question,
 * chosen pages or a strict file keep their brief exactly.
 */
export function withFocusInBrief(brief: LessonBrief, slots: PlannerSlots): LessonBrief {
  const scope = slots.source?.scope;
  if (!slots.focus?.length || slots.source?.fidelity === "strict" || scope?.kind === "question" || scope?.kind === "pages" || brief.goal === "question") return brief;
  const current = (brief.scope ?? "").trim();
  const missing = slots.focus.filter((f) => !current.toLowerCase().includes(f.toLowerCase()));
  if (!missing.length) return brief;
  const base = current.replace(/[.\s]+$/, "") || "the whole topic";
  return { ...brief, scope: /\bstressing\b/i.test(base) ? `${base}, ${missing.join(", ")}` : `${base}, stressing ${missing.join(", ")}` };
}

/**
 * The teaching choices with the plan's focus in their "focus" answer ("Give more time to: …", lib/teachingQuestions.ts
 * teachingLine; the lecture gives those parts a new part's boards). The card's own choices (cardTeachingChoices) never
 * carried `focus`, so a missed check's part was lost on a typed lesson (2026-12-06). Strict: unchanged.
 */
export function withFocusChoice(choices: TeachingChoice[], slots: PlannerSlots): TeachingChoice[] {
  if (!slots.focus?.length || slots.source?.fidelity === "strict") return choices;
  const at = choices.findIndex((c) => c.kind === "focus");
  if (at < 0) return [...choices, { kind: "focus", question: "Which parts should get more time?", answer: slots.focus.join(", "), values: slots.focus.slice(0, 5) }];
  const had = choices[at];
  const values = [...(had.values.length ? had.values : had.answer.split(/,\s*/).filter(Boolean))];
  const before = values.length;
  for (const f of slots.focus) if (!values.some((v) => sameLabel(v, f))) values.push(f);
  if (values.length === before) return choices;
  const merged: TeachingChoice = { ...had, answer: values.join(", "), values: values.slice(0, 5) };
  return choices.map((c, i) => (i === at ? merged : c));
}

/** The parts and what the student knows of each, as lib/intake.ts profileFromIntake reads them. */
export function toLearnerParts(slots: PlannerSlots): PartReading[] {
  const parts = slots.known?.parts ?? [];
  if (slots.known?.allNew) return parts.map((p) => ({ label: p.label, status: "new" as const }));
  return parts.map((p) => ({ label: p.label, status: p.status }));
}

/**
 * The practice test's plan (lib/practice/types.ts ExamPlan). A source: material to test on (its text, plus the
 * example questions as `examples`), or the example questions alone ("Write questions in the style of…"). `fullText`
 * (attachment id → the parse's full text, from GET /api/planner/attach/[id]) replaces an excerpt when given.
 */
export function toExamPlan(slots: PlannerSlots, attachments: Attachment[], fullText: Record<string, string> = {}): ExamPlan {
  const count = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, slots.count ?? DEFAULT_QUESTIONS));
  const level = slots.level ?? slots.exam ?? "General";
  const material = slots.source ? attachments.find((a) => a.id === slots.source!.attachmentId) : undefined;
  const example = slots.exampleAttachmentId ? attachments.find((a) => a.id === slots.exampleAttachmentId) : undefined;
  const bodyOf = (a: Attachment) => (fullText[a.id] ?? a.excerpt ?? "").trim();
  let source: PracticeSource | undefined;
  if (material && bodyOf(material)) {
    const scope = slots.source?.scope;
    const where = scope?.kind === "question" ? `Only on this part of it: ${scope.text}\n` : scope?.kind === "pages" ? `Only on pages ${scope.pages.join(", ")} of it.\n` : "";
    source = {
      kind: "document",
      title: material.title || slots.topic || material.name,
      text: `${where}${bodyOf(material)}`.slice(0, SOURCE_TEXT_MAX),
      ...(example && bodyOf(example) ? { examples: [bodyOf(example).slice(0, 2000)] } : {}),
    };
  } else if (example && bodyOf(example)) {
    source = { kind: "lecture", title: slots.topic || example.title || example.name, text: `Write questions in the style of these examples:\n${bodyOf(example)}`.slice(0, SOURCE_TEXT_MAX) };
  }
  return {
    topic: slots.topic || material?.title || "General revision",
    level,
    ...(slots.exam ? { board: slots.exam } : {}),
    subtopics: slots.focus ?? [],
    count,
    mix: mixFor(count, slots.difficulty ?? "balanced"),
    styles: slots.styles?.length ? [...slots.styles] : [...QUESTION_STYLES],
    minutes: slots.minutes ?? null,
    ...(source ? { source } : {}),
  };
}

/** How much of the file to teach and how tightly (lib/sourceScope.ts): a question or pages are a "section". */
export function toSourceScope(slots: PlannerSlots): SourceScope {
  const scope = slots.source?.scope;
  const breadth: SourceScope["breadth"] = !scope || scope.kind === "whole" ? { kind: "whole" } : scope.kind === "question" ? { kind: "section", focus: scope.text } : { kind: "section", focus: `pages ${scope.pages.join(", ")}` };
  return { breadth, fidelity: slots.source?.fidelity === "strict" ? "strict" : "reference", documentLabels: [] };
}
