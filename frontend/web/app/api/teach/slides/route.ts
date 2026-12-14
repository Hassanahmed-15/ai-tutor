import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { caller } from "@/lib/teach/server";
import { saveLesson, teacherProfile } from "@/lib/teach/store";
import { keepSlideImage, makeSlides, saveSlidesDoc, slideImageName, type SlidesDoc } from "@/lib/teach/slides";
import { loadCanvasImage } from "@/lib/canvas/store";
import { lessonVoiceKey } from "@/lib/teach/types";
import type { SlideLine } from "@/lib/teach/slidesRules";
import { withSpendScope } from "@/lib/spend/scope";
import { trackWork } from "@/lib/server/inflight";

/**
 * POST /api/teach/slides {title, fidelity, pages: [{image, text, lines, aspect}]} — "Your slides, narrated": the teacher's
 * PDF pages (rendered in their browser by pdf.js, or their photos) become a lesson that shows each slide exactly as
 * made and explains it in the teacher's chosen voice (lib/teach/slides.ts). Answered at once (202) with the lesson's
 * id; its boards appear in the Lesson Studio as each slide's words are written (~10 s a slide, four at a time).
 * Cost: one luna vision call per slide (~$0.003) plus its narration.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_SLIDES = 60;

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { id?: unknown; title?: unknown; fidelity?: unknown; mood?: unknown; pages?: unknown } | null;
  // SENT AHEAD (POST /api/teach/slides/pages): the pictures are already kept under this deck's id, a few at a time — a
  // big deck in one request broke on the way (owner 2026-12-12). Each page here then carries only its words and places.
  const sentAhead = typeof body?.id === "string" && /^sl-[0-9a-f]{24}$/.test(body.id) ? body.id : null;
  const raw = Array.isArray(body?.pages) ? body!.pages.slice(0, MAX_SLIDES) : [];
  const kept = sentAhead
    ? await Promise.all(raw.map(async (_, i) => { const b = await loadCanvasImage(me.id, slideImageName(sentAhead, i + 1)); return b ? `data:image/jpeg;base64,${b.toString("base64")}` : null; }))
    : [];
  if (sentAhead && kept.some((k) => !k)) return NextResponse.json({ error: `${kept.filter((k) => !k).length} of your slides did not arrive. Please try again.` }, { status: 400 });
  const pages = raw.flatMap((p, i) => {
    if (!p || typeof p !== "object") return [];
    const x = (sentAhead ? { ...(p as Record<string, unknown>), image: kept[i] } : p) as Record<string, unknown>;
    if (typeof x.image !== "string" || !x.image.startsWith("data:image/jpeg;base64,") || x.image.length > 4_000_000) return [];
    const lines = (Array.isArray(x.lines) ? x.lines : []).slice(0, 120).flatMap((l): SlideLine[] => {
      if (!l || typeof l !== "object") return [];
      const y = l as Record<string, unknown>;
      const n = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));
      return typeof y.t === "string" && y.t.trim() ? [{ t: y.t.trim().slice(0, 300), x: n(y.x), y: n(y.y), w: n(y.w), h: n(y.h) }] : [];
    });
    const aspect = Number(x.aspect);
    return [{ n: i + 1, image: x.image, text: typeof x.text === "string" ? x.text.slice(0, 4000) : lines.map((l) => l.t).join(" "), lines, aspect: Number.isFinite(aspect) && aspect > 0.2 && aspect < 5 ? aspect : 16 / 9 }];
  });
  if (!pages.length) return NextResponse.json({ error: "Add your slides (a PDF, or photos of them)." }, { status: 400 });
  const title = (typeof body?.title === "string" && body.title.trim().slice(0, 160)) || pages[0].lines[0]?.t?.slice(0, 120) || "My slides";
  const fidelity: SlidesDoc["fidelity"] = body?.fidelity === "reference" ? "reference" : "strict";
  const id = sentAhead ?? `sl-${randomBytes(12).toString("hex")}`;
  const now = new Date().toISOString();
  // The slides are kept as they are, in the teacher's picture store (served to students through their link).
  const names = sentAhead ? pages.map((p) => slideImageName(id, p.n)) : await Promise.all(pages.map((p) => keepSlideImage(me.id, id, p.n, p.image)));
  // The mood the teacher picked for this lesson (Narrate my slides), else the one in their voice settings.
  const voice = lessonVoiceKey(profile, typeof body?.mood === "string" ? body.mood : null) ?? undefined;
  const doc: SlidesDoc = {
    id, teacherId: me.id, title, fidelity, ...(voice ? { voice } : {}), status: "making",
    pages: pages.map((p, i) => ({ n: p.n, aspect: p.aspect, image: names[i], text: p.text, lines: p.lines })),
    beats: pages.map(() => null), narrations: pages.map(() => null), costUsd: 0, createdAt: now, updatedAt: now,
  };
  await saveSlidesDoc(doc);
  const lesson = await saveLesson({ id, teacherId: me.id, kind: "lesson", title, sessionId: id, ...(voice ? { voice } : {}), slides: { count: pages.length, fidelity }, hidden: [], edits: [], createdAt: now, updatedAt: now });
  void trackWork("explain slides", withSpendScope({ tag: `teach-${id}`, kind: "generation", userId: me.id }, async () => {
    const done = await makeSlides(doc, pages.map((p) => p.image)).catch((e) => { console.warn(`[teach-slides] ${id} failed:`, e); return null; });
    if (done) console.log(`[teach-slides] ${id}: ${done.beats.filter(Boolean).length}/${done.pages.length} slides narrated (${fidelity}), $${done.costUsd.toFixed(4)}`);
  }));
  return NextResponse.json({ lesson }, { status: 202 });
}
