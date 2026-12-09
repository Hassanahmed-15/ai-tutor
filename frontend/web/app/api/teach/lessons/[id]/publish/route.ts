import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, saveLesson, saveShare, teacherProfile } from "@/lib/teach/store";
import { isSessionId, newShareId, publishedBeats, rewriteImageUrls, type Share } from "@/lib/teach/types";
import { progressiveSession, progressiveSnapshot } from "@/lib/progressiveLectureStore";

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
  const [session, snap, profile] = await Promise.all([progressiveSession(me.id, id), progressiveSnapshot(me.id, id), teacherProfile(me.id)]);
  if (!session || !snap) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!snap.complete) return NextResponse.json({ error: `The lesson is still being made (${snap.beats.length} of ${snap.plannedBeatCount || "?"} boards ready). Publish it when it is finished.` }, { status: 409 });
  if (lesson.edits.some((e) => e.status === "running")) return NextResponse.json({ error: "A board is still being changed. Publish when it is done." }, { status: 409 });
  const beats = publishedBeats(snap.beats, lesson.hidden);
  if (!beats.length) return NextResponse.json({ error: "Every board is hidden. Put at least one back." }, { status: 400 });

  const before = lesson.shareId ? await getShare(lesson.shareId) : null;
  const shareId = before?.shareId ?? newShareId();
  const now = new Date().toISOString();
  const teacherName = profile?.displayName || me.name;
  const share: Share = {
    id: "share", shareId, kind: "share", teacherId: me.id, teacherName, title: lesson.title, sessionId: id,
    blobName: `shared/${shareId}/lesson.json`, ...(session.voice ? { voice: session.voice } : {}), boardCount: beats.length,
    createdAt: before?.createdAt ?? now, updatedAt: now,
  };
  const frozen = JSON.parse(rewriteImageUrls(JSON.stringify(beats), shareId)) as unknown[];
  await saveShare(share, { title: lesson.title, teacherName, ...(session.voice ? { voice: session.voice } : {}), beats: frozen });
  const saved = await saveLesson({ ...lesson, shareId, publishedAt: now, changedSincePublish: false });
  const origin = req.headers.get("x-forwarded-host") ? `https://${req.headers.get("x-forwarded-host")}` : new URL(req.url).origin;
  return NextResponse.json({ lesson: saved, share, url: `${origin}/l/${shareId}` });
}
