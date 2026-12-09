import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson } from "@/lib/teach/store";
import { slidesDoc } from "@/lib/teach/slides";
import { isSessionId } from "@/lib/teach/types";

/**
 * GET /api/teach/lessons/[id]/slides — a "Your slides, narrated" lesson's boards for its teacher, in the shape the
 * Lesson Studio reads a lecture's snapshot in: the slides ready so far (in order, up to the first still being written),
 * how many there are, and whether it is finished.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  const doc = lesson?.slides ? await slidesDoc(id) : null;
  if (!doc || doc.teacherId !== me.id) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const first = doc.beats.findIndex((b) => !b);
  const beats = first < 0 ? doc.beats : doc.beats.slice(0, first);
  return NextResponse.json({
    beats, plannedBeatCount: doc.pages.length, complete: doc.status !== "making" && first < 0, topic: doc.title,
    error: doc.status === "failed" ? "Some slides could not be explained." : null, status: doc.status, costUsd: doc.costUsd,
  });
}
