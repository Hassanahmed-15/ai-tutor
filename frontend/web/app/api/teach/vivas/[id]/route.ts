import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { listAttempts, removeViva, saveViva, vivaOf } from "@/lib/teach/viva";
import { cleanQuestions, cleanSettings, VIVA_ID } from "@/lib/teach/vivaRules";

/**
 * GET /api/teach/vivas/[id] — the viva and every student's attempt. PATCH {title?, questions?, settings?} — the
 * teacher's own edits. DELETE — the viva is taken away and its link closed.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function own(params: Promise<{ id: string }>) {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return { error: NextResponse.json({ error: "That viva was not found." }, { status: 404 }) };
  return { me, viva };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const o = await own(params);
  if ("error" in o) return o.error;
  return NextResponse.json({ viva: o.viva, attempts: await listAttempts(o.viva.id) });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const o = await own(params);
  if ("error" in o) return o.error;
  const body = (await req.json().catch(() => null)) as { title?: unknown; questions?: unknown; settings?: unknown } | null;
  const viva = await saveViva({
    ...o.viva,
    ...(typeof body?.title === "string" && body.title.trim() ? { title: body.title.trim().slice(0, 120) } : {}),
    ...(body?.questions !== undefined ? { questions: cleanQuestions(body.questions, o.viva.questions) } : {}),
    ...(body?.settings !== undefined ? { settings: cleanSettings(body.settings, o.viva.settings) } : {}),
  });
  return NextResponse.json({ viva });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const o = await own(params);
  if ("error" in o) return o.error;
  await removeViva(o.viva);
  return NextResponse.json({ ok: true });
}
