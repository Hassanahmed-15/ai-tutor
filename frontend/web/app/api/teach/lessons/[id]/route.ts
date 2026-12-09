import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, listViews } from "@/lib/teach/store";
import { isSessionId, viewRow } from "@/lib/teach/types";

/** GET /api/teach/lessons/[id] — one lesson for its teacher: the lesson, its link, and every student's watching. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  if (!isSessionId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const lesson = await getLesson(me.id, id);
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const share = lesson.shareId ? await getShare(lesson.shareId) : null;
  const views = share ? (await listViews(share.shareId)).map(viewRow) : [];
  return NextResponse.json({ lesson, share, views });
}
