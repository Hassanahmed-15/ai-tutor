import { NextResponse } from "next/server";
import { loadCanvasImage } from "@/lib/canvas/store";
import { caller } from "@/lib/teach/server";
import { getShare } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";

/** A picture of a shared lesson: the teacher's own picture, for any signed-in student who has the link. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ shareId: string; name: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { shareId, name } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share || share.closed || !/^[A-Za-z0-9._-]{1,200}$/.test(name)) return NextResponse.json({ error: "No such picture." }, { status: 404 });
  const bytes = await loadCanvasImage(share.teacherId, name);
  if (!bytes) return NextResponse.json({ error: "No such picture." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" } });
}
