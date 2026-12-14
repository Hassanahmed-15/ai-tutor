import { withMood, type VoiceMood } from "../teachers";
import type { LessonExercise, Marking } from "./exerciseRules";
import type { StudentQuestion } from "../practice/types";
import type { AskedInLesson, CheckInLesson, LessonInsightsAi } from "./classRules";

/**
 * TEACHER MODE, PHASE 1 (owner brief 2026-12-09; memory teachers-mode). A teacher plans a lesson in the planning chat
 * (prompt, PDF, slides or phone photos; strictly from their pages or with Aria adding), watches it build in the Lesson
 * Studio (app/teach/lesson/[id]), edits boards by chat, hides boards, and publishes a link. A signed-in student who
 * opens the link watches the lesson; the teacher sees who opened it and how much they watched.
 *
 * Pure: the shapes and the rules. Stored by lib/teach/store.ts; tested in lib/anim/teach.test.ts.
 */

export type TeacherProfile = {
  id: "profile";
  teacherId: string;
  kind: "profile";
  /** The name students see ("Ms Ayesha"). */
  displayName: string;
  school?: string;
  /** The school space they joined or made (lib/teach/classRules.ts School). */
  schoolCode?: string;
  subject?: string;
  /** Phase 3: their own cloned voice (lib/teach/voice.ts), as a lib/voices.ts key "v-<id>". */
  voice?: { voiceId: string; key: string; createdAt: string };
  /** The voice their lessons speak in: "own" (their voice), or a teacher key ("aria", "zara", "kai"). */
  lessonVoice?: string;
  /** The mood their lessons are said in (lib/teachers.ts MOODS); none = "normal". */
  voiceMood?: VoiceMood;
  createdAt: string;
  updatedAt: string;
};

/** A teacher's lesson: a built lecture (its progressive session) and what the teacher did to it. */
export type TeachLesson = {
  id: string; // the progressive session id
  teacherId: string;
  kind: "lesson";
  title: string;
  sessionId: string;
  /** "Your slides, narrated" (lib/teach/slides.ts): the teacher's own slides, shown as made; its boards live there. */
  slides?: { count: number; fidelity: "strict" | "reference" };
  /** The voice it was made in (its session's), so the studio's preview plays the narration already made. */
  voice?: string;
  /** Boards (by sequence) the teacher took out: left out of the published lesson. */
  hidden: number[];
  /** Each change asked for: "running" while the board is drawn again, then "done" or "failed" (with why). */
  edits: Array<{ at: string; sequence: number; instruction: string; ok: boolean; status?: "running" | "done" | "failed"; error?: string; /** Narrated slides: Aria's answer in the studio chat, and the slide to show after. */ reply?: string; focus?: number; /** Sent while the lesson was still being made: how far along it is ("14 of 20"), until it runs. */ waiting?: string }>;
  shareId?: string;
  publishedAt?: string;
  /** Edited after it was last published: the link still has the old version until "Update the link". */
  changedSincePublish?: boolean;
  /** Phase 2: the lesson's exercise sheet (lib/teach/exerciseRules.ts). */
  exercise?: LessonExercise;
  /** Copied from a colleague's lesson in the school library: its boards are that lesson's, frozen (no session here). */
  copiedFrom?: { teacherName: string; shareId: string };
  /** Aria's last reading of the class's questions and results (the Insights tab), kept until something new comes in. */
  insights?: LessonInsightsAi;
  /** Up to three of an Aria-made lesson's own pictures, for its card (GET /api/teach/lessons works them out once). */
  covers?: string[];
  /** The lesson's updatedAt when its covers were worked out: an edit since (a new or changed picture) works them out again. */
  coversAt?: string;
  createdAt: string;
  updatedAt: string;
};

/** What a link opens: a frozen copy of the lesson (its boards in a blob), in the teacher's voice. */
export type Share = {
  id: "share";
  shareId: string;
  kind: "share";
  teacherId: string;
  teacherName: string;
  title: string;
  sessionId: string;
  blobName: string;
  voice?: string;
  boardCount: number;
  /** The exercise as published: a frozen copy of its questions (practice/exam/<examId>.json) and how it is marked. */
  exercise?: { examId: string; marking: Marking; count: number };
  closed?: boolean;
  /** A copy of a colleague's lesson: the link it was copied from (its pictures are served through that link). */
  sourceShareId?: string;
  createdAt: string;
  updatedAt: string;
};

/** One student's watching of one link. */
export type ShareView = {
  id: string; // view-<studentId>
  shareId: string;
  kind: "view";
  studentId: string;
  name: string;
  email: string;
  openedAt: string;
  lastAt: string;
  opens: number;
  /** Boards seen (0-based), each once. */
  seen: number[];
  total: number;
  completed: boolean;
  /** What they asked Aria while watching, and how they did on the checks in the lesson (the teacher's Insights). */
  asked?: AskedInLesson[];
  checks?: CheckInLesson[];
};

