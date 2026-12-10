/**
 * TEACHER MODE: CLASSES, INSIGHTS, PARENTS AND SCHOOLS (owner 2026-12-10, "do 1, 2, 5"; memory teachers-mode).
 *
 * 1. A class: a name and a 6-character join code; students join once (/c/<code>); the teacher assigns lessons to it,
 *    each with an optional due date; the marks book (watched %, exercise score, late) exports as a CSV for Excel.
 * 2. Insights on a lesson: how far the class got board by board, what they asked Aria and where, the checks in the
 *    lesson they got wrong, the exercise questions most missed, and a brief for a re-teach lesson.
 * 5. A WhatsApp share, a private report link for a student's parents, and a school where teachers share lessons.
 *
 * Pure: the shapes and the rules. Stored by lib/teach/store.ts; tested in lib/anim/teachClasses.test.ts.
 */

/** A lesson given to a class: its link, and when it is due (an ISO date, or none). */
export type Assignment = { lessonId: string; shareId: string; title: string; dueAt?: string; assignedAt: string };

export type TeachClass = {
  id: string; // class-<code>
  teacherId: string;
  kind: "class";
  code: string;
  name: string;
  subject?: string;
  assignments: Assignment[];
  /** Each student's private parent-report token (a revoked one is removed). */
  reports?: Record<string, string>;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
};

/** The class as a student reaches it by its code (teach-shares, partition `class:<code>`). */
export type ClassHead = { id: "class"; shareId: string; kind: "classhead"; code: string; teacherId: string; teacherName: string; name: string; subject?: string; assignments: Assignment[]; archived?: boolean; updatedAt: string };
export type ClassMember = { id: string; shareId: string; kind: "member"; code: string; studentId: string; name: string; email: string; joinedAt: string };

export type School = { id: "school"; shareId: string; kind: "school"; code: string; name: string; createdBy: string; createdAt: string };
export type SchoolTeacher = { id: string; shareId: string; kind: "schoolteacher"; code: string; teacherId: string; name: string; subject?: string; joinedAt: string };
/** A lesson a teacher put in the school's library: any teacher of the school can copy it into their own lessons. */
export type SchoolLesson = { id: string; shareId: string; kind: "schoollesson"; code: string; lessonShareId: string; title: string; teacherId: string; teacherName: string; subject?: string; boards: number; hasExercise: boolean; addedAt: string };

/** A private link that shows one student's progress to their parents, without signing in. */
export type ReportToken = { id: "report"; shareId: string; kind: "report"; token: string; teacherId: string; code: string; studentId: string; studentName: string; createdAt: string; revoked?: boolean };

/** What a student asked Aria during a lesson (the board it was on), and how they did on the checks inside it. */
export type AskedInLesson = { index: number; question: string; at: string };
export type CheckInLesson = { index: number; correct: boolean; question?: string; at: string };

/** Aria's reading of a lesson's questions and results, kept until the class's numbers change. */
export type LessonInsightsAi = {
  stamp: string;
  at: string;
  summary: string;
  groups: Array<{ theme: string; count: number; boards: number[]; examples: string[] }>;
  reteach: string[];
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A class or school code: 6 characters, capitals and digits, no look-alikes (0/O, 1/I). */
export function newCode(rand: () => number = Math.random, length = 6): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return out;
}

/** A code as typed ("k7p 2qx" → "K7P2QX"), or "" when it cannot be one. */
export function cleanCode(v: unknown, length = 6): string {
  if (typeof v !== "string") return "";
  const c = v.toUpperCase().replace(/[\s-]/g, "");
  return c.length === length && [...c].every((ch) => CODE_ALPHABET.includes(ch)) ? c : "";
}

export const isCode = (v: unknown, length = 6): v is string => cleanCode(v, length) === v;

/** A report token: 16 characters. */
export const newToken = (rand: () => number = Math.random) => newCode(rand, 16);

/** A class or school name, bounded; "" = none. */
export const cleanName = (v: unknown, max = 60) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A due date as the teacher picked it ("2026-12-14" or a full ISO time) → the end of that day in UTC, or undefined. */
export function cleanDue(v: unknown): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? `${v.trim()}T23:59:00.000Z` : v.trim();
  const t = Date.parse(day);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

export type DueState = "done" | "late" | "due-soon" | "open" | "no-date";

/** Where a student is on an assignment: done (watched it all), late (due date passed), due within 2 days, open. */
export function dueState(dueAt: string | undefined, completed: boolean, now = Date.now()): DueState {
  if (completed) return "done";
  if (!dueAt) return "no-date";
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return "no-date";
  if (now > due) return "late";
  return due - now <= 2 * 86_400_000 ? "due-soon" : "open";
}

