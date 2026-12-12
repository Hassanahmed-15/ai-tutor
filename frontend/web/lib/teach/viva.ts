import "server-only";
import { randomBytes } from "node:crypto";
import type OpenAI from "openai";
import { getFile, getJson, putFile, putJson } from "@/lib/capture/store";
import { costFor } from "@/lib/modelPricing";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import {
  cleanMarking, cleanQuestions, cleanSettings, cleanVivaPlan, DEFAULT_SETTINGS, newCode, transcriptForMarking, VIVA_CODE,
  type Viva, type VivaAttempt, type VivaMarking,
} from "./vivaRules";

/**
 * VIVA MODE — storage and Aria's two jobs (lib/teach/vivaRules.ts has the rules). Kept in the blob store
 * (lib/capture/store): one JSON per viva, an index per teacher, a code → viva map for links, one JSON per student's
 * attempt with its warning snapshots beside it. Aria (luna) builds the questions in the teacher's chat and marks each
 * attempt from its transcript; the conversation itself is Gemini Live in the student's browser.
 */

const vivaFile = (id: string) => `teach/vivas/${id}.json`;
const indexFile = (teacherId: string) => `teach/vivas/index-${teacherId}.json`;
const codeFile = (code: string) => `teach/viva-codes/${code}.json`;
const sourceFile = (id: string, sourceId: string) => `teach/vivas/${id}-src-${sourceId}.txt`;
const attemptFile = (id: string, studentId: string) => `teach/vivas/${id}-att-${studentId}.json`;
const attemptsFile = (id: string) => `teach/vivas/${id}-attempts.json`;
export const snapFile = (id: string, studentId: string, n: number) => `teach/vivas/${id}-snap-${studentId}-${n}.jpg`;

export type VivaRow = { id: string; title: string; questions: number; code?: string; attempts: number; updatedAt: string; createdAt: string };

export const getViva = (id: string) => getJson<Viva>(vivaFile(id));
export async function vivaOf(teacherId: string, id: string): Promise<Viva | null> {
  const v = await getViva(id);
  return v && v.teacherId === teacherId ? v : null;
}

