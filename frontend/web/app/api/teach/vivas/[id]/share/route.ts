import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { originOf } from "@/lib/teach/classServer";
import { ensureCode, vivaOf } from "@/lib/teach/viva";
import { VIVA_ID } from "@/lib/teach/vivaRules";

/** POST /api/teach/vivas/[id]/share — the viva's link and code (made once; the same ever after). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return NextResponse.json({ error: "That viva was not found." }, { status: 404 });
  if (!viva.questions.length) return NextResponse.json({ error: "Add some questions first." }, { status: 400 });
  const shared = await ensureCode(viva);
  return NextResponse.json({ viva: shared, code: shared.code, url: `${originOf(req)}/v/${shared.code}` });
}
