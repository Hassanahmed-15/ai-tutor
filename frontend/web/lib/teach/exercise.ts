import "server-only";
import { randomBytes } from "node:crypto";
import type OpenAI from "openai";
import { costFor } from "@/lib/modelPricing";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { writeExam } from "@/lib/practice/generate";
import { mixFor } from "@/lib/practice/rules";
import type { ExamPlan, StoredExam, StoredQuestion } from "@/lib/practice/types";
import type { ProgressiveLectureSessionDoc } from "@/lib/progressiveLectureTypes";
import { cleanQuestions, copiedFromSheet, type ExerciseSettings } from "./exerciseRules";
import { hasGarbledMaths, parseMathsJson } from "@/lib/practice/jsonRepair";

/**
 * A lesson's exercise sheet (lib/teach/exerciseRules.ts), written three ways:
 * - "lesson": by the practice engine (lib/practice/generate.ts writeExam: plan, write, solve-check, judge), from what the
 *   lesson taught (its boards' words), ~$0.015;
 * - "like": the same, in the style of the teacher's uploaded questions (read by /api/planner/attach "example-questions");
 * - "exact": the teacher's questions themselves, copied as written, with a mark scheme Aria works out for each (one luna
 *   call). And changed by the teacher's chat: the whole sheet rewritten for the instruction, then checked again.
 */

/** What the lesson taught, as the question writer reads it: every board's title and words (≤ 8000 chars). */
export function lessonText(session: ProgressiveLectureSessionDoc): string {
  let out = "";
  for (const p of session.plan) {
    const c = p.canvas;
    const block = `${p.title}\n${c?.script ?? p.objective ?? ""}\n\n`;
    if (out.length + block.length > 8000) break;
    out += block;
  }
  return out.trim();
}

function planFor(session: ProgressiveLectureSessionDoc, settings: ExerciseSettings, examples?: string[]): ExamPlan {
  return {
    topic: session.topic,
    level: "As taught in the lesson",
    subtopics: session.plan.map((p) => p.title).filter(Boolean).slice(0, 12),
    count: settings.count,
    mix: mixFor(settings.count, settings.difficulty),
    styles: settings.styles,
    minutes: null,
    source: { kind: "lecture", title: session.topic, text: lessonText(session), ...(examples?.length ? { examples: examples.map((e) => e.slice(0, 600)).slice(0, 4) } : {}) },
  };
}

