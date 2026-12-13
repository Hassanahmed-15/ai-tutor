import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getAttempt, markAttempt, saveAttempt, vivaByCode } from "@/lib/teach/viva";
import type { VivaEnd, VivaEvent, VivaTurn } from "@/lib/teach/vivaRules";
import { withSpendScope } from "@/lib/spend/scope";
import { trackWork } from "@/lib/server/inflight";

/**
 * POST /api/v/[code]/finish {turns, events, ended} — the viva is over (finished, time up, ended after warnings, left):
 * its transcript and warnings are kept and Aria marks it in the background (~1¢); the teacher sees it in Results.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENDS: VivaEnd[] = ["done", "time", "cancelled", "left", "error"];
const KINDS = ["away", "no-face", "faces", "phone", "tab"] as const;

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { code } = await params;
  const v = await vivaByCode(code.toUpperCase());
  const a = v ? await getAttempt(v.id, me.id) : null;
  if (!v || !a) return NextResponse.json({ error: "No viva to finish." }, { status: 404 });
  if (a.status !== "in-progress") return NextResponse.json({ ok: true, already: true });
  const body = (await req.json().catch(() => null)) as { turns?: unknown; events?: unknown; ended?: unknown } | null;
  const num = (x: unknown, max = 4 * 3600_000) => Math.max(0, Math.min(max, Math.round(Number(x) || 0)));
  const turns: VivaTurn[] = (Array.isArray(body?.turns) ? body!.turns : []).slice(0, 600).flatMap((t) => {
    const x = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
    const text = typeof x.text === "string" ? x.text.trim().slice(0, 2000) : "";
    return text && (x.role === "examiner" || x.role === "student") ? [{ role: x.role, text, start: num(x.start), end: num(x.end), q: Math.max(0, Math.min(v.questions.length, Math.round(Number(x.q) || 0))) }] : [];
  });
  const events: VivaEvent[] = (Array.isArray(body?.events) ? body!.events : []).slice(0, 12).flatMap((e) => {
    const x = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
    return KINDS.includes(x.kind as (typeof KINDS)[number]) ? [{ at: num(x.at), kind: x.kind as VivaEvent["kind"], n: Math.max(1, Math.min(10, Math.round(Number(x.n) || 1))), ...(x.snap ? { snap: "1" } : {}) }] : [];
  });
  const ended: VivaEnd = ENDS.includes(body?.ended as VivaEnd) ? (body!.ended as VivaEnd) : "left";
  if (process.env.NODE_ENV !== "production") console.log(`[viva] finish ${v.id}: ${turns.length} turns, ${events.length} warnings, ended ${ended} (sent ${String(body?.ended)})`);
  const closed = { ...a, turns, events, ended, endedAt: new Date().toISOString(), status: "marking" as const };
  await saveAttempt(closed);
  void trackWork("mark viva", withSpendScope({ tag: `viva-${v.id}`, kind: "questions", userId: v.teacherId }, async () => {
    try {
      const marking = await markAttempt(v, closed);
      await saveAttempt({ ...closed, status: "marked", marking });
    } catch (e) {
      await saveAttempt({ ...closed, status: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  }));
  return NextResponse.json({ ok: true });
}
