import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, getSubmission, saveSubmission } from "@/lib/teach/store";
import { isSessionId } from "@/lib/teach/types";
import { finalResults, scoreOf } from "@/lib/teach/exerciseRules";
import { clampMark } from "@/lib/practice/rules";
import { loadExam } from "@/lib/practice/store";

/**
 * One student's handed-in exercise, for the teacher:
 * - GET: the questions (with mark schemes), the student's answers, Aria's marks if she marked it, the teacher's marks,
 *   the final result, and links to the student's photos.
 * - POST {marks: {q1: {awarded, comment?}}, release?: true}: the teacher's marks (over Aria's); release shows them.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; studentId: string }> };

async function load(ctx: Ctx) {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) } as const;
  const { id, studentId } = await ctx.params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  const share = lesson?.shareId ? await getShare(lesson.shareId) : null;
  if (!lesson || !share?.exercise || share.teacherId !== me.id) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const sub = await getSubmission(share.shareId, studentId);
  if (!sub) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const exam = await loadExam(share.exercise.examId);
  return { me, id, share, sub, exam } as const;
}

export async function GET(_req: Request, ctx: Ctx) {
  const o = await load(ctx);
  if ("error" in o) return o.error;
  const { id, sub, exam } = o;
  const results = finalResults(sub, exam?.questions ?? []);
  return NextResponse.json({
    submission: { ...sub, photos: sub.photos.map((_, i) => `/api/teach/lessons/${encodeURIComponent(id)}/submissions/${encodeURIComponent(sub.studentId)}/photo/${i + 1}`) },
    questions: exam?.questions ?? [],
    results,
    score: scoreOf(results),
  });
}

export async function POST(req: Request, ctx: Ctx) {
  const o = await load(ctx);
  if ("error" in o) return o.error;
  const { sub, exam } = o;
  const body = (await req.json().catch(() => null)) as { marks?: unknown; release?: unknown } | null;
  const teacher = { ...(sub.teacher ?? {}) };
  if (body?.marks && typeof body.marks === "object") {
    for (const q of exam?.questions ?? []) {
      const m = (body.marks as Record<string, unknown>)[q.id];
      if (!m || typeof m !== "object") continue;
      const x = m as { awarded?: unknown; comment?: unknown };
      const max = sub.ai?.results.find((r) => r.id === q.id)?.max ?? q.marks;
      teacher[q.id] = { awarded: clampMark(x.awarded, max), ...(typeof x.comment === "string" && x.comment.trim() ? { comment: x.comment.trim().slice(0, 600) } : {}) };
    }
  }
  const release = body?.release === true;
  const saved = await saveSubmission({ ...sub, teacher, ...(release ? { status: "released" as const, releasedAt: new Date().toISOString() } : {}) });
  const results = finalResults(saved, exam?.questions ?? []);
  return NextResponse.json({ status: saved.status, results, score: scoreOf(results) });
}
