/**
 * DYNAMIC PICTURE TEMPLATES (owner, 2026-12-09: a picture board "gives the notion of staticness"; the rest of
 * the lecture is revealed step by step, so the picture should be too). The owner chose motion on ONE picture
 * (camera moves and a spotlight), within today's picture budget, so a template here never needs a second image.
 *
 * How it works (research in docs/dynamic-visuals-research.md):
 *   1. an agent picks a template for the board and, for each sentence, the part of the picture that sentence is
 *      about (lib/visualTemplates/server.ts);
 *   2. a grounding model returns a box for each part in the generated picture;
 *   3. THIS FILE turns template + per-sentence targets + boxes + sentence timings into shots, and `stateAt` says
 *      what the board shows at any moment: the camera's view, the dimming and its lit holes, the labels, a path.
 *      The camera holds still within a sentence and moves between sentences (as Paper2Video's cursor does).
 *
 * Pure: no I/O and no DOM, so it is unit-tested directly (visualTemplates.test.ts), and the lab player and,
 * later, the lesson canvas can share it.
 */

/** A region of the picture, as fractions of its width and height. */
export type Box = { x: number; y: number; w: number; h: number };

export const TEMPLATE_IDS = ["drift", "tour", "spotlight", "build", "detail-first", "path", "compare"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export type TemplateSpec = {
  id: TemplateId;
  name: string;
  /** What the student sees. */
  look: string;
  useWhen: string;
  avoidWhen: string;
  /** Distinct parts the picture must show (found by grounding) for the template to work. */
  minTargets: number;
};

export const TEMPLATES: readonly TemplateSpec[] = [
  {
    id: "tour",
    name: "Guided tour",
    look: "Opens on the whole picture; on each sentence the camera glides to the part being named and its label pops in; pulls back to the whole for context.",
    useWhen: "the narration walks through several parts or places of one thing, one after another (the chambers of the heart, the rooms of a castle).",
    avoidWhen: "the parts only matter in relation to each other on screen at once, or there is one subject with nothing to point at.",
    minTargets: 2,
  },
  {
    id: "spotlight",
    name: "Spotlight",
    look: "The whole picture stays in view; a soft light falls on the part being named while the rest dims, and its label pops in.",
    useWhen: "where a part sits in the whole matters (its neighbours, its position): identifying parts in context.",
    avoidWhen: "parts are tiny details that need a close-up to be seen.",
    minTargets: 1,
  },
  {
    id: "build",
    name: "Build-up",
    look: "The picture starts dark; each part lights up as it is named and stays lit, until the whole picture is revealed at the end.",
    useWhen: "the board lists the components of something and the student should assemble the whole in their head (the parts of a cell, the layers of the Earth).",
    avoidWhen: "the board is about one event or process rather than its parts.",
    minTargets: 2,
  },
  {
    id: "detail-first",
    name: "Close-up to wide",
    look: "Opens tight on one striking detail as a hook, then pulls back to reveal the whole scene, then points at what the narration names.",
    useWhen: "a scene or event where one detail grabs attention and the context explains it (a soldier's boots in a trench → the whole trench; a single cell → the tissue); good openers.",
    avoidWhen: "the detail means nothing until the student has seen the whole.",
    minTargets: 1,
  },
  {
    id: "path",
    name: "Follow the flow",
    look: "The camera follows a route through the picture while a line is drawn from part to part, in the order the narration gives.",
    useWhen: "something moves through places in order: blood through the heart, water through the cycle, goods along a trade route, magma up a volcano.",
    avoidWhen: "the order of the parts does not matter.",
    minTargets: 3,
  },
  {
    id: "compare",
    name: "Side by side",
    look: "The picture splits into two close-ups shown side by side; the one the narration is talking about is lit, the other dimmed.",
    useWhen: "the board contrasts TWO things that are both in the picture (the left and right ventricle walls, an old and a new building).",
    avoidWhen: "there are not exactly two things being contrasted.",
    minTargets: 2,
  },
  {
    id: "drift",
    name: "Slow drift",
    look: "A slow, steady push into the picture over the whole board (the classic documentary move). No labels.",
    useWhen: "an atmospheric scene with nothing in particular to point at, or as the fallback when parts cannot be found.",
    avoidWhen: "the narration names parts (use a template that points at them).",
    minTargets: 0,
  },
];

export function templateSpec(id: TemplateId): TemplateSpec {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
}

export function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === "string" && (TEMPLATE_IDS as readonly string[]).includes(value);
}

