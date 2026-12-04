/**
 * THE CHAT PLANNER'S PURE HELPERS (docs/chat-planner.md "Client"): the plan strip's chips from the slots, the turn
 * request (history trimmed to the last 24 turns), the transcript handed to the page, and the greeting. No React, no
 * browser: lib/anim/plannerUi.test.ts runs them under node --test.
 */
import type { Attachment, PlannerHistoryTurn, PlannerMessage, PlannerMode, PlannerSlots, PlannerTurnRequest } from "./types";

export const HISTORY_LIMIT = 24;

/**
 * One chip on the plan strip. `thing` is what "Change <thing>: " names in the box. `bare`: the value reads on its own
 * ("Knows 1 of 5"), so the strip shows it without its label (UX audit 2026-12-04: "Known Knows 1 of 5").
 */
export type StripChip = { key: string; label: string; value: string; thing: string; bare?: boolean };

/** The levels the Level chip offers as a quick pick; picking one sends "Change level: <level>", as if typed. */
export const LEVEL_PICKS = ["IGCSE", "O Level", "A Level", "Undergraduate"];

const GOAL: Record<NonNullable<PlannerSlots["goal"]>, string> = {
  understand: "Understand it",
  exam: "Exam prep",
  homework: "Homework help",
  revise: "Revision",
  curious: "Just curious",
};
const TEACHER: Record<NonNullable<PlannerSlots["teacher"]>, string> = { aria: "Aria", zara: "Zara", kai: "Kai" };
const PRACTICE: Record<NonNullable<PlannerSlots["practice"]>, string> = { none: "No checks", some: "Some checks", lots: "Lots of checks" };
const DEPTH: Record<NonNullable<PlannerSlots["depth"]>, string> = { overview: "Overview", balanced: "Balanced", deep: "In depth" };
const STYLE: Record<NonNullable<PlannerSlots["style"]>, string> = { practical: "Practical", conceptual: "Conceptual", visual: "Visual", mixed: "Mixed" };
const DIFFICULTY: Record<NonNullable<PlannerSlots["difficulty"]>, string> = { easy: "Easy", balanced: "Balanced", hard: "Hard" };
const QSTYLE: Record<"mcq" | "short" | "worked", string> = { mcq: "Multiple choice", short: "Short answer", worked: "Worked" };

function clip(s: string, n = 28): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

/** "All new", "Knows 2 of 5", "Shaky on 1" — the short form of what the student already knows. */
export function knownLabel(known: NonNullable<PlannerSlots["known"]>): string {
  if (known.allNew || !known.parts.length) return "All new";
  const k = known.parts.filter((p) => p.status === "known").length;
  const s = known.parts.filter((p) => p.status === "shaky").length;
  const n = known.parts.length;
  if (k === n) return "Knows it all";
  if (k) return `Knows ${k} of ${n}`;
  if (s) return `Shaky on ${s}`;
  return "All new";
}

function scopeLabel(scope: NonNullable<PlannerSlots["source"]>["scope"]): string | null {
  if (!scope) return null;
  if (scope.kind === "whole") return "whole";
  if (scope.kind === "question") return clip(scope.text, 18);
  return scope.pages.length === 1 ? `page ${scope.pages[0]}` : `pages ${scope.pages[0]}–${scope.pages[scope.pages.length - 1]}`;
}

