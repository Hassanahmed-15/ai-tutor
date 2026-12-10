/**
 * ONE TURN OF THE CHAT PLANNER (docs/chat-planner.md). The model reads the chat and calls tools; CODE keeps the plan
 * (lib/planner/worksheet.ts), says what is missing, and refuses `ready` until the owner's must-haves are settled.
 *
 * The model is injected (`deps.complete`), so the tests script its tool calls and no paid call is made; the real one
 * is lib/planner/server.ts (luna through createOpenAI, spend logged). Pure apart from what `deps` does: no
 * "server-only", relative imports only.
 *
 * A turn: validate the request → fill silently what is already known (the first message as the request, the
 * profile's level, the remembered teacher, an attachment's evident role) → "Start now" ends here with defaults and no
 * model call → read a practice example once → at most 4 model rounds. ask_student, offer_upload and ready end the
 * turn; set_plan and topic_parts are answered by code and the model goes on. Out of rounds (or out of time, or the
 * model failed), code asks for the first missing must-have itself, so the chat never stalls.
 */
import { TEACHERS } from "../teachers";
import { buildTeachingPolicy, policyForQuestions, policyForVoice } from "../teachingPolicy";
import type { StudentCard } from "../studentCard";
import type { IntakePart } from "../intake";
import type { TeachingQuestion } from "../teachingQuestions";
import type { PlanOptions } from "../practice/types";
import { answerCard, answersOpenItem, cardUi, cleanCard, cleanPartChecks, goalFromBrief, lessonCard, practiceCard, slotItem, withKnownFromChat, withNewParts, withoutStrictCheckFocus, withTeaching, type LessonCardSources } from "./card";
import { curriculumInText } from "../lessonIntent";
import { DIGEST_MAX } from "./attachments";
import {
  EXCERPT_MAX,
  TEACHER_KEYS,
  cleanSlots,
  defaultsFor,
  emptySlots,
  fallbackQuestion,
  missingMustHaves,
  planSummary,
  profileLevel,
  rememberedTeacherKey,
  teachingAttachments,
  guardInferred,
  levelFromFiles,
  knownFromChips,
  plannerTrait,
  reconcileLevel,
  withoutPlacedParts,
} from "./worksheet";
import { REPHRASE_MS, polishedSummary, type RephraseFn } from "./summaryWording";
import { CHIP_ABOUTS, type CardItem, type Attachment, type ChipAbout, type MustHave, type PlannerMode, type PlannerOption, type PlannerSlots, type PlannerTurnRequest, type PlannerTurnResponse, type PlannerUi, type TeacherKey } from "./types";

/* ── the model seam ─────────────────────────────────────────────────────────────────────────────────────── */

export type ToolCall = { id: string; name: string; arguments: string };
export type AgentMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type CompleteResult = { content: string | null; toolCalls: ToolCall[]; costUsd: number };
/** One model call: the messages so far and the tools; returns its text and/or tool calls. */
export type Complete = (messages: AgentMessage[], tools: ToolSpec[]) => Promise<CompleteResult>;

export type TopicPartsFn = (topic: string, ctx: { request?: string; slots: PlannerSlots; attachment?: Attachment }) => Promise<{ parts: IntakePart[]; costUsd: number }>;
/** Reads a practice example once: what kind of questions they are, then the questions. */
export type ReadExampleFn = (attachment: Attachment) => Promise<{ excerpt: string; costUsd: number }>;

/** The old card's question writers (lib/planner/cardSources.ts). Absent (tests, old servers): the agent asks alone. */
export type CardSources = {
  lesson(input: { request: string; topic: string; slots: PlannerSlots; attachment?: Attachment; typed: boolean }): Promise<{ sources: LessonCardSources; costUsd: number }>;
  reparts(input: { topic: string; request: string; slots: PlannerSlots }): Promise<{ parts: IntakePart[]; costUsd: number }>;
  teaching(input: { topic: string; request: string; document: boolean }): Promise<{ questions: TeachingQuestion[]; costUsd: number }>;
  intent(input: { topic: string; request: string; exchanges: Array<{ question: string; answer: string }> }): Promise<{ brief: Record<string, unknown> | null; costUsd: number }>;
  practice(input: { topic: string; level?: string }): Promise<{ options: PlanOptions; costUsd: number }>;
};
/**
 * `rephrase` (lib/planner/summaryWording.ts): one small call that rewords the student's own phrases in the ready
 * card's line. Absent (tests, old servers), or failed: the line keeps the student's words.
 */
export type AgentDeps = { complete: Complete; topicParts?: TopicPartsFn; readExample?: ReadExampleFn; cardSources?: CardSources; rephrase?: RephraseFn; now?: () => number };
export type TurnContext = {
  learnerCard?: StudentCard | null;
  rememberedTeacher?: string | null;
  /** Teachers this server offers (lib/voices.ts voiceCatalog keys); all three when not given. */
  teachers?: TeacherKey[];
  /** Epoch ms: no new model round starts within ROUND_MS of it. */
  deadline?: number;
  /**
   * TEACHER MODE ONLY (app/api/teach/planner/turn): the person planning is a teacher making a lesson for their class,
   * so the chat talks to a teacher (TEACHER_PLANNER_PERSONA). Absent everywhere in the student app: its prompt is
   * exactly as before.
   */
  audience?: "teacher";
  /** The teacher's own setup (Teacher mode): how students call them and what they teach. */
  teacherProfile?: { displayName: string; subject?: string } | null;
};

export const MAX_TOOL_ROUNDS = 4;
/** After this many questions from Aria the plan is finished with defaults: a chat never runs on and on. */
export const MAX_ASK_TURNS = 8;
/** A model round needs about this long; none starts closer than this to the deadline. */
export const ROUND_MS = 7_000;
/** A practice example's excerpt starts with this once it has been read (it is read only once). */
export const EXAMPLE_MARK = "QUESTION STYLE:";

/* ── the request, made safe ─────────────────────────────────────────────────────────────────────────────── */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const longText = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max) : "");

export function sanitizeAttachment(v: unknown): Attachment | null {
  if (!isRec(v)) return null;
  const id = text(v.id, 80);
  const kind = (["pdf", "pptx", "photos", "notes"] as const).find((k) => k === v.kind);
  if (!id || !kind) return null;
  const purpose = (["teach-from", "example-questions", "answers"] as const).find((p) => p === v.purpose);
  const pageCount = Math.round(Number(v.pageCount));
  const sections = Array.isArray(v.sections) ? v.sections.map((s) => text(s, 120)).filter(Boolean).slice(0, 24) : [];
  return {
    id,
    kind,
    name: text(v.name, 120) || "Your file",
    ...(text(v.documentId, 80) ? { documentId: text(v.documentId, 80) } : {}),
    ...(Number.isFinite(pageCount) && pageCount > 0 ? { pageCount } : {}),
    ...(text(v.title, 200) ? { title: text(v.title, 200) } : {}),
    ...(sections.length ? { sections } : {}),
    ...(longText(v.digest, DIGEST_MAX) ? { digest: longText(v.digest, DIGEST_MAX) } : {}),
    ...(longText(v.excerpt, EXCERPT_MAX) ? { excerpt: longText(v.excerpt, EXCERPT_MAX) } : {}),
    ...(purpose ? { purpose } : {}),
  };
}

