import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, saveLesson } from "@/lib/teach/store";
import { changeExercise, readExactExercise, writeLessonExercise } from "@/lib/teach/exercise";
import { cleanInstruction, isSessionId } from "@/lib/teach/types";
import { cleanSettings, type LessonExercise, type Marking } from "@/lib/teach/exerciseRules";
import { progressiveSession } from "@/lib/progressiveLectureStore";
import { getAttachment } from "@/lib/planner/server";
import { loadExam, saveExam } from "@/lib/practice/store";
import { withSpendScope } from "@/lib/spend/scope";
import { trackWork } from "@/lib/server/inflight";
import { slidesAsPlan, slidesDoc } from "@/lib/teach/slides";
import type { ProgressiveLectureSessionDoc } from "@/lib/progressiveLectureTypes";

/**
 * A lesson's exercise sheet, for its teacher (lib/teach/exercise.ts):
 * - GET: the exercise and its questions WITH answers and mark schemes (the teacher's view).
 * - POST {settings, attachmentId?}: write it (from the lesson, like the uploaded questions, or the uploaded questions
 *   exactly). Takes ~1 minute: answered 202, then GET until status "ready" or "failed". ~$0.015 (exact: < 1¢).
 * - PATCH {instruction} changes the sheet by chat (202, then GET); {remove: "q3"} takes a question out at once;
 *   {marking} sets who marks it.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

async function own(ctx: Ctx) {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) } as const;
  const { id } = await ctx.params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  return { me, id, lesson } as const;
}

/** What the exercise is written from: the lecture's session, or a narrated-slides lesson's slides as a plan. */
async function lessonSource(teacherId: string, id: string, slides: boolean): Promise<ProgressiveLectureSessionDoc | null> {
  if (!slides) return progressiveSession(teacherId, id);
  const doc = await slidesDoc(id);
  return doc ? (slidesAsPlan(doc) as unknown as ProgressiveLectureSessionDoc) : null;
}

async function setExercise(teacherId: string, id: string, patch: (e: LessonExercise | undefined) => LessonExercise | undefined) {
  const latest = await getLesson(teacherId, id);
  if (!latest) return null;
  return saveLesson({ ...latest, exercise: patch(latest.exercise), ...(latest.shareId ? { changedSincePublish: true } : {}) });
}

export async function GET(_req: Request, ctx: Ctx) {
  const o = await own(ctx);
  if ("error" in o) return o.error;
  const exam = o.lesson.exercise?.examId ? await loadExam(o.lesson.exercise.examId) : null;
  return NextResponse.json({ exercise: o.lesson.exercise ?? null, questions: exam?.questions ?? [] });
}

