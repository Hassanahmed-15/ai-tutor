import { NextResponse } from "next/server";
import { removeMember, saveClass, saveReport, getReport } from "@/lib/teach/store";
import { teacherAndClass } from "@/lib/teach/classServer";

/** DELETE /api/teach/classes/[code]/members/[studentId] — a student taken out of the class (their parent link closed). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: Promise<{ code: string; studentId: string }> }) {
  const { code, studentId } = await params;
  const got = await teacherAndClass(code);
  if (got instanceof NextResponse) return got;
  await removeMember(got.cls.code, studentId);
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
