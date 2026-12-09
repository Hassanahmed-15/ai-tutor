/**
 * "YOUR SLIDES, NARRATED" (Teacher mode, owner brief 2026-12-09: a PDF or slides should come out the way the teacher
 * made them — "exactly copy the slide template… the same images"). Each slide is shown EXACTLY as the teacher made it
 * (an image of the page, rendered in the browser by pdf.js), and Aria explains it in the teacher's voice from what is on
 * it, the pen circling the part being talked about. Each slide is one ordinary lesson-board (a picture board whose
 * picture is the page, put up as printed: IllustrationStage.fromDocument), so the player, the studio, the link and the
 * class report all work unchanged.
 *
 * Pure: the slide's words and boxes from a model made safe, and the board built from them. Tested in
 * lib/anim/teachSlides.test.ts.
 */
import type { Beat } from "../lessonContent";

/** A page's printed line: its text and its box on the page, 0–1 of the page's width and height. */
export type SlideLine = { t: string; x: number; y: number; w: number; h: number };
export type SlidePage = { n: number; image: string; text: string; lines: SlideLine[] };

/** What Aria says about one slide: its sentences, and for some of them the part of the slide each is about. */
export type SlideNarration = { title: string; sentences: string[]; regions: Array<{ s: number; name: string; box: { x: number; y: number; w: number; h: number } }> };

const clamp01 = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Lines handed to the model, numbered, with their boxes rounded (so it can point at exact places). */
export function linesForModel(lines: SlideLine[]): string {
  return lines.slice(0, 80).map((l, i) => `L${i + 1} [${[l.x, l.y, l.w, l.h].map((v) => v.toFixed(3)).join(",")}] ${l.t.slice(0, 160)}`).join("\n");
}

/**
 * The model's narration made safe: 2–8 plain sentences; each region tied to a sentence that exists, its box inside the
 * page and not a sliver (a region may also name printed lines, "lines": [3, 4], whose boxes are joined — exact).
 */
export function cleanNarration(raw: unknown, lines: SlideLine[], fallbackTitle: string): SlideNarration | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  // A model's note to itself ("[regions?]") is never said aloud; a sentence dropped here moves its regions with it
  // (`kept` maps the model's sentence number to ours).
  const said = (Array.isArray(r.sentences) ? r.sentences : typeof r.script === "string" ? r.script.split(/(?<=[.!?])\s+/) : [])
    .map((s) => str(s, 400).replace(/\s*\[[^\]]{0,40}\]\s*/g, " ").replace(/\s{2,}/g, " ").trim());
  const kept = new Map<number, number>();
  const sentences: string[] = [];
  said.forEach((s, i) => { if (s.length > 2 && sentences.length < 8) { kept.set(i, sentences.length); sentences.push(s); } });
  if (sentences.length < 1) return null;
  const regions: SlideNarration["regions"] = [];
  for (const g of Array.isArray(r.regions) ? r.regions : []) {
    if (!g || typeof g !== "object") continue;
    const x = g as Record<string, unknown>;
    const s = kept.get(Math.round(Number(x.s))) ?? -1;
    if (s < 0) continue;
    let box: { x: number; y: number; w: number; h: number } | null = null;
    const ids = Array.isArray(x.lines) ? x.lines.map((n) => Math.round(Number(n)) - 1).filter((i) => i >= 0 && i < lines.length) : [];
    if (ids.length) {
      const ls = ids.map((i) => lines[i]);
      const x0 = Math.min(...ls.map((l) => l.x)), y0 = Math.min(...ls.map((l) => l.y));
      const x1 = Math.max(...ls.map((l) => l.x + l.w)), y1 = Math.max(...ls.map((l) => l.y + l.h));
      box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else if (Array.isArray(x.box) && x.box.length === 4) {
      const [bx, by, bw, bh] = x.box.map(clamp01);
      box = { x: bx, y: by, w: Math.min(bw, 1 - bx), h: Math.min(bh, 1 - by) };
    }
    if (!box || box.w < 0.01 || box.h < 0.005) continue;
    // A little room round printed words, so the pen's circle does not cut through them.
    const pad = 0.008;
    box = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), w: Math.min(1 - Math.max(0, box.x - pad), box.w + pad * 2), h: Math.min(1 - Math.max(0, box.y - pad), box.h + pad * 2) };
    regions.push({ s, name: str(x.name, 60) || `part ${regions.length + 1}`, box });
    if (regions.length >= 8) break;
  }
  return { title: str(r.title, 100) || fallbackTitle, sentences, regions };
}

