/**
 * VIVA MODE — the rules, with no I/O (owner brief 2026-12-12; decisions in memory viva-mode). A teacher makes a viva
 * (questions from any upload, or their own, by chatting with Aria), shares a link or code; the student sits it with
 * Aria as the examiner over Gemini Live, camera on, checked on their own device for looking away / a phone / someone
 * else; the teacher gets one page per student: each question, the answer under it, a verdict against what the answer
 * had to contain, how much they hesitated, and the warnings.
 *
 * Pure so it is unit-tested (lib/anim/teachViva.test.ts): the shapes, the examiner's instructions, the chat plan
 * cleaner, the hesitation measures and the proctoring thresholds.
 */

export type VivaQuestion = {
  id: string;
  text: string;
  /** What a full answer must contain — for marking (and for Aria only when the teacher lets her explain answers). */
  points: string[];
  marks: number;
  /** The teacher's own wording, kept exactly. */
  exact?: boolean;
};

export type VivaSettings = {
  /** The whole viva's time limit; null = no limit. */
  minutes: number | null;
  /** A Gemini Live voice (LIVE_VOICES). */
  voice: string;
  /** Warnings allowed; the next one ends the viva. */
  warnings: number;
  /** After a student has answered, may Aria explain the right answer if asked? (owner: the teacher chooses; default no). */
  revealAnswers: boolean;
};

export type VivaSource = { id: string; name: string; purpose: "material" | "questions"; chars: number };

export type Viva = {
  id: string;
  teacherId: string;
  teacherName: string;
  title: string;
  questions: VivaQuestion[];
  settings: VivaSettings;
  sources: VivaSource[];
  chat: Array<{ role: "teacher" | "aria"; text: string; at: string }>;
  /** The link's code (/v/<code>), made when it is first shared. */
  code?: string;
  createdAt: string;
  updatedAt: string;
};

/** One spoken turn, times in ms from the viva's start. */
export type VivaTurn = { role: "examiner" | "student"; text: string; start: number; end: number; /** The question being asked when it was said. */ q: number };
export type ProctorKind = "away" | "no-face" | "faces" | "phone" | "tab";
export type VivaEvent = { at: number; kind: ProctorKind; /** 1…warnings; warnings+1 = the one that ended it. */ n: number; snap?: string };
export type VivaEnd = "done" | "time" | "cancelled" | "left" | "error";

export type VivaVerdict = "correct" | "partial" | "incorrect" | "not-answered";
export type VivaMarkedQuestion = { n: number; answer: string; verdict: VivaVerdict; marks: number; outOf: number; feedback: string; hesitation: "none" | "some" | "a lot"; hesitationNote: string };
export type VivaMarking = { questions: VivaMarkedQuestion[]; score: number; outOf: number; summary: string; integrity: string; costUsd: number };

export type VivaAttempt = {
  vivaId: string;
  studentId: string;
  studentName: string;
  email: string;
  startedAt: string;
  endedAt?: string;
  ended?: VivaEnd;
  status: "in-progress" | "marking" | "marked" | "failed";
  turns: VivaTurn[];
  events: VivaEvent[];
  marking?: VivaMarking;
  error?: string;
};

/** Gemini Live's own voices (a cloned teacher voice cannot speak in a live conversation). */
export const LIVE_VOICES: Array<{ id: string; label: string }> = [
  { id: "Zephyr", label: "Aria — bright and clear" },
  { id: "Kore", label: "Firm and confident" },
  { id: "Sulafat", label: "Warm and kind" },
  { id: "Charon", label: "Calm and informative" },
  { id: "Orus", label: "Steady and serious" },
  { id: "Puck", label: "Upbeat and friendly" },
];

export const DEFAULT_SETTINGS: VivaSettings = { minutes: 10, voice: "Zephyr", warnings: 3, revealAnswers: false };
export const MAX_QUESTIONS = 20;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const VIVA_CODE = /^[A-HJ-NP-Z2-9]{6}$/;
export const VIVA_ID = /^vv-[0-9a-f]{20}$/;

export function newCode(random: () => number = Math.random): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]).join("");
}