export type ShareViewRow = Pick<ShareView, "studentId" | "name" | "email" | "openedAt" | "lastAt" | "opens" | "completed"> & { percent: number; boardsSeen: number; total: number };

export type PublishedLesson = {
  title: string;
  teacherName: string;
  voice?: string;
  beats: unknown[];
  /** The exercise as students see it: no answers or schemes (lib/practice/rules.ts studentView). */
  exercise?: { questions: StudentQuestion[]; marking: Marking; topic: string; level: string };
};

const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A link id: 10 characters, no look-alikes (0/O, 1/l/I). */
export function newShareId(rand: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 10; i++) out += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return out;
}

export const isShareId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9]{10}$/.test(v);
export const isSessionId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(v);

/** How much of the lesson a student watched: boards seen out of all, 0–100. */
export function percentWatched(seen: number[], total: number, completed = false): number {
  if (completed) return 100;
  if (total <= 0) return 0;
  return Math.min(100, Math.round((new Set(seen).size / total) * 100));
}

/** A progress report applied to a view: the board counted once, the total kept, completed once true. */
export function applyProgress(view: ShareView, report: { index?: number; total?: number; completed?: boolean }, now: string): ShareView {
  const total = Number.isInteger(report.total) && (report.total as number) > 0 ? Math.min(500, report.total as number) : view.total;
  const index = Number.isInteger(report.index) && (report.index as number) >= 0 && (report.index as number) < Math.max(total, 1) ? (report.index as number) : null;
  const seen = index === null || view.seen.includes(index) ? view.seen : [...view.seen, index].sort((a, b) => a - b);
  return { ...view, total, seen, completed: view.completed || report.completed === true || (total > 0 && seen.length >= total), lastAt: now };
}

export function viewRow(v: ShareView): ShareViewRow {
  return { studentId: v.studentId, name: v.name, email: v.email, openedAt: v.openedAt, lastAt: v.lastAt, opens: v.opens, completed: v.completed, percent: percentWatched(v.seen, v.total, v.completed), boardsSeen: new Set(v.seen).size, total: v.total };
}

/** The lesson's pictures, served from the link (the teacher's pictures are private to the teacher). */
export function rewriteImageUrls(json: string, shareId: string): string {
  return json.split("/api/canvas-lecture/image/").join(`/api/l/${shareId}/image/`);
}

/** The boards that go out: in order, the hidden ones left out. */
export function publishedBeats<T>(beats: T[], hidden: number[]): T[] {
  const out = new Set(hidden);
  return beats.filter((_, i) => !out.has(i));
}

/** The teacher's edit request, bounded and trimmed; empty = none. */
export function cleanInstruction(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 800) : "";
}

/** A board's plan entry revised for an instruction (the board's words; the writer then redraws it). */
/** `boardNotes`: what the board writes as each sentence (`s`, 0-based) is said (lib/canvas/types.ts CanvasPlanBeat). */
export type BoardRevision = { title: string; script: string; brief: string; boardNotes?: Array<{ s: number; text: string }> };

export function cleanRevision(raw: unknown, before: BoardRevision): BoardRevision | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const script = str(r.script, 6000);
  if (script.length < 20) return null;
  const sentences = Math.max(1, (script.match(/[.!?](\s|$)/g) ?? []).length);
  const notes = Array.isArray(r.boardNotes)
    ? r.boardNotes.flatMap((n): Array<{ s: number; text: string }> => {
      if (!n || typeof n !== "object") return [];
      const x = n as Record<string, unknown>;
      const text = str(x.text, 200);
      const sIdx = typeof x.s === "number" && Number.isInteger(x.s) ? Math.max(0, Math.min(sentences - 1, x.s)) : -1;
      return text && sIdx >= 0 ? [{ s: sIdx, text }] : [];
    }).slice(0, 16)
    : undefined;
  return { title: str(r.title, 120) || before.title, script, brief: str(r.brief, 2000) || before.brief, ...(notes?.length ? { boardNotes: notes } : before.boardNotes ? { boardNotes: before.boardNotes } : {}) };
}

/** The voice key a teacher's next lesson is made in: their own voice when chosen and cloned, else the chosen teacher. */
export function lessonVoiceKey(p: Pick<TeacherProfile, "voice" | "lessonVoice" | "voiceMood"> | null | undefined, /** This lesson's own mood (chosen while making it), over the profile's. */ mood?: string | null): string | null {
  if (!p) return mood ? withMood(null, mood) : null;
  const base = p.lessonVoice === "own" ? p.voice?.key ?? null : p.lessonVoice && /^[a-z]{2,12}$/.test(p.lessonVoice) ? p.lessonVoice : null;
  return withMood(base, mood ?? p.voiceMood ?? "normal");
}
