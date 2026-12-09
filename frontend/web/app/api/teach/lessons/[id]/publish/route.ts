import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, saveLesson, saveShare, teacherProfile } from "@/lib/teach/store";
import { isSessionId, newShareId, publishedBeats, rewriteImageUrls, type Share } from "@/lib/teach/types";
import { progressiveSession, progressiveSnapshot } from "@/lib/progressiveLectureStore";
import { randomBytes } from "node:crypto";
import { loadExam, saveExam } from "@/lib/practice/store";
import { studentView } from "@/lib/practice/rules";
import { slidesDoc } from "@/lib/teach/slides";

/**
 * POST /api/teach/lessons/[id]/publish — Generate link (or Update the link: the same address, the new version). The
 * lesson's ready boards, minus the hidden ones, are frozen into a blob with the teacher's voice and name; its pictures
 * are served from the link (/api/l/[shareId]/image/…). Only a finished lesson is published.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // A lecture's boards come from its session; "Your slides, narrated" from its slides (lib/teach/slides.ts).
  const slides = lesson.slides ? await slidesDoc(id) : null;
  const [session, snap, profile] = await Promise.all([slides ? null : progressiveSession(me.id, id), slides ? null : progressiveSnapshot(me.id, id), teacherProfile(me.id)]);
  if (slides) {
    if (slides.status === "making" || slides.beats.some((b) => !b)) return NextResponse.json({ error: `Your slides are still being explained (${slides.beats.filter(Boolean).length} of ${slides.pages.length} ready). Publish when they are done.` }, { status: 409 });
  } else {
    if (!session || !snap) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!snap.complete) return NextResponse.json({ error: `The lesson is still being made (${snap.beats.length} of ${snap.plannedBeatCount || "?"} boards ready). Publish it when it is finished.` }, { status: 409 });
  }
  const allBeats = slides ? (slides.beats as NonNullable<(typeof slides.beats)[number]>[]) : snap!.beats;
  const voiceOf = slides ? slides.voice : session?.voice;
  if (lesson.edits.some((e) => e.status === "running")) return NextResponse.json({ error: "A board is still being changed. Publish when it is done." }, { status: 409 });
  if (lesson.exercise?.status === "writing" || lesson.exercise?.status === "changing") return NextResponse.json({ error: "The exercise is still being written. Publish when it is done." }, { status: 409 });
  const beats = publishedBeats(allBeats, lesson.hidden);
  if (!beats.length) return NextResponse.json({ error: "Every board is hidden. Put at least one back." }, { status: 400 });

  const before = lesson.shareId ? await getShare(lesson.shareId) : null;
  const shareId = before?.shareId ?? newShareId();
  const now = new Date().toISOString();
  const teacherName = profile?.displayName || me.name;
  const share: Share = {
    id: "share", shareId, kind: "share", teacherId: me.id, teacherName, title: lesson.title, sessionId: id,
    blobName: `shared/${shareId}/lesson.json`, ...(voiceOf ? { voice: voiceOf } : {}), boardCount: beats.length,
    createdAt: before?.createdAt ?? now, updatedAt: now,
  };
  const frozen = JSON.parse(rewriteImageUrls(JSON.stringify(beats), shareId)) as unknown[];
  // The exercise goes out as a frozen copy: the teacher's later changes reach students only with "Update the link".
  const source = lesson.exercise?.status === "ready" && lesson.exercise.examId ? await loadExam(lesson.exercise.examId) : null;
  let exercise: Parameters<typeof saveShare>[1]["exercise"];
  if (source?.questions.length) {
    const copy = { ...source, id: randomBytes(16).toString("hex"), createdAt: now };
    await saveExam(copy);
    share.exercise = { examId: copy.id, marking: lesson.exercise!.settings.marking, count: copy.questions.length };
    exercise = { questions: copy.questions.map(studentView), marking: share.exercise.marking, topic: lesson.title, level: source.plan.level };
  }
  await saveShare(share, { title: lesson.title, teacherName, ...(voiceOf ? { voice: voiceOf } : {}), beats: frozen, ...(exercise ? { exercise } : {}) });
  const saved = await saveLesson({ ...lesson, shareId, publishedAt: now, changedSincePublish: false });
  const origin = req.headers.get("x-forwarded-host") ? `https://${req.headers.get("x-forwarded-host")}` : new URL(req.url).origin;
  return NextResponse.json({ lesson: saved, share, url: `${origin}/l/${shareId}` });
}