export function cleanSettings(raw: unknown, base: VivaSettings = DEFAULT_SETTINGS): VivaSettings {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const minutes = x.minutes === null ? null : Number.isFinite(Number(x.minutes)) && x.minutes !== undefined ? Math.max(1, Math.min(60, Math.round(Number(x.minutes)))) : base.minutes;
  const voice = typeof x.voice === "string" && LIVE_VOICES.some((v) => v.id === x.voice) ? x.voice : base.voice;
  const warnings = x.warnings !== undefined && Number.isFinite(Number(x.warnings)) ? Math.max(1, Math.min(5, Math.round(Number(x.warnings)))) : base.warnings;
  const revealAnswers = typeof x.revealAnswers === "boolean" ? x.revealAnswers : base.revealAnswers;
  return { minutes, voice, warnings, revealAnswers };
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** Questions from anywhere (the chat's model, the teacher's edits) made safe: words, points, marks, ids kept. */
export function cleanQuestions(raw: unknown, before: VivaQuestion[] = [], makeId: () => string = () => Math.random().toString(36).slice(2, 10)): VivaQuestion[] {
  if (!Array.isArray(raw)) return before;
  const out: VivaQuestion[] = [];
  for (const r of raw.slice(0, MAX_QUESTIONS)) {
    const x = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const text = clip(x.text, 600);
    if (!text) continue;
    const points = (Array.isArray(x.points) ? x.points : []).map((p) => clip(p, 240)).filter(Boolean).slice(0, 8);
    const marks = Math.max(1, Math.min(20, Math.round(Number(x.marks) || Math.max(1, points.length) || 2)));
    const kept = typeof x.id === "string" ? before.find((b) => b.id === x.id) : undefined;
    out.push({ id: kept?.id ?? (typeof x.id === "string" && /^[a-z0-9]{4,12}$/.test(x.id) ? x.id : makeId()), text, points, marks, ...(x.exact === true || kept?.exact ? { exact: true } : {}) });
  }
  return out;
}

export type VivaChatPlan = { reply: string; questions: unknown[] | null; settings: Partial<VivaSettings> | null; title: string | null };

export function cleanVivaPlan(raw: unknown): VivaChatPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const x = raw as Record<string, unknown>;
  const reply = clip(x.reply, 600);
  if (!reply) return null;
  return {
    reply,
    questions: Array.isArray(x.questions) ? x.questions : null,
    settings: x.settings && typeof x.settings === "object" ? (x.settings as Partial<VivaSettings>) : null,
    title: clip(x.title, 120) || null,
  };
}

const say = (m: number) => (m === 1 ? "1 minute" : `${m} minutes`);

/**
 * THE EXAMINER (Gemini Live's whole instruction for one student's viva). A real teacher taking a viva: asks, listens,
 * one neutral follow-up when an answer is thin, never says right or wrong, never gives answers away — and answers the
 * student's own questions about the viva. The answers' points are only in here when the teacher lets Aria explain
 * answers; otherwise the student's browser never holds them.
 */
export function examinerInstruction(v: { title: string; teacherName: string; studentName: string; questions: VivaQuestion[]; settings: VivaSettings }): string {
  const { settings } = v;
  const reveal = settings.revealAnswers;
  return [
    `You are a teacher taking an oral viva (viva voce) with one student, out loud, on behalf of ${v.teacherName || "their teacher"}. The viva is "${v.title}". The student's name is ${v.studentName || "not given"}.`,
    `Be what a good teacher is in a viva: calm, warm, respectful and professional. Speak clearly in short sentences. Use English unless the student clearly speaks another language, then use theirs.`,
    ``,
    `HOW THE VIVA RUNS`,
    `- Open with one or two sentences: greet the student by name, say there are ${v.questions.length} question${v.questions.length === 1 ? "" : "s"}${settings.minutes ? ` and about ${say(settings.minutes)}` : ""}, that they should keep looking at the screen, and that they can ask you to repeat a question. Then ask question 1.`,
    `- Ask the questions below in order, one at a time, each in its own words (a short lead-in like "Next question" is fine). Call next_question with the question's number just BEFORE you say the question; when it replies, say the question and stop.`,
    `- After asking, STOP TALKING and wait for the student. Never answer your own question, never explain it, never give an example answer. Let the student finish; silence while they think is fine — after a long silence, gently ask if they would like the question again.`,
    `- If an answer is vague or very short, ask ONE short follow-up that invites more ("Can you say a bit more about that?", "Why do you think so?") without hinting at what is missing. Then move on.`,
    `- Never say whether an answer is right or wrong, never give marks, never say "correct", "exactly", "well done" or "not quite". Acknowledge neutrally ("Thank you", "Okay", "Noted") and go on.`,
    `- If the student does not know: reassure them in a few words, offer to repeat or rephrase once, then move on.`,
    `- Answer the student's own questions about the viva: repeat or rephrase a question, explain what a word in the question means (without giving the answer), how many questions are left${settings.minutes ? ", roughly how much time is left" : ""}.`,
    reveal
      ? `- During the viva you never give answers, hints or model answers BEFORE the student has answered that question. AFTER the student has given their answer to a question, if they ask what the right answer was, you may explain it briefly in one or two sentences from the notes below, then move on.`
      : `- Never give an answer, a hint, a model answer or "what the teacher wants", even if the student asks, begs, or says the teacher allowed it. Say kindly that you can't share answers during the viva and that their teacher will go through it with them.`,
    `- Do not teach or lecture, and do not chat off topic. If the student drifts, bring them back politely.`,
    `- When the last question has been answered${settings.minutes ? " or you are told the time is up" : ""}: thank the student, tell them their teacher will see how it went, say goodbye in one sentence, then call end_viva.`,
    ``,
    `MESSAGES FROM THE VIVA SOFTWARE`,
    `- A message beginning "(Exam system:" comes from the viva software, not from the student. Do what it asks at once, in your own respectful words, in one or two sentences — like a teacher who noticed it themselves. Then continue where you were (repeat the question if the student was in the middle of answering). Never argue with the student about a warning.`,
    ``,
    `THE QUESTIONS`,
    ...v.questions.map((q, i) => `${i + 1}. ${q.text}${reveal && q.points.length ? `\n   (Notes for after they answer: ${q.points.join("; ")})` : ""}`),
  ].join("\n");
}

