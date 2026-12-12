/**
 * TEACHER MODE, PHASE 2: THE EXERCISE (owner brief 2026-12-09; memory teachers-mode). A lesson's exercise sheet: written
 * by Aria from the lesson, written like the teacher's own questions (an upload), or the teacher's questions used exactly.
 * Students answer typed or with photos of their working; it is marked by Aria, by the teacher, or by Aria and then
 * checked by the teacher. The questions are the practice engine's (lib/practice/types.ts StoredQuestion), so its paper,
 * its marker and its results screen are reused.
 *
 * Pure: the settings, the check of questions a model wrote or read out of an upload, submissions, final marks, and the
 * class's leaderboard. Tested in lib/anim/teachExercise.test.ts.
 */
import type { Difficulty, ExamResult, OptionKey, QuestionResult, StoredQuestion, Style } from "../practice/types";

export type ExerciseSource = "lesson" | "like" | "exact";
/** "ai": Aria marks and the student sees it at once. "teacher": the teacher marks. "ai-review": Aria marks, the teacher checks and releases. */
export type Marking = "ai" | "teacher" | "ai-review";

export type ExerciseSettings = { source: ExerciseSource; count: number; difficulty: "easy" | "balanced" | "hard"; styles: Style[]; marking: Marking };

/** The exercise on a teacher's lesson (TeachLesson.exercise). Its questions are a practice exam (practice/exam/<examId>.json). */
export type LessonExercise = {
  status: "writing" | "ready" | "failed" | "changing";
  settings: ExerciseSettings;
  examId?: string;
  error?: string;
  /** The teacher's changes asked in the exercise chat, newest last. */
  changes: Array<{ at: string; instruction: string; ok: boolean; error?: string }>;
  updatedAt: string;
};

/** A student's answers to a link's exercise, and their marks. */
export type Submission = {
  id: string; // sub-<studentId>
  shareId: string;
  kind: "submission";
  studentId: string;
  name: string;
  email: string;
  answers: Record<string, { choice?: string; text?: string }>;
  /** Photos of their working, kept for the teacher (blob names). */
  photos: string[];
  submittedAt: string;
  /** "marking": Aria is marking; "to-review": Aria marked, the teacher checks; "to-mark": the teacher marks; "released": the student sees it. */
  status: "marking" | "to-review" | "to-mark" | "released" | "failed";
  ai?: ExamResult;
  /** The teacher's own mark (and comment) for a question, over Aria's. */
  teacher?: Record<string, { awarded: number; comment?: string }>;
  releasedAt?: string;
};

export const STYLE_SET: Style[] = ["mcq", "short", "worked"];

export function cleanSettings(raw: unknown): ExerciseSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const source: ExerciseSource = r.source === "like" || r.source === "exact" ? r.source : "lesson";
  const count = Math.max(3, Math.min(15, Math.round(Number(r.count) || 8)));
  const difficulty = r.difficulty === "easy" || r.difficulty === "hard" ? r.difficulty : "balanced";
  const styles = (Array.isArray(r.styles) ? r.styles : []).filter((s): s is Style => STYLE_SET.includes(s as Style));
  const marking: Marking = r.marking === "teacher" || r.marking === "ai-review" ? r.marking : "ai";
  return { source, count, difficulty, styles: styles.length ? [...new Set(styles)] : ["mcq", "short"], marking };
}

const KEYS: OptionKey[] = ["A", "B", "C", "D"];
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v: unknown, lo: number, hi: number, dflt: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };

/**
 * Questions from a model (written, read out of an upload, or changed by the teacher's chat), made into the practice
 * engine's shape: ids q1…qN, an MCQ with four options and its key, parts that add up to the marks, and a mark scheme
 * the marker can use. A question that cannot be fixed is dropped; at most 15.
 */
/** The question itself asks for working or a drawing on paper (the answer's FORM, never its subject). */
export const ASKS_FOR_PAPER = /\b(show (all )?(your )?working|show your work|draw|sketch|construct|plot|label the diagram|complete the (diagram|graph|table)|on the grid|on graph paper)\b/i;