/* ── narration timing ─────────────────────────────────────────────────────────────────────────── */

/** Splits narration into sentences (a line break also ends one). */
export function splitSentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

export type SentenceTiming = { start: number; end: number };

/** Estimated timings when no audio is playing: ~2.6 words a second, at least 2 s, a short breath between. */
export function estimateTimings(sentences: string[], wordsPerSecond = 2.6, gap = 0.35): SentenceTiming[] {
  let t = 0;
  return sentences.map((s) => {
    const words = s.split(/\s+/).filter(Boolean).length;
    const length = Math.max(2, words / wordsPerSecond);
    const timing = { start: t, end: t + length };
    t += length + gap;
    return timing;
  });
}

/** The same estimate from word counts alone (a lesson board stores its sentences' word counts with its motion). */
export function estimateTimingsFromWords(words: number[], wordsPerSecond = 2.6, gap = 0.35): SentenceTiming[] {
  let t = 0;
  return words.map((n) => {
    const length = Math.max(2, n / wordsPerSecond);
    const timing = { start: t, end: t + length };
    t += length + gap;
    return timing;
  });
}

/* ── grounding ────────────────────────────────────────────────────────────────────────────────── */

/** `point`: where the part itself is, when known (a located, checked point): the label's dot goes there, not to the box's centre. */
export type GroundedPart = { name: string; box: Box; point?: { x: number; y: number } };

/** Gemini's box_2d — [ymin, xmin, ymax, xmax] on a 0–1000 scale — as a Box; null when it is unusable. */
export function boxFromGemini(raw: unknown): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [y0, x0, y1, x1] = (raw as number[]).map((n) => Math.min(1000, Math.max(0, n)) / 1000);
  const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  const area = box.w * box.h;
  // A speck is a guess, and a box over nearly everything points at nothing.
  if (area < 0.0004 || area > 0.9) return null;
  return box;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The grounding reply read leniently: Flash-Lite sometimes answers with the bare list, or in a code fence. */
export function parseGrounding(content: string, asked: string[]): { parts: GroundedPart[]; missing: string[] } {
  // 3 of 9 lecture replies parsed to nothing (2026-12-09): the JSON is looked for anywhere in the reply, the box may
  // come under another key or as strings, and a name may differ a little from the one asked.
  const reply = jsonIn(content);
  const list = (Array.isArray(reply) ? reply : ((reply as { parts?: unknown; objects?: unknown })?.parts ?? (reply as { objects?: unknown })?.objects ?? [])) as Array<Record<string, unknown>>;
  const found: GroundedPart[] = [];
  for (const item of Array.isArray(list) ? list : []) {
    const said = typeof item?.name === "string" ? item.name : typeof item?.label === "string" ? item.label : null;
    if (item?.found === false || !said) continue;
    const k = key(said);
    const name = asked.find((a) => key(a) === k) ?? asked.find((a) => key(a).length > 3 && (k.includes(key(a)) || key(a).includes(k)));
    const raw = item.box_2d ?? item.box ?? item.bbox ?? item.bounding_box;
    const box = boxFromGemini(boxArray(raw));
    if (name && box && !found.some((f) => f.name === name)) found.push({ name, box });
  }
  return { parts: found, missing: asked.filter((a) => !found.some((f) => f.name === a)) };
}