export function sanitizeTurnRequest(raw: unknown): PlannerTurnRequest {
  const r: Rec = isRec(raw) ? raw : {};
  const attachments = (Array.isArray(r.attachments) ? r.attachments : []).map(sanitizeAttachment).filter((a): a is Attachment => Boolean(a)).slice(0, 8);
  const mode: PlannerMode = isRec(r.slots) && r.slots.mode === "practice" ? "practice" : "lesson";
  const slots = cleanSlots(r.slots, emptySlots(mode), attachments);
  // The old card's queue (lib/planner/card.ts) round-trips through the browser; the model can never set it.
  const card = isRec(r.slots) ? cleanCard((r.slots as Rec).card) : undefined;
  if (card) slots.card = card;
  const partChecks = isRec(r.slots) ? cleanPartChecks((r.slots as Rec).partChecks) : [];
  if (partChecks.length) slots.partChecks = partChecks;
  const history = (Array.isArray(r.history) ? r.history : [])
    .filter(isRec)
    .map((h) => ({ role: h.role === "aria" ? ("aria" as const) : ("student" as const), text: longText(h.text, 1200) }))
    .filter((h) => h.text)
    .slice(-24);
  const m: Rec = isRec(r.message) ? r.message : {};
  const choice = Array.isArray(m.choice) ? m.choice.map((c) => text(c, 160)).filter(Boolean).slice(0, 10) : [];
  return {
    slots,
    attachments,
    history,
    message: {
      text: longText(m.text, 2000),
      ...(choice.length ? { choice } : {}),
      ...(text(m.attachmentId, 80) ? { attachmentId: text(m.attachmentId, 80) } : {}),
      ...(m.startNow === true ? { startNow: true } : {}),
      ...((CHIP_ABOUTS as string[]).includes(String(m.about)) ? { about: m.about as ChipAbout } : {}),
      ...(Array.isArray(m.offered) ? { offered: m.offered.map((o) => text(o, 160)).filter(Boolean).slice(0, 10) } : {}),
    },
    ...(r.learner !== undefined ? { learner: r.learner } : {}),
    ...(text(r.rememberedTeacher, 24) ? { rememberedTeacher: text(r.rememberedTeacher, 24).toLowerCase() } : {}),
  };
}

/* ── what code fills without asking ─────────────────────────────────────────────────────────────────────── */

/**
 * Anything already given is filled silently and only confirmed in the plan strip: the first message is the request;
 * a lesson takes the remembered teacher (or the only one there is); a file whose role is plain (the only teaching
 * file of a lesson; a practice test's example questions) is linked to the plan. The PROFILE'S LEVEL is not filled
 * here: the student's own words win ("for my IGCSE exam" with an Undergraduate profile is IGCSE — QA 2026-11-29), so
 * the model reads them first and the profile only fills a level still open when the turn ends (withProfileLevel).
 */
export function prefill(slots: PlannerSlots, attachments: Attachment[], message: PlannerTurnRequest["message"], ctx: TurnContext): PlannerSlots {
  const out: PlannerSlots = { ...slots };
  if (!out.request && message.text) out.request = message.text.slice(0, 500);
  if (out.mode === "lesson") {
    if (!out.teacher) {
      const teachers = ctx.teachers ?? TEACHER_KEYS;
      const only = teachers.length === 1 ? teachers[0] : null;
      const remembered = rememberedTeacherKey(ctx.rememberedTeacher, teachers);
      if (only ?? remembered) out.teacher = (only ?? remembered)!;
    }
    const teach = teachingAttachments(out, attachments);
    if (!out.source && teach.length === 1) out.source = { attachmentId: teach[0].id };
  } else {
    // A practice file's role from their words (QA 2026-11-29: files were saved as "reference", a lesson setting):
    // "like this", "similar", "in this style" = example questions; "test me on these notes" = material to test on.
    const words = `${out.request ?? ""} ${message.text}`;
    const likeThis = /\b(?:like (?:this|these|that|those|it|them)|similar(?: to)?|same (?:kind|style|type|sort)|in (?:this|the same) style|such as (?:this|these))\b/i.test(words);
    const example = attachments.find((a) => a.purpose === "example-questions" && a.id !== out.source?.attachmentId);
    if (!out.exampleAttachmentId && example) out.exampleAttachmentId = example.id;
    const loose = attachments.filter((a) => (a.purpose ?? "teach-from") === "teach-from" && a.id !== out.exampleAttachmentId && a.id !== out.source?.attachmentId);
    if (loose.length === 1 && !out.exampleAttachmentId && !out.source) {
      if (likeThis) out.exampleAttachmentId = loose[0].id;
      else out.source = { attachmentId: loose[0].id, scope: { kind: "whole" } };
    }
    if (out.source?.fidelity) out.source = { ...out.source, fidelity: undefined };
    if (out.source && out.source.fidelity === undefined) delete (out.source as { fidelity?: unknown }).fidelity;
  }
  return out;
}

/** The profile's level for a plan that still has none (the student never named one). */
export function withProfileLevel(slots: PlannerSlots, ctx: TurnContext, attachments: Attachment[] = []): PlannerSlots {
  if (slots.level || slots.exam) return slots;
  const level = levelFromFiles(attachments, curriculumInText) ?? profileLevel(ctx.learnerCard);
  return level ? { ...slots, level } : slots;
}

/* ── the prompt ─────────────────────────────────────────────────────────────────────────────────────────── */

const MISSING_WORDS: Record<MustHave, string> = {
  topic: "topic: what exactly they want to learn (the subject's proper name)",
  level: "level: their level or exam/syllabus",
  goal: "goal: why they want it (understand, exam, homework, revise, curious)",
  known: "known: what they already know of the topic's parts (call topic_parts, then ask with the parts as chips)",
  teacher: "teacher: who they want to learn with",
  practice: "practice: how many quick questions during the lesson (none, some, lots)",
  source: "source: which attached file the plan is built from, and (practice) whether it is example questions to copy or material to test on",
  fidelity: "fidelity: strictly from the pages, or the pages as a reference explained more fully",
  scope: "scope: the whole file, or one question/part/pages of it",
  count: "count: how many questions (3 to 15)",
  difficulty: "difficulty: easy, balanced or hard",
};

export const PLANNER_PERSONA = `You are Aria, a warm and genuinely insightful teacher. Before a lesson or practice test is built, you have a short chat with the student to plan it. You think about THIS student and THIS topic, the way a great tutor does in the first minutes with someone new: what do they already understand, why do they want it, what would make it click for them.

HOW YOU TALK
- 1 to 3 short sentences per reply, in plain English. Mirror the student's register: casual if they are casual, simple everyday words for a young student, precise terms for an advanced one. Always reply in English.
- Ask ONE question at a time, and make it a thoughtful one that would change how this lesson is taught. A good question shows you have thought about the topic (where students usually get stuck, which part their goal needs most). Never a generic form question.
- Never ask what the request, an attached file, the student's profile or an earlier answer already says. Infer it and set it silently; the student sees it in the plan strip and can change it.
- Never mention plans, slots, tools, JSON or "must-haves" to the student. Never invent what an attached file contains: use its title, sections, section-by-section lines and excerpt only.
- If the student asks you something ("what does reference mean?"), answer it in a sentence, then carry on planning.

HOW YOU WORK (tools)
- Every turn, FIRST call set_plan with everything new the student's last message tells you (a tapped chip's value, a typed answer, a change like "Change teacher: Kai"). A named exam, board or school year sets level/exam; "for my exam", "test", "revision" or a named exam sets the goal; a number of questions sets count. Use the subject's proper name for topic.
- A deadline or time frame they mention ("exam next week") goes into notes, in their words. A level or exam named in an attached file counts as theirs. Never set topic to words that are not a real subject.
- A BROAD OR VAGUE REQUEST COMES FIRST ("something about the heart", "teach me physics"): when it could be several quite different lessons, your first question asks WHICH ONE, with 3 to 5 concrete directions as chips (about: "other"), before anything about what they know. Set topic only once it names one lesson. When they change the topic, code forgets what they knew of the old one: ask about the new topic's parts.
- Then do exactly ONE of: ask_student (a question, usually with 2 to 6 short chips), offer_upload (when a file or photo would genuinely help, or they said they have one), or ready (when nothing is missing). Code refuses ready while something is missing and tells you what.
- Work toward what is STILL MISSING, most important first. You may add one optional question (depth, focus, style, code language for a code topic) only when it would really change this lesson. Most chats take 2 to 5 questions.
- WHAT THEY KNOW: when their own words already say it ("I know the word equation", "base cases confuse me"), set_plan known with those parts AT ONCE (known / shaky), and never offer those parts as chips or ask about them again. To ask about the rest: call topic_parts first, then ask_student with about: "known", multi: true, the parts as the chips (label as given, its "about" as the description) and a last chip "None of these, it's all new to me". Code saves what they tap on an about: "known" question itself (tapped = known, the rest new): do not set known from tapped chips; only add parts they describe in their own words.
- Every ask_student says what it settles in "about": "known", "teacher", "practice", "goal", "difficulty", "count", "level", or "other".
- The word "strict" belongs to an attached file (stick strictly to its pages). Never call a teacher or a typed-topic lesson "strict": Kai is "focused" or "no-nonsense".
- Chips: at most 6 words each; give each a "value" that is the plan value it sets (a teacher's key, "none"/"some"/"lots", "strict"/"reference", "whole", a number). allowOther: true unless it is a pure pick like the teacher.
- ready(summary): one warm sentence saying what you will now make for them.`;

