import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getLesson, getPhoto, getShare, getSubmission } from "@/lib/teach/store";
import { isSessionId } from "@/lib/teach/types";

/** A photo of a student's working, for their teacher only. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; studentId: string; n: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id, studentId, n } = await params;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  const share = lesson?.shareId ? await getShare(lesson.shareId) : null;
  const sub = share && share.teacherId === me.id ? await getSubmission(share.shareId, studentId) : null;
  const name = sub?.photos[Number(n) - 1];
  const bytes = name ? await getPhoto(name) : null;
  if (!bytes) return NextResponse.json({ error: "No such photo." }, { status: 404 });
  const type = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0x52 ? "image/webp" : "image/jpeg";
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600" } });
}
