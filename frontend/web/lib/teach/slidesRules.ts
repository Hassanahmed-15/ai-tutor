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
export type SlideLine = { t: string; x: number; y: number; w: number; h: number; /** The deck's running header/footer (runningLines): never taught or marked. */ f?: 1 };
export type SlidePage = { n: number; image: string; text: string; lines: SlideLine[] };

/** What Aria says about one slide: its sentences, and for some of them the part of the slide each is about. */
export type SlideNarration = { title: string; sentences: string[]; regions: Array<{ s: number; name: string; box: { x: number; y: number; w: number; h: number } }> };

const clamp01 = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Lines handed to the model, numbered, with their boxes rounded (so it can point at exact places). */
export function linesForModel(lines: SlideLine[]): string {
  return lines.slice(0, 80).map((l, i) => `L${i + 1} [${[l.x, l.y, l.w, l.h].map((v) => v.toFixed(3)).join(",")}] ${isFurniture(l) ? "(page furniture: never mention or point at) " : ""}${l.t.slice(0, 160)}`).join("\n");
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
    // A part that is only the page's furniture (the footer with the course name and slide number) is never pointed at.
    if (ids.length && ids.every((i) => isFurniture(lines[i]))) continue;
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
 * A named part made EXACT (owner 2026-12-10: "it should mark exactly what it is teaching"): the slide's own printed
 * lines inside the box the model gave. When they fill most of it, the part is those lines (their joined box, to the
 * pixel the PDF printed them at) and they are what is highlighted; a box that is mostly picture stays as it was.
 */
export function exactRegion(b: Box, lines: SlideLine[]): { box: Box; lines: Box[] } {
  const ls = lines.filter((l) => inside(b, l));
  if (!ls.length) return { box: b, lines: [] };
  const x = Math.min(...ls.map((l) => l.x)), y = Math.min(...ls.map((l) => l.y));
  const u = { x, y, w: Math.max(...ls.map((l) => l.x + l.w)) - x, h: Math.max(...ls.map((l) => l.y + l.h)) - y };
  if (u.w * u.h < 0.45 * b.w * b.h) return { box: b, lines: [] };
  return { box: u, lines: ls.map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h })) };
}

/**
 * A PAGE'S FURNITURE (owner 2026-12-12: the publisher's lines lit up while Aria was on the title): a book's running
 * header and footer — publisher, ISBN, ©, web addresses, "More information", a lone page number. Never revealed or
 * marked: faint with the rest of the slide until the whole slide shows.
 */
export function isFurniture(l: SlideLine): boolean {
  if (l.f) return true;
  const t = l.t.trim();
  // A slide or page number: "3 / 23", "3 of 23", "Slide 3", "Page 3" anywhere; a lone number only at the page's edge
  // (in the middle it is content — a table's index, a step number).
  if (/^(?:(?:slide|page|p\.)\s*)?\d{1,4}\s*(?:\/|of)\s*\d{1,4}$|^(?:slide|page)\s+\d{1,4}$/i.test(t)) return true;
  if (/^\d{1,4}$/.test(t) && atEdge(l)) return true;
  if (/(©|\bcopyright\b|\ball rights reserved\b|\bisbn\b|\b97[89][-‐ ]?\d[-‐\d ]{8,}|\bwww\.|https?:\/\/|\bmore information\b|\buniversity press\b|\bin this web service\b|^excerpt$)/i.test(t)) return true;
  return false;
}

/** In the page's top or bottom band, where running headers, footers and page numbers sit. */
const atEdge = (l: SlideLine) => { const c = l.y + l.h / 2; return c < 0.1 || c > 0.9; };

/**
 * THE DECK'S RUNNING HEADER AND FOOTER (owner 2026-12-14, a lecture deck's footer "Data Structures and Algorithms ·
 * Hashing · 3 / 23" was marked and pointed at as if it were taught): a line in the bottom band — or a small line in the
 * top band (not a slide's title) — printed on many slides of the deck (its numbers aside) is the deck's furniture.
 * Returns every page's lines with those marked `f`. Pure: the same deck, the same marks.
 */
