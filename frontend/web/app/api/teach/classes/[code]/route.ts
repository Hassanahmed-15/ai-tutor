import { NextResponse } from "next/server";
import { deleteClass, saveClass } from "@/lib/teach/store";
import { teacherAndClass, originOf } from "@/lib/teach/classServer";
import { classNumbers } from "@/lib/teach/classData";
import { cleanName, dueLabel } from "@/lib/teach/classRules";

/**
 * GET /api/teach/classes/[code] — one class: its students, its assignments (each with how the class is doing), and the
 * marks book. PATCH {name?, subject?, archived?}. DELETE — the class and its members (lessons and links stay).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const { cls } = got;
  const now = Date.now();
  const n = await classNumbers(cls.code, cls.assignments, now);
  const origin = originOf(req);
  return NextResponse.json({
    class: { code: cls.code, name: cls.name, subject: cls.subject ?? null, createdAt: cls.createdAt, joinUrl: `${origin}/c/${cls.code}` },
    teacherName: got.teacherName,
    assignments: cls.assignments.map((a, i) => ({ ...a, url: `${origin}/l/${a.shareId}`, dueLabel: dueLabel(a.dueAt, now), summary: n.summaries[i] })),
    students: n.members.map((m) => ({ studentId: m.studentId, name: m.name, email: m.email, joinedAt: m.joinedAt, hasReport: Boolean(cls.reports?.[m.studentId]) })),
    book: n.book,
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { name?: unknown; subject?: unknown; archived?: unknown } | null;
  const name = cleanName(body?.name);
  const subject = typeof body?.subject === "string" ? cleanName(body.subject, 40) : undefined;
  const saved = await saveClass({ ...got.cls, ...(name ? { name } : {}), ...(subject !== undefined ? { subject: subject || undefined } : {}), ...(typeof body?.archived === "boolean" ? { archived: body.archived } : {}) }, got.teacherName);
  return NextResponse.json({ class: saved });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  await deleteClass(got.me.id, got.cls.code);
  return NextResponse.json({ ok: true });
}
