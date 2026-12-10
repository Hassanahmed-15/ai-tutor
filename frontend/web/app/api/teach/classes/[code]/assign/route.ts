import { NextResponse } from "next/server";
import { getLesson, saveClass } from "@/lib/teach/store";
import { teacherAndClass } from "@/lib/teach/classServer";
import { PublishError, publishLesson } from "@/lib/teach/publish";
import { cleanDue, type Assignment } from "@/lib/teach/classRules";
import { isSessionId, isShareId } from "@/lib/teach/types";

/**
 * POST /api/teach/classes/[code]/assign {lessonId, dueAt?} — a lesson given to the class (published first if it has no
 * link yet; given again it only moves the due date). PATCH {shareId, dueAt|null} — a new due date. DELETE {shareId}.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { lessonId?: unknown; dueAt?: unknown } | null;
  const lesson = isSessionId(body?.lessonId) ? await getLesson(got.me.id, body.lessonId) : null;
  if (!lesson) return NextResponse.json({ error: "That lesson was not found." }, { status: 404 });
  let shareId = lesson.shareId;
  let title = lesson.title;
  if (!shareId) {
    try {
      const pub = await publishLesson({ id: got.me.id, name: got.teacherName }, lesson);
      shareId = pub.share.shareId;
      title = pub.lesson.title;
    } catch (e) {
      if (e instanceof PublishError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
  }
  const dueAt = cleanDue(body?.dueAt);
  const now = new Date().toISOString();
  const before = got.cls.assignments.find((a) => a.shareId === shareId);
  const next: Assignment = { lessonId: lesson.id, shareId, title, ...(dueAt ? { dueAt } : {}), assignedAt: before?.assignedAt ?? now };
  const assignments = [next, ...got.cls.assignments.filter((a) => a.shareId !== shareId)];
  const saved = await saveClass({ ...got.cls, assignments }, got.teacherName);
  return NextResponse.json({ class: saved, assignment: next });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { shareId?: unknown; dueAt?: unknown } | null;
  if (!isShareId(body?.shareId) || !got.cls.assignments.some((a) => a.shareId === body.shareId)) return NextResponse.json({ error: "That assignment was not found." }, { status: 404 });
  const dueAt = body?.dueAt === null ? undefined : cleanDue(body?.dueAt);
  const assignments = got.cls.assignments.map((a) => (a.shareId === body.shareId ? { lessonId: a.lessonId, shareId: a.shareId, title: a.title, assignedAt: a.assignedAt, ...(dueAt ? { dueAt } : {}) } : a));
  return NextResponse.json({ class: await saveClass({ ...got.cls, assignments }, got.teacherName) });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const body = (await req.json().catch(() => null)) as { shareId?: unknown } | null;
  const assignments = got.cls.assignments.filter((a) => a.shareId !== body?.shareId);
  return NextResponse.json({ class: await saveClass({ ...got.cls, assignments }, got.teacherName) });
}
