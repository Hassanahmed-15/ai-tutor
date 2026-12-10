import "server-only";
import type OpenAI from "openai";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { costFor } from "@/lib/modelPricing";
import { progressiveBeat, progressiveSession, replaceProgressiveSession, upsertProgressiveBeat } from "@/lib/progressiveLectureStore";
import { rewriteCanvasBoard, writeNewCanvasBoard } from "@/lib/progressiveLectureWorker";
import { CANVAS_STAGES, type CanvasPlanBeat, type CanvasStage } from "@/lib/canvas/types";
import type { ProgressiveLectureSessionDoc } from "@/lib/progressiveLectureTypes";
import { getLesson, saveLesson } from "./store";
import { reviseBoard } from "./revise";
import { cleanRevision, type BoardRevision } from "./types";
import { cleanChatPlan, hiddenAfterInsert, hiddenAfterMove, moved, type SlideChatPlan } from "./slidesRules";

/**
 * THE STUDIO CHAT FOR A LESSON ARIA MADE (owner 2026-12-10: "what narrated slides can do, New lesson must do too").
 * The same chat as for narrated slides (lib/teach/slideChat.ts), on the lesson's boards: one luna call turns the
 * teacher's message into operations — explain boards again, add a board, change what a board shows, take out, put
 * back, move — run in order, each board drawn by the lesson's own board writer (the student app's), so a new or
 * changed board looks like every other board of the lesson. Boards are kept by their place (`<session>:<sequence>`),
 * so adding or moving one renumbers the boards after it; each plan entry keeps its own id (and so its board's id).
 * Cost: < 1¢ for the plan; each board written again costs what it cost to make (a few cents).
 */

const PLAN_SYSTEM = (strict: boolean) => `You run the lesson studio for a lesson Aria made for a teacher's class: a sequence of lesson boards, each with what Aria says ("script") and what the board shows. The teacher types what they want changed; you turn it into operations.
Reply with JSON only: {"reply": "one or two short sentences to the teacher saying what you are doing (or answering their question)", "ops": [...]}.
Operations (board numbers are the positions shown to the teacher, 1-based):
- {"op": "explain", "slides": [3], "instruction": "what to change in the board's explanation, complete: e.g. add an everyday example; leave out the formula; say it more simply"} — the board's words are written again and it is drawn again.
- {"op": "add", "after": 2, "title": "the new board's title", "points": ["what it must teach, short"], "picture": "optional: what its picture or diagram should show", "explain": "what Aria should teach on it, with anything the teacher said to include"} — a NEW board placed after board 2 (0 = first).
- {"op": "change", "slide": 3, "change": "what to change in what the board SHOWS: the picture, diagram, layout or what is written on it"}.
- {"op": "remove", "slides": [4]} — take boards out (they can be put back). {"op": "restore", "slides": [4]}.
- {"op": "move", "slide": 5, "to": 2}.
Rules: do exactly what the teacher asked — nothing more; "this board" is the board they have open (given below). Several changes become several operations. ${strict ? "The lesson is STRICTLY from the teacher's own pages: new content may come only from the teacher's words in this chat or from the lesson — never invent facts." : "Aria may add accurate explanation or examples where the teacher asks."} A question that changes nothing gets a reply and no operations. At most 3 new boards at once.`;

/** The lesson's boards as the chat model reads them. */
function boardsForChat(session: ProgressiveLectureSessionDoc, hidden: number[]): string {
  return session.plan.map((p, i) => `Board ${i + 1}${hidden.includes(i) ? " (taken out)" : ""}: "${p.canvas?.title ?? p.title}"\n  says: ${(p.canvas?.script ?? p.objective).replace(/\s+/g, " ").slice(0, 380)}\n  shows: ${(p.canvas?.brief ?? "").replace(/\s+/g, " ").slice(0, 220)}`).join("\n");
}

export async function planLessonChat(session: ProgressiveLectureSessionDoc, hidden: number[], instruction: string, open: number, history: Array<{ instruction: string; reply?: string }>): Promise<{ plan: SlideChatPlan; costUsd: number }> {
  const model = plannerModel();
  const text = [
    `Lesson "${session.topic}", ${session.plan.length} boards:`,
    boardsForChat(session, hidden),
    history.length ? `Earlier in this chat:\n${history.slice(-4).map((h) => `Teacher: ${h.instruction}${h.reply ? `\nYou: ${h.reply}` : ""}`).join("\n")}` : "",
    `The teacher has board ${open + 1} open.`,
    `The teacher says: "${instruction}"`,
  ].filter(Boolean).join("\n\n");
  const res = await plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: PLAN_SYSTEM(session.sourceFidelity === "strict") }, { role: "user", content: text.slice(0, 40_000) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 2000,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const plan = cleanChatPlan(raw, session.plan.length);
  if (!plan) throw new Error("Aria could not work out that change. Try saying it another way.");
  return { plan, costUsd: costFor(model, res.usage) };
}

