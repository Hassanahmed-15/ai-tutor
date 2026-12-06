import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db/cosmos";
import { chatForLecture, listChats } from "@/lib/chats/store";
import { isChatId } from "@/lib/chats/types";

/**
 * GET /api/chats — the student's saved chats, newest first (lib/chats). `?lectureId=` returns that lecture's chat
 * instead ({ chat } or { chat: null }), so a Library replay carries on in the chat it was planned in.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (!databaseConfigured()) return NextResponse.json({ chats: [] });
  const lectureId = new URL(req.url).searchParams.get("lectureId");
  try {
    if (lectureId !== null) {
      if (!isChatId(lectureId)) return NextResponse.json({ chat: null });
      return NextResponse.json({ chat: await chatForLecture(caller.userId, lectureId) });
    }
    return NextResponse.json({ chats: await listChats(caller.userId) });
  } catch (e) {
    console.warn("[chats] list failed:", e);
    return NextResponse.json({ error: "Your chats could not be loaded." }, { status: 502 });
  }
}