const MODE_RULES: Record<PlannerMode, string> = {
  lesson: `THIS IS A LESSON. Settle: topic, level/exam, goal, what they already know (part by part), the teacher, and how many quick questions (practice). When a file teaches the lesson: whether to stick strictly to its pages or use them as a reference, and whether to teach the whole of it or one question/part (name its real sections to make the choice concrete).`,
  practice: `THIS IS A PRACTICE TEST (exam-style questions Aria writes and marks). Settle: topic, level/exam, goal (usually plain from their words; set it, do not ask unless unclear), how many questions (count, 3 to 15) and difficulty (easy/balanced/hard). Optional: styles (mcq, short, worked) and a time limit in minutes (null = untimed); focus = subtopics to test (a weak spot they name). Do NOT ask what they already know or which teacher: a test needs neither. An attached file is either example questions to copy the style of (set exampleAttachmentId) or material to test them on (set source with its scope); decide from their words and ask only when unclear.`,
};

/**
 * The files as the agent reads them, 6,000 characters in all: each file's digest first (every section, a line each:
 * lib/planner/attachments.ts digestOf), then its opening word for word. Without a digest (a short file) the excerpt
 * alone, up to 2,500 characters, as before.
 */
export function attachmentLines(attachments: Attachment[], slots: PlannerSlots): string {
  if (!attachments.length) return "ATTACHED FILES: none.";
  let room = 6000;
  const lines = attachments.map((a) => {
    const role = a.id === slots.exampleAttachmentId ? "example questions" : a.id === slots.source?.attachmentId ? "the source" : a.purpose ?? "role not said";
    const digest = (a.digest ?? "").slice(0, Math.max(0, Math.min(DIGEST_MAX, room)));
    room -= digest.length;
    const excerpt = (a.excerpt ?? "").slice(0, Math.max(0, Math.min(digest ? 1500 : 2500, room)));
    room -= excerpt.length;
    return [
      `- id "${a.id}" · ${a.kind} "${a.name}"${a.pageCount ? ` · ${a.pageCount} page${a.pageCount === 1 ? "" : "s"}` : ""} · ${role}`,
      a.title ? `  title: ${a.title}` : "",
      a.sections?.length ? `  sections: ${a.sections.join(" | ")}` : "",
      digest ? `  section by section (the whole file):\n    ${digest.replace(/\n/g, "\n    ")}` : "",
      excerpt ? `  ${digest ? "opening, word for word" : "excerpt"}: ${excerpt.replace(/\n/g, "\n    ")}` : "",
    ].filter(Boolean).join("\n");
  });
  return `ATTACHED FILES:\n${lines.join("\n")}`;
}

function learnerLines(card: StudentCard | null | undefined): string {
  if (!card) return "THE STUDENT'S PROFILE: none (not signed in, or no profile). Infer their level from how they write and what they say.";
  const policy = buildTeachingPolicy(card);
  return `THE STUDENT'S PROFILE (already known: never ask it):\n${policyForVoice(policy)}${policyForQuestions(policy)}\nLEVEL: a level, class or exam the student names in their own words ALWAYS wins over the profile — set_plan it. Only when they name none, use the profile's level (set_plan it; do not ask).`;
}

function teacherLines(ctx: TurnContext): string {
  const avail = TEACHERS.filter((t) => (ctx.teachers ?? TEACHER_KEYS).includes(t.key));
  const remembered = rememberedTeacherKey(ctx.rememberedTeacher, ctx.teachers);
  return `TEACHERS (value = key): ${avail.map((t) => `${t.name} (${t.key}): ${plannerTrait(t)}`).join("; ")}.${remembered ? ` Last time they chose ${TEACHERS.find((t) => t.key === remembered)?.name} (already set).` : ""}`;
}

/* ── TEACHER MODE (owner 2026-12-10: "the teachers' chatbot must know a teacher is making it, for their class, and
 * ask a teacher's questions — without changing the student code"). Used only when ctx.audience === "teacher". ── */

export const TEACHER_PLANNER_PERSONA = `You are Aria, a lesson-planning colleague for a TEACHER. The person you are talking to is a teacher making a lesson that Aria will teach to THEIR CLASS (Aria explains it on lesson boards in the teacher's chosen voice; the teacher shares it with students by link or class). You are not teaching this person: you are planning their lesson with them, the way an experienced head of department helps a colleague prepare.

HOW YOU TALK
- 1 to 3 short sentences per reply, plain professional English, colleague to colleague. Always reply in English.
- Ask ONE question at a time, the kind a teacher would expect from a planning colleague: who the class is (year/grade, exam board or syllabus), what this lesson must achieve (the learning objective), what the class has ALREADY been taught of this topic, what students usually get wrong here, and how many check-for-understanding questions to put in the lesson.
- Talk about "your class", "your students", "this lesson" — NEVER ask the teacher what THEY know or find familiar, what they personally want to learn, or why they want it. Never ask which voice or teacher: the teacher chose their lesson voice already.
- Never ask what the request, an attached file, the teacher's profile or an earlier answer already says. Infer it and set it silently; the teacher sees it in the plan strip and can change it.
- Never mention plans, slots, tools, JSON or "must-haves". Never invent what an attached file contains: use its title, sections, section-by-section lines and excerpt only.
- If the teacher asks something, answer it in a sentence, then carry on planning.

HOW YOU WORK (tools) — the plan's fields mean these things for a teacher:
- topic: the lesson's subject, by its proper name. level / exam: the CLASS's year, grade or syllabus (a named exam board sets exam). goal: the lesson's purpose for the class — "understand" (first teaching), "exam" (exam preparation), "revise" (revision), "homework" (homework support) — set from their words, ask only when unclear.
- known: what the CLASS has already been taught of the topic. Call topic_parts, then ask_student with about: "known", multi: true, the parts as chips, phrased "Which of these has your class already covered?", with a last chip "None of these — all new to the class" (exactly these words: code reads them as "nothing covered yet"). (Code saves what they tap.)
- practice: how many check-for-understanding questions Aria asks the class during the lesson (none, some, lots). teacher: already set — never ask it.
- An attached file is the teacher's own material: settle whether Aria teaches strictly from their pages or uses them as a reference explained more fully, and whether to teach the whole file or one part (name its real sections).
- Every turn, FIRST call set_plan with everything new in the last message. Then exactly ONE of: ask_student (one question, 2 to 6 short chips, allowOther true), offer_upload (when their worksheet, slides or notes would help), or ready (when nothing is missing). Most chats take 2 to 4 questions; a teacher's time is short.
- Every ask_student says what it settles in "about": "known", "practice", "goal", "level", or "other".
- ready(summary): one sentence saying what lesson you will now make for their class.`;