export function runningLines(pages: Array<{ lines: SlideLine[] }>): SlideLine[][] {
  const band = (l: SlideLine) => { const c = l.y + l.h / 2; return c > 0.88 ? "foot" : c < 0.12 && l.h < 0.045 ? "head" : null; };
  const keyOf = (l: SlideLine) => { const b = band(l); const t = l.t.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim(); return b && t ? `${b}|${t}` : null; };
  const seen = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.lines.map(keyOf).filter(Boolean) as string[])) seen.set(k, (seen.get(k) ?? 0) + 1);
  const need = Math.max(3, Math.ceil(pages.length * 0.4));
  return pages.map((p) => p.lines.map((l) => { const k = keyOf(l); return k && (seen.get(k) ?? 0) >= need ? { ...l, f: 1 as const } : l; }));
}

/** A box that holds printed lines, every one of them the page's furniture (a part that is only the footer). */
export function onlyFurniture(b: { x: number; y: number; w: number; h: number }, lines: SlideLine[]): boolean {
  const ls = lines.filter((l) => inside(b, l));
  return ls.length > 0 && ls.every(isFurniture);
}

const STOP = new Set("the and for are but not you your with this that these those from into onto then than they them their there here what when where which while who whom whose why how have has had was were will would can could should may might must our ours its it's also just very more most some such only each both all any about over under after before again because so as at by in of on or to up is be been being do does did a an we us let lets one two three".split(" "));
const stem = (w: string) => w.replace(/(ings?|ed|es|s)$/u, "").slice(0, 12) || w;
/** The words that carry meaning (for matching a sentence to the printed lines it talks about). */
export function meaningWords(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/[\s-]+/).filter((w) => w.length >= 3 && !STOP.has(w)).map(stem).filter((w) => w.length >= 3));
}
const shared = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };

/**
 * WHAT APPEARS ON WHICH SENTENCE (the slide comes alive; owner 2026-12-10). The parts Aria names come in on their
 * sentence; every other printed line comes in with the nearest named part before it in reading order (the title, above
 * them all, on the first sentence); with no named parts the lines are spread over the sentences in order. A slide with
 * no printed lines (a photo of a slide) is uncovered top to bottom, one band a sentence.
 *
 * IN STEP WITH WHAT IS SAID (owner 2026-12-12: "what she says is lower or higher on the page, and that part is not
 * highlighted"). The model's sentence numbers were often one off (its opening link sentence) and the lines it did not
 * name all piled onto one sentence. So a named part goes to the sentence that uses its printed words when that is clearly
 * a different one; a sentence left with nothing gets back the part whose words it uses (marked again); lines no
 * sentence names come in quietly (no pen line, the view does not move to them); a page's furniture is never revealed
 * (faint with the rest of the slide until it is finished).
 */
