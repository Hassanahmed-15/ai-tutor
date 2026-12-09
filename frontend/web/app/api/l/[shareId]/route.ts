import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getShare, getSubmission, publishedLesson, recordOpen } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";

/**
 * GET /api/l/[shareId] — a teacher's published lesson, for any signed-in student; opening it is recorded for the
 * teacher (who, when, how often). The teacher opening their own link is not counted.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in to open this lesson." }, { status: 401 });
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share || share.closed) return NextResponse.json({ error: "This lesson link is not available." }, { status: 404 });
  const lesson = await publishedLesson(share);
  if (!lesson) return NextResponse.json({ error: "This lesson could not be loaded." }, { status: 502 });
  const own = me.id === share.teacherId;
  if (!own) await recordOpen(shareId, me, lesson.beats.length).catch((e) => console.warn("[teach] open not recorded:", e));
  const sub = lesson.exercise && !own ? await getSubmission(shareId, me.id).catch(() => null) : null;
  return NextResponse.json({ shareId, title: lesson.title, teacherName: lesson.teacherName, voice: lesson.voice ?? null, beats: lesson.beats, own, exercise: lesson.exercise ?? null, submission: sub ? { status: sub.status, submittedAt: sub.submittedAt } : null });
}