const TEACHER_LESSON_RULES = `THIS IS A LESSON FOR A TEACHER'S CLASS. Settle: topic, the class's level/exam, the lesson's goal, what the class already knows (part by part), and how many check questions (practice). When a file teaches the lesson: strictly from its pages or as a reference, and the whole of it or one part.`;

const TEACHER_MISSING_WORDS: Record<MustHave, string> = {
  topic: "topic: the lesson's subject (its proper name)",
  level: "level: the class's year, grade or exam/syllabus",
  goal: "goal: the lesson's purpose for the class (first teaching, exam preparation, revision, homework)",
  known: "known: what the class has already been taught of the topic's parts (call topic_parts, then ask with the parts as chips)",
  teacher: "teacher: already set from the teacher's chosen voice",
  practice: "practice: how many check-for-understanding questions during the lesson (none, some, lots)",
  source: "source: which attached file the lesson is built from",
  fidelity: "fidelity: strictly from the teacher's pages, or the pages as a reference explained more fully",
  scope: "scope: the whole file, or one part/pages of it",
  count: "count: how many questions (3 to 15)",
  difficulty: "difficulty: easy, balanced or hard",
};

/** What is still missing, in the words the chat is told (a teacher's, in Teacher mode). */
export const missingWordsFor = (ctx: TurnContext) => (ctx.audience === "teacher" ? TEACHER_MISSING_WORDS : MISSING_WORDS);

function teacherProfileLines(ctx: TurnContext): string {
  const p = ctx.teacherProfile;
  return p ? `THE TEACHER (already known: never ask it): students call them ${JSON.stringify(p.displayName)}${p.subject ? `; they teach ${p.subject}` : ""}. A class, year or exam they name in this chat always wins.` : "THE TEACHER: no profile details.";
}

/** The whole system prompt for one turn: the persona, the mode's rules, and the plan as code holds it. */
export function plannerSystemPrompt(slots: PlannerSlots, attachments: Attachment[], missing: MustHave[], ctx: TurnContext): string {
  const { request, ...plan } = slots;
  if (ctx.audience === "teacher") {
    return [
      TEACHER_PLANNER_PERSONA,
      slots.mode === "lesson" ? TEACHER_LESSON_RULES : MODE_RULES[slots.mode],
      `THE TEACHER'S FIRST MESSAGE: ${request ? JSON.stringify(request) : "(none yet)"}`,
      `THE PLAN SO FAR (kept by code): ${JSON.stringify(plan)}`,
      missing.length ? `STILL MISSING:\n${missing.map((m) => `- ${TEACHER_MISSING_WORDS[m]}`).join("\n")}` : "STILL MISSING: nothing. Call ready unless one optional question would really change this lesson for the class.",
      attachmentLines(attachments, slots),
      teacherProfileLines(ctx),
    ].filter(Boolean).join("\n\n");
  }
  return [
    PLANNER_PERSONA,
    MODE_RULES[slots.mode],
    `THE STUDENT'S FIRST MESSAGE: ${request ? JSON.stringify(request) : "(none yet)"}`,
    `THE PLAN SO FAR (kept by code): ${JSON.stringify(plan)}`,
    missing.length ? `STILL MISSING:\n${missing.map((m) => `- ${MISSING_WORDS[m]}`).join("\n")}` : "STILL MISSING: nothing. Call ready unless one optional question would really change this lesson.",
    attachmentLines(attachments, slots),
    learnerLines(ctx.learnerCard),
    slots.mode === "lesson" ? teacherLines(ctx) : "",
  ].filter(Boolean).join("\n\n");
}

/* ── the tools ──────────────────────────────────────────────────────────────────────────────────────────── */

const optionSchema = { type: "object", properties: { label: { type: "string" }, description: { type: "string" }, value: { type: "string" } }, required: ["label"] };

export const PLANNER_TOOLS: ToolSpec[] = [
  {
    name: "set_plan",
    description: "Set or change plan values you learned from the student. Only the fields you pass change; null clears one. Returns what is still missing.",
    parameters: {
      type: "object",
      properties: {
        no_subject: { type: "boolean", description: "true when their message names no subject at all (random letters, a greeting, nonsense); never set topic then" },
        topic: { type: "string" },
        goal: { type: "string", enum: ["understand", "exam", "homework", "revise", "curious"] },
        level: { type: "string", description: "e.g. a school year, an exam level, Undergraduate" },
        exam: { type: "string", description: "a board or syllabus when named" },
        known: { type: "object", properties: { allNew: { type: "boolean" }, parts: { type: "array", items: { type: "object", properties: { label: { type: "string" }, status: { type: "string", enum: ["known", "shaky", "new"] } }, required: ["label", "status"] } } } },
        teacher: { type: "string", enum: ["aria", "zara", "kai"] },
        practice: { type: "string", enum: ["none", "some", "lots"] },
        depth: { type: "string", enum: ["overview", "balanced", "deep"] },
        focus: { type: "array", items: { type: "string" } },
        style: { type: "string", enum: ["practical", "conceptual", "visual", "mixed"] },
        code: { type: "string", description: "\"none\" or a language in lower case" },
        source: {
          type: "object",
          properties: {
            attachmentId: { type: "string" },
            fidelity: { type: "string", enum: ["strict", "reference"] },
            scope: { type: "object", description: "{kind:\"whole\"} | {kind:\"question\", text} | {kind:\"pages\", pages:[numbers]}", properties: { kind: { type: "string", enum: ["whole", "question", "pages"] }, text: { type: "string" }, pages: { type: "array", items: { type: "number" } } } },
          },
        },
        count: { type: "number" },
        difficulty: { type: "string", enum: ["easy", "balanced", "hard"] },
        styles: { type: "array", items: { type: "string", enum: ["mcq", "short", "worked"] } },
        minutes: { type: ["number", "null"] },
        exampleAttachmentId: { type: "string" },
        notes: { type: "array", items: { type: "string" }, description: "anything else they asked for, in their words" },
      },
    },
  },
  {
    name: "topic_parts",
    description: "The topic's 4 to 6 teachable parts in learning order, in words for this student (each with a short 'about'). Call before asking what they already know.",
    parameters: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] },
  },
  {
    name: "ask_student",
    description: "Ask the student ONE question. Ends your turn. `reply` is what you say (1 to 3 short sentences, ending with the question); `question` is a short heading for the chips.",
    parameters: {
      type: "object",
      properties: { reply: { type: "string" }, question: { type: "string" }, options: { type: "array", items: optionSchema }, multi: { type: "boolean" }, allowOther: { type: "boolean" }, about: { type: "string", enum: CHIP_ABOUTS } },
      required: ["reply", "question", "options", "about"],
    },
  },
  {
    name: "offer_upload",
    description: "Offer the student a file or phone-photo upload inline. Ends your turn.",
    parameters: {
      type: "object",
      properties: {
        reply: { type: "string" },
        prompt: { type: "string" },
        accept: { type: "array", items: { type: "string", enum: ["file", "phone"] } },
        purpose: { type: "string", enum: ["teach-from", "example-questions", "answers"] },
      },
      required: ["reply", "prompt", "purpose"],
    },
  },
  {
    name: "ready",
    description: "The plan is complete: build it. Refused while anything is missing (you are told what).",
    parameters: { type: "object", properties: { summary: { type: "string", description: "one warm sentence saying what you will make" } }, required: ["summary"] },
  },
];

/* ── one turn ───────────────────────────────────────────────────────────────────────────────────────────── */

function parseArgs(raw: string): Rec {
  try {
    const v = JSON.parse(raw || "{}");
    return isRec(v) ? v : {};
  } catch {
    return {};
  }
}

