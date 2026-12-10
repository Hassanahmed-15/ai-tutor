import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, saveLesson } from "@/lib/teach/store";
import { reviseBoard } from "@/lib/teach/revise";
import { cleanInstruction, isSessionId, type BoardRevision } from "@/lib/teach/types";
import { progressiveSession, replaceProgressiveSession } from "@/lib/progressiveLectureStore";
import { rewriteCanvasBoard } from "@/lib/progressiveLectureWorker";
import { withSpendScope } from "@/lib/spend/scope";
import { runSlideChat } from "@/lib/teach/slideChat";
import { runLessonChat } from "@/lib/teach/lessonChat";

/**
 * POST /api/teach/lessons/[id]/edit {sequence, instruction} — the teacher's change to one board. The board's words are
 * revised (lib/teach/revise.ts), saved into the lesson's plan, and the board is drawn again by the real writer
 * (lib/progressiveLectureWorker.ts rewriteCanvasBoard) with the instruction. That takes a minute or two, so it runs
 * after the answer (202); the studio polls GET /api/teach/lessons/[id] until the edit is "done" or "failed".
 * Cost: one luna call plus the board, as when it was first made (a few cents; a course picture board more).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const running = new Set<string>();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { sequence?: unknown; instruction?: unknown; single?: unknown } | null;
  const instruction = cleanInstruction(body?.instruction);
  const seq = body?.sequence;
  if (!instruction) return NextResponse.json({ error: "Say what to change." }, { status: 400 });
  // The studio chat, for the whole lesson: narrated slides (lib/teach/slideChat.ts) or a lesson Aria made
  // (lib/teach/lessonChat.ts) — the same operations, each on its own kind of board. The old one-board edit below stays
  // for a lesson still being made ({single: true}).
  const single = (body as { single?: unknown } | null)?.single === true;
  if (lesson.slides) return editSlide(req, me.id, id, lesson, seq, instruction, runSlideChat);
  if (!single && !lesson.copiedFrom) return editSlide(req, me.id, id, lesson, seq, instruction, runLessonChat);
  const session = await progressiveSession(me.id, id);
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (session.boardEngine !== "canvas") return NextResponse.json({ error: "This lesson was made before boards could be edited." }, { status: 409 });
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0 || seq >= session.plan.length) return NextResponse.json({ error: "Pick a board to change." }, { status: 400 });
  const key = `${id}:${seq}`;
  if (running.has(key)) return NextResponse.json({ error: "That board is already being changed." }, { status: 409 });

  const at = new Date().toISOString();
  const saved = await saveLesson({ ...lesson, edits: [...lesson.edits, { at, sequence: seq, instruction, ok: false, status: "running" as const }].slice(-60) });
  running.add(key);
  const tag = req.headers.get("x-aria-spend")?.slice(0, 80) ?? id;
  void withSpendScope({ tag, kind: "generation", userId: me.id }, async () => {
    let ok = false;
    let error: string | undefined;
    try {
      const fresh = await progressiveSession(me.id, id);
      const entry = fresh?.plan[seq];
      const canvas = entry?.canvas;
      if (!fresh || !entry || !canvas) throw new Error("That board is not in the lesson's plan.");
      const before: BoardRevision = { title: canvas.title, script: canvas.script, brief: canvas.brief, ...(canvas.boardNotes ? { boardNotes: canvas.boardNotes } : {}) };
      const revised = await reviseBoard(before, instruction, { topic: fresh.topic, strict: fresh.sourceFidelity === "strict" });
      const plan = fresh.plan.map((p, i) => (i === seq ? { ...p, title: revised.title, canvas: { ...canvas, ...revised } } : p));
      await replaceProgressiveSession({ ...fresh, plan, updatedAt: new Date().toISOString() });
      const doc = await rewriteCanvasBoard(me.id, id, seq, [`The teacher asked for this change to this board: "${instruction}". Make it exactly, and keep everything else that is right.`]);
      ok = doc?.state === "ready";
      if (!ok) error = "The board could not be drawn again.";
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 200) : "The change failed.";
      console.warn(`[teach] edit ${key} failed:`, e);
    } finally {
      running.delete(key);
      const latest = await getLesson(me.id, id).catch(() => null);
      if (latest) {
        const edits = latest.edits.map((e) => (e.at === at && e.sequence === seq ? { ...e, ok, status: (ok ? "done" : "failed") as "done" | "failed", ...(error ? { error } : {}) } : e));
        await saveLesson({ ...latest, edits, ...(latest.shareId ? { changedSincePublish: true } : {}) }).catch(() => undefined);
      }
    }
  });
  return NextResponse.json({ lesson: saved, started: { at, sequence: seq } }, { status: 202 });
}

/**
 * Narrated slides: the studio chat (lib/teach/slideChat.ts). The teacher's message — about the slide they have open or
 * the whole deck — is planned into operations (explain again, add a slide in the deck's template, change a slide,
 * take out, put back, move) and carried out after the answer (202); the studio polls until Aria's reply is in.
 */
async function editSlide(req: Request, teacherId: string, id: string, lesson: NonNullable<Awaited<ReturnType<typeof getLesson>>>, seq: unknown, instruction: string, run: typeof runSlideChat) {
  const key = `${id}:chat`;
  if (running.has(key)) return NextResponse.json({ error: "Aria is still working on your last message." }, { status: 409 });
  const open = typeof seq === "number" && Number.isInteger(seq) && seq >= 0 ? seq : 0;
  const at = new Date().toISOString();
  const history = lesson.edits.filter((e) => e.status !== "running").slice(-4).map((e) => ({ instruction: e.instruction, ...(e.reply ? { reply: e.reply } : {}) }));
  const saved = await saveLesson({ ...lesson, edits: [...lesson.edits, { at, sequence: open, instruction, ok: false, status: "running" as const }].slice(-60) });
  running.add(key);
  void withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? `teach-${id}`, kind: "generation", userId: teacherId }, async () => {
    let ok = false;
    let error: string | undefined;
    let reply: string | undefined;
    let focus: number | null = null;
    try {
      const done = await run(teacherId, id, instruction, open, history);
      reply = done.reply;
      focus = done.focus;
      ok = true;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 200) : "The change failed.";
      console.warn(`[teach] slides chat ${id} failed:`, e);
    } finally {
      running.delete(key);
      const latest = await getLesson(teacherId, id).catch(() => null);
      if (latest) {
        const edits = latest.edits.map((e) => (e.at === at ? { ...e, ok, status: (ok ? "done" : "failed") as "done" | "failed", ...(reply ? { reply } : {}), ...(focus !== null ? { focus, sequence: focus } : {}), ...(error ? { error } : {}) } : e));
        await saveLesson({ ...latest, edits }).catch(() => undefined);
      }
    }
  });
  return NextResponse.json({ lesson: saved, started: { at, sequence: open } }, { status: 202 });
}
