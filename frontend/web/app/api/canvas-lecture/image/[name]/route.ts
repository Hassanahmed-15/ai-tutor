import { NextResponse } from "next/server";
import { loadCanvasImage } from "@/lib/canvas/store";
import { canvasUser } from "../../access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A private lecture picture or immutable approved curriculum asset, still behind sign-in. */
export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const who = await canvasUser();
  if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
  const { name } = await params;
  const bytes = await loadCanvasImage(who.userId, name);
  if (!bytes) return NextResponse.json({ error: "No such picture." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    // A picture's ink layer (lib/canvas/pictureInk.ts) is a transparent PNG; every other picture is a JPEG.
    headers: { "Content-Type": bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" },
  });
}
