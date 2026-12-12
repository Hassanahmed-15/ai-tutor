import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getAttempt, markAttempt, removeAttempt, saveAttempt, vivaOf } from "@/lib/teach/viva";
import { VIVA_ID } from "@/lib/teach/vivaRules";
import { withSpendScope } from "@/lib/spend/scope";

/**
 * POST /api/teach/vivas/[id]/attempts/[student] — mark it again (~1¢). DELETE — the attempt is taken away so the
 * student can sit the viva again.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function load(params: Promise<{ id: string; student: string }>) {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  const { id, student } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  const attempt = viva ? await getAttempt(id, student) : null;
  if (!viva || !attempt) return { error: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  return { me, viva, attempt };
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string; student: string }> }) {
  const o = await load(params);
  if ("error" in o) return o.error;
  try {
    const marking = await withSpendScope({ tag: `viva-${o.viva.id}`, kind: "questions", userId: o.me.id }, () => markAttempt(o.viva, o.attempt));
    const attempt = { ...o.attempt, status: "marked" as const, marking, error: undefined };
    await saveAttempt(attempt);
    return NextResponse.json({ attempt });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not mark it." }, { status: 502 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; student: string }> }) {
  const o = await load(params);
  if ("error" in o) return o.error;
  await removeAttempt(o.viva.id, o.attempt.studentId);
  return NextResponse.json({ ok: true });
}
