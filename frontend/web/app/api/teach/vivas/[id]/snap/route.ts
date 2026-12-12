import { NextResponse } from "next/server";
import { getFile } from "@/lib/capture/store";
import { caller } from "@/lib/teach/server";
import { snapFile, vivaOf } from "@/lib/teach/viva";
import { VIVA_ID } from "@/lib/teach/vivaRules";

/** GET /api/teach/vivas/[id]/snap?student=<id>&n=<k> — the still kept at a student's warning k (the teacher's own viva only). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  const u = new URL(req.url);
  const student = u.searchParams.get("student") ?? "";
  const n = Number(u.searchParams.get("n"));
  if (!viva || !/^[A-Za-z0-9_-]{1,80}$/.test(student) || !Number.isInteger(n) || n < 1 || n > 10) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const bytes = await getFile(snapFile(id, student, n));
  if (!bytes) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } });
}