export async function listVivas(teacherId: string): Promise<VivaRow[]> {
  return ((await getJson<VivaRow[]>(indexFile(teacherId))) ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveViva(v: Viva): Promise<Viva> {
  const doc = { ...v, updatedAt: new Date().toISOString() };
  await putJson(vivaFile(v.id), doc);
  const attempts = ((await getJson<string[]>(attemptsFile(v.id))) ?? []).length;
  const rows = (await getJson<VivaRow[]>(indexFile(v.teacherId))) ?? [];
  const row: VivaRow = { id: v.id, title: v.title, questions: v.questions.length, code: v.code, attempts, updatedAt: doc.updatedAt, createdAt: v.createdAt };
  await putJson(indexFile(v.teacherId), [row, ...rows.filter((r) => r.id !== v.id)]);
  return doc;
}

export async function removeViva(v: Viva): Promise<void> {
  const rows = (await getJson<VivaRow[]>(indexFile(v.teacherId))) ?? [];
  await putJson(indexFile(v.teacherId), rows.filter((r) => r.id !== v.id));
  if (v.code) await putJson(codeFile(v.code), { closed: true });
}

export function newViva(teacherId: string, teacherName: string, title: string): Viva {
  const now = new Date().toISOString();
  return { id: `vv-${randomBytes(10).toString("hex")}`, teacherId, teacherName, title: title.trim().slice(0, 120) || "New viva", questions: [], settings: { ...DEFAULT_SETTINGS }, sources: [], chat: [], createdAt: now, updatedAt: now };
}

/** The viva's link code, made once (a fresh one if the random one is taken). */
export async function ensureCode(v: Viva): Promise<Viva> {
  if (v.code) return v;
  for (let i = 0; i < 8; i++) {
    const code = newCode();
    if (await getJson(codeFile(code))) continue;
    await putJson(codeFile(code), { vivaId: v.id, teacherId: v.teacherId });
    return saveViva({ ...v, code });
  }
  throw new Error("A code for the link could not be made. Try again.");
}

export async function vivaByCode(code: string): Promise<Viva | null> {
  if (!VIVA_CODE.test(code)) return null;
  const m = await getJson<{ vivaId?: string; closed?: boolean }>(codeFile(code));
  if (!m?.vivaId || m.closed) return null;
  const v = await getViva(m.vivaId);
  return v && v.code === code ? v : null;
}

export async function saveSourceText(id: string, sourceId: string, text: string): Promise<void> {
  await putFile(sourceFile(id, sourceId), Buffer.from(text, "utf8"), "text/plain; charset=utf-8");
}
async function sourceTexts(v: Viva): Promise<string> {
  const parts = await Promise.all(v.sources.map(async (s) => {
    const body = (await getFile(sourceFile(v.id, s.id)))?.toString("utf8") ?? "";
    return body ? `=== ${s.purpose === "questions" ? "THE TEACHER'S OWN QUESTIONS" : "TEACHING MATERIAL"}: ${s.name} ===\n${body}` : "";
  }));
  return parts.filter(Boolean).join("\n\n").slice(0, 60_000);
}

export const getAttempt = (id: string, studentId: string) => getJson<VivaAttempt>(attemptFile(id, studentId));
export async function saveAttempt(a: VivaAttempt): Promise<void> {
  await putJson(attemptFile(a.vivaId, a.studentId), a);
  const ids = (await getJson<string[]>(attemptsFile(a.vivaId))) ?? [];
  if (!ids.includes(a.studentId)) {
    await putJson(attemptsFile(a.vivaId), [...ids, a.studentId]);
    const v = await getViva(a.vivaId);
    if (v) {
      const rows = (await getJson<VivaRow[]>(indexFile(v.teacherId))) ?? [];
      await putJson(indexFile(v.teacherId), rows.map((r) => (r.id === v.id ? { ...r, attempts: ids.length + 1 } : r)));
    }
  }
}
export async function listAttempts(id: string): Promise<VivaAttempt[]> {
  const ids = (await getJson<string[]>(attemptsFile(id))) ?? [];
  return (await Promise.all(ids.map((s) => getAttempt(id, s)))).filter((a): a is VivaAttempt => Boolean(a)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
export async function removeAttempt(id: string, studentId: string): Promise<void> {
  const ids = (await getJson<string[]>(attemptsFile(id))) ?? [];
  await putJson(attemptsFile(id), ids.filter((s) => s !== studentId));
  await putJson(attemptFile(id, studentId), null);
  const v = await getViva(id);
  if (v) {
    const rows = (await getJson<VivaRow[]>(indexFile(v.teacherId))) ?? [];
    await putJson(indexFile(v.teacherId), rows.map((r) => (r.id === v.id ? { ...r, attempts: Math.max(0, ids.length - 1) } : r)));
  }
}

const CHAT_SYSTEM = `You help a teacher prepare an ORAL VIVA: questions a teacher asks a student out loud, one at a time, and what a full answer to each must contain (for marking).
You get the viva's title, its current questions and settings, any uploaded material or the teacher's own questions, the chat so far and the teacher's new message. Do what the teacher asks — make questions from the material or a topic, use their own questions, add, change, remove, reorder, change marks, change the time or the settings — and reply in one or two friendly sentences saying what you did (or ask one short question when you truly cannot tell what they want).
Reply with JSON only: {"reply": "…", "questions": [{"id": "keep the id of an existing question", "text": "…", "points": ["…"], "marks": 2, "exact": false}] or null, "settings": {"minutes": 10 or null for no limit, "warnings": 3, "revealAnswers": false} or null, "title": "…" or null}.
- "questions": the WHOLE new list in order when anything about the questions changes (keep unchanged questions exactly, with their ids); null when nothing about them changes.
- A viva question is SPOKEN: one clear question, no "(a)/(b)" parts, no diagrams to look at, no multiple-choice letters, answerable in under a minute of talking. Mix recall with "explain why / how / what would happen if" questions.
- "points": 2–5 short things a full answer must contain, in the material's own terms (for marking — the student never sees them). "marks": a whole number, usually the number of points.
- The teacher's OWN questions ("use my questions", "exactly these", a sheet they uploaded as their questions): copy each question's words EXACTLY as written, set "exact": true, and write the points yourself unless the sheet gives a mark scheme.
- From material: questions only about what the material teaches. From a topic with no material: questions a good teacher would ask at the level the teacher says.
- Default to 5–8 questions unless asked otherwise; never more than 20.
- "settings": only the fields the teacher asked to change.`;

/** The teacher's words in the viva's chat → Aria's reply and the changes (one luna call). */
export async function runVivaChat(v: Viva, message: string): Promise<{ viva: Viva; reply: string; costUsd: number }> {
  const model = plannerModel();
  const material = await sourceTexts(v);
  const text = [
    `Viva title: "${v.title}"`,
    `Settings: ${JSON.stringify(v.settings)}`,
    `Current questions (${v.questions.length}): ${v.questions.length ? JSON.stringify(v.questions) : "none yet"}`,
    material ? `Uploaded:\n${material}` : "Nothing uploaded.",
    v.chat.length ? `Chat so far:\n${v.chat.slice(-8).map((c) => `${c.role === "teacher" ? "Teacher" : "You"}: ${c.text}`).join("\n")}` : "",
    `The teacher says: "${message.slice(0, 2000)}"`,
  ].filter(Boolean).join("\n\n");
  const res = await plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: CHAT_SYSTEM }, { role: "user", content: text.slice(0, 80_000) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 6000,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const plan = cleanVivaPlan(raw);
  if (!plan) throw new Error("Aria could not work that out. Try saying it another way.");
  const now = new Date().toISOString();
  const next: Viva = {
    ...v,
    title: plan.title ?? v.title,
    questions: plan.questions ? cleanQuestions(plan.questions, v.questions) : v.questions,
    settings: plan.settings ? cleanSettings(plan.settings, v.settings) : v.settings,
    chat: [...v.chat, { role: "teacher" as const, text: message.slice(0, 2000), at: now }, { role: "aria" as const, text: plan.reply, at: now }].slice(-40),
  };
  return { viva: await saveViva(next), reply: plan.reply, costUsd: costFor(model, res.usage) };
}

const MARK_SYSTEM = `You are a fair, experienced teacher marking a student's ORAL viva from its transcript (speech-to-text, so ignore small transcription slips and judge what the student meant).
For each question you get: the question, what a full answer must contain, the exchange (the examiner's words and the student's), and measured hesitation (seconds before answering, filler words, restarts).
Reply with JSON only: {"questions": [{"n": 1, "answer": "the student's answer in their own words, tidied but not improved (empty if not answered)", "verdict": "correct" | "partial" | "incorrect" | "not-answered", "marks": number (0 … the question's marks, halves allowed), "feedback": "one or two sentences for the teacher: what was right, what was missing or wrong, against the points", "hesitation": "none" | "some" | "a lot", "hesitationNote": "a few words, e.g. 'answered at once, fluent' or 'long pause, several restarts, unsure'"}], "summary": "3–4 sentences for the teacher: overall understanding, strongest and weakest areas, what to revisit", "integrity": "one sentence on the warnings, or empty when there were none"}.
- Mark against the points: credit a point the student clearly made in any words; no credit for a point only the examiner said. A follow-up answer counts toward its question.
- Speech timing can put a student's words under the neighbouring question's heading. Decide from the content and the order of the conversation (the full transcript at the end) which question each answer is for, and mark it there.
- "correct": all or nearly all points; "partial": some; "incorrect": wrong or none of the points; "not-answered": never reached, skipped, or only "I don't know".
- Hesitation: judge from the measures AND the words ("um", restarts, "I'm not sure", changing answers). Thinking for a few seconds before a good answer is normal — "some" at most.`;

/** One attempt marked from its transcript (one luna call). */
export async function markAttempt(v: Viva, a: VivaAttempt): Promise<VivaMarking> {
  const model = plannerModel();
  const warnings = a.events.length ? `Warnings during the viva: ${a.events.map((e) => `${Math.round(e.at / 1000)} s ${e.kind} (#${e.n})`).join(", ")}; how it ended: ${a.ended}.` : `No warnings; how it ended: ${a.ended}.`;
  const res = await plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: MARK_SYSTEM }, { role: "user", content: `Viva: "${v.title}"\n\n${transcriptForMarking(v.questions, a.turns).slice(0, 50_000)}\n\nTHE FULL CONVERSATION IN ORDER:\n${a.turns.map((t) => `${t.role === "examiner" ? "Examiner" : "Student"}: ${t.text}`).join("\n").slice(0, 30_000)}\n\n${warnings}` }],
    response_format: { type: "json_object" },
    max_completion_tokens: 5000,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const m = cleanMarking(raw, v.questions);
  if (!m) throw new Error("The viva could not be marked.");
  return { ...m, costUsd: costFor(model, res.usage) };
}