/** `paperOnlyWhenAsked`: a teacher's own sheet — a written answer goes on paper only when the question asks for it. */
export function cleanQuestions(raw: unknown, topic: string, rules: { paperOnlyWhenAsked?: boolean } = {}): StoredQuestion[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { questions?: unknown }).questions) ? (raw as { questions: unknown[] }).questions : [];
  const out: StoredQuestion[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object" || out.length >= 15) continue;
    const q = item as Record<string, unknown>;
    let stem = str(q.stem, 2000);
    if (stem.length < 3) continue;
    // The same question twice (a sheet read twice, a model repeating itself) is kept once.
    const key = stem.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const opts = (q.options && typeof q.options === "object" ? q.options : null) as Record<string, unknown> | null;
    const optionsOk = opts && KEYS.every((k) => str(opts[k], 400));
    const partsText = Array.isArray(q.parts) ? (q.parts as unknown[]).map((p) => (p && typeof p === "object" ? str((p as Record<string, unknown>).text, 1200) : "")).join(" ") : "";
    const wantsPaper = q.style === "worked" && (!rules.paperOnlyWhenAsked || ASKS_FOR_PAPER.test(`${stem} ${partsText}`));
    const style: Style = q.style === "mcq" && optionsOk ? "mcq" : wantsPaper ? "worked" : optionsOk && q.style !== "short" && q.style !== "worked" ? "mcq" : "short";
    // A teacher's multiple choice with fewer than four choices (the practice paper shows exactly A–D): its choices stay
    // in the question for the student to see, answered by its letter, rather than vanishing (QA 2026-12-12).
    const shortChoices = style === "short" && opts ? KEYS.filter((k) => str(opts[k], 400)).map((k) => `${k}) ${str(opts[k], 400)}`) : [];
    if (shortChoices.length >= 2 && !shortChoices.every((c) => stem.includes(c.slice(3)))) stem = `${stem}\n${shortChoices.join("   ")}\n(Write the letter of your answer.)`;
    const n = out.length + 1;
    const id = `q${n}`;
    const difficulty: Difficulty = q.difficulty === "easy" || q.difficulty === "hard" ? q.difficulty : "medium";
    const s = (q.scheme && typeof q.scheme === "object" ? q.scheme : {}) as Record<string, unknown>;
    const working = (Array.isArray(s.working) ? s.working : []).map((w) => str(w, 400)).filter(Boolean).slice(0, 12);
    const commonErrors = (Array.isArray(s.commonErrors) ? s.commonErrors : []).map((w) => str(w, 300)).filter(Boolean).slice(0, 6);
    if (style === "mcq") {
      const answer = KEYS.find((k) => k === str(s.answer ?? q.answer, 2).toUpperCase());
      if (!answer) continue;
      // The first point is the one-line reason the key is right (lib/practice/rules.ts markMcq reads it as "why").
      const given = Array.isArray(s.points) ? (s.points as unknown[]).map((p) => (p && typeof p === "object" ? str((p as Record<string, unknown>).text, 600) : "")).find((t) => t && !/^[A-D]\.?$/i.test(t)) : "";
      const why = given || working[0] || `${str(opts![answer], 400)} is the correct option.`;
      out.push({
        id, n, difficulty, style, marks: 1, subtopic: str(q.subtopic, 80) || topic, stem,
        options: { A: str(opts!.A, 400), B: str(opts!.B, 400), C: str(opts!.C, 400), D: str(opts!.D, 400) }, parts: [], answerOn: "screen",
        scheme: { id, answer, points: [{ label: "", text: why, marks: 1 }], working, commonErrors },
      });
      continue;
    }
    let parts = (Array.isArray(q.parts) ? q.parts : []).flatMap((p) => {
      if (!p || typeof p !== "object") return [];
      const x = p as Record<string, unknown>;
      return [{ label: str(x.label, 6), marks: int(x.marks, 1, 12, 1), text: str(x.text, 1200) }];
    }).slice(0, 6);
    if (!parts.length) parts = [{ label: "", marks: int(q.marks, 1, 12, style === "worked" ? 4 : 2), text: "" }];
    // The teacher's own sheet (read exactly): a one-part question's printed marks ("[1]") are its marks, whatever the
    // reading guessed (a three-choice question became 2 marks with a 1-mark scheme; QA 2026-12-12).
    const printed = rules.paperOnlyWhenAsked && parts.length === 1 ? stem.match(/\[(\d{1,2})\](?![\s\S]*\[\d{1,2}\])/) : null;
    if (printed) parts = [{ ...parts[0], marks: int(Number(printed[1]), 1, 12, parts[0].marks) }];
    const marks = parts.reduce((t, p) => t + p.marks, 0);
    let points = (Array.isArray(s.points) ? s.points : []).flatMap((p) => {
      if (!p || typeof p !== "object") return [];
      const x = p as Record<string, unknown>;
      const text = str(x.text, 600);
      return text ? [{ label: str(x.label, 6), text, marks: int(x.marks, 1, 12, 1) }] : [];
    }).slice(0, 12);
    // A scheme is what the marker reads: without one the question cannot be marked fairly.
    if (!points.length && !working.length) continue;
    if (!points.length) points = [{ label: "", text: working.join(" "), marks }];
    out.push({ id, n, difficulty, style, marks, subtopic: str(q.subtopic, 80) || topic, stem, parts, answerOn: style === "worked" ? "paper" : "screen", scheme: { id, points, working, commonErrors } });
  }
  return out;
}

/** The mark a student ends with for each question: the teacher's where given, else Aria's. */
export function finalResults(sub: Pick<Submission, "ai" | "teacher"> & { answers?: Submission["answers"] }, questions: Array<Pick<StoredQuestion, "id" | "marks">>): QuestionResult[] {
  return questions.map((q) => {
    const ai = sub.ai?.results.find((r) => r.id === q.id);
    const t = sub.teacher?.[q.id];
    const max = ai?.max ?? q.marks;
    const awarded = t ? Math.max(0, Math.min(max, Math.round(t.awarded))) : ai?.awarded ?? 0;
    return {
      id: q.id, max, awarded, correct: awarded >= max,
      // What they wrote: as Aria read it, else as they typed it (a sheet the teacher marks alone).
      studentAnswer: ai?.studentAnswer || sub.answers?.[q.id]?.choice || sub.answers?.[q.id]?.text || "",
      feedback: t?.comment?.trim() || ai?.feedback || "",
      ...(ai?.firstError ? { firstError: ai.firstError } : {}),
      correctWorking: ai?.correctWorking ?? [],
      ...(ai?.readConfidence ? { readConfidence: ai.readConfidence } : {}),
    };
  });
}

