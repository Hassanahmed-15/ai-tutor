import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { listLessons, listViews, saveLesson, getLesson } from "@/lib/teach/store";
import { progressiveSession } from "@/lib/progressiveLectureStore";
import { isSessionId, percentWatched } from "@/lib/teach/types";

/**
 * GET /api/teach/lessons — the teacher's lessons, newest first, each with its link's numbers (students opened,
 * average watched). POST {sessionId, title} — a lesson the teacher just started building (LearnPage, teacher build).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const lessons = await listLessons(me.id);
  const rows = await Promise.all(lessons.map(async (l) => {
    if (!l.shareId) return { ...l, students: 0, averagePercent: 0 };
    const views = await listViews(l.shareId).catch(() => []);
    const avg = views.length ? Math.round(views.reduce((s, v) => s + percentWatched(v.seen, v.total, v.completed), 0) / views.length) : 0;
    return { ...l, students: views.length, averagePercent: avg };
  }));
  return NextResponse.json({ lessons: rows });
}

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const sessionId = body?.sessionId;
  if (!isSessionId(sessionId)) return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
  // Only the caller's own lecture becomes their lesson.
  const session = await progressiveSession(me.id, sessionId);
  if (!session) return NextResponse.json({ error: "That lesson was not found." }, { status: 404 });
  const existing = await getLesson(me.id, sessionId);
  if (existing) return NextResponse.json({ lesson: existing });
  const now = new Date().toISOString();
  const title = (typeof body?.title === "string" && body.title.trim().slice(0, 160)) || session.topic;
  const lesson = await saveLesson({ id: sessionId, teacherId: me.id, kind: "lesson", title, sessionId, ...(session.voice ? { voice: session.voice } : {}), hidden: [], edits: [], createdAt: now, updatedAt: now });
  return NextResponse.json({ lesson });
}