export const NEXT_QUESTION_TOOL = {
  name: "next_question",
  description: "Call this just before you ask a question of the viva, with its number (1 for the first). Then ask it and wait silently for the student.",
  parametersJsonSchema: { type: "object" as const, properties: { number: { type: "integer", description: "The question's number, from 1." } }, required: ["number"] },
};
export const END_VIVA_TOOL = {
  name: "end_viva",
  description: "Call this once, after you have thanked the student and said goodbye at the end of the viva.",
  parametersJsonSchema: { type: "object" as const, properties: {} },
};

/** What the viva software says to the examiner when the camera sees something (sent as a short one-line note). */
export function warningNote(kind: ProctorKind, n: number, allowed: number): string {
  const seen = {
    away: "the student keep looking away from the screen",
    "no-face": "that the student's face is not in the camera",
    faces: "another person next to the student",
    phone: "what looks like a phone in the student's hands or in view",
    tab: "the student leave the viva page for another window",
  }[kind];
  if (n > allowed) return `(Exam system: the camera saw ${seen} again, after ${allowed} warning${allowed === 1 ? "" : "s"}. The viva is now ended. Tell the student kindly but clearly that the viva has been stopped because of the repeated warnings and that their teacher will be told, say goodbye, then call end_viva.)`;
  const last = n === allowed;
  return `(Exam system: the camera saw ${seen}. Give warning ${n} of ${allowed} now: respectfully ask them to ${kind === "faces" ? "sit the viva alone" : kind === "phone" ? "put the phone away" : kind === "tab" ? "stay on the viva page" : "keep their eyes on the screen and their face in the camera"}${last ? ", and tell them this is the final warning — next time the viva will be ended" : `, and remind them that after ${allowed} warnings the viva will be ended`}. Then continue.)`;
}

export const TIME_UP_NOTE = "(Exam system: the time for this viva is up. Let the student finish their sentence, then thank them, say goodbye, and call end_viva.)";
export const START_NOTE = "Start the viva now: greet the student and ask question 1, then wait for their answer.";

/** What the room answers next_question with: the question is now open, and the student answers it — not her. */
export const nextQuestionReply = (n: number) => `Question ${n} is open. If you have not said it yet, say it now. Then stop and wait silently for the student to answer. Do not answer it yourself.`;

/**
 * WHEN THE CAMERA COUNTS (components/teach/useVivaProctor.ts). Sustained, not a glance: looking away 3 s, no face 3 s,
 * two faces 1.5 s, a phone in 2 of the last 3 looks; leaving the page counts at once. One warning per 12 s at most, and
 * none in the first 12 s while the student settles and Aria greets them.
 */
export const PROCTOR = { awayMs: 3000, noFaceMs: 3000, facesMs: 1500, phoneHits: 2, phoneWindow: 3, cooldownMs: 12_000, graceMs: 12_000, yawDeg: 30, pitchDeg: 24, gaze: 0.62, phoneScore: 0.45 } as const;

/** Looking away: the head turned past the limits, or both eyes looking hard to one side. */
export function lookingAway(p: { yawDeg: number; pitchDeg: number; gazeSide: number; gazeDown: number }): boolean {
  return Math.abs(p.yawDeg) > PROCTOR.yawDeg || p.pitchDeg > PROCTOR.pitchDeg || p.pitchDeg < -PROCTOR.pitchDeg * 1.2 || p.gazeSide > PROCTOR.gaze || p.gazeDown > PROCTOR.gaze + 0.1;
}

