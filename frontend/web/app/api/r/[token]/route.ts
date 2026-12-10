import { NextResponse } from "next/server";
import { classHead, getMember, getReport, getSubmission, listViews } from "@/lib/teach/store";
import { assignmentData } from "@/lib/teach/classData";
import { parentReport } from "@/lib/teach/classRules";

/**
 * GET /api/r/[token] — a student's progress for their parents, by the private link their teacher made (no sign-in; the
 * 16-character link is the key, and the teacher can close it). Only this student's lessons, watching and released marks.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const report = /^[A-Z2-9]{16}$/.test(token) ? await getReport(token) : null;
  const head = report && !report.revoked ? await classHead(report.code) : null;
  const member = head ? await getMember(report!.code, report!.studentId) : null;
  if (!report || !head || !member) return NextResponse.json({ error: "This report link is not available. Ask the teacher for a new one." }, { status: 404 });
  const only = new Set([member.studentId]);
  const loaded = await Promise.all(head.assignments.map((a) => assignmentData(a, only)));
  // When they were active: every open, last watch and hand-in on the class's lessons.
  const activity: string[] = [];
  for (const a of head.assignments) {
    const views = (await listViews(a.shareId).catch(() => [])).filter((v) => v.studentId === member.studentId);
    for (const v of views) activity.push(v.openedAt, v.lastAt);
    const sub = await getSubmission(a.shareId, member.studentId).catch(() => null);
    if (sub) activity.push(sub.submittedAt);
  }
  const out = parentReport({ studentName: member.name, className: head.name, teacherName: head.teacherName, subject: head.subject, data: loaded.map((l) => l.data), studentId: member.studentId, activity: [...new Set(activity)] });
  return NextResponse.json({ report: out, generatedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
