import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { classCodeFree, listClasses, saveClass, teacherProfile } from "@/lib/teach/store";
import { classNumbers } from "@/lib/teach/classData";
import { cleanName, dueLabel, newCode, type TeachClass } from "@/lib/teach/classRules";

/**
 * GET /api/teach/classes — the teacher's classes, each with its students, what is due next and who is late.
 * POST {name, subject?} — a new class with a fresh 6-character join code.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const classes = await listClasses(me.id);
  const now = Date.now();
  const rows = await Promise.all(classes.filter((c) => !c.archived).map(async (c) => {
    const n = await classNumbers(c.code, c.assignments, now).catch(() => null);
    const upcoming = c.assignments.filter((a) => a.dueAt && Date.parse(a.dueAt) >= now).sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!))[0];
    const late = n ? n.book.reduce((t, r) => t + r.late, 0) : 0;
    const watched = n && n.book.length ? Math.round(n.book.reduce((t, r) => t + r.average.watched, 0) / n.book.length) : 0;
    return { code: c.code, name: c.name, subject: c.subject ?? null, students: n?.members.length ?? 0, assignments: c.assignments.length, late, watched, next: upcoming ? { title: upcoming.title, label: dueLabel(upcoming.dueAt, now), shareId: upcoming.shareId } : null, updatedAt: c.updatedAt };
  }));
  return NextResponse.json({ classes: rows });
}

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; subject?: unknown } | null;
  const name = cleanName(body?.name);
  if (!name) return NextResponse.json({ error: "Give the class a name, e.g. \"Grade 9 B\"." }, { status: 400 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  let code = "";
  for (let i = 0; i < 6 && !code; i++) { const c = newCode(); if (await classCodeFree(c)) code = c; }
  if (!code) return NextResponse.json({ error: "Please try again." }, { status: 503 });
  const now = new Date().toISOString();
  const subject = cleanName(body?.subject, 40);
  const cls: TeachClass = { id: `class-${code}`, teacherId: me.id, kind: "class", code, name, ...(subject ? { subject } : profile.subject ? { subject: profile.subject } : {}), assignments: [], createdAt: now, updatedAt: now };
  const saved = await saveClass(cls, profile.displayName || me.name);
  return NextResponse.json({ class: saved });
}
