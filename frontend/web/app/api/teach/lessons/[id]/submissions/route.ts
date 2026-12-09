import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, listSubmissions, listViews } from "@/lib/teach/store";
import { isSessionId, viewRow } from "@/lib/teach/types";
import { finalResults, leaderboard, scoreOf } from "@/lib/teach/exerciseRules";
import { loadExam } from "@/lib/practice/store";

/**
 * GET /api/teach/lessons/[id]/submissions — the class on this lesson's link: every student who watched or handed in
 * the exercise, ranked (exercise score, then how much they watched), with each submission's status and score.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const share = lesson.shareId ? await getShare(lesson.shareId) : null;
  if (!share) return NextResponse.json({ rows: [], submissions: [] });
  const [views, subs, exam] = await Promise.all([listViews(share.shareId), listSubmissions(share.shareId), share.exercise ? loadExam(share.exercise.examId) : null]);
  const scored = subs.map((s) => {
    const marked = s.status === "released" || s.status === "to-review" || (s.status === "to-mark" && s.teacher && Object.keys(s.teacher).length > 0);
    const score = marked ? scoreOf(finalResults(s, exam?.questions ?? [])) : null;
    return { studentId: s.studentId, name: s.name, email: s.email, status: s.status, submittedAt: s.submittedAt, photos: s.photos.length, score };
  });
  const rows = leaderboard(views.map((v) => ({ ...viewRow(v), name: v.name })), scored.map((s) => ({ studentId: s.studentId, name: s.name, status: s.status, percent: s.score?.percent ?? null })));
  return NextResponse.json({ rows, submissions: scored, exercise: share.exercise ?? null });
}