export function revealOf(narration: SlideNarration, lines: SlideLine[], /** Lines already on the slide before (a build-up): shown from the start, not revealed again. */ carried: SlideLine[] = []): Array<Box & { s: number; lines?: Box[]; quiet?: true }> {
  const n = Math.max(1, narration.sentences.length);
  const round = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(4));
  const box = (b: Box, s: number) => ({ x: round(b.x), y: round(b.y), w: round(Math.min(b.w, 1 - b.x)), h: round(Math.min(b.h, 1 - b.y)), s: Math.max(0, Math.min(n - 1, s)) });
  const furniture = lines.filter(isFurniture);
  const body = lines.filter((l) => !isFurniture(l));
  narration = { ...narration, regions: narration.regions.filter((r) => !onlyFurniture(r.box, lines)) };
  const said = narration.sentences.map(meaningWords);
  // The sentence a set of printed words belongs to: the model's, unless another uses clearly more of them.
  const sentenceFor = (words: Set<string>, given: number) => {
    if (words.size < 2) return given;
    const scores = said.map((w) => shared(words, w));
    const best = scores.indexOf(Math.max(...scores));
    return scores[best] >= 2 && scores[best] >= (scores[given] ?? 0) + 2 ? best : given;
  };
  const named = narration.regions.map((r) => {
    // Shown: the whole part as named (a card with its background, not just its words); marked: its exact lines.
    const ex = exactRegion(r.box, body);
    const x = Math.min(r.box.x, ex.box.x), y = Math.min(r.box.y, ex.box.y);
    const whole = { x, y, w: Math.max(r.box.x + r.box.w, ex.box.x + ex.box.w) - x, h: Math.max(r.box.y + r.box.h, ex.box.y + ex.box.h) - y };
    const words = meaningWords(body.filter((l) => inside(r.box, l)).map((l) => l.t).join(" "));
    return { given: r.s, part: { ...box(whole, sentenceFor(words, r.s)), ...(ex.lines.length ? { lines: ex.lines.map((l) => { const k = box(l, 0); return { x: k.x, y: k.y, w: k.w, h: k.h }; }) } : {}) } as Box & { s: number; lines?: Box[]; quiet?: true }, words };
  }).filter((r) => r.part.w > 0 && r.part.h > 0);
  const loose = body.filter((l) => !narration.regions.some((r) => inside(r.box, l)));
  // The page's furniture is not revealed at all (owner 2026-12-14: shown crisp from the start, the footer and "n / N" sat
  // in bright boxes on the dimmed slide and looked lit up): it stays faint with the rest of the slide until the whole
  // slide shows after the last sentence.
  const still: Array<Box & { s: number }> = [];
  void furniture;
  if (!lines.length && !named.length) {
    return Array.from({ length: n }, (_, i) => box({ x: 0, y: i / n, w: 1, h: 1 / n }, i));
  }
  if (!named.length) {
    const sorted = [...loose].sort((a, b) => a.y - b.y || a.x - b.x);
    return [...still, ...sorted.map((l, k) => box(l, Math.floor((k * n) / sorted.length)))];
  }
  const order = [...named.map((r) => ({ y: r.part.y, x: r.part.x, s: r.part.s, named: true as const, b: r.part })), ...loose.map((l) => ({ y: l.y, x: l.x, s: -1, named: false as const, b: l }))].sort((a, b) => a.y - b.y || a.x - b.x);
  let carry = 0;
  const out: Array<Box & { s: number; lines?: Box[]; quiet?: true }> = [...still];
  for (const o of order) {
    if (o.named) { carry = o.s; out.push(o.b as Box & { s: number; lines?: Box[] }); }
    else if (carried.includes(o.b as SlideLine)) out.push({ ...box(o.b, 0), s: -1 });
    else {
      // A line a sentence plainly reads out is marked on that sentence; any other comes in quietly with its neighbours.
      const line = o.b as SlideLine;
      const words = meaningWords(line.t);
      const scores = said.map((w) => shared(words, w));
      const best = scores.indexOf(Math.max(...scores));
      out.push(words.size >= 3 && scores[best] >= 3 ? box(line, best) : { ...box(line, carry), quiet: true });
    }
  }
  // A sentence with nothing marked gets back the part whose printed words it uses (marked again as it is said).
  for (let s = 0; s < n; s++) {
    if (out.some((o) => o.s === s && !o.quiet)) continue;
    let pick: (typeof named)[number] | null = null, top = 1;
    for (const r of named) { const k = shared(r.words, said[s]); if (k > top) { top = k; pick = r; } }
    // No words to go by ("the diagram shows…"): the part the model gave this sentence, if it was moved to an EARLIER
    // sentence (looking back at it again) — never one taught later (that would mark it early, the bug being fixed).
    pick ??= named.find((r) => r.given === s && r.part.s < s) ?? null;
    if (pick) { out.push({ ...pick.part, s }); continue; }
    // The opening sentence with nothing of its own: the slide's title (the topmost printed line).
    // (A printed line above every named part — never a named part itself, which would be marked before its time.)
    if (s === 0) {
      const top = out.filter((o) => o.s >= 0 && o.quiet).sort((a, b) => a.y - b.y)[0];
      if (top && named.every((r) => r.part.y > top.y)) out.push({ x: top.x, y: top.y, w: top.w, h: top.h, s: 0 });
    }
  }
  return out;
}

/**
 * One slide as a lesson board: the page as the picture (shown as printed), the regions as its parts, the pen circling
 * each region as its sentence is said. No notes column: the slide is the board.
 */
