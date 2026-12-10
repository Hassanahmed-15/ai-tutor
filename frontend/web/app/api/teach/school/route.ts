import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { addSchoolTeacher, createSchool, getSchool, listLessons, listSchoolLessons, listSchoolTeachers, removeSchoolTeacher, saveTeacherProfile, teacherProfile } from "@/lib/teach/store";
import { cleanCode, cleanName, newCode } from "@/lib/teach/classRules";

/**
 * GET /api/teach/school — the teacher's school space: its teachers and the lessons they shared to it (each marked
 * when it is the caller's own, or already copied). POST {create: {name}} | {join: code} | {leave: true}.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  const school = profile?.schoolCode ? await getSchool(profile.schoolCode) : null;
  if (!school) return NextResponse.json({ school: null });
  const [teachers, library, mine] = await Promise.all([listSchoolTeachers(school.code), listSchoolLessons(school.code), listLessons(me.id)]);
  const copied = new Set(mine.map((l) => l.copiedFrom?.shareId).filter(Boolean));
  const shared = new Set(mine.map((l) => l.shareId).filter(Boolean));
  return NextResponse.json({
    school: { code: school.code, name: school.name, mine: school.createdBy === me.id },
    teachers: teachers.map((t) => ({ name: t.name, subject: t.subject ?? null, you: t.teacherId === me.id })),
    library: library.map((l) => ({ shareId: l.lessonShareId, title: l.title, teacherName: l.teacherName, subject: l.subject ?? null, boards: l.boards, hasExercise: l.hasExercise, addedAt: l.addedAt, mine: l.teacherId === me.id, copied: copied.has(l.lessonShareId) })),
    sharedByMe: [...shared],
  });
}

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { create?: { name?: unknown }; join?: unknown; leave?: unknown } | null;
  const who = { teacherId: me.id, name: profile.displayName || me.name, ...(profile.subject ? { subject: profile.subject } : {}) };
  if (body?.leave === true) {
    if (profile.schoolCode) await removeSchoolTeacher(profile.schoolCode, me.id);
    await saveTeacherProfile(me.id, { schoolCode: null });
    return NextResponse.json({ ok: true });
  }
  if (body?.create) {
    const name = cleanName(body.create.name, 80);
    if (!name) return NextResponse.json({ error: "Give your school a name." }, { status: 400 });
    let code = "";
    for (let i = 0; i < 6 && !code; i++) { const c = newCode(Math.random, 8); if (!(await getSchool(c))) code = c; }
    if (!code) return NextResponse.json({ error: "Please try again." }, { status: 503 });
    if (profile.schoolCode) await removeSchoolTeacher(profile.schoolCode, me.id);
    await createSchool(code, name, me.id);
    await addSchoolTeacher(code, who);
    await saveTeacherProfile(me.id, { schoolCode: code, school: name });
    return NextResponse.json({ ok: true, code });
  }
  const code = cleanCode(body?.join, 8);
  const school = code ? await getSchool(code) : null;
  if (!school) return NextResponse.json({ error: "No school has this code. Ask the teacher who made it." }, { status: 404 });
  if (profile.schoolCode && profile.schoolCode !== code) await removeSchoolTeacher(profile.schoolCode, me.id);
  await addSchoolTeacher(code, who);
  await saveTeacherProfile(me.id, { schoolCode: code, school: school.name });
  return NextResponse.json({ ok: true, code });
}