/** Written by the practice engine, from the lesson (and in the style of the teacher's examples, when given). */
export async function writeLessonExercise(teacherId: string, session: ProgressiveLectureSessionDoc, settings: ExerciseSettings, examples?: string[]): Promise<StoredExam> {
  // The practice engine's examiner can turn a whole batch down ("0 of 3 passed"): once more before giving up.
  const write = () => writeExam(planFor(session, settings, examples), teacherId, (l) => console.log(`[teach-exercise] ${l}`));
  const exam = await write().catch((e) => {
    if (!/passed the examiner|examiner's check/i.test(e instanceof Error ? e.message : "")) throw e;
    console.warn("[teach-exercise] the examiner turned every question down: writing them again");
    return write();
  });
  if (!examples?.length) return exam;
  // "Like mine", never mine: a question that copies one of the teacher's is written again, same skill, new numbers.
  const copies = copiedFromSheet(exam.questions, examples.join("\n"));
  if (!copies.length) return exam;
  console.log(`[teach-exercise] ${copies.length} question(s) copied the teacher's sheet: written again`);
  const { value, costUsd } = await json(
    `Each question below copies one of a teacher's own questions. Write a NEW question for each that tests the same skill, in the same style, with the same marks and number of parts, but with DIFFERENT numbers, values and context — never the teacher's. Keep it correct and answerable, with a correct mark scheme. Reply {"questions":[...]} in the same order.\n${SHAPE}`,
    `Lesson: ${session.topic}\n\nThe teacher's sheet (do not reuse its questions or numbers):\n${examples.join("\n").slice(0, 3000)}\n\nQuestions to replace:\n${JSON.stringify(copies.map((i) => exam.questions[i]))}`,
    5000,
  ).catch(() => ({ value: null, costUsd: 0 }));
  const fresh = cleanQuestions(value, session.topic);
  const questions = exam.questions.map((q, i) => {
    const k = copies.indexOf(i);
    const f = k >= 0 ? fresh[k] : undefined;
    return f && !copiedFromSheet([f], examples.join("\n")).length ? { ...f, id: q.id, n: q.n } : q;
  });
  return { ...exam, questions, costUsd: exam.costUsd + costUsd };
}

const SHAPE = `Each question is JSON: {"style":"mcq"|"short"|"worked","difficulty":"easy"|"medium"|"hard","subtopic":"...","stem":"...",
"options":{"A":"..","B":"..","C":"..","D":".."} (mcq only),"parts":[{"label":"a","marks":2,"text":"..."}] (short/worked; one part with label "" if none),
"scheme":{"answer":"B" (mcq only),"points":[{"label":"a","text":"what earns the mark","marks":1}],"working":["step 1","step 2"],"commonErrors":["..."]}}.
Use $...$ for maths. "worked" = answered on paper with photos: ONLY when the answer needs a calculation's working shown or a drawing; a written explanation or a short answer is "short" (typed).`;

async function json(system: string, user: string, maxTokens = 9000): Promise<{ value: unknown; costUsd: number }> {
  const model = plannerModel();
  const ask = () => plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_object" },
    max_completion_tokens: maxTokens,
    reasoning_effort: "medium",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  const res = await ask();
  let costUsd = costFor(model, res.usage);
  let text = res.choices[0]?.message?.content ?? "";
  // Maths read like the practice exam's (lib/practice/jsonRepair.ts): a lost LaTeX backslash put back, and a reply
  // that garbled a command ("\amma" for \gamma) asked for again once.
  if (hasGarbledMaths(text)) {
    const again = await ask().catch(() => null);
    if (again) {
      costUsd += costFor(model, again.usage);
      const second = again.choices[0]?.message?.content ?? "";
      if (second && !hasGarbledMaths(second)) text = second;
    }
  }
  let value: unknown = null;
  try { value = parseMathsJson(text); } catch { value = null; }
  return { value, costUsd };
}

function examOf(teacherId: string, session: ProgressiveLectureSessionDoc, settings: ExerciseSettings, questions: StoredQuestion[], costUsd: number): StoredExam {
  return { id: randomBytes(16).toString("hex"), userId: teacherId, plan: planFor(session, settings), questions, minutes: null, createdAt: new Date().toISOString(), costUsd };
}

/** The teacher's own questions, used exactly as written: Aria only works out each one's mark scheme. */
export async function readExactExercise(teacherId: string, session: ProgressiveLectureSessionDoc, settings: ExerciseSettings, uploaded: string): Promise<StoredExam> {
  const { value, costUsd } = await json(
    `You turn a teacher's own question sheet into structured questions. Copy every question EXACTLY as the teacher wrote it: the same words, numbers, options and marks (keep the teacher's marks where printed). Do not add, drop, merge, reword or reorder questions. A question with lettered choices — A) B) C) D), (a) (b) (c), A. B. C., in any layout, even all on one line as a photo reads it — is MULTIPLE CHOICE: style "mcq", the choices as options A–D (in order) and NOT left in the stem. A diagram you cannot see: describe it in one bracketed line in the stem. Work out a correct mark scheme for each (for multiple choice the key letter and, as the first point, one line saying why it is right; for written answers the points that earn each mark and the working). Each question once. Reply {"questions":[...]}.\n${SHAPE}`,
    `Lesson: ${session.topic}\n\nThe teacher's questions (read from their file):\n${uploaded.slice(0, 14000)}`,
  );
  const questions = cleanQuestions(value, session.topic, { paperOnlyWhenAsked: true });
  if (!questions.length) throw new Error("No questions could be read from that file. Try a clearer photo or the PDF.");
  return examOf(teacherId, session, { ...settings, count: questions.length }, questions, costUsd);
}

/** The teacher's change to the sheet ("make Q3 harder", "add a question on probing", "remove Q2"): the sheet rewritten. */
export async function changeExercise(exam: StoredExam, instruction: string, session: ProgressiveLectureSessionDoc, strict: boolean): Promise<StoredExam> {
  const { value, costUsd } = await json(
    `You change a teacher's exercise sheet for their lesson "${session.topic}". Apply the teacher's instruction and return the WHOLE sheet as {"questions":[...]} in order. Change only what the instruction asks; keep every other question exactly as it is (same words, marks and scheme). A new or changed question needs a correct mark scheme. At most 15 questions.${strict ? " The lesson is taught strictly from the teacher's pages: a new question may only use what the lesson taught." : ""}\n${SHAPE}`,
    JSON.stringify({ instruction, lesson: lessonText(session).slice(0, 5000), questions: exam.questions.map(({ id, n, task, calc, ...q }) => { void id; void n; void task; void calc; return q; }) }),
  );
  const questions = cleanQuestions(value, session.topic);
  if (!questions.length) throw new Error("That change left no questions. Please say it another way.");
  return { ...exam, questions, costUsd: exam.costUsd + costUsd };
}
