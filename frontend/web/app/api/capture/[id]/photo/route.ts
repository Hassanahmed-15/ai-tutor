import { after, NextResponse } from "next/server";
import { phoneSession, readSlot, writeSlot } from "@/lib/capture/session";
import { cleanCorners } from "@/lib/capture/photo";
import { preparePhoto } from "@/lib/capture/prepare";
import { MAX_PHOTO_BYTES, imageKind, validSlot } from "@/lib/capture/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * ONE PHOTO FROM THE PHONE, the moment it is taken (`?n=` is its slot, 1..6; a retake re-uses the slot). Checked
 * (a real JPEG/PNG, under 8 MB), its slot recorded with a new version, and ANSWERED AT ONCE. Straightening
 * (lib/capture/photo.ts), the quality verdict, storing its copies and reading it all happen after the answer
 * (next/server `after`); the phone learns "blurry" / "too dark" / "ready" from its status poll.
 *
 * It used to answer only after straightening and three uploads: 11–50 s of "Sending to your computer…" from this PC
 * (2026-11-25), long enough that the phone sent photo 1 again and two uploads both became version 1.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await phoneSession(id, request.headers.get("x-capture-token"));
  if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.status });
  const { session } = found;
  const n = Number(new URL(request.url).searchParams.get("n"));
  if (!validSlot(n)) return NextResponse.json({ error: "Up to 6 photos." }, { status: 400 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("photo");
  if (!file || typeof file === "string") return NextResponse.json({ error: "No photo was sent." }, { status: 400 });
  if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "That photo is too large." }, { status: 413 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = imageKind(bytes);
  if (!kind) return NextResponse.json({ error: "That is not a photo (JPEG or PNG)." }, { status: 415 });
  // The phone's crop editor sends the same photo again with the corners the student set (2026-12-03).
  const corners = cleanCorners(form?.get("corners"));

  // The slot first, so a second photo for it (a quick retake) gets the next version, never the same one.
  const previous = await readSlot(id, n);
  const version = (previous?.version ?? 0) + 1;
  await writeSlot(id, { n, version, state: "reading", problem: null, error: null, startedAt: Date.now(), width: 0, height: 0 });
  after(() => preparePhoto(session, n, version, bytes, kind, corners));
  return NextResponse.json({ n, version, state: "reading", problem: null });
}