/** The plan strip: one chip per slot that is set, in reading order. */
export function stripChips(slots: PlannerSlots, attachments: Attachment[] = []): StripChip[] {
  const out: StripChip[] = [];
  const add = (key: string, label: string, value: string | null | undefined, thing = label.toLowerCase()) => {
    if (value) out.push({ key, label, value, thing });
  };
  add("topic", "Topic", slots.topic && clip(slots.topic));
  add("level", "Level", slots.level && clip(slots.level, 24));
  if (slots.exam && slots.exam !== slots.level) add("exam", "Exam", clip(slots.exam, 22));
  add("goal", "Goal", slots.goal && GOAL[slots.goal]);
  add("known", "Known", slots.known && knownLabel(slots.known), "what you know");
  const known = out.find((c) => c.key === "known");
  if (known) known.bare = true;
  if (slots.source) {
    const a = attachments.find((x) => x.id === slots.source!.attachmentId);
    const bits = [a ? clip(a.name, 22) : "Your file", slots.source.fidelity, scopeLabel(slots.source.scope)].filter(Boolean);
    add("source", "Source", bits.join(" · "));
  }
  if (slots.exampleAttachmentId) {
    const a = attachments.find((x) => x.id === slots.exampleAttachmentId);
    add("example", "Like", a ? clip(a.name, 22) : "Your example", "example");
  }
  if (slots.mode === "practice") {
    add("count", "Questions", typeof slots.count === "number" ? String(slots.count) : null, "number of questions");
    add("difficulty", "Difficulty", slots.difficulty && DIFFICULTY[slots.difficulty]);
    add("styles", "Types", slots.styles?.length ? slots.styles.map((s) => QSTYLE[s]).join(", ") : null, "question types");
    if (slots.minutes !== undefined) add("minutes", "Time", slots.minutes === null ? "Untimed" : `${slots.minutes} min`, "time");
  } else {
    add("practice", "Practice", slots.practice && PRACTICE[slots.practice]);
    add("depth", "Depth", slots.depth && DEPTH[slots.depth]);
    add("style", "Style", slots.style && STYLE[slots.style]);
    if (slots.code && slots.code !== "none") add("code", "Code", slots.code);
  }
  add("focus", "Focus", slots.focus?.length ? clip(slots.focus.join(", "), 26) : null);
  add("teacher", "Teacher", slots.teacher && TEACHER[slots.teacher]);
  return out;
}

/** What tapping a chip puts in the box. */
export function changePrompt(chip: Pick<StripChip, "thing">): string {
  return `Change ${chip.thing}: `;
}

/** The last `limit` turns, empty ones dropped, each turn's text trimmed. */
export function trimHistory(history: PlannerHistoryTurn[], limit = HISTORY_LIMIT): PlannerHistoryTurn[] {
  const clean = history.map((t) => ({ role: t.role, text: t.text.trim() })).filter((t) => t.text);
  return clean.length > limit ? clean.slice(clean.length - limit) : clean;
}

/** The turn request the contract wants. `history` is the visible chat BEFORE this message. */
export function buildTurnRequest(input: {
  slots: PlannerSlots;
  attachments: Attachment[];
  history: PlannerHistoryTurn[];
  message: PlannerMessage;
  learner?: unknown;
  /** The teacher chosen last time (voiceChoice()); the server fills it silently when valid. */
  rememberedTeacher?: string | null;
}): PlannerTurnRequest {
  const m = input.message;
  const message: PlannerMessage = { text: m.text.trim() };
  if (m.choice?.length) message.choice = m.choice;
  if (m.attachmentId) message.attachmentId = m.attachmentId;
  if (m.startNow) message.startNow = true;
  if (m.about && m.choice?.length) {
    message.about = m.about;
    if (m.offered?.length) message.offered = m.offered;
  }
  const req: PlannerTurnRequest = { slots: input.slots, attachments: input.attachments, history: trimHistory(input.history), message };
  if (input.learner !== undefined) req.learner = input.learner;
  if (input.rememberedTeacher) req.rememberedTeacher = input.rememberedTeacher;
  return req;
}

/** The whole chat as plain text, for PlannerResult.transcript. */
export function plannerTranscript(history: PlannerHistoryTurn[], teacherName = "Aria"): string {
  return trimHistory(history, Number.MAX_SAFE_INTEGER).map((t) => `${t.role === "student" ? "Student" : teacherName}: ${t.text}`).join("\n");
}

/** Aria's first words when the page gave no text. */
export function greetingFor(mode: PlannerMode): string {
  return mode === "practice" ? "What would you like to practise?" : "What would you like to learn?";
}

/** The attachment kind from a file's name and type. */
export function attachmentKindOf(name: string, type = ""): Attachment["kind"] {
  const n = name.toLowerCase();
  if (type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (n.endsWith(".pptx") || n.endsWith(".ppt") || type.includes("presentation")) return "pptx";
  if (type.startsWith("image/") || /\.(png|jpe?g|webp|heic|heif|gif)$/.test(n)) return "photos";
  return "notes";
}

/** Words revealed after `elapsedMs` of the typing reveal (whole words, ~24 words a second, done by 1.6 s). */
export function revealedText(text: string, elapsedMs: number): string {
  const words = text.split(/(\s+)/);
  const total = words.filter((w) => w.trim()).length;
  if (!total) return text;
  const perWord = Math.min(42, 1600 / total);
  const shown = Math.floor(elapsedMs / perWord);
  if (shown >= total) return text;
  let seen = 0;
  let out = "";
  for (const w of words) {
    if (w.trim()) {
      if (seen >= shown) break;
      seen++;
    }
    out += w;
  }
  return out;
}
