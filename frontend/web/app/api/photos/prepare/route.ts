import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { cleanCorners, straightenPhoto } from "@/lib/capture/photo";
import { MAX_PHOTO_BYTES, holdsPhoto, imageKind, photoProblem } from "@/lib/capture/rules";
import { withSpendScope } from "@/lib/spend/scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A PHOTO CHOSEN ON THE COMPUTER, CHECKED BEFORE IT IS USED (2026-12-03): the very straightener the phone capture
 * uses (lib/capture/photo.ts: the page found by the AI and snapped to the paper's edge, or the student's crop;
 * flattened, sharpened to its measured blur, cleaned like a scanner) and its verdict. One small AI look (~$0.001)
 * when the student has not cropped it; their own crop is OpenCV only. The browser shows the result big, lets the student crop it
 * themselves (`corners`, 8 fractions of the photo) and sends the cleaned page on to /api/planner/attach.
 *
 * Multipart: `photo` (JPEG/PNG, <= 8 MB), optional `corners` ("x1,y1,...,x4,y4").
 * Answer: { image: data URL of the cleaned page (<= 2400 px JPEG), corners, cropGiven, focus, blurPx, problem,
 *           held, width, height }.
 */
export async function POST(request: Request) {
  const auth = await lessonCaller();
  if (!auth) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("photo");
  if (!file || typeof file === "string") return NextResponse.json({ error: "No photo was sent." }, { status: 400 });
  if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "That photo is too large." }, { status: 413 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = imageKind(bytes);
  if (!kind) return NextResponse.json({ error: "That is not a photo (JPEG or PNG)." }, { status: 415 });
  const corners = cleanCorners(form?.get("corners"));
  try {
    const spendTag = request.headers.get("x-aria-spend")?.slice(0, 80) || null;
    const straight = await withSpendScope({ tag: spendTag, kind: "document", userId: auth.userId }, () => straightenPhoto(bytes, kind, { corners }));
    const cropGiven = Boolean(corners);
    const problem = photoProblem({ ...straight, cropGiven });
    return NextResponse.json({
      image: `data:image/jpeg;base64,${straight.page.toString("base64")}`,
      corners: straight.corners,
      cropGiven,
      focus: straight.focus,
      blurPx: straight.blurPx,
      problem,
      held: holdsPhoto(problem),
      method: straight.method,
      clarity: straight.clarity,
      width: straight.width,
      height: straight.height,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.warn(`[photos/prepare] could not straighten: ${(error as Error).message.slice(0, 160)}`);
    return NextResponse.json({ error: "That photo could not be opened. Please choose it again." }, { status: 422 });
  }
}