export async function POST(req: Request, ctx: Ctx) {
  const o = await own(ctx);
  if ("error" in o) return o.error;
  const { me, id } = o;
  if (o.lesson.exercise?.status === "writing" || o.lesson.exercise?.status === "changing") return NextResponse.json({ error: "The exercise is already being written." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { settings?: unknown; attachmentId?: unknown } | null;
  const settings = cleanSettings(body?.settings);
  const session = await lessonSource(me.id, id, Boolean(o.lesson.slides));
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // The teacher's uploaded questions (read as written by /api/planner/attach, purpose "example-questions").
  let uploaded = "";
  if (settings.source !== "lesson") {
    const att = typeof body?.attachmentId === "string" ? await getAttachment(body.attachmentId, me.id) : null;
    if (!att) return NextResponse.json({ error: "Add your questions first (a PDF or photos)." }, { status: 400 });
    // The sheet once: its own text where it has one (a PDF, typed notes), else Aria's reading of the photos.
    uploaded = (att.parse.fullDocumentText || att.parse.ocrTranscript || att.attachment.excerpt || "").trim();
    if (!uploaded.trim()) return NextResponse.json({ error: "No questions could be read from that file." }, { status: 400 });
  }
  const now = new Date().toISOString();
  const lesson = await saveLesson({ ...o.lesson, exercise: { status: "writing", settings, changes: o.lesson.exercise?.changes ?? [], updatedAt: now, ...(o.lesson.exercise?.examId ? { examId: o.lesson.exercise.examId } : {}) }, ...(o.lesson.shareId ? { changedSincePublish: true } : {}) });
  void trackWork("write exercise", withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? id, kind: "questions", userId: me.id }, async () => {
    try {
      const exam = settings.source === "exact"
        ? await readExactExercise(me.id, session, settings, uploaded)
        : await writeLessonExercise(me.id, session, settings, settings.source === "like" ? [uploaded.slice(0, 2400)] : undefined);
      await saveExam(exam);
      console.log(`[teach-exercise] ${id.slice(0, 8)}: ${exam.questions.length} questions (${settings.source}), $${exam.costUsd.toFixed(4)}`);
      await setExercise(me.id, id, (e) => ({ ...(e ?? { changes: [], settings }), settings: { ...settings, count: exam.questions.length }, status: "ready", examId: exam.id, error: undefined, updatedAt: new Date().toISOString() }));
    } catch (e) {
      console.warn(`[teach-exercise] ${id.slice(0, 8)} failed:`, e);
      await setExercise(me.id, id, (x) => ({ ...(x ?? { changes: [], settings }), status: x?.examId ? "ready" : "failed", error: e instanceof Error ? e.message.slice(0, 200) : "The questions could not be written.", updatedAt: new Date().toISOString() }));
    }
  }));
  return NextResponse.json({ exercise: lesson.exercise }, { status: 202 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const o = await own(ctx);
  if ("error" in o) return o.error;
  const { me, id, lesson } = o;
  const ex = lesson.exercise;
  if (!ex?.examId || ex.status !== "ready") return NextResponse.json({ error: "Make the exercise first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { instruction?: unknown; remove?: unknown; marking?: unknown } | null;
  if (body?.marking === "ai" || body?.marking === "teacher" || body?.marking === "ai-review") {
    const marking = body.marking as Marking;
    const saved = await setExercise(me.id, id, (e) => (e ? { ...e, settings: { ...e.settings, marking }, updatedAt: new Date().toISOString() } : e));
    return NextResponse.json({ exercise: saved?.exercise });
  }
  const exam = await loadExam(ex.examId);
  if (!exam) return NextResponse.json({ error: "The exercise could not be found." }, { status: 404 });
  // A written question answered typed or on paper (photos), the teacher's choice.
  const flip = (body as { answerOn?: { id?: unknown; on?: unknown } } | null)?.answerOn;
  if (flip && typeof flip.id === "string" && (flip.on === "paper" || flip.on === "screen")) {
    const questions = exam.questions.map((q) => (q.id === flip.id && q.style !== "mcq" ? { ...q, style: flip.on === "paper" ? ("worked" as const) : ("short" as const), answerOn: flip.on as "paper" | "screen" } : q));
    await saveExam({ ...exam, questions });
    const saved = await setExercise(me.id, id, (e) => (e ? { ...e, updatedAt: new Date().toISOString() } : e));
    return NextResponse.json({ exercise: saved?.exercise, questions });
  }
  if (typeof body?.remove === "string") {
    const left = exam.questions.filter((q) => q.id !== body.remove).map((q, i) => ({ ...q, id: `q${i + 1}`, n: i + 1, scheme: { ...q.scheme, id: `q${i + 1}` } }));
    if (!left.length) return NextResponse.json({ error: "An exercise needs at least one question." }, { status: 400 });
    await saveExam({ ...exam, questions: left });
    const saved = await setExercise(me.id, id, (e) => (e ? { ...e, settings: { ...e.settings, count: left.length }, updatedAt: new Date().toISOString() } : e));
    return NextResponse.json({ exercise: saved?.exercise, questions: left });
  }
  const instruction = cleanInstruction(body?.instruction);
  if (!instruction) return NextResponse.json({ error: "Say what to change." }, { status: 400 });
  const session = await lessonSource(me.id, id, Boolean(o.lesson.slides));
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const at = new Date().toISOString();
  const saved = await setExercise(me.id, id, (e) => (e ? { ...e, status: "changing", changes: [...e.changes, { at, instruction, ok: false }].slice(-30), updatedAt: at } : e));
  void trackWork("write exercise 2", withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? id, kind: "questions", userId: me.id }, async () => {
    let ok = false;
    let error: string | undefined;
    try {
      const changed = await changeExercise(exam, instruction, session, session.sourceFidelity === "strict");
      await saveExam(changed);
      ok = true;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 200) : "The change failed.";
    }
    const count = (await loadExam(exam.id).catch(() => null))?.questions.length;
    await setExercise(me.id, id, (e) => (e ? { ...e, status: "ready", ...(count ? { settings: { ...e.settings, count } } : {}), changes: e.changes.map((c) => (c.at === at ? { ...c, ok, ...(error ? { error } : {}) } : c)), updatedAt: new Date().toISOString() } : e));
  }));
  return NextResponse.json({ exercise: saved?.exercise }, { status: 202 });
}