export function slideBeat(opts: { lessonId: string; n: number; /** Its place in the deck now (slides can be added and moved); n by default. */ position?: number; /** Lines it keeps from the slide before (a build-up). */ carried?: SlideLine[]; /** A drawn build-up: the one area that changed from the slide before. */ changeBox?: { x: number; y: number; w: number; h: number } | null; /** …and the slide before's picture (shown under it until the step comes in). */ prevImageUrl?: string; total: number; imageUrl: string; narration: SlideNarration; pageText: string; aspect: number; lines?: SlideLine[] }): Beat {
  const { n, narration } = opts;
  const at = opts.position ?? n;
  // The tutor points at the exact printed lines too (exactRegion), not the model's rough box.
  const regions = narration.regions.filter((g) => !onlyFurniture(g.box, opts.lines ?? []));
  const parts = regions.map((g0, i) => {
    const g = { ...g0, box: exactRegion(g0.box, opts.lines ?? []).box };
    return {
      id: `r${i + 1}`, name: g.name, s: g.s,
      x: Number((g.box.x + g.box.w / 2).toFixed(4)), y: Number((g.box.y + g.box.h / 2).toFixed(4)),
      labelBox: { x: Number(g.box.x.toFixed(4)), y: Number(g.box.y.toFixed(4)), w: Number(g.box.w.toFixed(4)), h: Number(g.box.h.toFixed(4)) },
    };
  });
  // A drawn build-up: the rest of the slide is the last slide's (shown at once); the changed area comes in on the
  // sentence that explains it, and the tutor points at it.
  const cb = opts.changeBox ?? null;
  const overlaps = (b: Box) => cb !== null && b.x < cb.x + cb.w && b.x + b.w > cb.x && b.y < cb.y + cb.h && b.y + b.h > cb.y;
  const changeS = cb ? (narration.regions.filter((g) => overlaps(g.box)).map((g) => g.s).sort((a, b) => a - b)[0] ?? 0) : 0;
  if (cb && !parts.some((p) => overlaps(p.labelBox))) {
    parts.push({ id: `r${parts.length + 1}`, name: "the new step", s: changeS, x: Number((cb.x + cb.w / 2).toFixed(4)), y: Number((cb.y + cb.h / 2).toFixed(4)), labelBox: { x: cb.x, y: cb.y, w: cb.w, h: cb.h } });
  }
  const reveal = cb ? [...bandsAround(cb).map((b) => ({ ...b, s: -1 })), { ...cb, s: changeS }] : revealOf(narration, opts.lines ?? [], opts.carried ?? []);
  const cues = parts.map((p) => ({ s: p.s, at: 0.15, action: "circle" as const, target: p.id }));
  const spec = {
    v: 1 as const,
    heading: narration.title,
    notes: [],
    stage: { kind: "illustration" as const, subject: `Slide ${at} as the teacher made it: ${narration.title}`, parts, labels: [], src: opts.imageUrl, paper: "#ffffff", fromDocument: { page: at, caption: narration.title }, slide: { aspect: Number(opts.aspect.toFixed(4)), reveal, ...(cb && opts.prevImageUrl ? { prevSrc: opts.prevImageUrl } : {}) }, description: opts.pageText.slice(0, 600) },
    cues,
  };
  return {
    id: `slides-${opts.lessonId}-s${n}`,
    title: narration.title,
    script: narration.sentences.join(" "),
    stepLabel: `${at} · ${narration.title}`,
    slideKind: at === 1 ? "intro" : at === opts.total ? "recap" : "definition",
    teacherMove: `Explain slide ${at} as the teacher made it.`,
    points: regions.map((g) => g.name).slice(0, 5),
    keyClaims: narration.sentences.slice(0, 3),
    draw: { caption: narration.title, ops: [{ kind: "canvasBoard", spec, at: 0, endAt: 1 }] },
  } as unknown as Beat;
}

/* ── THE SLIDES CHAT (owner 2026-12-10: "the chat on the right should do everything: change the script, don't explain
 * this, add slides — in exactly the same template — with what the teacher said") ─────────────────────────────── */

/** One thing the chat does to the deck. Slide numbers are positions in the deck as the teacher sees it (1-based). */
export type SlideOp =
  | { op: "explain"; slides: number[]; instruction: string }
  | { op: "add"; after: number; title: string; points: string[]; picture?: string; explain?: string }
  | { op: "change"; slide: number; change: string }
  | { op: "remove"; slides: number[] }
  | { op: "restore"; slides: number[] }
  | { op: "move"; slide: number; to: number };