type Box = { x: number; y: number; w: number; h: number };
const inside = (b: Box, l: SlideLine) => { const cx = l.x + l.w / 2, cy = l.y + l.h / 2; return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h; };

/**
 * WHAT APPEARS ON WHICH SENTENCE (the slide comes alive; owner 2026-12-10). The parts Aria names come in on their
 * sentence; every other printed line comes in with the nearest named part before it in reading order (the title, above
 * them all, on the first sentence); with no named parts the lines are spread over the sentences in order. A slide with
 * no printed lines (a photo of a slide) is uncovered top to bottom, one band a sentence.
 */
export function revealOf(narration: SlideNarration, lines: SlideLine[]): Array<Box & { s: number }> {
  const n = Math.max(1, narration.sentences.length);
  const round = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(4));
  const box = (b: Box, s: number) => ({ x: round(b.x), y: round(b.y), w: round(Math.min(b.w, 1 - b.x)), h: round(Math.min(b.h, 1 - b.y)), s: Math.max(0, Math.min(n - 1, s)) });
  const named = narration.regions.map((r) => box(r.box, r.s));
  const loose = lines.filter((l) => !narration.regions.some((r) => inside(r.box, l)));
  if (!lines.length && !named.length) {
    return Array.from({ length: n }, (_, i) => box({ x: 0, y: i / n, w: 1, h: 1 / n }, i));
  }
  if (!named.length) {
    const sorted = [...loose].sort((a, b) => a.y - b.y || a.x - b.x);
    return sorted.map((l, k) => box(l, Math.floor((k * n) / sorted.length)));
  }
  const order = [...named.map((r) => ({ y: r.y, x: r.x, s: r.s, named: true as const, b: r })), ...loose.map((l) => ({ y: l.y, x: l.x, s: -1, named: false as const, b: l }))].sort((a, b) => a.y - b.y || a.x - b.x);
  let carry = 0;
  const out: Array<Box & { s: number }> = [];
  for (const o of order) {
    if (o.named) { carry = o.s; out.push(box(o.b, o.s)); }
    else out.push(box(o.b, carry));
  }
  return out;
}

/**
 * One slide as a lesson board: the page as the picture (shown as printed), the regions as its parts, the pen circling
 * each region as its sentence is said. No notes column: the slide is the board.
 */
export function slideBeat(opts: { lessonId: string; n: number; total: number; imageUrl: string; narration: SlideNarration; pageText: string; aspect: number; lines?: SlideLine[] }): Beat {
  const { n, narration } = opts;
  const parts = narration.regions.map((g, i) => ({
    id: `r${i + 1}`, name: g.name, s: g.s,
    x: Number((g.box.x + g.box.w / 2).toFixed(4)), y: Number((g.box.y + g.box.h / 2).toFixed(4)),
    labelBox: { x: Number(g.box.x.toFixed(4)), y: Number(g.box.y.toFixed(4)), w: Number(g.box.w.toFixed(4)), h: Number(g.box.h.toFixed(4)) },
  }));
  const cues = parts.map((p) => ({ s: p.s, at: 0.15, action: "circle" as const, target: p.id }));
  const spec = {
    v: 1 as const,
    heading: narration.title,
    notes: [],
    stage: { kind: "illustration" as const, subject: `Slide ${n} as the teacher made it: ${narration.title}`, parts, labels: [], src: opts.imageUrl, paper: "#ffffff", fromDocument: { page: n, caption: narration.title }, slide: { aspect: Number(opts.aspect.toFixed(4)), reveal: revealOf(narration, opts.lines ?? []) }, description: opts.pageText.slice(0, 600) },
    cues,
  };
  return {
    id: `slides-${opts.lessonId}-s${n}`,
    title: narration.title,
    script: narration.sentences.join(" "),
    stepLabel: `${n} · ${narration.title}`,
    slideKind: n === 1 ? "intro" : n === opts.total ? "recap" : "definition",
    teacherMove: `Explain slide ${n} as the teacher made it.`,
    points: narration.regions.map((g) => g.name).slice(0, 5),
    keyClaims: narration.sentences.slice(0, 3),
    draw: { caption: narration.title, ops: [{ kind: "canvasBoard", spec, at: 0, endAt: 1 }] },
  } as unknown as Beat;
}
