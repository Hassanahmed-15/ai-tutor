import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { teacherProfile } from "@/lib/teach/store";
import { listVivas, newViva, saveViva } from "@/lib/teach/viva";

/** GET /api/teach/vivas — the teacher's vivas. POST {title?} — a new, empty viva (lib/teach/viva.ts). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  return NextResponse.json({ vivas: await listVivas(me.id) });
}

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
  const viva = await saveViva(newViva(me.id, profile.displayName || me.displayName || me.name, typeof body?.title === "string" ? body.title : ""));
  return NextResponse.json({ viva });
}
