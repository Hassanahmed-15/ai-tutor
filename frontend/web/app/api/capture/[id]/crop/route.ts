import { after, NextResponse } from "next/server";
import { names, readSlot, writeSlot } from "@/lib/capture/session";
import { getFile } from "@/lib/capture/store";
import { cleanCorners } from "@/lib/capture/photo";
import { preparePhoto } from "@/lib/capture/prepare";
import { MAX_PHOTO_BYTES, imageKind, validSlot } from "@/lib/capture/rules";
import { phoneOrOwner } from "@/lib/capture/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * A PAGE CROPPED BY HAND ON THE COMPUTER (2026-12-03, owner: the photos from the phone shown big on the computer, and
 * croppable there too). Multipart: `n` (the page's slot), `corners` (8 fractions TL TR BR BL of the photo) and, when
 * the student turned it, `photo` (the turned photo as taken). Without `photo` the stored original of the page's current
 * version is cropped. Answered at once with the new version; cropping, cleaning and reading run after the answer, as
 * for a photo from the phone (lib/capture/prepare.ts), and both screens see it through their status polls.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await phoneOrOwner(request, id);
  if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.status });
  const { session } = found;
  const form = await request.formData().catch(() => null);
  const n = Number(form?.get("n"));
  if (!validSlot(n)) return NextResponse.json({ error: "No such page." }, { status: 400 });
  const corners = cleanCorners(form?.get("corners"));
  if (!corners) return NextResponse.json({ error: "No crop was sent." }, { status: 400 });
  const previous = await readSlot(id, n);
  if (!previous || previous.state === "deleted") return NextResponse.json({ error: "That page is no longer here." }, { status: 404 });
  const file = form?.get("photo");
  let bytes: Buffer | null = null;
  if (file && typeof file !== "string") {
    if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "That photo is too large." }, { status: 413 });
    bytes = Buffer.from(await file.arrayBuffer());
  } else {
    bytes = await getFile(names.original(id, n, previous.version));
  }
  const kind = bytes ? imageKind(bytes) : null;
  if (!bytes || !kind) return NextResponse.json({ error: "The photo as taken is not here any more. Please take it again." }, { status: 409 });
  const version = previous.version + 1;
  await writeSlot(id, { n, version, state: "reading", problem: null, error: null, startedAt: Date.now(), width: 0, height: 0 });
  after(() => preparePhoto(session, n, version, bytes!, kind, corners));
  return NextResponse.json({ n, version, state: "reading" });
}
