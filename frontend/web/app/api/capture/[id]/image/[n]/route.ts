import { NextResponse } from "next/server";
import { names, readSlot } from "@/lib/capture/session";
import { getFile } from "@/lib/capture/store";
import { validSlot } from "@/lib/capture/rules";
import { phoneOrOwner } from "@/lib/capture/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A PAGE, CROPPED AND CLEANED (2026-12-03), for the phone and for the computer: the copy lessons show (the vision copy,
 * <=1600 px), so what the student checks is what Aria will show. `?v=` names the version (a retake or a new crop is a
 * new version). `?original=1` is the photo as taken instead, which the crop editor starts from.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n: raw } = await params;
  const found = await phoneOrOwner(request, id);
  if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.status });
  const n = Number(raw);
  const slot = validSlot(n) ? await readSlot(id, n) : null;
  const url = new URL(request.url);
  const v = Number(url.searchParams.get("v")) || slot?.version || 0;
  const original = url.searchParams.get("original") === "1";
  const body = slot && v ? await getFile(original ? names.original(id, n, v) : names.vision(id, n, v)) : null;
  if (!body) return NextResponse.json({ error: "Not ready yet." }, { status: 404 });
  const png = body.length > 8 && body[0] === 0x89 && body[1] === 0x50;
  return new NextResponse(new Uint8Array(body), { headers: { "Content-Type": png ? "image/png" : "image/jpeg", "Cache-Control": "private, max-age=3600" } });
}