/** A new board's words, written in the lesson's flow between the boards around it (one luna call). */
async function newBoardWords(session: ProgressiveLectureSessionDoc, at: number, ask: { title: string; points: string[]; picture?: string; explain?: string }): Promise<BoardRevision & { stage: CanvasStage }> {
  const before = session.plan[at - 1]?.canvas, after = session.plan[at]?.canvas;
  const strict = session.sourceFidelity === "strict";
  const system = `You write ONE new board for a lesson a teacher will give their class. The lesson is "${session.topic}". It goes between the boards given, so it must flow from the one before and lead into the one after, and never repeat what they teach.
Return JSON only: {"title","script","brief","boardNotes","stage"}.
- "script": 4–8 plain spoken sentences in the teacher's voice that teach what the teacher asked for.
- "brief": what the board shows and draws.
- "boardNotes": short phrases written on the board, each with "s", the 0-based script sentence that says it.
- "stage": the kind of board, one of ${CANVAS_STAGES.join(", ")}.
${strict ? "- The lesson is strictly from the teacher's own pages: add no facts, numbers or examples beyond the boards around it and what the teacher asks for here." : "- Accurate explanation and examples are welcome."}`;
  const res = await plannerClient().chat.completions.create({
    model: plannerModel(),
    messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify({ teacherAsked: ask, boardBefore: before ? { title: before.title, script: before.script } : null, boardAfter: after ? { title: after.title, script: after.script } : null }) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 2500,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: Record<string, unknown> | null = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const fallback: BoardRevision = { title: ask.title, script: "", brief: ask.picture ?? "" };
  const words = cleanRevision(raw, fallback);
  if (!words) throw new Error("The new board's words could not be written.");
  const stage = typeof raw?.stage === "string" && (CANVAS_STAGES as readonly string[]).includes(raw.stage) ? (raw.stage as CanvasStage) : (before ?? after)?.stage ?? "illustration";
  return { ...words, stage };
}

/** The board docs from `from` on moved one place later (the last first, so none is overwritten before it moves). */
async function shiftLater(sessionId: string, from: number, count: number): Promise<void> {
  for (let seq = count - 1; seq >= from; seq--) {
    const doc = await progressiveBeat(sessionId, seq);
    if (doc) await upsertProgressiveBeat({ ...doc, id: `${sessionId}:${seq + 1}`, sequence: seq + 1 });
  }
}

/** The board docs between two places put in their new order (a board moved from `from` to `to`). */
async function reorderDocs(sessionId: string, from: number, to: number): Promise<void> {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const docs = await Promise.all(Array.from({ length: hi - lo + 1 }, (_, k) => progressiveBeat(sessionId, lo + k)));
  const order = moved(docs, from - lo, to - lo);
  for (const [k, doc] of order.entries()) if (doc) await upsertProgressiveBeat({ ...doc, id: `${sessionId}:${lo + k}`, sequence: lo + k });
}

const renumber = (session: ProgressiveLectureSessionDoc): ProgressiveLectureSessionDoc => ({ ...session, plan: session.plan.map((p, i) => ({ ...p, sequence: i })), updatedAt: new Date().toISOString() });

/** The teacher's message carried out on the lesson: planned, then each operation run in order. */
export async function runLessonChat(teacherId: string, lessonId: string, instruction: string, open: number, history: Array<{ instruction: string; reply?: string }>): Promise<{ reply: string; focus: number | null }> {
  let session = await progressiveSession(teacherId, lessonId);
  const lesson0 = await getLesson(teacherId, lessonId);
  if (!session || !lesson0) throw new Error("This lesson could not be found.");
  if (session.boardEngine !== "canvas") throw new Error("This lesson was made before boards could be edited.");
  if (session.status !== "complete") throw new Error("The lesson is still being made. Try again when every board is ready.");
  let hidden = [...lesson0.hidden];
  const { plan } = await planLessonChat(session, hidden, instruction, Math.max(0, Math.min(open, session.plan.length - 1)), history);
  if (!plan.ops.length) return { reply: plan.reply, focus: null };

  // Boards are named by where they were when the teacher spoke: kept by their plan entry's id from now on.
  const idAt = (pos: number) => session!.plan[pos - 1]?.id;
  const ids0 = session.plan.map((p) => p.id);
  const indexOf = (id: string | undefined) => session!.plan.findIndex((p) => p.id === id);
  const strict = session.sourceFidelity === "strict";
  const done: string[] = [];
  let focus: number | null = null;
  const save = async () => { session = renumber(session!); await replaceProgressiveSession(session); };

  for (const op of plan.ops) {
    try {
      if (op.op === "explain" || op.op === "change") {
        const positions = op.op === "explain" ? op.slides : [op.slide];
        const ask = op.op === "explain" ? op.instruction : `About what the board SHOWS (its picture, diagram, layout or writing): ${op.change}`;
        for (const pos of positions) {
          const i = indexOf(ids0[pos - 1]);
          const entry = session.plan[i];
          if (i < 0 || !entry?.canvas) continue;
          const c = entry.canvas;
          const revised = await reviseBoard({ title: c.title, script: c.script, brief: c.brief, ...(c.boardNotes ? { boardNotes: c.boardNotes } : {}) }, ask, { topic: session.topic, strict });
          session.plan[i] = { ...entry, title: revised.title, canvas: { ...c, ...revised } };
          await save();
          await rewriteCanvasBoard(teacherId, lessonId, i, [`The teacher asked for this change to this board: "${ask}". Make it exactly, and keep everything else that is right.`]);
          focus ??= i;
        }
        done.push(`${op.op === "explain" ? "explained" : "changed"} board${positions.length === 1 ? "" : "s"} ${positions.join(", ")}`);
      } else if (op.op === "add") {
        const at = op.after === 0 ? 0 : indexOf(idAt(op.after)) + 1;
        const neighbour = session.plan[Math.max(0, at - 1)];
        if (!neighbour?.canvas) continue;
        const words = await newBoardWords(session, at, op);
        const id = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
        // A new board takes the lesson's settings from its neighbour (its subject, how it is pitched), none of its content.
        const canvas: CanvasPlanBeat = {
          ...neighbour.canvas, id, title: words.title, script: words.script, brief: words.brief, stage: words.stage,
          boardNotes: words.boardNotes, objects: [], inside: null, carry: [], interaction: null, overview: false,
          figure: undefined, dive: undefined, refresher: undefined, teachingCycle: undefined, polishLater: undefined,
        };
        await shiftLater(lessonId, at, session.plan.length);
        session.plan.splice(at, 0, { ...neighbour, id, sequence: at, title: words.title, objective: op.explain ?? op.title, conceptId: undefined, conceptPass: undefined, conceptPasses: undefined, sourceBlockIds: undefined, canvas });
        hidden = hiddenAfterInsert(hidden, at);
        await save();
        await writeNewCanvasBoard(teacherId, lessonId, at, [`The teacher asked for this new board: ${op.explain ?? op.title}${op.points.length ? ` — it teaches: ${op.points.join("; ")}` : ""}${op.picture ? `. Its picture shows: ${op.picture}` : ""}.`]);
        focus ??= at;
        done.push(`added “${words.title}” as board ${at + 1}`);
      } else if (op.op === "remove" || op.op === "restore") {
        for (const pos of op.slides) {
          const i = indexOf(ids0[pos - 1]);
          if (i < 0) continue;
          hidden = op.op === "remove" ? [...new Set([...hidden, i])] : hidden.filter((h) => h !== i);
        }
        done.push(`${op.op === "remove" ? "took out" : "put back"} board${op.slides.length === 1 ? "" : "s"} ${op.slides.join(", ")}`);
      } else if (op.op === "move") {
        const from = indexOf(ids0[op.slide - 1]);
        const to = Math.max(0, Math.min(session.plan.length - 1, op.to - 1));
        if (from < 0 || from === to) continue;
        await reorderDocs(lessonId, from, to);
        session.plan = moved(session.plan, from, to);
        hidden = hiddenAfterMove(hidden, from, to);
        await save();
        focus ??= to;
        done.push(`moved board ${op.slide} to ${op.to}`);
      }
    } catch (e) {
      done.push(`could not ${op.op === "add" ? `add “${op.title}”` : op.op} (${e instanceof Error ? e.message.slice(0, 120) : "failed"})`);
      console.warn(`[teach] ${lessonId} lesson chat op ${op.op} failed:`, e);
    }
  }
  const latest = (await getLesson(teacherId, lessonId)) ?? lesson0;
  await saveLesson({ ...latest, hidden, ...(latest.shareId ? { changedSincePublish: true } : {}) });
  return { reply: `${plan.reply}${done.length ? ` (${done.join("; ")}.)` : ""}`, focus };
}
