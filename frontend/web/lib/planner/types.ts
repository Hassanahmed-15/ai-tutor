/**
 * THE CHAT PLANNER'S CONTRACT (docs/chat-planner.md, owner 2026-11-29). Pure: shared by the server (lib/planner/*,
 * app/api/planner/*), the client (components/planner/*) and the tests. Change it only with the doc.
 */

export type PlannerMode = "lesson" | "practice";
export type Fidelity = "strict" | "reference";
export type TeacherKey = "aria" | "zara" | "kai";

export type Attachment = {
  id: string;                    // client id (the attach route mints one when none is sent)
  kind: "pdf" | "pptx" | "photos" | "notes";
  name: string;
  documentId?: string;           // page images held server-side (lib/pageImageStore)
  pageCount?: number;
  title?: string;                // what the document is about (from parse)
  sections?: string[];           // its headings / parts, for the agent to talk about
  digest?: string;               // ≤ 3000 chars: every section's heading + first sentence or two (lib/planner/attachments.ts digestOf)
  excerpt?: string;              // ≤ 4000 chars of its text, for the agent
  purpose?: "teach-from" | "example-questions" | "answers"; // what the student said it is for
};

export type SourceScopeSlot = { kind: "whole" } | { kind: "question"; text: string } | { kind: "pages"; pages: number[] };

export type KnownPart = { label: string; status: "known" | "shaky" | "new" };

export type PlannerSlots = {
  mode: PlannerMode;
  /** The parts Aria offered as "what do you know" chips (topic_parts), with their basic checks: code-set only, so a
   * part the student ticks is checked next turn (e2e 2026-12-06: those checks were written and thrown away). */
  partChecks?: Array<{ label: string; check: { question: string; options: string[]; answer: number } }>;
  topic?: string;                // the subject's proper name
  request?: string;              // the student's own words, first message
  goal?: "understand" | "exam" | "homework" | "revise" | "curious";
  level?: string;                // "Cambridge IGCSE", "Class 1–5 (primary school)", "Undergraduate"…
  exam?: string;                 // a board/syllabus when named ("Cambridge 0620")
  known?: { allNew: boolean; parts: KnownPart[] };
  teacher?: TeacherKey;
  practice?: "none" | "some" | "lots";            // lessons: quick checks
  depth?: "overview" | "balanced" | "deep";
  focus?: string[];              // parts to stress
  style?: "practical" | "conceptual" | "visual" | "mixed";
  code?: string;                 // "none" | language, for code topics
  source?: { attachmentId: string; fidelity?: Fidelity; scope?: SourceScopeSlot };
  // practice tests
  count?: number;                // 3–15
  difficulty?: "easy" | "balanced" | "hard";
  styles?: Array<"mcq" | "short" | "worked">;
  minutes?: number | null;
  exampleAttachmentId?: string;  // "questions like this photo"
  notes?: string[];              // anything else the student asked for, in their words (≤ 8)
  /** The old card's questions still to ask, and what they collected (see PlanCard). */
  card?: PlanCard;
};

/**
 * THE OLD PLANNING CARD, ASKED IN THE CHAT (owner 2026-11-29: "it should ask more questions, exactly the way it used
 * to"). The same question writers the card used (lib/planner/card.ts, lib/planner/cardSources.ts), in the card's
 * order: which one (an ambiguous topic) → what you know (the parts) → a check on each ticked part → your goal →
 * how to teach it (the topic's own questions, practice always) → the teacher. A practice test asks the practice
 * screen's steps: level → topics → count → difficulty → styles → time. Code keeps the queue; one question per turn.
 */
