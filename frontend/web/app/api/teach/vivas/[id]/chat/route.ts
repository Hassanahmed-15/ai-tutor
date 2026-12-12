import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { runVivaChat, vivaOf } from "@/lib/teach/viva";
import { VIVA_ID } from "@/lib/teach/vivaRules";
import { withSpendScope } from "@/lib/spend/scope";

/** POST /api/teach/vivas/[id]/chat {message} — the teacher talks to Aria about the questions (one luna call, ~$0.01). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return NextResponse.json({ error: "That viva was not found." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return NextResponse.json({ error: "Say what you would like." }, { status: 400 });
  try {
    const out = await withSpendScope({ tag: `viva-${id}`, kind: "questions", userId: me.id }, () => runVivaChat(viva, message));
    return NextResponse.json({ viva: out.viva, reply: out.reply });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Aria could not do that." }, { status: 502 });
  }
}
