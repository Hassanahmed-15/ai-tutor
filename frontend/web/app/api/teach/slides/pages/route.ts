import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { caller } from "@/lib/teach/server";
import { teacherProfile } from "@/lib/teach/store";
import { keepSlideImage } from "@/lib/teach/slides";

/**
 * POST /api/teach/slides/pages {id?, pages: [{n, image}]} — a few of the teacher's slide pictures, sent ahead of the
 * lesson (owner 2026-12-12: a 58-slide deck "could not be sent" — one ~20 MB request broke on the way to the server).
 * The dialog sends the deck a few slides at a time; the first call is given the deck's id, the rest pass it back, and
 * POST /api/teach/slides then makes the lesson from the pictures already kept. Free: storage only, no model call.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DECK_ID = /^sl-[0-9a-f]{24}$/;
const MAX_SLIDES = 60;

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (!(await teacherProfile(me.id))) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { id?: unknown; pages?: unknown } | null;
  if (body?.id !== undefined && (typeof body.id !== "string" || !DECK_ID.test(body.id))) return NextResponse.json({ error: "That upload is not known." }, { status: 400 });
  const id = typeof body?.id === "string" ? body.id : `sl-${randomBytes(12).toString("hex")}`;
  const pages = (Array.isArray(body?.pages) ? body!.pages : []).flatMap((p) => {
    const x = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const n = Number(x.n);
    return Number.isInteger(n) && n >= 1 && n <= MAX_SLIDES && typeof x.image === "string" && x.image.startsWith("data:image/jpeg;base64,") && x.image.length <= 4_000_000 ? [{ n, image: x.image }] : [];
  });
  if (!pages.length || pages.length > 12) return NextResponse.json({ error: "Send between 1 and 12 slides at a time." }, { status: 400 });
  // Kept in the teacher's own picture store, under this deck's names — the same place POST /api/teach/slides keeps them.
  await Promise.all(pages.map((p) => keepSlideImage(me.id, id, p.n, p.image)));
  return NextResponse.json({ id, kept: pages.map((p) => p.n) });
}