export type SlideChatPlan = { reply: string; ops: SlideOp[] };

/** The model's plan made safe: known ops only, slide numbers that exist, text bounded, at most 6 ops (3 new slides). */
export function cleanChatPlan(raw: unknown, slides: number): SlideChatPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const reply = str(r.reply, 600);
  const pos = (v: unknown, max = slides) => { const k = Math.round(Number(v)); return Number.isInteger(k) && k >= 1 && k <= max ? k : null; };
  const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : [v]).map((x) => pos(x)).filter((x): x is number => x !== null))];
  const ops: SlideOp[] = [];
  let added = 0;
  const empty: string[] = [];
  for (const o of Array.isArray(r.ops) ? r.ops : []) {
    if (!o || typeof o !== "object" || ops.length >= 10) continue;
    const x = o as Record<string, unknown>;
    if (x.op === "explain") {
      const s = list(x.slides ?? x.slide), instruction = str(x.instruction, 600);
      if (s.length && instruction) ops.push({ op: "explain", slides: s, instruction });
    } else if (x.op === "add" && added < 5) {
      const title = str(x.title, 100);
      const points = (Array.isArray(x.points) ? x.points : []).map((p) => str(p, 160)).filter(Boolean).slice(0, 6);
      const after = Math.round(Number(x.after));
      if (!title || !Number.isInteger(after) || after < 0 || after > slides) continue;
      // A title-only slide is never made (owner 2026-12-12: a "recap" slide with just a heading): ask instead.
      if (points.length < 1) { empty.push(title); continue; }
      const picture = str(x.picture, 200), explain = str(x.explain, 600);
      ops.push({ op: "add", after, title, points, ...(picture ? { picture } : {}), ...(explain ? { explain } : {}) });
      added += 1;
    } else if (x.op === "change") {
      const s = pos(x.slide), change = str(x.change, 400);
      if (s !== null && change) ops.push({ op: "change", slide: s, change });
    } else if (x.op === "remove" || x.op === "restore") {
      const s = list(x.slides ?? x.slide);
      if (s.length) ops.push({ op: x.op, slides: s });
    } else if (x.op === "move") {
      const s = pos(x.slide), to = pos(x.to);
      if (s !== null && to !== null && s !== to) ops.push({ op: "move", slide: s, to });
    }
  }
  if (!reply && !ops.length && !empty.length) return null;
  const ask = empty.length ? ` I haven't added ${empty.map((t) => `“${t}”`).join(", ")} yet — what should go on ${empty.length === 1 ? "it" : "them"}?` : "";
  return { reply: `${reply || (ops.length ? "Done." : "")}${ask}`.trim(), ops };
}

/** The deck as the chat model reads it: each slide's place, title, printed words and what Aria says on it now. */
export function deckForChat(pages: Array<{ text: string; lines: SlideLine[] }>, narrations: Array<SlideNarration | null>, hidden: number[]): string {
  return pages.map((p, i) => {
    const words = (p.lines.length ? p.lines.map((l) => l.t).join(" / ") : p.text).replace(/\s+/g, " ").slice(0, 320);
    const said = narrations[i]?.sentences.join(" ").slice(0, 360) ?? "(not explained yet)";
    return `Slide ${i + 1}${hidden.includes(i) ? " (taken out)" : ""}: "${narrations[i]?.title ?? ""}"\n  printed: ${words || "(a picture)"}\n  Aria says: ${said}`;
  }).join("\n");
}

/**
 * A slide inserted (at 0-based `at`), removed or moved, and what that does to the lesson's taken-out slides (their
 * 0-based places): the same slides stay out wherever they now are.
 */
export function hiddenAfterInsert(hidden: number[], at: number): number[] {
  return hidden.map((h) => (h >= at ? h + 1 : h));
}
export function hiddenAfterMove(hidden: number[], from: number, to: number): number[] {
  return hidden.map((h) => {
    if (h === from) return to;
    if (from < to && h > from && h <= to) return h - 1;
    if (from > to && h >= to && h < from) return h + 1;
    return h;
  });
}
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

/**
 * The slide a new one copies its look from: the nearest slide around where it goes that carries body text (three or
 * more printed lines), never the deck's first (title) slide while there are others — else the deck's wordiest slide.
 */