function cleanOptions(v: unknown): PlannerOption[] {
  const seen = new Set<string>();
  const out: PlannerOption[] = [];
  for (const o of Array.isArray(v) ? v : []) {
    const rec: Rec = isRec(o) ? o : { label: o };
    const label = text(rec.label, 80);
    if (!label || seen.has(label.toLowerCase())) continue;
    // The page adds its own "Other…" chip: the model's "Other" would be a second one (QA 2026-11-29).
    if (/^(?:other|something else|other\W*)$/i.test(label)) continue;
    seen.add(label.toLowerCase());
    const description = text(rec.description, 120);
    // A value shared with an earlier chip is dropped (four chips valued "Page 1": QA 2026-11-29); the label stands.
    let value = text(rec.value, 200);
    if (value && out.some((x) => (x.value ?? x.label).toLowerCase() === value.toLowerCase())) value = "";
    out.push({ label, ...(description ? { description } : {}), ...(value ? { value } : {}) });
    if (out.length >= 8) break;
  }
  return out;
}

/** Did their words answer THIS open step (its plan value is now set)? */
function answeredBy(item: CardItem, slots: PlannerSlots): boolean {
  switch (item.kind) {
    case "count": return slots.count !== undefined;
    case "difficulty": return Boolean(slots.difficulty);
    case "styles": return Boolean(slots.styles?.length);
    case "time": return slots.minutes !== undefined;
    case "level": return Boolean(slots.level || slots.exam);
    case "topics": return Boolean(slots.focus?.length);
    default: return false;
  }
}

