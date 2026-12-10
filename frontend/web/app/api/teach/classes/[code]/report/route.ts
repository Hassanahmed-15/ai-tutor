import { NextResponse } from "next/server";
import { getMember, getReport, saveClass, saveReport } from "@/lib/teach/store";
import { originOf, teacherAndClass } from "@/lib/teach/classServer";
import { newToken } from "@/lib/teach/classRules";

/**
 * POST /api/teach/classes/[code]/report {studentId} — the private link to one student's progress for their parents
 * (the same link each time until it is closed). DELETE {studentId} — the link closed; a new one can be made.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { studentId?: unknown } | null;
  const studentId = typeof body?.studentId === "string" ? body.studentId : "";
  const member = studentId ? await getMember(got.cls.code, studentId) : null;
  if (!member) return NextResponse.json({ error: "That student is not in this class." }, { status: 404 });
  let token = got.cls.reports?.[studentId] ?? "";
  const existing = token ? await getReport(token) : null;
  if (!existing || existing.revoked) {
    token = newToken();
    await saveReport({ token, teacherId: got.me.id, code: got.cls.code, studentId, studentName: member.name, createdAt: new Date().toISOString() });
    await saveClass({ ...got.cls, reports: { ...got.cls.reports, [studentId]: token } }, got.teacherName);
  }
  return NextResponse.json({ url: `${originOf(req)}/r/${token}`, studentName: member.name });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { studentId?: unknown } | null;
  const studentId = typeof body?.studentId === "string" ? body.studentId : "";
  const token = got.cls.reports?.[studentId];
  if (token) {
    const r = await getReport(token);
    if (r) await saveReport({ ...r, revoked: true });
    const reports = { ...got.cls.reports };
    delete reports[studentId];
    await saveClass({ ...got.cls, reports }, got.teacherName);
  }
  return NextResponse.json({ ok: true });
}
