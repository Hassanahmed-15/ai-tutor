import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getShare, getSubmission } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";
import { finalResults, scoreOf, studentCanSee } from "@/lib/teach/exerciseRules";
import { gradeFor } from "@/lib/practice/rules";
import { loadExam } from "@/lib/practice/store";

/**
 * GET /api/l/[shareId]/submission — the student's own handed-in exercise: its status, and once the marks are released,
 * each question's mark and feedback with the correct working (the practice results screen's shape).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share?.exercise) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const sub = await getSubmission(shareId, me.id);
  if (!sub) return NextResponse.json({ submission: null });
  if (!studentCanSee(sub)) return NextResponse.json({ submission: { status: sub.status, submittedAt: sub.submittedAt } });
  const exam = await loadExam(share.exercise.examId);
  const results = finalResults(sub, exam?.questions ?? []);
  const score = scoreOf(results);
  return NextResponse.json({
    submission: { status: sub.status, submittedAt: sub.submittedAt, releasedAt: sub.releasedAt },
    result: { examId: share.exercise.examId, ...score, grade: gradeFor(score.percent), results, mistakes: results.filter((r) => !r.correct), costUsd: 0 },
  });
}