export function templateSlide(pages: Array<{ lines: SlideLine[] }>, after: number): number {
  if (!pages.length) return 0;
  // The first slide is the deck's title slide: its look is for a cover, not for a page of points.
  const usable = (i: number) => i >= 0 && i < pages.length && (i > 0 || pages.length === 1);
  const near = [after - 1, after, after - 2, after + 1, after + 2].filter(usable);
  const good = near.find((i) => pages[i].lines.length >= 3);
  if (good !== undefined) return good;
  let best = pages.length > 1 ? 1 : 0;
  pages.forEach((p, i) => { if (usable(i) && p.lines.length > pages[best].lines.length) best = i; });
  return best;
}

/** The middle of a generated picture cut to the deck's shape (the model draws 3:2; slides are usually 16:9). */
export function cropToAspect(w: number, h: number, aspect: number): { x: number; y: number; w: number; h: number } {
  if (!(aspect > 0)) return { x: 0, y: 0, w, h };
  if (w / h > aspect) { const cw = Math.round(h * aspect); return { x: Math.round((w - cw) / 2), y: 0, w: cw, h }; }
  const ch = Math.round(w / aspect);
  return { x: 0, y: Math.round((h - ch) / 2), w, h: ch };
}

/* ── THE WHOLE DECK (owner 2026-12-10: "slide 1 should know slide 40; one example built up over 15 slides was taught
 * as 15 new examples"). Each slide used to be explained knowing only its neighbours' printed text. Now the deck is
 * read first (a map: what it teaches, its sections, and the runs of slides that build ONE thing up step by step),
 * each slide's new lines are found against the slide before, and a slide that builds on the last is explained as the
 * next step of the same thing. ─────────────────────────────────────────────────────────────────────────────────── */

export type DeckMap = {
  summary: string;
  sections: Array<{ from: number; to: number; title: string }>;
  /** Slides that build ONE example, diagram or derivation up step by step (1-based, inclusive). */
  runs: Array<{ from: number; to: number; what: string }>;
};

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").replace(/[^\p{L}\p{N} ]/gu, "").trim();

/**
 * What a slide has that the slide before did not (its printed lines, compared as words), and whether it BUILDS ON the
 * slide before: most of that slide's lines are still on this one (a step-by-step build, an animation exported as
 * slides, the same table with one more row).
 */
export function slideDiff(prev: SlideLine[] | undefined, cur: SlideLine[]): { added: SlideLine[]; kept: SlideLine[]; buildsOn: boolean } {
  if (!prev?.length) return { added: cur, kept: [], buildsOn: false };
  const pool = new Map<string, number>();
  for (const l of prev) { const k = norm(l.t); if (k) pool.set(k, (pool.get(k) ?? 0) + 1); }
  const added: SlideLine[] = [], kept: SlideLine[] = [];
  for (const l of cur) {
    const k = norm(l.t);
    const left = pool.get(k) ?? 0;
    if (k && left > 0) { pool.set(k, left - 1); kept.push(l); } else added.push(l);
  }
  const prevWords = prev.filter((l) => norm(l.t)).length;
  return { added, kept, buildsOn: prevWords >= 2 && kept.length >= Math.max(2, Math.ceil(prevWords * 0.6)) };
}

/** The model's deck map made safe: slide numbers in range, runs of at least two slides, text bounded. */
export function cleanDeckMap(raw: unknown, slides: number): DeckMap | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const span = (x: Record<string, unknown>) => {
    const from = Math.round(Number(x.from)), to = Math.round(Number(x.to));
    return Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= slides && from <= to ? { from, to } : null;
  };
  const sections = (Array.isArray(r.sections) ? r.sections : []).flatMap((s) => {
    if (!s || typeof s !== "object") return [];
    const x = s as Record<string, unknown>, sp = span(x), title = str(x.title, 100);
    return sp && title ? [{ ...sp, title }] : [];
  }).slice(0, 30);
  const runs = (Array.isArray(r.runs) ? r.runs : []).flatMap((s) => {
    if (!s || typeof s !== "object") return [];
    const x = s as Record<string, unknown>, sp = span(x), what = str(x.what, 200);
    return sp && sp.to > sp.from && what ? [{ ...sp, what }] : [];
  }).slice(0, 30);
  const summary = str(r.summary, 500);
  if (!summary && !sections.length && !runs.length) return null;
  return { summary, sections, runs };
}

