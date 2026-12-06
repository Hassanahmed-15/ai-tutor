import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db/cosmos";
import { deleteChat, getChat, saveChat } from "@/lib/chats/store";
import { cleanPatch, isChatId } from "@/lib/chats/types";

/**
 * One saved chat (lib/chats): GET reads it, PATCH appends items / sets its lecture and digest (with `create`
 * {title, topic} it is made on first write), DELETE removes it. Always the caller's own (partition = their id).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function who(ctx: Ctx) {
  const caller = await lessonCaller();
  const { id } = await ctx.params;
  return { caller, id };
}

export async function GET(_req: Request, ctx: Ctx) {
  const { caller, id } = await who(ctx);
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (!isChatId(id) || !databaseConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const chat = await getChat(caller.userId, id);
    return chat ? NextResponse.json({ chat }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (e) {
    console.warn("[chats] read failed:", e);
    return NextResponse.json({ error: "That chat could not be loaded." }, { status: 502 });
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { caller, id } = await who(ctx);
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (!isChatId(id)) return NextResponse.json({ error: "Bad chat id" }, { status: 400 });
  if (!databaseConfigured()) return NextResponse.json({ ok: false, saved: false });
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw) return NextResponse.json({ error: "The request body must be JSON." }, { status: 400 });
  const patch = cleanPatch(raw);
  const c = raw.create && typeof raw.create === "object" ? (raw.create as Record<string, unknown>) : null;
  const create = c ? { title: String(c.title ?? "").trim().slice(0, 160), topic: String(c.topic ?? "").trim().slice(0, 200) } : undefined;
  try {
    const doc = await saveChat(caller.userId, id, patch, create);
    return NextResponse.json({ ok: true, count: doc.items.length, updatedAt: doc.updatedAt });
  } catch (e) {
    if ((e as { code?: number }).code === 404) return NextResponse.json({ error: "Not found" }, { status: 404 });
    console.warn("[chats] save failed:", e);
    return NextResponse.json({ error: "The chat could not be saved." }, { status: 502 });
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { caller, id } = await who(ctx);
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (!isChatId(id) || !databaseConfigured()) return NextResponse.json({ ok: false }, { status: 404 });
  try {
    return NextResponse.json({ ok: await deleteChat(caller.userId, id) });
  } catch (e) {
    console.warn("[chats] delete failed:", e);
    return NextResponse.json({ error: "That chat could not be deleted." }, { status: 502 });
  }
}
