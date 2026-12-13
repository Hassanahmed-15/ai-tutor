import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson } from "@/lib/teach/store";
import { rebuildBoards, remakeMissing, slidesDoc } from "@/lib/teach/slides";
import { withSpendScope } from "@/lib/spend/scope";
import { trackWork } from "@/lib/server/inflight";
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
    // Every slide from the start (its picture is there at once), with whether Aria has explained it yet: the studio
    // shows the slides filling in as they are made.
    slides: doc.pages.map((pg, i) => ({ n: pg.n, image: `/api/canvas-lecture/image/${pg.image}`, aspect: pg.aspect, title: doc.narrations[i]?.title ?? pg.lines[0]?.t?.slice(0, 80) ?? `Slide ${i + 1}`, ready: Boolean(doc.beats[i]), made: pg.made ?? null })),
  });
}

/** POST — the slides that are missing (failed, or lost) made again. Answered at once (202); GET shows them fill in. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  const doc = lesson?.slides ? await slidesDoc(id) : null;
  if (!doc || doc.teacherId !== me.id) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (doc.status === "making") return NextResponse.json({ error: "Your slides are still being explained." }, { status: 409 });
  // {rebuild: true}: every board drawn again from the words already written (free): how slides are shown changed.
  const body = (await _req.json().catch(() => null)) as { rebuild?: unknown } | null;
  if (body?.rebuild === true) {
    const done = await rebuildBoards(doc);
    return NextResponse.json({ ok: true, rebuilt: done.beats.filter(Boolean).length });
  }
  const missing = doc.beats.filter((b) => !b).length;
  if (!missing) return NextResponse.json({ ok: true, missing: 0 });
  void trackWork("explain slides again", withSpendScope({ tag: `teach-${id}`, kind: "generation", userId: me.id }, async () => {
    const done = await remakeMissing(me.id, doc).catch((e) => { console.warn(`[teach-slides] ${id} retry failed:`, e); return null; });
    if (done) console.log(`[teach-slides] ${id}: retried ${missing}, now ${done.beats.filter(Boolean).length}/${done.pages.length}`);
  }));
  return NextResponse.json({ ok: true, missing }, { status: 202 });
}
