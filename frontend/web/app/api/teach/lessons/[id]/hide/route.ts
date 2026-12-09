import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, saveLesson } from "@/lib/teach/store";
import { isSessionId } from "@/lib/teach/types";

/** POST /api/teach/lessons/[id]/hide {sequence, hidden} — a board taken out of (or put back into) the lesson. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { sequence?: unknown; hidden?: unknown } | null;
  const seq = body?.sequence;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0 || seq > 500) return NextResponse.json({ error: "sequence is required" }, { status: 400 });
  const hidden = new Set(lesson.hidden);
  if (body?.hidden === false) hidden.delete(seq); else hidden.add(seq);
  const saved = await saveLesson({ ...lesson, hidden: [...hidden].sort((a, b) => a - b), ...(lesson.shareId ? { changedSincePublish: true } : {}) });
  return NextResponse.json({ lesson: saved });
}
