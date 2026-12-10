import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson } from "@/lib/teach/store";
import { isSessionId } from "@/lib/teach/types";
import { PublishError, publishLesson } from "@/lib/teach/publish";

/**
 * POST /api/teach/lessons/[id]/publish — Generate link (or Update the link: the same address, the new version).
 * lib/teach/publish.ts freezes the lesson's boards, voice and exercise for the link.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const { lesson: saved, share } = await publishLesson(me, lesson);
    const origin = req.headers.get("x-forwarded-host") ? `https://${req.headers.get("x-forwarded-host")}` : new URL(req.url).origin;
    return NextResponse.json({ lesson: saved, share, url: `${origin}/l/${share.shareId}` });
  } catch (e) {
    if (e instanceof PublishError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
