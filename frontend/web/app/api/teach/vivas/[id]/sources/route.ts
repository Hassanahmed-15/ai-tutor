import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { caller } from "@/lib/teach/server";
import { getAttachment } from "@/lib/planner/server";
import { saveSourceText, saveViva, vivaOf } from "@/lib/teach/viva";
import { VIVA_ID } from "@/lib/teach/vivaRules";

/**
 * POST /api/teach/vivas/[id]/sources {attachmentId | text, name?, purpose: "material" | "questions"} — something the
 * questions are made from: a file read by /api/planner/attach (PDF, slides, phone photos — teacher limits), or typed
 * text. "questions": the teacher's own questions, kept word for word. DELETE ?source=<id> — taken away.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return NextResponse.json({ error: "That viva was not found." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { attachmentId?: unknown; text?: unknown; name?: unknown; purpose?: unknown } | null;
  const purpose: "questions" | "material" = body?.purpose === "questions" ? "questions" : "material";
  let text = typeof body?.text === "string" ? body.text.trim() : "";
  let name = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : purpose === "questions" ? "My questions" : "Notes";
  if (typeof body?.attachmentId === "string") {
    const att = await getAttachment(body.attachmentId, me.id);
    if (!att) return NextResponse.json({ error: "That file is no longer here. Add it again." }, { status: 404 });
    text = (att.parse.fullDocumentText || att.parse.ocrTranscript || att.attachment.excerpt || "").trim();
    name = att.attachment.name || name;
  }
  if (!text) return NextResponse.json({ error: "Nothing could be read from that." }, { status: 400 });
  const sourceId = randomBytes(5).toString("hex");
  await saveSourceText(viva.id, sourceId, text.slice(0, 200_000));
  const next = await saveViva({ ...viva, sources: [...viva.sources, { id: sourceId, name, purpose, chars: text.length }].slice(-12) });
  return NextResponse.json({ viva: next });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return NextResponse.json({ error: "That viva was not found." }, { status: 404 });
  const source = new URL(req.url).searchParams.get("source");
  return NextResponse.json({ viva: await saveViva({ ...viva, sources: viva.sources.filter((s) => s.id !== source) }) });
}
