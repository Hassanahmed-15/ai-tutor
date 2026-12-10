import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { caller } from "@/lib/teach/server";
import { addSchoolLesson, getLesson, getSchool, getShare, listSchoolLessons, publishedLesson, removeSchoolLesson, saveLesson, saveShare, teacherProfile } from "@/lib/teach/store";
import { PublishError, publishLesson } from "@/lib/teach/publish";
import { isSessionId, isShareId, newShareId, type Share, type TeachLesson } from "@/lib/teach/types";
import { loadExam, saveExam } from "@/lib/practice/store";

/**
 * POST /api/teach/school/library {lessonId} — one of the teacher's lessons put in the school library (published first
 * if it has no link). DELETE {shareId} — taken out (only by the teacher who put it there).
 * PUT {shareId} — a colleague's lesson copied into the caller's lessons: a link of their own (their class's numbers
 * stay theirs) over the colleague's frozen boards, and a copy of its exercise marked as theirs.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function who() {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) } as const;
  const profile = await teacherProfile(me.id);
  const school = profile?.schoolCode ? await getSchool(profile.schoolCode) : null;
  if (!profile || !school) return { error: NextResponse.json({ error: "Join or make a school first." }, { status: 409 }) } as const;
  return { me, profile, school } as const;
}

export async function POST(req: Request) {
  const got = await who();
  if ("error" in got) return got.error;
  const body = (await req.json().catch(() => null)) as { lessonId?: unknown } | null;
  const lesson = isSessionId(body?.lessonId) ? await getLesson(got.me.id, body.lessonId) : null;
  if (!lesson) return NextResponse.json({ error: "That lesson was not found." }, { status: 404 });
  if (lesson.copiedFrom) return NextResponse.json({ error: "This lesson is a copy of a colleague's: it is already in the library." }, { status: 400 });
  let share: Share | null = lesson.shareId ? await getShare(lesson.shareId) : null;
  if (!share) {
    try { share = (await publishLesson({ id: got.me.id, name: got.profile.displayName || got.me.name }, lesson)).share; } catch (e) {
      if (e instanceof PublishError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
  }
  const item = await addSchoolLesson(got.school.code, { lessonShareId: share.shareId, title: lesson.title, teacherId: got.me.id, teacherName: got.profile.displayName || got.me.name, ...(got.profile.subject ? { subject: got.profile.subject } : {}), boards: share.boardCount, hasExercise: Boolean(share.exercise) });
  return NextResponse.json({ ok: true, item });
}

export async function DELETE(req: Request) {
  const got = await who();
  if ("error" in got) return got.error;
  const body = (await req.json().catch(() => null)) as { shareId?: unknown } | null;
  const item = (await listSchoolLessons(got.school.code)).find((l) => l.lessonShareId === body?.shareId);
  if (!item) return NextResponse.json({ ok: true });
  if (item.teacherId !== got.me.id) return NextResponse.json({ error: "Only the teacher who shared it can take it out." }, { status: 403 });
  await removeSchoolLesson(got.school.code, item.lessonShareId);
  return NextResponse.json({ ok: true });
}

export async function PUT(req: Request) {
  const got = await who();
  if ("error" in got) return got.error;
  const body = (await req.json().catch(() => null)) as { shareId?: unknown } | null;
  const item = isShareId(body?.shareId) ? (await listSchoolLessons(got.school.code)).find((l) => l.lessonShareId === body.shareId) : null;
  const source = item ? await getShare(item.lessonShareId) : null;
  if (!item || !source || source.closed) return NextResponse.json({ error: "That lesson is no longer in the library." }, { status: 404 });
  if (source.teacherId === got.me.id) return NextResponse.json({ error: "This is your own lesson." }, { status: 400 });
  const frozen = await publishedLesson(source);
  if (!frozen) return NextResponse.json({ error: "That lesson could not be read." }, { status: 502 });
  const now = new Date().toISOString();
  const shareId = newShareId();
  const teacherName = got.profile.displayName || got.me.name;
  // The exercise: a copy of the frozen questions as this teacher's, so their students' work is marked under them.
  let exercise: Share["exercise"];
  if (source.exercise) {
    const exam = await loadExam(source.exercise.examId);
    if (exam) {
      const copy = { ...exam, id: randomBytes(16).toString("hex"), userId: got.me.id, createdAt: now };
      await saveExam(copy);
      exercise = { examId: copy.id, marking: source.exercise.marking, count: source.exercise.count };
    }
  }
  const share: Share = { id: "share", shareId, kind: "share", teacherId: got.me.id, teacherName, title: source.title, sessionId: "", blobName: `shared/${shareId}/lesson.json`, ...(source.voice ? { voice: source.voice } : {}), boardCount: source.boardCount, ...(exercise ? { exercise } : {}), sourceShareId: source.shareId, createdAt: now, updatedAt: now };
  // Its own frozen copy of the boards (a colleague's later "Update the link" does not change it); the pictures are still
  // served through the colleague's link, which the boards' picture addresses name.
  await saveShare(share, { ...frozen, teacherName });
  const lesson: TeachLesson = { id: `cp-${shareId}`, teacherId: got.me.id, kind: "lesson", title: source.title, sessionId: "", ...(source.voice ? { voice: source.voice } : {}), hidden: [], edits: [], shareId, publishedAt: now, copiedFrom: { teacherName: source.teacherName, shareId: source.shareId }, createdAt: now, updatedAt: now };
  await saveLesson(lesson);
  return NextResponse.json({ ok: true, lesson });
}
