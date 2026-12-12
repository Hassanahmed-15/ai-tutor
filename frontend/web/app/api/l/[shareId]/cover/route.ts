import { NextResponse } from "next/server";
import { getShare, publishedLesson } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";
import { coverBoard, lessonMinutes, lessonUnit, type CoverBeat } from "@/lib/teach/covers";

/**
 * GET /api/l/[shareId]/cover — what a link shows BEFORE signing in (owner 2026-12-12: a student opening a teacher's link
 * landed on Aria's home page with no sign of the lesson): its title, who shared it, its length and the one board on its
 * cover. Nothing else of the lesson, and nothing is recorded; the lesson itself still needs an account (GET /api/l/[id]).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share || share.closed) return NextResponse.json({ error: "This lesson link is not available." }, { status: 404 });
  const lesson = await publishedLesson(share);
  if (!lesson) return NextResponse.json({ error: "This lesson could not be loaded." }, { status: 502 });
  return NextResponse.json({
    title: lesson.title, teacherName: lesson.teacherName, boards: lesson.beats.length, unit: lessonUnit(lesson.beats as CoverBeat[]), minutes: lessonMinutes(lesson.beats as CoverBeat[]),
    questions: lesson.exercise?.questions.length ?? 0, hero: coverBoard(lesson.beats as CoverBeat[]),
  }, { headers: { "Cache-Control": "private, max-age=60" } });
}
