import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { classHead, getMember, joinClass, listMembers } from "@/lib/teach/store";
import { assignmentData } from "@/lib/teach/classData";
import { cleanCode, dueLabel, markOf } from "@/lib/teach/classRules";

/**
 * GET /api/c/[code] — a class as a student sees it: its name and teacher; once they have joined, its lessons with due
 * dates and where they are on each. POST — join it (the teacher's report then counts them).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function headFor(code: string) {
  const c = cleanCode(code);
  const head = c ? await classHead(c) : null;
  return head && !head.archived ? head : null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in to join your class." }, { status: 401 });
  const head = await headFor((await params).code);
  if (!head) return NextResponse.json({ error: "No class has this code. Check it with your teacher." }, { status: 404 });
  const own = me.id === head.teacherId;
  const member = own ? null : await getMember(head.code, me.id);
  const now = Date.now();
  const base = { code: head.code, name: head.name, subject: head.subject ?? null, teacherName: head.teacherName, own, joined: Boolean(member) };
  if (!member && !own) return NextResponse.json({ ...base, students: (await listMembers(head.code)).length, assignments: [] });
  const assignments = await Promise.all(head.assignments.map(async (a) => {
    const { data } = await assignmentData(a, new Set([me.id]));
    return { ...a, dueLabel: dueLabel(a.dueAt, now), mark: markOf(data, me.id, now) };
  }));
  return NextResponse.json({ ...base, assignments });
}

export async function POST(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in to join your class." }, { status: 401 });
  const head = await headFor((await params).code);
  if (!head) return NextResponse.json({ error: "No class has this code. Check it with your teacher." }, { status: 404 });
  if (me.id === head.teacherId) return NextResponse.json({ error: "This is your own class: share its code with your students." }, { status: 400 });
  const member = await joinClass(head.code, me);
  return NextResponse.json({ ok: true, joinedAt: member.joinedAt });
}