/** "Due today", "Due tomorrow", "Due Fri 12 Dec", "3 days late". */
export function dueLabel(dueAt: string | undefined, now = Date.now()): string {
  if (!dueAt) return "No due date";
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return "No due date";
  const day = (t: number) => Math.floor(t / 86_400_000);
  const d = day(due) - day(now);
  if (now > due) return d === 0 ? "Due today (passed)" : `${-d} day${d === -1 ? "" : "s"} late`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due ${new Date(due).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`;
}

/** One student's line on one assignment, as the marks book and the parent report show it. */
export type Mark = { watched: number; completed: boolean; opened: boolean; score: number | null; exercise: "none" | "not-done" | "handed-in" | "marked"; state: DueState };

export type AssignmentData = {
  assignment: Assignment;
  views: Array<{ studentId: string; percent: number; completed: boolean }>;
  subs: Array<{ studentId: string; status: string; percent: number | null }>;
  hasExercise: boolean;
};

export function markOf(data: AssignmentData, studentId: string, now = Date.now()): Mark {
  const v = data.views.find((x) => x.studentId === studentId);
  const s = data.subs.find((x) => x.studentId === studentId);
  const completed = Boolean(v?.completed || (v && v.percent >= 100));
  const exercise: Mark["exercise"] = !data.hasExercise ? "none" : !s ? "not-done" : s.status === "released" ? "marked" : "handed-in";
  return { watched: v?.percent ?? 0, completed, opened: Boolean(v), score: s && s.status === "released" ? s.percent : null, exercise, state: dueState(data.assignment.dueAt, completed, now) };
}

export type BookRow = { studentId: string; name: string; email: string; marks: Mark[]; average: { watched: number; score: number | null }; late: number };

/** The class's marks book: every member × every assignment (newest assignment first), with their averages. */
export function marksBook(members: Array<Pick<ClassMember, "studentId" | "name" | "email">>, data: AssignmentData[], now = Date.now()): BookRow[] {
  return members.map((m) => {
    const marks = data.map((d) => markOf(d, m.studentId, now));
    const scores = marks.map((k) => k.score).filter((x): x is number => x !== null);
    return {
      studentId: m.studentId, name: m.name, email: m.email, marks,
      average: { watched: marks.length ? Math.round(marks.reduce((t, k) => t + k.watched, 0) / marks.length) : 0, score: scores.length ? Math.round(scores.reduce((t, x) => t + x, 0) / scores.length) : null },
      late: marks.filter((k) => k.state === "late").length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** How the class is doing on one assignment: done, late, not opened, and the average score. */
export function assignmentSummary(data: AssignmentData, memberIds: string[], now = Date.now()) {
  const marks = memberIds.map((id) => markOf(data, id, now));
  const scores = marks.map((m) => m.score).filter((x): x is number => x !== null);
  return {
    total: memberIds.length,
    done: marks.filter((m) => m.completed).length,
    late: marks.filter((m) => m.state === "late").length,
    notOpened: marks.filter((m) => !m.opened).length,
    handedIn: marks.filter((m) => m.exercise === "handed-in" || m.exercise === "marked").length,
    averageScore: scores.length ? Math.round(scores.reduce((t, x) => t + x, 0) / scores.length) : null,
  };
}

const csvCell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  // A cell that starts like a formula is quoted with a leading apostrophe (Excel would run it).
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The marks book as a CSV (opens in Excel and Google Sheets): a watched % and a score column per assignment. */
export function marksCsv(className: string, assignments: Assignment[], rows: BookRow[]): string {
  const head = ["Student", "Email", ...assignments.flatMap((a) => [`${a.title} - watched %`, `${a.title} - score %`, `${a.title} - status`]), "Average watched %", "Average score %", "Late"];
  const STATUS: Record<DueState, string> = { done: "Done", late: "Late", "due-soon": "Due soon", open: "Open", "no-date": "Open" };
  const lines = rows.map((r) => [r.name, r.email, ...r.marks.flatMap((m) => [m.watched, m.score, m.opened ? STATUS[m.state] : m.state === "late" ? "Late (not opened)" : "Not opened"]), r.average.watched, r.average.score, r.late]);
  return [`Class: ${className}`, head, ...lines].map((l) => (typeof l === "string" ? csvCell(l) : l.map(csvCell).join(","))).join("\r\n") + "\r\n";
}

/** How many students reached each board (the first board counts everyone who opened the lesson). */
export function boardFunnel(views: Array<{ seen: number[]; completed: boolean }>, total: number): number[] {
  const out = Array.from({ length: Math.max(0, total) }, () => 0);
  for (const v of views) {
    const seen = new Set(v.seen);
    for (let i = 0; i < out.length; i++) if (v.completed || seen.has(i) || (i === 0 && (v.seen.length > 0 || v.completed))) out[i] += 1;
  }
  // Everyone who opened it is on board 1, even if their first report never came.
  if (out.length) out[0] = Math.max(out[0], views.length);
  return out;
}

/** The board where the most students stopped (the biggest fall from one board to the next), or null. */
export function biggestDrop(funnel: number[]): { index: number; lost: number } | null {
  let best: { index: number; lost: number } | null = null;
  for (let i = 1; i < funnel.length; i++) {
    const lost = funnel[i - 1] - funnel[i];
    if (lost > 0 && (!best || lost > best.lost)) best = { index: i, lost };
  }
  return best;
}

/** A question as kept: one line, bounded; "" when it is not a question worth keeping. */
export function cleanAsked(v: unknown): string {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  return s.length >= 3 ? s : "";
}

/** A list kept to its newest `max` entries. */
export const capped = <T,>(list: T[], max: number) => (list.length > max ? list.slice(list.length - max) : list);

/** The stamp the AI reading of a lesson is kept under: it is read again only when there is something new. */
export function insightsStamp(questions: number, checks: number, submissions: number, students: number): string {
  return `q${questions}-c${checks}-s${submissions}-v${students}`;
}

/** Aria's reading made safe: a short summary, at most 6 themes, at most 5 re-teach points. */
export function cleanInsightsAi(raw: unknown, stamp: string, boards: number): LessonInsightsAi | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const summary = str(r.summary, 600);
  const groups = (Array.isArray(r.groups) ? r.groups : []).flatMap((g): LessonInsightsAi["groups"] => {
    if (!g || typeof g !== "object") return [];
    const x = g as Record<string, unknown>;
    const theme = str(x.theme, 120);
    if (!theme) return [];
    const count = Math.max(1, Math.min(999, Math.round(Number(x.count) || 1)));
    const idx = (Array.isArray(x.boards) ? x.boards : []).map((b) => Math.round(Number(b)) - 1).filter((b) => Number.isInteger(b) && b >= 0 && b < boards);
    const examples = (Array.isArray(x.examples) ? x.examples : []).map((e) => str(e, 200)).filter(Boolean).slice(0, 3);
    return [{ theme, count, boards: [...new Set(idx)].slice(0, 4), examples }];
  }).slice(0, 6);
  const reteach = (Array.isArray(r.reteach) ? r.reteach : []).map((p) => str(p, 200)).filter(Boolean).slice(0, 5);
  if (!summary && !groups.length) return null;
  return { stamp, at: new Date().toISOString(), summary, groups, reteach };
}

/** The brief a re-teach lesson is planned from: what the class found hard, in the teacher's words to Aria. */
export function reteachBrief(title: string, points: string[], className?: string): string {
  const list = points.filter(Boolean).slice(0, 5);
  return [
    `A short re-teach lesson after "${title}"${className ? ` for ${className}` : ""}.`,
    list.length ? `My students found these hard: ${list.map((p) => p.replace(/[.\s]+$/, "")).join("; ")}.` : "",
    "Teach just these points again, more slowly and with fresh examples, then check they understood.",
  ].filter(Boolean).join(" ");
}

/** A WhatsApp share of `text` (wa.me opens the app on a phone and WhatsApp Web on a computer). */
export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** Google Classroom's own share button: the teacher picks the class and posts the link there. */
export const classroomUrl = (url: string, title: string) => `https://classroom.google.com/share?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`;

/** The message a teacher sends to remind the class about an assignment. */
export function reminderText(a: Pick<Assignment, "title" | "dueAt">, link: string, teacherName: string, now = Date.now()): string {
  const due = a.dueAt ? ` ${dueLabel(a.dueAt, now).replace(/^Due/, "It's due")}.` : "";
  return `Reminder from ${teacherName}: please watch "${a.title}" and do its exercise.${due}\n${link}`;
}

/** What a parent sees: how their child has done on the class's assignments, and in the last 7 days. */
export type ParentReport = {
  studentName: string; className: string; teacherName: string; subject?: string;
  assignments: Array<{ title: string; dueAt?: string; watched: number; score: number | null; state: DueState; exercise: Mark["exercise"] }>;
  summary: { assigned: number; done: number; late: number; averageScore: number | null; thisWeek: number };
};

export function parentReport(input: { studentName: string; className: string; teacherName: string; subject?: string; data: AssignmentData[]; studentId: string; activity: string[] }, now = Date.now()): ParentReport {
  const rows = input.data.map((d) => ({ d, m: markOf(d, input.studentId, now) }));
  const scores = rows.map((r) => r.m.score).filter((x): x is number => x !== null);
  return {
    studentName: input.studentName, className: input.className, teacherName: input.teacherName, ...(input.subject ? { subject: input.subject } : {}),
    assignments: rows.map(({ d, m }) => ({ title: d.assignment.title, ...(d.assignment.dueAt ? { dueAt: d.assignment.dueAt } : {}), watched: m.watched, score: m.score, state: m.state, exercise: m.exercise })),
    summary: {
      assigned: rows.length,
      done: rows.filter((r) => r.m.completed).length,
      late: rows.filter((r) => r.m.state === "late").length,
      averageScore: scores.length ? Math.round(scores.reduce((t, x) => t + x, 0) / scores.length) : null,
      thisWeek: input.activity.filter((t) => now - Date.parse(t) <= 7 * 86_400_000).length,
    },
  };
}
