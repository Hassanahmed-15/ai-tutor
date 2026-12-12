import { NextResponse } from "next/server";
import { putFile } from "@/lib/capture/store";
import { caller } from "@/lib/teach/server";
import { getAttempt, snapFile, vivaByCode } from "@/lib/teach/viva";

/** POST /api/v/[code]/snap {n, image} — the still photo taken at warning n (owner: words + one snapshot per warning). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { code } = await params;
  const v = await vivaByCode(code.toUpperCase());
  const a = v ? await getAttempt(v.id, me.id) : null;
  if (!v || !a || a.status !== "in-progress") return NextResponse.json({ error: "No viva in progress." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { n?: unknown; image?: unknown } | null;
  const n = Number(body?.n);
  const m = typeof body?.image === "string" ? /^data:image\/jpeg;base64,(.+)$/.exec(body.image) : null;
  if (!Number.isInteger(n) || n < 1 || n > 10 || !m || m[1].length > 600_000) return NextResponse.json({ error: "Bad snapshot." }, { status: 400 });
  await putFile(snapFile(v.id, me.id, n), Buffer.from(m[1], "base64"), "image/jpeg");
  return NextResponse.json({ ok: true });
}