export function scoreOf(results: QuestionResult[]): { total: number; max: number; percent: number } {
  const total = results.reduce((t, r) => t + r.awarded, 0);
  const max = results.reduce((t, r) => t + r.max, 0);
  return { total, max, percent: max ? Math.round((total / max) * 1000) / 10 : 0 };
}

/** What the student is shown: marks once released (or at once when Aria marks alone). */
export function studentCanSee(sub: Pick<Submission, "status">): boolean {
  return sub.status === "released";
}

/** The status a fresh submission takes once Aria has marked it (or straight away, when the teacher marks). */
export function statusAfterAi(marking: Marking): Submission["status"] {
  return marking === "ai" ? "released" : marking === "ai-review" ? "to-review" : "to-mark";
}

export type LeaderRow = { studentId: string; name: string; watched: number; score: number | null; status: Submission["status"] | "not-submitted"; rank: number };

/**
 * The class's leaderboard: by exercise score (released or marked), then how much of the lesson they watched. A student
 * with no marked work ranks after those with marks. Ties share a rank.
 */
export function leaderboard(views: Array<{ studentId: string; name: string; percent: number }>, subs: Array<{ studentId: string; name: string; status: Submission["status"]; percent: number | null }>): LeaderRow[] {
  const byId = new Map<string, LeaderRow>();
  for (const v of views) byId.set(v.studentId, { studentId: v.studentId, name: v.name, watched: v.percent, score: null, status: "not-submitted", rank: 0 });
  for (const s of subs) {
    const row = byId.get(s.studentId) ?? { studentId: s.studentId, name: s.name, watched: 0, score: null, status: "not-submitted" as const, rank: 0 };
    byId.set(s.studentId, { ...row, status: s.status, score: s.percent });
  }
  const rows = [...byId.values()].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.watched - a.watched || a.name.localeCompare(b.name));
  let rank = 0;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (!prev || prev.score !== r.score || prev.watched !== r.watched) rank = i + 1;
    r.rank = rank;
  });
  return rows;
}

/**
 * "QUESTIONS LIKE MINE" MUST NOT BE MINE (QA 2026-12-12: the writer, told never to copy, still returned the teacher's
 * own "key 23, h(k) = k mod 7" as question 1). The teacher's sheet split into its questions; a written question that
 * reuses one's numbers is a copy (its index returned) and is written again.
 */
export function copiedFromSheet(questions: Array<Pick<StoredQuestion, "stem" | "parts" | "options">>, sheet: string): number[] {
  const words = (t: string) => new Set(t.toLowerCase().replace(/\$[^$]*\$/g, " ").match(/[a-z]{4,}/g) ?? []);
  const numbers = (t: string) => new Set((t.match(/\d+(?:\.\d+)?/g) ?? []).filter((n) => n.length > 0));
  // Its questions, however the file came through: numbered ("1.", "1)", "Q1", "**1.**" from a photo's transcript) or
  // paragraphs between blank lines.
  const plain = sheet.replace(/[*_#`]/g, "");
  const numbered = plain.split(/\n\s*(?=(?:Q(?:uestion)?\s*)?\d{1,2}[.):]\s)/i);
  const chunks = [...numbered, ...plain.split(/\n\s*\n/)].map((c) => c.replace(/^\s*(?:Q(?:uestion)?\s*)?\d{1,2}[.):]\s*/i, "")).filter((c) => c.trim().length > 15 && c.length < 1200);
  const out: number[] = [];
  questions.forEach((q, i) => {
    const text = `${q.stem} ${q.parts.map((p) => p.text).join(" ")} ${Object.values(q.options ?? {}).join(" ")}`;
    const qw = words(text), qn = numbers(text.replace(/\[\d+\]/g, ""));
    const copy = chunks.some((c) => {
      const cw = words(c), cn = numbers(c.replace(/\[\d+\]/g, ""));
      const sharedWords = [...qw].filter((w) => cw.has(w)).length / Math.max(1, Math.min(qw.size, cw.size));
      // A question in the same style shares the topic's words ("hash table", "linear probing"): only reused NUMBERS
      // make it a copy — all of a question's own numbers, or most words together with half of them.
      const sharedNumbers = cn.size >= 2 && [...cn].every((n) => qn.has(n));
      const someNumbers = cn.size > 0 && [...cn].filter((n) => qn.has(n)).length >= Math.ceil(cn.size / 2);
      return sharedNumbers || (sharedWords >= 0.85 && someNumbers);
    });
    if (copy) out.push(i);
  });
  return out;
}