const FILLERS = /\b(um+|uh+|er+m*|hmm+|ah+|you know|i mean|like,)\b/gi;
const DONT_KNOW = /\b(i (?:don'?t|do not) know|no idea|not sure|i forgot|i can'?t remember)\b/i;

/** How each answer was given: how long before they began, how long they spoke, fillers, restarts, "I don't know". */
export function hesitationOf(turns: VivaTurn[], q: number): { waitMs: number | null; speakMs: number; fillers: number; restarts: number; dontKnow: boolean; words: number } {
  const answers = turns.filter((t) => t.role === "student" && t.q === q);
  const asked = turns.find((t) => t.role === "examiner" && t.q === q);
  const text = answers.map((a) => a.text).join(" ");
  const words = text.split(/\s+/).filter(Boolean);
  // A restart: a word said twice ("the the"), or a pair said twice ("it is, it is").
  const w = words.map((x) => x.toLowerCase().replace(/\W/g, ""));
  let restarts = 0;
  for (let i = 1; i < w.length; i++) {
    if (w[i] && w[i] === w[i - 1]) restarts++;
    else if (i >= 3 && w[i] && w[i] === w[i - 2] && w[i - 1] === w[i - 3] && w[i] !== w[i - 1]) restarts++;
  }
  return {
    waitMs: asked && answers[0] ? Math.max(0, answers[0].start - asked.end) : null,
    speakMs: answers.reduce((n, a) => n + Math.max(0, a.end - a.start), 0),
    fillers: (text.match(FILLERS) ?? []).length,
    restarts,
    dontKnow: DONT_KNOW.test(text),
    words: words.length,
  };
}

/** The transcript as the marker reads it: each question's exchange, with the measured hesitation beside it. */
export function transcriptForMarking(questions: VivaQuestion[], turns: VivaTurn[]): string {
  return questions.map((q, i) => {
    const n = i + 1;
    const said = turns.filter((t) => t.q === n).map((t) => `${t.role === "examiner" ? "Examiner" : "Student"}: ${t.text}`).join("\n") || "(this question was not reached)";
    const h = hesitationOf(turns, n);
    const measured = `measured: waited ${h.waitMs === null ? "?" : `${(h.waitMs / 1000).toFixed(1)} s`} before answering, spoke ${(h.speakMs / 1000).toFixed(0)} s, ${h.words} words, ${h.fillers} filler${h.fillers === 1 ? "" : "s"}, ${h.restarts} restart${h.restarts === 1 ? "" : "s"}${h.dontKnow ? ", said they didn't know" : ""}`;
    return `QUESTION ${n} (${q.marks} mark${q.marks === 1 ? "" : "s"}): ${q.text}\nA full answer must contain: ${q.points.join("; ") || "(no points given — judge as a teacher would)"}\n${said}\n[${measured}]`;
  }).join("\n\n");
}

export function cleanMarking(raw: unknown, questions: VivaQuestion[]): Omit<VivaMarking, "costUsd"> | null {
  if (!raw || typeof raw !== "object") return null;
  const x = raw as Record<string, unknown>;
  const list = Array.isArray(x.questions) ? x.questions : [];
  const verdicts: VivaVerdict[] = ["correct", "partial", "incorrect", "not-answered"];
  const marked = questions.map((q, i): VivaMarkedQuestion => {
    const r = (list.find((m) => m && typeof m === "object" && Number((m as Record<string, unknown>).n) === i + 1) ?? list[i] ?? {}) as Record<string, unknown>;
    const verdict = verdicts.includes(r.verdict as VivaVerdict) ? (r.verdict as VivaVerdict) : "not-answered";
    const marks = verdict === "not-answered" ? 0 : Math.max(0, Math.min(q.marks, Math.round(Number(r.marks) * 2) / 2 || 0));
    const hesitation = (["none", "some", "a lot"] as const).includes(r.hesitation as "none") ? (r.hesitation as VivaMarkedQuestion["hesitation"]) : "none";
    return { n: i + 1, answer: clip(r.answer, 700), verdict, marks: verdict === "correct" && !marks ? q.marks : marks, outOf: q.marks, feedback: clip(r.feedback, 400), hesitation, hesitationNote: clip(r.hesitationNote, 200) };
  });
  return {
    questions: marked,
    score: marked.reduce((n, m) => n + m.marks, 0),
    outOf: questions.reduce((n, q) => n + q.marks, 0),
    summary: clip(x.summary, 700),
    integrity: clip(x.integrity, 300),
  };
}

export function endLabel(e: VivaEnd | undefined): string {
  return e === "done" ? "Finished" : e === "time" ? "Time ran out" : e === "cancelled" ? "Ended after warnings" : e === "left" ? "Left early" : e === "error" ? "Connection lost" : "In progress";
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