/** `material` (practice): should the questions come from the student's own pages (owner, 2026-11-30)? */
export type CardItemKind = "meaning" | "parts" | "check" | "goal" | "teaching" | "level" | "topics" | "count" | "difficulty" | "styles" | "time" | "material";
export type CardItem = {
  id: string;
  kind: CardItemKind;
  question: string;
  options: PlannerOption[];
  multi?: boolean;
  noOther?: boolean;
  /** check: the part it checks, and the right option's index. */
  part?: string;
  answer?: number;
  /** teaching: the question as lib/teachingQuestions.ts wrote it (kind, values), for teachingChoices at the handoff. */
  teaching?: { id: string; kind: string; header: string };
};
export type PlanCard = {
  /** The topic the card was written for: a new topic writes a new card. */
  topic: string;
  pending: CardItem[];
  /** The parts (with their checks) the card offered, for the checks that follow ticked parts. */
  parts?: Array<{ label: string; about?: string; check?: { question: string; options: string[]; answer: number } | null }>;
  /** Parts whose quick check was missed (wrong or "Not sure"): taught in full and, unless strict, added to `focus`. */
  missed?: string[];
  /** teaching question id → the labels picked (or the words typed), as lib/teachingQuestions.ts teachingChoices reads them. */
  teachingAnswers?: Record<string, string[]>;
  /** The teaching questions asked, as written (for teachingChoices). */
  teaching?: Array<{ id: string; kind: string; header: string; question: string; options: PlannerOption[]; multi?: boolean }>;
  /** The intent's brief (lib/lessonIntent.ts LessonBrief), from the request and the goal answer. */
  brief?: Record<string, unknown>;
  goalExchange?: { question: string; answer: string };
  /** Practice: the test's suggested time, for "Timed like the exam (N min)". */
  examMinutes?: number;
  asked: number;
};

export type PlannerTurnRequest = {
  slots: PlannerSlots;
  attachments: Attachment[];
  history: Array<{ role: "student" | "aria"; text: string }>;   // the visible chat (≤ 24 turns kept)
  /**
   * `about` + `offered` (2026-11-29): a tapped chip's question says which plan item it settles, and every chip it
   * offered, so code saves the answer itself (the model dropped and invented "known" parts — QA round 2).
   */
  message: { text: string; choice?: string[]; attachmentId?: string; startNow?: boolean; about?: ChipAbout; offered?: string[] };
  learner?: unknown;             // learnerBasics from the page (fallback when the profile read is slow)
  /** The teacher the student chose last time (lib/voiceChoice.ts voiceChoice()); filled silently when valid. */
  rememberedTeacher?: string | null;
};

export type PlannerOption = { label: string; description?: string; value?: string };

/** What a chip question settles (code saves known / teacher / practice / goal / difficulty / count answers itself). */
export type ChipAbout = "known" | "teacher" | "practice" | "goal" | "difficulty" | "count" | "level" | "other";
export const CHIP_ABOUTS: ChipAbout[] = ["known", "teacher", "practice", "goal", "difficulty", "count", "level", "other"];

export type PlannerUi =
  | { kind: "options"; question: string; options: PlannerOption[]; multi?: boolean; allowOther?: boolean; about?: ChipAbout }
  | { kind: "upload"; prompt: string; accept: Array<"file" | "phone">; purpose: Attachment["purpose"] }
  | { kind: "ready"; summary: string };            // the plan is complete: the page builds

export type PlannerTurnResponse = {
  reply: string;                 // what Aria says (1–3 short sentences; may end with a question)
  ui?: PlannerUi;                // at most one interactive piece per turn
  slots: PlannerSlots;           // updated (code-validated)
  missing: string[];             // must-haves still open, by name (MustHave)
  costUsd: number;
  /** Present when the server changed an attachment this turn (a practice example read into its excerpt): the client replaces its list. */
  attachments?: Attachment[];
};

/** The must-haves by name, as `missing` lists them. */
export type MustHave = "topic" | "level" | "goal" | "known" | "teacher" | "practice" | "source" | "fidelity" | "scope" | "count" | "difficulty";

/** What the page gets when the plan is ready (components/planner/ChatPlanner.tsx onReady). */
export type PlannerResult = { slots: PlannerSlots; attachments: Attachment[]; transcript: string };

/** The full parse kept server-side for an attachment (GET /api/planner/attach/[id]). */
export type AttachmentParse = {
  sourceDocument: unknown | null;
  documentId: string | null;
  ocrTranscript: string;
  fullDocumentText: string;
  title: string;
  pageCount: number;
};
