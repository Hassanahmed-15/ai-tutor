import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getShare, recordAsked, recordCheck } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";
import { cleanAsked } from "@/lib/teach/classRules";

/**
 * POST /api/l/[shareId]/asked — while watching a teacher's lesson: {index, question} a question the student asked Aria
 * on that board, or {index, correct, question?} a check in the lesson they answered. Both go to the teacher's Insights.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (me.id === share.teacherId) return NextResponse.json({ ok: true, own: true });
  const body = (await req.json().catch(() => null)) as { index?: unknown; question?: unknown; correct?: unknown } | null;
  const index = typeof body?.index === "number" && Number.isInteger(body.index) && body.index >= 0 && body.index < Math.max(1, share.boardCount) ? body.index : null;
  if (index === null) return NextResponse.json({ error: "index is required" }, { status: 400 });
  const at = new Date().toISOString();
  if (typeof body?.correct === "boolean") {
    const question = cleanAsked(body.question);
    const v = await recordCheck(shareId, me.id, { index, correct: body.correct, ...(question ? { question } : {}), at });
    return NextResponse.json({ ok: Boolean(v) });
  }
  const question = cleanAsked(body?.question);
  if (!question) return NextResponse.json({ error: "question is required" }, { status: 400 });
  const v = await recordAsked(shareId, me.id, { index, question, at });
  return NextResponse.json({ ok: Boolean(v) });
}