/** The first JSON value in a reply: the whole text, else the outermost {…} or […] in it. */
function jsonIn(content: string): unknown {
  const text = content.replace(/```(?:json)?/g, "").trim();
  try { return JSON.parse(text); } catch { /* look inside */ }
  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const a = text.indexOf(open);
    const b = text.lastIndexOf(close);
    if (a >= 0 && b > a) {
      try { return JSON.parse(text.slice(a, b + 1)); } catch { /* next */ }
    }
  }
  return [];
}

/** A box as [ymin, xmin, ymax, xmax]: from an array of numbers or numeric strings, or an object with those keys. */
function boxArray(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map((v) => (typeof v === "string" ? Number(v) : v));
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "string" ? Number(v) : v);
    if (["ymin", "xmin", "ymax", "xmax"].every((k) => k in r)) return [n(r.ymin), n(r.xmin), n(r.ymax), n(r.xmax)];
  }
  return raw;
}


/** The grounded part a target names: exact, then one name containing the other. */
export function findPart(parts: GroundedPart[], target: string | null | undefined): GroundedPart | undefined {
  if (!target) return undefined;
  const k = key(target);
  if (!k) return undefined;
  return parts.find((p) => key(p.name) === k) ?? parts.find((p) => key(p.name).includes(k) || k.includes(key(p.name)));
}

/* ── the camera ───────────────────────────────────────────────────────────────────────────────── */

/**
 * What the camera shows: a region of the picture, as fractions. Its shape always matches the frame it fills
 * (w / h = frameAspect / imageAspect), so the picture is never stretched.
 */
export type View = Box;

/** The largest view of the picture that fills a frame of this aspect (the picture is cropped, never squashed). */
export function wideView(frameAspect: number, imageAspect: number): View {
  const k = frameAspect / imageAspect;
  const w = k <= 1 ? k : 1;
  const h = k <= 1 ? 1 : 1 / k;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * A view framing `box` so it fills about `fill` of the frame, never closer than `maxZoom` (AI pictures go soft
 * when blown up) and never past the picture's edges.
 */
export function focusView(box: Box, frameAspect: number, imageAspect: number, maxZoom: number, fill: number): View {
  const k = frameAspect / imageAspect;
  const wide = wideView(frameAspect, imageAspect);
  let h = Math.max(box.h / fill, box.w / fill / k, wide.h / maxZoom);
  let w = h * k;
  if (w > wide.w || h > wide.h) {
    w = wide.w;
    h = wide.h;
  }
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/** Part of the way from one view to another. */
export function lerpView(a: View, b: View, p: number): View {
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) };
}

/** A box in the picture, as fractions of a frame showing `view`. */
export function toFrame(box: Box, view: View): Box {
  return { x: (box.x - view.x) / view.w, y: (box.y - view.y) / view.h, w: box.w / view.w, h: box.h / view.h };
}

/** A lit hole a little larger than its part, so the part's edge is not cut by the dark. */
export function padBox(box: Box, pad = 0.18): Box {
  const px = box.w * pad;
  const py = box.h * pad;
  const x = Math.max(0, box.x - px);
  const y = Math.max(0, box.y - py);
  return { x, y, w: Math.min(1, box.x + box.w + px) - x, h: Math.min(1, box.y + box.h + py) - y };
}

/* ── shots ────────────────────────────────────────────────────────────────────────────────────── */

export type Hole = { id: string; box: Box };
export type Label = { id: string; text: string; box: Box; point?: { x: number; y: number } };

export type Shot = {
  sentence: number;
  start: number;
  end: number;
  /** Seconds to ease into this shot from the previous one. */
  transition: number;
  ease: "inOut" | "linear";
  view: View;
  /** Two close-ups side by side (the compare template); `active` is the one being talked about. */
  split?: { left: View; right: View; active: 0 | 1 | null; captions: [string, string] };
  /** How dark the picture is outside the holes, 0–1. */
  dim: number;
  holes: Hole[];
  labels: Label[];
  /** Parts the drawn route has reached, in order (the path template). */
  path: Box[];
};

/**
 * What one moment of the board is about: from `at` (0–1, how far into the sentence the part is named) the board is
 * on `target` (a part's name, or null for the whole picture). A sentence can hold several — "fills the left atrium
 * and then the left ventricle" moves twice, each time as the name is said.
 */
export type BoardKeyframe = { sentence: number; target: string | null; label?: boolean; at?: number };

export type Timeline = {
  /** The template asked for. */
  requested: TemplateId;
  /** The template drawn: a step down when the picture lacks the parts the requested one needs. */
  template: TemplateId;
  fallbackReason?: string;
  shots: Shot[];
  duration: number;
  /** The sentence timings the shots were placed on (to say which sentence a moment is in). */
  timings: SentenceTiming[];
};

export type TimelineInput = {
  template: TemplateId;
  keyframes: BoardKeyframe[];
  parts: GroundedPart[];
  timings: SentenceTiming[];
  /** The sentences: where a keyframe has no `at`, it is found from where the part's name is in its sentence. */
  sentences?: string[];
  /** Width / height of the frame the board fills, and of the picture. */
  frameAspect?: number;
  imageAspect?: number;
};

const TRANSITION = 0.9;
/** The camera sets off a moment before the name is said, so it arrives as the word is heard. */
const LEAD = 0.25;
const MAX_LABELS = 4;
/** The two panels of the compare template sit in halves of the frame, with a gap between. */
const PANEL_FRACTION = 0.485;

/**
 * How far into a sentence (0–1) a part's name is said: the whole name, else its last word (a "left ventricle"
 * said as "the ventricle on the left" is still found by "ventricle"), else its first; -1 when it is not said.
 */
export function nameAt(sentence: string, name: string): number {
  const text = sentence.toLowerCase();
  if (!text.length) return -1;
  const words = name.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2);
  const tries = [name.toLowerCase(), words[words.length - 1], words[0]].filter((w): w is string => Boolean(w));
  for (const w of tries) {
    const stem = w.length > 5 ? w.slice(0, -1) : w;
    const i = text.indexOf(stem);
    if (i >= 0) return Math.min(0.95, i / text.length);
  }
  return -1;
}

/** The board's moments in order: every keyframe, timed, and a whole-picture moment for a sentence with none. */
type Moment = { sentence: number; at: number; target: string | null; label: boolean };
function momentsOf(input: TimelineInput, n: number): Moment[] {
  const out: Moment[] = [];
  for (let i = 0; i < n; i++) {
    const own = input.keyframes
      .filter((k) => k.sentence === i)
      .map((k) => ({ sentence: i, target: k.target, label: k.label !== false, at: clamp(k.at ?? (k.target && input.sentences?.[i] ? nameAt(input.sentences[i], k.target) : 0), 0, 0.95) }))
      .sort((x, y) => x.at - y.at);
    if (!own.length) out.push({ sentence: i, at: 0, target: null, label: false });
    for (const m of own) {
      const prev = out[out.length - 1];
      if (prev && prev.target === m.target && (prev.sentence === i || m.target !== null)) continue;
      out.push(m);
    }
  }
  if (out[0]) out[0].at = 0;
  return out;
}

/** The distinct parts named, in narration order. */
function namedParts(moments: Moment[], parts: GroundedPart[]): GroundedPart[] {
  const out: GroundedPart[] = [];
  for (const m of moments) {
    const part = findPart(parts, m.target);
    if (part && !out.includes(part)) out.push(part);
  }
  return out;
}

/** The template that can actually be drawn: the asked-for one, else a step down the ladder. */
export function effectiveTemplate(requested: TemplateId, found: number): { template: TemplateId; reason?: string } {
  if (found >= templateSpec(requested).minTargets) return { template: requested };
  const ladder: TemplateId[] = ["tour", "spotlight", "drift"];
  const template = ladder.find((t) => found >= templateSpec(t).minTargets) ?? "drift";
  return { template, reason: `${templateSpec(requested).name} needs ${templateSpec(requested).minTargets} parts found in the picture; ${found} were` };
}

export function buildTimeline(input: TimelineInput): Timeline {
  const frameAspect = input.frameAspect ?? 1.5;
  const imageAspect = input.imageAspect ?? 1.5;
  const { timings } = input;
  const n = timings.length;
  const moments = momentsOf(input, n);
  const named = namedParts(moments, input.parts);
  const { template, reason } = effectiveTemplate(input.template, named.length);
  const wide = wideView(frameAspect, imageAspect);
  const medium = (b: Box) => focusView(b, frameAspect, imageAspect, 1.8, 0.6);
  // A close-up shows a DETAIL: for a large part (a whole plant) the camera goes inside it, up to the zoom cap, rather
  // than framing all of it (water-cycle lecture, 2026-12-09: the "close-up" of a plant was barely a zoom).
  const close = (b: Box) => focusView(b, frameAspect, imageAspect, 2.2, 1.7);
  const nudge = (b: Box) => lerpView(wide, medium(b), 0.22);
  const label = (p: GroundedPart): Label => ({ id: p.name, text: p.name, box: p.box, ...(p.point ? { point: p.point } : {}) });
  const firstLabel = new Map<GroundedPart, boolean>();
  for (const m of moments) {
    const p = findPart(input.parts, m.target);
    if (p && !firstLabel.has(p)) firstLabel.set(p, m.label);
  }

  // When each moment starts: as its name is said (a little before), never before its sentence or the moment before.
  const starts: number[] = [];
  moments.forEach((m, j) => {
    const tm = timings[m.sentence];
    const at = tm.start + m.at * (tm.end - tm.start) - (m.at > 0 ? LEAD : 0);
    starts.push(Math.max(tm.start, j ? starts[j - 1] + 0.05 : 0, at));
  });

  const shots: Shot[] = [];
  const seen: GroundedPart[] = [];
  const [a, b] = named;
  const count = moments.length;
  moments.forEach((m, j) => {
    const t = findPart(input.parts, m.target);
    const last = j === count - 1;
    const wantsLabel = m.label;
    if (t && !seen.includes(t)) seen.push(t);
    const start = starts[j];
    const end = j + 1 < count ? starts[j + 1] : timings[n - 1].end;
    const base: Shot = { sentence: m.sentence, start, end, transition: TRANSITION, ease: "inOut", view: wide, dim: 0, holes: [], labels: [], path: [] };
    let shot: Shot = base;
    switch (template) {
      case "drift": {
        const towards = named[0]?.box ?? { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
        const goal = focusView(towards, frameAspect, imageAspect, 1.15, 1);
        // One continuous move: each moment carries the camera on, at the same steady pace.
        shot = { ...base, view: lerpView(wide, goal, (j + 1) / count), transition: end - start + 0.35, ease: "linear" };
        break;
      }
      case "tour":
        shot = t ? { ...base, view: medium(t.box), labels: wantsLabel ? [label(t)] : [] } : { ...base, view: wide };
        break;
      case "spotlight":
        shot = t ? { ...base, view: nudge(t.box), dim: 0.58, holes: [{ id: "spot", box: padBox(t.box) }], labels: wantsLabel ? [label(t)] : [], transition: 0.7 } : { ...base, transition: 0.7 };
        break;
      case "build": {
        const reveal = last && !t && named.every((p) => seen.includes(p));
        shot = {
          ...base,
          view: t && !reveal ? nudge(t.box) : wide,
          dim: reveal ? 0 : 0.8,
          holes: seen.map((p) => ({ id: p.name, box: padBox(p.box) })),
          // Earlier parts stay lit; only the part being named carries its label (four tags on a busy cell crowded
          // its top edge, 2026-12-09). The finished board shows every label as usual.
          labels: t && !reveal && m.label ? [label(t)] : [],
          transition: reveal ? 1.4 : 0.8,
        };
        break;
      }
      case "detail-first": {
        const hook = findPart(input.parts, moments[0].target) ?? named[0];
        if (j === 0) shot = { ...base, view: close(hook.box), transition: 0.01 };
        else if (j === 1) shot = { ...base, view: wide, transition: 2.0, labels: t && t !== hook && wantsLabel ? [label(t)] : [] };
        else shot = t ? { ...base, view: nudge(t.box), dim: 0.4, holes: [{ id: "spot", box: padBox(t.box) }], labels: wantsLabel ? [label(t)] : [] } : base;
        break;
      }
      case "path": {
        const route = seen.map((p) => p.box);
        shot = t && !last
          ? { ...base, view: focusView(t.box, frameAspect, imageAspect, 1.5, 0.4), path: route, labels: wantsLabel ? [label(t)] : [] }
          : { ...base, view: wide, path: route, labels: seen.filter((p) => firstLabel.get(p) !== false).slice(-MAX_LABELS).map(label), transition: 1.2 };
        break;
      }
      case "compare": {
        const panel = (p: GroundedPart) => focusView(p.box, frameAspect * PANEL_FRACTION, imageAspect, 2.2, 0.7);
        const active: 0 | 1 | null = t === a ? 0 : t === b ? 1 : null;
        shot = j === 0 && !t
          ? base
          : { ...base, split: { left: panel(a), right: panel(b), active, captions: [a.name, b.name] }, transition: j === 0 || !shots[j - 1]?.split ? 1.1 : 0.5 };
        break;
      }
    }
    shots.push(shot);
  });
  let duration = n ? timings[n - 1].end + 0.6 : 0;
  // Build-up always ends on the whole picture: when the last sentence still names a part, the reveal follows it.
  const final = shots[shots.length - 1];
  if (template === "build" && final && final.dim > 0) {
    shots.push({ ...final, start: final.end + 0.2, end: final.end + 2, view: wide, dim: 0, transition: 1.4 });
    duration = final.end + 2.4;
  }
  return { requested: input.template, template, ...(reason ? { fallbackReason: reason } : {}), shots, duration, timings };
}

/** The moment of a board's narration a sentence index and its progress (0–1) stand for, on a timeline's clock. */
export function timeOf(timeline: Pick<Timeline, "timings">, sentence: number, progress: number): number {
  const { timings } = timeline;
  if (!timings.length) return 0;
  if (sentence < 0) return 0;
  if (sentence >= timings.length) return timings[timings.length - 1].end + 5;
  const tm = timings[sentence];
  return tm.start + clamp(progress, 0, 1) * (tm.end - tm.start);
}

/* ── the board at a moment ────────────────────────────────────────────────────────────────────── */

export type FrameState = {
  sentence: number;
  view: View;
  /** 0 = the single view only; 1 = the two panels only; between = crossfading. */
  splitMix: number;
  split?: { left: View; right: View; active: 0 | 1 | null; activeMix: [number, number]; captions: [string, string] };
  dim: number;
  /** Holes with how open they are (0–1): an arriving hole opens from its centre, a leaving one closes. */
  holes: Array<Hole & { open: number }>;
  /** Labels with how far they have appeared (0–1). */
  labels: Array<Label & { appear: number }>;
  /** The route's points (box centres) and how far along its last leg the line has been drawn. */
  path: { points: Array<{ x: number; y: number }>; lastLeg: number };
};

export function stateAt(timeline: Timeline, time: number): FrameState | null {
  const { shots } = timeline;
  if (!shots.length) return null;
  let i = 0;
  while (i + 1 < shots.length && time >= shots[i + 1].start) i++;
  const cur = shots[i];
  const prev = i > 0 ? shots[i - 1] : cur;
  const raw = cur.transition > 0 ? clamp((time - cur.start) / cur.transition, 0, 1) : 1;
  const p = i === 0 && cur === prev ? 1 : cur.ease === "linear" ? raw : easeInOut(raw);

  const splitMix = lerp(prev.split ? 1 : 0, cur.split ? 1 : 0, p);
  const bothSplit = prev.split && cur.split;
  const splitOf = cur.split ?? prev.split;
  const activeOf = (s: Shot | undefined, side: 0 | 1) => (s?.split ? (s.split.active === null || s.split.active === side ? 1 : 0) : 1);
  const split = splitOf
    ? {
        left: bothSplit ? lerpView(prev.split!.left, cur.split!.left, p) : splitOf.left,
        right: bothSplit ? lerpView(prev.split!.right, cur.split!.right, p) : splitOf.right,
        active: splitOf.active,
        activeMix: [lerp(activeOf(prev, 0), activeOf(cur, 0), p), lerp(activeOf(prev, 1), activeOf(cur, 1), p)] as [number, number],
        captions: splitOf.captions,
      }
    : undefined;

  const holes: FrameState["holes"] = [];
  for (const h of cur.holes) {
    const before = prev.holes.find((x) => x.id === h.id);
    if (before && prev !== cur) holes.push({ id: h.id, box: lerpBox(before.box, h.box, p), open: 1 });
    else holes.push({ ...h, open: prev === cur ? 1 : p });
  }
  if (prev !== cur) for (const h of prev.holes) if (!cur.holes.some((x) => x.id === h.id)) holes.push({ ...h, open: 1 - p });

  const labels = cur.labels.map((l) => ({ ...l, appear: prev !== cur && prev.labels.some((x) => x.id === l.id) ? 1 : clamp((time - cur.start - Math.min(0.35, cur.transition * 0.5)) / 0.4, 0, 1) }));

  const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const points = cur.path.map(centre);
  const grew = cur.path.length > prev.path.length || prev === cur;
  const lastLeg = points.length < 2 ? 1 : grew ? (prev === cur ? 1 : p) : 1;

  let sentence = 0;
  while (sentence + 1 < timeline.timings.length && time >= timeline.timings[sentence + 1].start) sentence++;
  return {
    sentence: timeline.timings.length ? sentence : cur.sentence,
    view: lerpView(prev.view, cur.view, p),
    splitMix,
    split,
    dim: lerp(prev === cur ? cur.dim : prev.dim, cur.dim, p),
    holes,
    labels,
    path: { points, lastLeg },
  };
}

/* ── small maths ──────────────────────────────────────────────────────────────────────────────── */

function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}
function lerpBox(a: Box, b: Box, p: number): Box {
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) };
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