/** The runs of slides that build one thing up: the model's, joined with the chains the printed lines show. */
export function buildRuns(map: DeckMap | null, builds: boolean[]): Array<{ from: number; to: number; what: string }> {
  const out = [...(map?.runs ?? [])];
  let start = -1;
  for (let i = 0; i <= builds.length; i++) {
    if (i < builds.length && builds[i]) { if (start < 0) start = i - 1; continue; }
    if (start >= 0) {
      const from = start + 1, to = i; // 1-based: slide start+1 .. slide i
      if (!out.some((r) => r.from <= from && r.to >= to)) out.push({ from, to, what: "one thing built up step by step" });
      start = -1;
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/**
 * Where one slide sits in the whole lecture, for the words written for it: what the deck teaches, its sections, the
 * run it is a step of (and which step), and what is new on it compared with the slide before.
 */
export function slideContext(i: number, total: number, map: DeckMap | null, runs: Array<{ from: number; to: number; what: string }>, diff: { added: SlideLine[]; buildsOn: boolean }, changeBox?: { x: number; y: number; w: number; h: number } | null): string {
  const n = i + 1;
  const parts: string[] = [];
  if (map?.summary) parts.push(`The whole deck (${total} slides): ${map.summary}`);
  if (map?.sections.length) parts.push(`Its sections: ${map.sections.map((s) => `${s.from === s.to ? s.from : `${s.from}–${s.to}`} ${s.title}`).join("; ")}.`);
  const section = map?.sections.find((s) => s.from <= n && s.to >= n);
  if (section) parts.push(`This slide is in "${section.title}".`);
  const run = runs.find((r) => r.from <= n && r.to >= n);
  if (run) {
    const step = n - run.from + 1, steps = run.to - run.from + 1;
    parts.push(step === 1
      ? `Slides ${run.from}–${run.to} are ONE ${run.what}, built up over ${steps} slides; this is its first slide: introduce it here, once.`
      : `Slides ${run.from}–${run.to} are ONE ${run.what}, built up over ${steps} slides; this is step ${step} of ${steps}. It is the SAME one as on slide ${n - 1}: do not introduce it again or call it a new example — carry on from the last step.`);
  }
  if (changeBox) parts.push(`Its picture is the slide before with ONE area changed, at [${[changeBox.x, changeBox.y, changeBox.w, changeBox.h].map((v) => v.toFixed(2)).join(", ")}] (x, y, w, h as fractions): that change is the new step. Explain it, and give it as the region of the sentence that explains it.`);
  else if (diff.buildsOn || run) {
    const added = diff.added.map((l) => l.t).filter(Boolean);
    parts.push(added.length ? `New on this slide (not on slide ${n - 1}): ${added.join(" / ").slice(0, 600)}` : `This slide changes little from slide ${n - 1} in its printed words: say what has changed in the picture, briefly.`);
  }
  return parts.join("\n");
}

/** A slide's picture compared with the one before (lib/teach/slideVision.ts): the share that changed and where. */
export type VisualChange = { fraction: number; box: { x: number; y: number; w: number; h: number } | null };

/** The picture is the slide before with a small part changed: the next step of the same thing, drawn. */
export function buildsVisually(c: VisualChange | null | undefined): boolean {
  return Boolean(c && c.box && c.fraction > 0 && c.fraction <= 0.03 && c.box.w * c.box.h <= 0.3);
}

/** The slide around a box, as up to four bands (what was already on the slide before: shown from the start). */
export function bandsAround(b: { x: number; y: number; w: number; h: number }): Array<{ x: number; y: number; w: number; h: number }> {
  const r = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(4));
  return [
    { x: 0, y: 0, w: 1, h: r(b.y) },
    { x: 0, y: r(b.y + b.h), w: 1, h: r(1 - b.y - b.h) },
    { x: 0, y: r(b.y), w: r(b.x), h: r(b.h) },
    { x: r(b.x + b.w), y: r(b.y), w: r(1 - b.x - b.w), h: r(b.h) },
  ].filter((x) => x.w > 0.005 && x.h > 0.005);
}
