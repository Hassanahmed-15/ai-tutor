import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { getAttachment } from "@/lib/planner/server";

/**
 * GET /api/planner/attach/[id] — the full parse of a chat-planner attachment (`{ sourceDocument, documentId,
 * ocrTranscript, fullDocumentText, title, pageCount }`), for the page to build from. Kept 3 hours, in blob storage
 * (lib/planner/server.ts): a 404 means it expired or the server restarted, and the student adds the file again.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: RouteContext<"/api/planner/attach/[id]">) {
  if (process.env.CHAT_PLANNER !== "on") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await ctx.params;
  const found = await getAttachment(id, caller.userId);
  if (!found) return NextResponse.json({ error: "That file is no longer here. Please add it again." }, { status: 404 });
  return NextResponse.json(found.parse);
}
