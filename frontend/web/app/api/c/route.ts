import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { classHead, studentClasses } from "@/lib/teach/store";
import { assignmentData } from "@/lib/teach/classData";
import { dueLabel, markOf } from "@/lib/teach/classRules";

/** GET /api/c — the classes the signed-in student is in, each with its assignments and where they are on each. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const now = Date.now();
  const memberships = await studentClasses(me.id);
  const classes = (await Promise.all(memberships.map(async (m) => {
    const head = await classHead(m.code);
    if (!head || head.archived) return null;
    const items = await Promise.all(head.assignments.map(async (a) => {
      const { data } = await assignmentData(a, new Set([me.id]));
      return { ...a, dueLabel: dueLabel(a.dueAt, now), mark: markOf(data, me.id, now) };
    }));
    return { code: head.code, name: head.name, subject: head.subject ?? null, teacherName: head.teacherName, assignments: items };
  }))).filter(Boolean);
  return NextResponse.json({ classes });
}