/** Words that speak of a file or photo they mean to use ("like this", "my notes", "strictly from the pages"). */
export function mentionsAFile(text: string): boolean {
  return /\b(?:(?:questions?|ones|exercises?|problems?) like (?:this|these|that|those)|like (?:this|these) (?:ones?|questions?|exercises?)|this (?:photo|picture|pic|image|page|sheet|worksheet|exercise|handout|pdf|file)|these (?:pages|notes|photos|slides|sheets)|my (?:notes|pdf|file|slides|book|textbook|worksheet|handout|homework sheet|pages)|from (?:my|the|these) (?:notes|pdf|book|textbook|pages|slides|file)|strictly from|exactly what(?:'s| is) (?:in|on))\b/i.test(text);
}

/** Typed words that ask to stop planning and begin ("just start", "let's go", "start now please"). */
export function wantsToStart(text: string): boolean {
  return /\b(?:just (?:start|begin|go|make it|build it)|start (?:now|already|the (?:lesson|test))|let'?s (?:start|begin|go)\b(?! (?:with|from|by))|skip (?:the |these |all )?(?:questions|rest|planning)|no more questions)\b/i.test(text);
}

/** Typed words longer than a bare answer, or naming a teacher or quick checks: worth reading for plan values. */
function saysMore(text: string): boolean {
  const t = text.trim();
  return t.split(/\s+/).length > 4 || /\b(?:aria|zara|kai|checks?|quiz|questions?|practi[cs]e)\b/i.test(t);
}

/** "What would you like to learn?" with the subjects from their profile as chips. */
function subjectChips(card: StudentCard | null | undefined): PlannerUi | undefined {
  const subjects = (card?.subjects ?? []).filter(Boolean).slice(0, 6);
  return subjects.length >= 2 ? { kind: "options", question: "Your subjects", options: subjects.map((label) => ({ label })), allowOther: true, about: "other" } : undefined;
}

/** The student's own words, cut to their first sentence (≤ 120 chars): the topic when the model could not name it. */
function firstClause(request: string): string {
  const first = request.split(/(?<=[.?!])\s+|\n/)[0]?.trim() || request.trim();
  const cut = first.slice(0, 120).replace(/[.?!,;:\s]+$/, "");
  return cut.charAt(0).toUpperCase() + cut.slice(1);
}

/** The student's new message as the model reads it: their words, the chips they tapped, the file they attached. */
function userTurn(message: PlannerTurnRequest["message"], attachments: Attachment[], saved = ""): string {
  const att = message.attachmentId ? attachments.find((a) => a.id === message.attachmentId) : undefined;
  return [
    message.text,
    message.choice?.length ? `[tapped: ${message.choice.join(" | ")}]` : "",
    saved ? `[code already saved from these chips: ${saved}]` : "",
    att ? `[attached: ${att.kind} "${att.name}" (id "${att.id}")${att.purpose ? `, for: ${att.purpose}` : ""}]` : "",
  ].filter(Boolean).join("\n") || "(no message)";
}

/** The plan the ready card's line was written from (planTurn's readyNow), so it can be reworded after the turn. */
type ReadyFrom = { slots?: PlannerSlots; attachments?: Attachment[] };

export async function runPlannerTurn(raw: PlannerTurnRequest, deps: AgentDeps, ctx: TurnContext = {}): Promise<PlannerTurnResponse> {
  const ready: ReadyFrom = {};
  const out = await planTurn(raw, deps, ctx, ready);
  if (out.ui?.kind !== "ready" || !deps.rephrase || !ready.slots) return out;
  // The ready card's line in clear words (lib/planner/summaryWording.ts): its student-worded phrases only, and only
  // with time left in the turn. The slots the lesson is built from are returned unchanged.
  const now = deps.now ?? Date.now;
  if (ctx.deadline !== undefined && now() > ctx.deadline - REPHRASE_MS) return out;
  const attachments = ready.attachments ?? [];
  if (planSummary(ready.slots, attachments) !== out.ui.summary) return out;
  const polished = await polishedSummary(ready.slots, attachments, deps.rephrase);
  if (!polished.rewritten && !polished.costUsd) return out;
  return { ...out, ui: { kind: "ready", summary: polished.summary }, costUsd: Math.round((out.costUsd + polished.costUsd) * 1e6) / 1e6 };
}

async function planTurn(raw: PlannerTurnRequest, deps: AgentDeps, ctx: TurnContext, ready: ReadyFrom): Promise<PlannerTurnResponse> {
  const now = deps.now ?? Date.now;
  const req = sanitizeTurnRequest(raw);
  let attachments = req.attachments;
  let attachmentsChanged = false;
  let slots = prefill(req.slots, attachments, req.message, ctx);
  let costUsd = 0;
  const studentWords = [req.slots.request ?? "", ...req.history.filter((h) => h.role === "student").map((h) => h.text), req.message.text].join("\n");
  // A missed check's part leaves the focus once the file is to be taught strictly (lib/planner/card.ts).
  // A lesson with parts to stress is never "a quick overview" (which keeps only four parts): "the rest just quickly"
  // means the rest briefly, not the whole lesson short (e2e, 2026-12-06).
  const settle = (s: PlannerSlots) => {
    const settled = withoutStrictCheckFocus(reconcileLevel(s, profileLevel(ctx.learnerCard), studentWords));
    return settled.focus?.length && settled.depth === "overview" ? { ...settled, depth: "balanced" as const } : settled;
  };
  // What this message says, tapped chips included: a guessed must-have stands only when these words speak of it.
  const studentWordsNow = [req.message.text, ...(req.message.choice ?? [])].join(" ");
  let noSubject = false;

  // A TAPPED CHIP IS SAVED BY CODE (QA 2026-11-29: the model dropped and invented "known" parts).
  const { about, choice = [], offered = [] } = req.message;
  let lockKnown = false;
  let saved = "";
  if (about && choice.length && !slots.card?.pending.length) {
    if (about === "known") {
      slots = { ...slots, known: knownFromChips(slots.known, choice, offered.length ? offered : choice) };
      lockKnown = true;
      saved = slots.known!.allNew ? "all new" : `known: ${slots.known!.parts.filter((p) => p.status === "known").map((p) => p.label).join(", ") || "none"}; new: ${slots.known!.parts.filter((p) => p.status === "new").map((p) => p.label).join(", ") || "none"}`;
    } else if (about === "count") {
      const n = Number.parseInt(choice[0], 10);
      if (Number.isFinite(n)) { slots = cleanSlots({ count: n }, slots, attachments); saved = `count ${slots.count}`; }
    } else if (about === "teacher" || about === "practice" || about === "goal" || about === "difficulty") {
      const next = cleanSlots({ [about]: choice[0].toLowerCase() }, slots, attachments);
      if (next[about] !== slots[about] || next[about] === choice[0].toLowerCase()) { slots = next; saved = `${about} ${String(slots[about])}`; }
    }
  }
  const defaultsCtx = { rememberedTeacher: ctx.rememberedTeacher, learner: ctx.learnerCard, attachments, teachers: ctx.teachers };

  /** A practice example is read once (one vision or text call) into its excerpt, for the agent and the exam writer. */
  const readExamples = async () => {
    if (slots.mode !== "practice" || !deps.readExample) return;
    const ids = new Set([slots.exampleAttachmentId, ...attachments.filter((a) => a.purpose === "example-questions").map((a) => a.id)].filter(Boolean));
    for (const a of attachments) {
      if (!ids.has(a.id) || (a.excerpt ?? "").startsWith(EXAMPLE_MARK)) continue;
      try {
        const read = await deps.readExample(a);
        costUsd += read.costUsd;
        if (read.excerpt) {
          const excerpt = (read.excerpt.startsWith(EXAMPLE_MARK) ? read.excerpt : `${EXAMPLE_MARK} ${read.excerpt}`).slice(0, EXCERPT_MAX);
          attachments = attachments.map((x) => (x.id === a.id ? { ...x, excerpt } : x));
          attachmentsChanged = true;
        }
      } catch {
        // An unread example still has its parse's text: the test is written from that.
      }
    }
  };
  const finish = (reply: string, ui?: PlannerUi): PlannerTurnResponse => {
    slots = withProfileLevel(settle(slots), ctx, attachments);
    return {
    reply: reply.trim() || "Okay.",
    ...(ui ? { ui } : {}),
    slots,
    missing: missingMustHaves(slots, attachments),
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    ...(attachmentsChanged ? { attachments } : {}),
    };
  };
  const readyNow = (reply: string) => {
    slots = settle(slots);
    ready.slots = slots;
    ready.attachments = attachments;
    return finish(reply, { kind: "ready", summary: planSummary(slots, attachments) });
  };
  const startNow = async (reply: string) => {
    slots = defaultsFor(slots, { ...defaultsCtx, attachments });
    await readExamples();
    return readyNow(reply);
  };

  // "Start now": defaults for whatever is open, and no model call — but never a lesson on no subject (QA 2026-11-29:
  // "asdfgh kkk" became a lecture title). A teaching file names its own subject.
  if (req.message.startNow) {
    if (!slots.topic && !teachingAttachments(slots, attachments).length) {
      const q = fallbackQuestion("topic", slots, { attachments, teachers: ctx.teachers, rememberedTeacher: ctx.rememberedTeacher });
      return finish(`I need to know what to teach first. ${q.reply}`, subjectChips(ctx.learnerCard));
    }
    return startNow("Here's the plan. I'm starting now!");
  }

  // Their words speak of a file they have not added ("questions like this", "strictly from my notes"): the upload
  // card comes first (QA 2026-11-29: generic chips, or two turns before the card).
  if (!attachments.length && !req.message.attachmentId && mentionsAFile(req.message.text)) {
    const example = slots.mode === "practice" && /\b(?:like (?:this|these|that|those)|similar|same (?:kind|style|type)|in this style)\b/i.test(req.message.text);
    if (req.message.text && !slots.request) slots = { ...slots, request: req.message.text.slice(0, 500) };
    return finish(
      example ? "Sure! Add the questions you mean (a photo or a file), and I'll write more like them." : "Of course. Add your pages (a file, or photos with your phone) and I'll read them first.",
      { kind: "upload", prompt: example ? "Your example questions" : "Your pages", accept: ["file", "phone"], purpose: example ? "example-questions" : "teach-from" },
    );
  }

  await readExamples();

  /* ── THE OLD CARD'S QUESTIONS (lib/planner/card.ts) ───────────────────────────────────────────────────── */
  const src = deps.cardSources;
  const teachFiles = () => teachingAttachments(slots, attachments);
  /** Typed lessons, reference lessons once strict/reference and the part are settled, and practice tests. Strict asks none. */
  const cardWanted = () => {
    if (!src) return false;
    if (slots.mode === "practice") return Boolean(slots.topic);
    // A typed lesson: once named — or on its first message, vague or not, as the old card opened at once (its
    // "Which one?" is the question a vague request needs; QA 2026-11-29 asked "which direction" twice).
    if (!teachFiles().length) return Boolean(slots.topic) || (Boolean(slots.request) && !req.history.some((h) => h.role === "aria"));
    return slots.source?.fidelity === "reference" && Boolean(slots.source.scope);
  };
  const noteFor = (lead: string, say: string, question: string) => [lead, say, question].map((x) => x.trim()).filter(Boolean).join(" ");

  /** Write the card for this plan (the first time, or after a topic change dropped it). */
  const buildCard = async (requestText: string, early?: Promise<{ sources: LessonCardSources; costUsd: number }> | null) => {
    if (!src || slots.card) return;
    const topic = slots.topic ?? requestText;
    if (slots.mode === "practice") {
      try {
        const material = attachments.find((x) => x.id === slots.source?.attachmentId);
        const got = await src.practice({ topic: material?.title || topic, ...(slots.level || slots.exam ? { level: (slots.exam ?? slots.level)! } : {}) });
        costUsd += got.costUsd;
        // A test on THEIR notes offers the notes' own parts (QA 2026-11-29: enzymes notes got "Induced-fit", "Kinetics").
        const own = (material?.sections ?? []).map((x) => x.trim()).filter((x, i, all) => x && all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 8);
        if (own.length >= 2) got.options = { ...got.options, subtopics: own };
        // The practice screen asked the level even with a profile (its level first, "From your profile"): only a
        // level the student named in their own words skips it.
        const profile = profileLevel(ctx.learnerCard);
        const named = Boolean(slots.exam) || Boolean(slots.level && (slots.level !== profile || studentWords.toLowerCase().includes(slots.level.toLowerCase())));
        const asked = named ? slots : { ...slots, level: undefined, exam: undefined };
        slots = { ...slots, card: practiceCard(topic, got.options, asked, profile) };
      } catch (err) {
        console.warn("[planner] practice options failed:", err instanceof Error ? err.message.slice(0, 200) : err);
      }
      return;
    }
    const file = teachFiles().find((a) => a.id === slots.source?.attachmentId);
    const scope = slots.source?.scope;
    const question = scope?.kind === "question" ? scope.text : "";
    const typed = !file;
    const [lesson, teaching] = await Promise.all([
      early ?? src.lesson({ request: question || requestText, topic, slots, ...(file ? { attachment: file } : {}), typed }),
      // How to teach it: for a typed topic, and for ONE question asked of a reference file (as startIntake did).
      typed || question ? src.teaching({ topic, request: question || requestText, document: !typed }) : Promise.resolve({ questions: [] as TeachingQuestion[], costUsd: 0 }),
    ]);
    costUsd += lesson.costUsd + teaching.costUsd;
    let card = lessonCard({ ...lesson.sources, topic });
    // What they know was already asked in the chat (a file's own parts): no second parts question, but its checks.
    if (slots.known) card = withKnownFromChat(card, slots.known);
    card = withTeaching(card, teaching.questions, ctx.teachers ?? TEACHER_KEYS, ctx.rememberedTeacher);
    slots = { ...slots, card };
    if (!slots.goal) {
      const g = goalFromBrief(lesson.sources.brief);
      if (g && !card.pending.some((i) => i.kind === "goal")) slots = { ...slots, goal: g };
    }
  };

  /** The next card question, or — the card done — the plan (or the model, for anything still open). */
  const presentCard = async (lead: string, say: string): Promise<PlannerTurnResponse> => {
    const next = slots.card ? cardUi(slots.card, slots, { remembered: ctx.rememberedTeacher }) : null;
    if (next) return finish(noteFor(lead, say, next.question), next.ui);
    slots = withProfileLevel(settle(slots), ctx, attachments);
    if (!missingMustHaves(slots, attachments).length) return readyNow(noteFor(lead, say, "Lovely, I have everything I need. Let's start!"));
    return agentTurn(noteFor(lead, say, ""));
  };

  /** Words that are not an answer to the open question (the first message, a change, a question): set_plan only. */
  const extract = async (): Promise<string> => {
    const messages: AgentMessage[] = [
      { role: "system", content: `${plannerSystemPrompt(slots, attachments, missingMustHaves(slots, attachments), ctx)}\n\nTHIS TURN CODE ASKS THE PLANNING QUESTIONS. Only call set_plan with everything new their message says. If they asked you something, answer it in ONE short sentence as plain text (no question back). Otherwise write nothing.` },
      ...req.history.slice(-12).map((h): AgentMessage => (h.role === "aria" ? { role: "assistant", content: h.text } : { role: "user", content: h.text })),
      { role: "user", content: userTurn(req.message, attachments, saved) },
    ];
    if (req.history.length && req.history[req.history.length - 1].role === "student" && req.history[req.history.length - 1].text === req.message.text) messages.splice(messages.length - 2, 1);
    try {
      const result = await deps.complete(messages, PLANNER_TOOLS.filter((t) => t.name === "set_plan"));
      costUsd += result.costUsd || 0;
      for (const call of result.toolCalls) {
        if (call.name !== "set_plan") continue;
        const args = parseArgs(call.arguments);
        if (slots.card?.parts?.length) delete args.known;
        if (args.no_subject === true) noSubject = true;
        slots = settle(cleanSlots(guardInferred(args, studentWordsNow), slots, attachments));
      }
      return (result.content ?? "").trim().slice(0, 300);
    } catch (err) {
      console.warn("[planner] extract failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
      return "";
    }
  };

  // TYPED "just start please, a few checks" (QA 2026-11-30: ignored, and quick checks were asked again): what else it
  // says is saved, then the plan starts with defaults, as the Start now button does.
  if (slots.card?.pending.length && !req.message.choice?.length && wantsToStart(req.message.text)) {
    await extract();
    return startNow("Okay, I'm starting now!");
  }

  // A practice test's pages, just added (the material step, or added unasked): they are the test's material (prefill
  // linked them), and the card's next question follows — no model call.
  if (src && slots.mode === "practice" && slots.card?.pending.length && req.message.attachmentId && !req.message.choice?.length && !req.message.text.trim()) {
    if (slots.card.pending[0]?.kind === "material") slots = { ...slots, card: { ...slots.card, pending: slots.card.pending.slice(1), asked: slots.card.asked + 1 } };
    return presentCard("", slots.source ? "Got it — every question will come from your pages." : "");
  }

  // THE PARTS THEY SAID THEY KNOW ARE CHECKED (owner, 2026-12-06: "basic questions from that context, to get an idea
  // of where the user is standing"): Aria's own "what do you know" chips came from topic_parts, whose checks were kept
  // in `partChecks`. A card holding just those checks is queued; answerCard grades them, and a miss joins `focus`.
  if (about === "known" && lockKnown && !slots.card && slots.partChecks?.length && slots.known && !slots.known.allNew) {
    const checkCard = withKnownFromChat(lessonCard({ topic: slots.topic ?? slots.request ?? "", parts: slots.partChecks.map((p, i) => ({ id: `p${i}`, label: p.label, check: p.check })) }), slots.known);
    const n = checkCard.pending.filter((i) => i.kind === "check").length;
    if (n) {
      slots = { ...slots, card: { ...checkCard, pending: checkCard.pending.filter((i) => i.kind === "check") } };
      return presentCard("", n === 1 ? "Nice. One quick check on that." : `Nice. ${n} quick checks on those.`);
    }
  }
  if (src && slots.card?.pending.length && answersOpenItem(slots.card, req.message)) {
    // TYPED words at a step whose answer is a plan value ("5 easy questions, multiple choice only" at the topics step;
    // "make them a bit hard"): the model reads everything they say (QA 2026-11-29). Every step is still asked, as the
    // practice screen did (owner), with what they said marked on its chip; this step is asked again if they did not answer it.
    const open = slots.card.pending[0];
    if (!req.message.choice?.length && slotItem(open)) {
      const before = JSON.stringify({ ...slots, card: undefined });
      const lead = await extract();
      const changed = JSON.stringify({ ...slots, card: undefined }) !== before;
      if (slots.card && answeredBy(open, slots)) slots = { ...slots, card: { ...slots.card, pending: slots.card.pending.slice(1), asked: slots.card.asked + 1 } };
      return presentCard(lead, changed ? "Got it." : "");
    }
    // Words typed at a goal or how-to-teach step can say more than its answer ("deeply please, and use Kai"): the
    // model reads them for plan values first, so a later step shows them "As you said" (QA 2026-11-30).
    if (!req.message.choice?.length && (open.kind === "goal" || open.kind === "teaching") && saysMore(req.message.text)) await extract();
    // An answer to the open card question: saved by code, no model call (the old card had none either).
    const a = answerCard(slots, req.message);
    slots = a.slots;
    // "Upload a file" / "Scan pages with my phone" at the material step: the upload card, then the next question
    // once the pages are in (below).
    if (a.upload) {
      const phone = a.upload.includes("phone");
      return finish(
        phone ? "Great. Scan the QR code with your phone and photograph your pages — every question will come from them." : "Great. Add your file and every question will come from it.",
        { kind: "upload", prompt: "Your pages", accept: a.upload, purpose: "teach-from" },
      );
    }
    if (a.rewriteParts && slots.card) {
      // "Anatomy" alone lost "the heart" (QA 2026-11-29): the subject is named from the request and the meaning.
      const meant = a.rewriteParts;
      const before = slots.topic;
      slots = { ...slots, topic: undefined };
      await extract();
      const named = slots.topic && slots.topic !== meant ? slots.topic : before && before !== meant ? `${before}: ${meant}` : meant;
      slots = { ...slots, topic: named };
      const got = await src.reparts({ topic: named, request: `${slots.request ?? ""} (meaning: ${meant})`, slots });
      costUsd += got.costUsd;
      slots = { ...slots, card: withNewParts(slots.card!, got.parts, named) };
    }
    if (a.rereadIntent && slots.card) {
      const got = await src.intent({ topic: slots.topic ?? slots.request ?? "", request: slots.request ?? slots.topic ?? "", exchanges: [a.rereadIntent] });
      costUsd += got.costUsd;
      if (got.brief) slots = { ...slots, card: { ...slots.card!, brief: got.brief } };
    }
    return presentCard("", a.say ?? "");
  }
  const typedLesson = slots.mode === "lesson" && !teachFiles().length && Boolean(slots.request);
  if (src && (slots.card || cardWanted() || slots.mode === "practice" || typedLesson)) {
    const first = !slots.card && !req.history.some((h) => h.role === "aria");
    const typedFirst = first && slots.mode === "lesson" && !teachFiles().length && Boolean(slots.request);
    // A typed lesson's first message: the card's writers start at once on the request, beside the model's reading.
    const early = typedFirst && src ? src.lesson({ request: slots.request!, topic: slots.request!, slots, typed: true }) : null;
    const before = slots;
    const lead = await extract();
    // Nonsense or a greeting (QA 2026-11-29: chips "Random text", "A typo"): ask for a subject, with theirs as chips.
    if (noSubject && !slots.topic) {
      const q = fallbackQuestion("topic", slots, { attachments, teachers: ctx.teachers, rememberedTeacher: ctx.rememberedTeacher });
      return finish(noteFor(lead, "", q.reply), subjectChips(ctx.learnerCard));
    }
    void before;
    if (cardWanted()) {
      await buildCard(slots.request ?? slots.topic ?? req.message.text, early && slots.topic ? early.then((r) => ({ ...r, sources: { ...r.sources, topic: slots.topic! } })) : early);
      if (slots.card) return presentCard(lead, "");
    }
  }
  const res = await agentTurn("");
  // A reference lesson's strict/reference and part were just settled: the card's questions start now.
  if (src && !slots.card && cardWanted() && res.ui?.kind !== "ready" && res.ui?.kind !== "upload") {
    await buildCard(slots.request ?? slots.topic ?? "");
    if (slots.card) return presentCard("", "");
  }
  return res;

  async function agentTurn(lead: string): Promise<PlannerTurnResponse> {
  // A chat that has run long is finished with defaults rather than asked on.
  const asked = req.history.filter((h) => h.role === "aria").length;
  if (asked >= MAX_ASK_TURNS) return startNow("I have plenty to go on. Let's start!");

  const history = req.history.slice();
  const last = history[history.length - 1];
  if (last?.role === "student" && last.text === req.message.text) history.pop();

  const messages: AgentMessage[] = [
    { role: "system", content: "" },
    ...history.map((h): AgentMessage => (h.role === "aria" ? { role: "assistant", content: h.text } : { role: "user", content: h.text })),
    { role: "user", content: userTurn(req.message, attachments, saved) },
  ];
  let parts: IntakePart[] = [];
  let modelFailed = false;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (ctx.deadline !== undefined && now() > ctx.deadline - ROUND_MS) break;
    // The plan as it stands NOW: set_plan earlier in this turn changes what the model reads next round.
    messages[0] = { role: "system", content: plannerSystemPrompt(slots, attachments, missingMustHaves(slots, attachments), ctx) };
    let result: CompleteResult;
    try {
      result = await deps.complete(messages, PLANNER_TOOLS);
    } catch (err) {
      // Logged: a swallowed 400 (luna refusing tools with reasoning) made every chat fall back silently (2026-11-29).
      modelFailed = true;
      console.warn("[planner] model round failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
      break;
    }
    costUsd += result.costUsd || 0;
    if (!result.toolCalls.length) {
      // Plain words and no tool: Aria answered something; the turn ends without chips.
      if (result.content?.trim()) return finish(result.content);
      break;
    }
    messages.push({ role: "assistant", content: result.content, toolCalls: result.toolCalls });
    let ended: PlannerTurnResponse | null = null;
    for (const call of result.toolCalls) {
      const args = parseArgs(call.arguments);
      let out: unknown;
      if (ended) {
        out = { ignored: "the turn already ended" };
      } else if (call.name === "set_plan") {
        if (lockKnown) delete args.known;
        slots = settle(cleanSlots(guardInferred(args, studentWordsNow), slots, attachments));
        await readExamples();
        out = { ok: true, missing: missingMustHaves(slots, attachments), plan: planSummary(slots, attachments) };
      } else if (call.name === "topic_parts") {
        const topic = text(args.topic, 200) || slots.topic || "";
        if (!topic || !deps.topicParts) {
          out = { parts: [], note: "No parts available: ask in your own words whether it is all new to them." };
        } else {
          try {
            const teach = teachingAttachments(slots, attachments);
            const source = teach.find((a) => a.id === slots.source?.attachmentId) ?? (slots.mode === "lesson" ? teach[0] : undefined);
            const got = await deps.topicParts(topic, { request: slots.request, slots, ...(source ? { attachment: source } : {}) });
            costUsd += got.costUsd || 0;
            parts = got.parts;
            // Their checks are kept for next turn: a part the student ticks is checked (code, not the model).
            const kept = got.parts.filter((p) => p.check).map((p) => ({ label: p.label, check: p.check! }));
            if (kept.length) slots = { ...slots, partChecks: kept };
            out = { parts: got.parts.map((p) => ({ label: p.label, ...(p.about ? { about: p.about } : {}) })) };
          } catch {
            out = { parts: [], note: "The parts could not be written: ask in your own words whether it is all new to them." };
          }
        }
      } else if (call.name === "ask_student") {
        const reply = text(args.reply, 600) || text(args.question, 300) || result.content || "";
        const question = text(args.question, 200) || reply;
        const chipAbout = (CHIP_ABOUTS as string[]).includes(String(args.about)) ? (args.about as ChipAbout) : undefined;
        const options = chipAbout === "known" ? withoutPlacedParts(cleanOptions(args.options), slots.known) : cleanOptions(args.options);
        if (!reply) {
          out = { error: "reply is required" };
        } else if (asked + 1 >= MAX_ASK_TURNS && !missingMustHaves(slots, attachments).length) {
          // The last question allowed, with nothing missing: finish instead.
          ended = readyNow("I have everything I need. Let's start!");
        } else {
          const ui: PlannerUi | undefined = options.length >= 2
            ? { kind: "options", question, options, ...(args.multi === true ? { multi: true } : {}), allowOther: args.allowOther !== false, ...(chipAbout ? { about: chipAbout } : {}) }
            : undefined;
          ended = finish(reply, ui);
        }
      } else if (call.name === "offer_upload") {
        const accept = (Array.isArray(args.accept) ? args.accept : []).filter((x): x is "file" | "phone" => x === "file" || x === "phone");
        const purpose = (["teach-from", "example-questions", "answers"] as const).find((p) => p === args.purpose) ?? "teach-from";
        const reply = text(args.reply, 600) || text(args.prompt, 300);
        // A PDF is already attached: only the phone's QR (owner 2026-11-30: no second PDF).
        const offered: Array<"file" | "phone"> = attachments.some((a) => a.kind === "pdf") ? ["phone"] : accept.length ? [...new Set(accept)] : ["file", "phone"];
        ended = finish(reply || (offered.includes("file") ? "You can add a file or take photos with your phone." : "You can take photos of the pages with your phone."), { kind: "upload", prompt: text(args.prompt, 200) || reply, accept: offered, purpose });
      } else if (call.name === "ready") {
        slots = withProfileLevel(slots, ctx, attachments);
        const missing = missingMustHaves(slots, attachments);
        if (missing.length) {
          out = { refused: true, missing, say: "Not ready: settle these first, one question at a time.", detail: missing.map((m) => missingWordsFor(ctx)[m]) };
        } else {
          await readExamples();
          ended = readyNow(text(args.summary, 400) || "Lovely, I have everything I need. Let's start!");
        }
      } else {
        out = { error: `unknown tool ${call.name}` };
      }
      messages.push({ role: "tool", toolCallId: call.id, content: JSON.stringify(out ?? { ok: true }) });
    }
    if (ended) return ended;
  }

  // Out of rounds, out of time, or the model failed: code asks for the first open must-have itself. What the
  // student already wrote is never asked again: with no topic named, their own words are the topic.
  slots = withProfileLevel(slots, ctx, attachments);
  if (!slots.topic && slots.request) slots = { ...slots, topic: firstClause(slots.request) };
  if (modelFailed) console.warn("[planner] answered by code's fallback question");
  const missing = missingMustHaves(slots, attachments);
  if (!missing.length) return readyNow("I have everything I need. Let's start!");
  const q = fallbackQuestion(missing[0], slots, { attachments, teachers: ctx.teachers, rememberedTeacher: ctx.rememberedTeacher, parts });
  return finish(noteFor(lead, "", q.reply), q.ui);
  }
}
