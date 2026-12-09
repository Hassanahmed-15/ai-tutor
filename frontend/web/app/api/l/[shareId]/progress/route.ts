import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getShare, recordProgress } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";

/** POST /api/l/[shareId]/progress {index, total, completed?} — a student reached a board (or the end) of a shared lesson. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (me.id === share.teacherId) return NextResponse.json({ ok: true, own: true });
  const body = (await req.json().catch(() => null)) as { index?: number; total?: number; completed?: boolean } | null;
  const view = await recordProgress(shareId, me.id, { index: body?.index, total: body?.total, completed: body?.completed === true });
  return NextResponse.json({ ok: Boolean(view) });
}
