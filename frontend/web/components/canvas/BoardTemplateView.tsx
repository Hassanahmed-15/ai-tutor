"use client";

import { useId, useMemo } from "react";
import { estimateTimingsFromWords } from "@/lib/anim/visualTemplates";
import { BOARD_FONT_STACK, COURSE_FONT_STACK } from "@/lib/anim/boardFont";
import { coverBox, momentTime } from "@/lib/canvas/boardTemplates";
import { textWidth } from "@/lib/canvas/layout";
import { partRegion } from "@/lib/canvas/pictureMotion";
import { PANEL_H, PANEL_W, type BoardTemplate, type IllustrationStage, type TemplateMoment } from "@/lib/canvas/types";
import { Labels, useBoardTime } from "./PictureMotion";

/**
 * THE BOARD TEMPLATES ON THE BOARD (owner, 2026-12-10; the rules in lib/canvas/boardTemplates.ts). Each view runs on the
 * board's sentence clock, driven by Aria's voice (useBoardTime: the sentence she is on and how far through it, carried on
 * smoothly and held when she pauses). Everything appears when its words are said; anything drawn or written has the
 * pen's tip on it (drawing without a visible pen lost its benefit in the studies). A board that is not being taught
 * shows its finished state.
 *
 * Slate templates (key idea, timeline, big number, quote) draw in the board's own ink colours, so the chalk theme and
 * light mode recolour them like every other board. Picture templates (opener, callouts, drawn-on) sit inside the picture
 * card and use fixed colours, as the picture's own motion does. Text is measured as the browser draws it, so a pen's
 * underline or circle sits exactly on its words.
 */

const INK = "#1f2937";
const MUTED = "#64748b";
const ACCENT = "#d97706";
type Rect = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number };

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (t: number, a: number, d: number) => clamp((t - a) / Math.max(0.001, d));

function useTemplateClock(words: number[]) {
  const timings = useMemo(() => estimateTimingsFromWords(words), [words]);
  const { time, live } = useBoardTime(timings);
  const at = (m: TemplateMoment, lead = 0.2) => momentTime(timings, m, lead);
  const end = timings.length ? timings[timings.length - 1].end : 0;
  return { time, live, timings, at, end };
}

/**
 * Text as the browser draws it, in the board's own font (canvas text metrics, which use the same loaded fonts as the
 * SVG): a pen's underline or circle sits exactly on its words. An estimate stands in where there is no document.
 */
let measureCtx: CanvasRenderingContext2D | null = null;
function measure(text: string, size: number, weight: number, family: string = BOARD_FONT_STACK): number {
  if (typeof document !== "undefined") {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    if (measureCtx) {
      measureCtx.font = `${weight} ${size}px ${family}`;
      return measureCtx.measureText(text).width;
    }
  }
  return textWidth(text, size) * (weight >= 700 ? 1.08 : 1);
}
const pick = (tips: Array<Pt | null>): Pt | null => tips.filter((x): x is Pt => Boolean(x)).pop() ?? null;

/** The pen's tip, where it is drawing or writing now. */
function PenTip({ p }: { p: Pt | null }) {
  if (!p) return null;
  return (
    <g pointerEvents="none" data-pen-tip="">
      <circle cx={p.x} cy={p.y} r={13} style={{ fill: "rgba(255,107,74,0.22)" }} />
      <circle cx={p.x} cy={p.y} r={7} style={{ fill: "#ff6b4a", stroke: "#ffffff" }} strokeWidth={2.5} />
    </g>
  );
}

/** Writing uncovered left to right by the pen; `width` is the text's measured width (an estimate until measured). */
function Written({ x, y, text, size, p, width, fill = INK, weight = 700, font, anchor = "start", id }: { x: number; y: number; text: string; size: number; p: number; width: number; fill?: string; weight?: number; font?: string; anchor?: "start" | "middle"; id: string }) {
  const left = anchor === "middle" ? x - width / 2 : x;
  const shown = clamp(p);
  return (
    <g>
      <clipPath id={id}><rect x={left - 6} y={y - size * 1.15} width={shown >= 1 ? width + 60 : (width + 10) * shown} height={size * 1.7} /></clipPath>
      <text x={x} y={y} fontSize={size} fontWeight={weight} fill={fill} textAnchor={anchor} clipPath={`url(#${id})`} style={font ? { fontFamily: font } : undefined}>{text}</text>
    </g>
  );
}
function tipAt(x: number, y: number, width: number, size: number, p: number, anchor: "start" | "middle" = "start"): Pt | null {
  if (p <= 0 || p >= 1) return null;
  const left = anchor === "middle" ? x - width / 2 : x;
  return { x: left + width * p, y: y - size * 0.3 };
}

/** The largest size (down to `min`) at which every line fits `width` (estimated: it sets the size, not the marks). */
function fitSize(lines: string[], width: number, max: number, min: number, factor = 1.08): number {
  let size = max;
  while (size > min && lines.some((l) => textWidth(l, size) * factor > width)) size -= 2;
  return size;
}

/** Words wrapped into lines no wider than `width` at `size`. */
function wrap(text: string, width: number, size: number, factor = 1.02): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size) * factor > width) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/* ── slate templates (a "template" mark filling the board) ────────────────────────────────────── */

export function BoardTemplateView({ template, heading }: { template: BoardTemplate; heading: string }) {
  switch (template.kind) {
    case "key-idea": return <KeyIdea t={template} />;
    case "timeline": return <Timeline t={template} />;
    case "big-number": return <BigNumber t={template} heading={heading} />;
    case "quote": return <Quote t={template} heading={heading} />;
    default: return null;
  }
}

function KeyIdea({ t }: { t: Extract<BoardTemplate, { kind: "key-idea" }> }) {
  const uid = useId().replace(/:/g, "");
  const { time, timings, at } = useTemplateClock(t.words);
  const size = fitSize(t.lines, 840, 64, 34);
  const lead = size * 1.28;
  const top = PANEL_H / 2 - ((t.lines.length - 1) * lead) / 2 + size * 0.3;
  const x = 80;
  const start = (timings[0]?.start ?? 0) + 0.15;
  const lines = t.lines.map((line, i) => {
    const y = top + i * lead;
    const p = ease(win(time, start + i * 0.9, 0.85));
    const w = measure(line, size, 800);
    return { tip: tipAt(x, y, w, size, p), el: <Written key={i} id={`${uid}-l${i}`} x={x} y={y} text={line} size={size} p={p} width={w} weight={800} /> };
  });
  const marks = t.marks.map((m, i) => {
    const line = t.lines[m.line];
    const k = line.toLowerCase().indexOf(m.phrase.toLowerCase());
    if (k < 0) return null;
    const x0 = x + measure(line.slice(0, k), size, 800);
    const w = measure(line.slice(k, k + m.phrase.length), size, 800);
    const y = top + m.line * lead;
    const p = ease(win(time, at(m, 0.1), 0.9));
    if (p <= 0) return null;
    const circle = m.style === "circle";
    const d = circle
      ? `M${x0 - 16} ${y - size * 0.3} C ${x0 - 16} ${y - size * 1.02}, ${x0 + w + 18} ${y - size * 1.06}, ${x0 + w + 20} ${y - size * 0.32} C ${x0 + w + 22} ${y + size * 0.4}, ${x0 - 8} ${y + size * 0.46}, ${x0 - 22} ${y - size * 0.4}`
      : `M${x0 - 4} ${y + size * 0.2} C ${x0 + w * 0.3} ${y + size * 0.3}, ${x0 + w * 0.7} ${y + size * 0.12}, ${x0 + w + 6} ${y + size * 0.24}`;
    const tip = p < 1 ? (circle ? { x: x0 + (w + 20) * p, y: y - size * 0.32 - Math.sin(p * Math.PI) * size * 0.7 } : { x: x0 + w * p, y: y + size * 0.22 }) : null;
    return { tip, el: <path key={i} d={d} pathLength={1} fill="none" stroke={ACCENT} strokeWidth={circle ? 4.5 : 6} strokeLinecap="round" strokeDasharray="1 1" strokeDashoffset={1 - p} /> };
  });
  const pen = pick([...lines.map((l) => l.tip), ...marks.map((m) => m?.tip ?? null)]);
  return (
    <g data-no-marker="" data-template="key-idea">
      <text x={x} y={top - lead * 0.5 - size * 0.55 - 18} fontSize={18} fontWeight={800} fill={ACCENT} letterSpacing={3}>KEY IDEA</text>
      {lines.map((l) => l.el)}
      {marks.map((m) => m?.el ?? null)}
      <PenTip p={pen} />
    </g>
  );
}

function Timeline({ t }: { t: Extract<BoardTemplate, { kind: "timeline" }> }) {
  const { time, timings, at } = useTemplateClock(t.words);
  const n = t.events.length;
  const x0 = 110, x1 = 890, y = 300;
  const step = n > 1 ? (x1 - x0) / (n - 1) : 0;
  const start = (timings[0]?.start ?? 0) + 0.1;
  // Events sit along the line in time order; each appears when its date is said, which need not be left to right.
  const appearAt = t.events.map((e) => at(e));
  const firstAt = n ? Math.min(...appearAt) - 0.2 : start + 2;
  const lineP = ease(win(time, start, Math.max(1.2, Math.min(2.4, firstAt - start))));
  const linePen: Pt | null = lineP > 0 && lineP < 1 ? { x: x0 - 30 + (x1 - x0 + 60) * lineP, y } : null;
  const labelSize = 19;
  const labelWidth = Math.max(110, step - 14);
  // One size for every date on the line (sized by the longest), so "1 August" is not bigger than "28 June 1914".
  const dateSize = Math.min(40, ...t.events.map((e) => Math.max(24, (step || 400) / (e.date.length * 0.62))));
  const shown = appearAt.map((a) => ease(win(time, a, 0.5)));
  // The marker travels to the event said most recently, from the one said before it.
  const said = appearAt.map((a, i) => ({ a, i })).filter((e) => time >= e.a).sort((p, q) => p.a - q.a);
  const cur = said.at(-1);
  const before = said.at(-2);
  const dotX = cur ? (before ? x0 + before.i * step : x0 + cur.i * step) + (cur.i - (before ? before.i : cur.i)) * step * ease(win(time, cur.a, 0.5)) : null;
  return (
    <g data-no-marker="" data-template="timeline">
      <path d={`M${x0 - 30} ${y} L ${x1 + 30} ${y}`} stroke={INK} strokeWidth={4} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - lineP} fill="none" />
      {t.events.map((e, i) => {
        const x = x0 + i * step;
        const v = shown[i];
        if (v <= 0) return null;
        const lines = wrap(e.label, labelWidth, labelSize).slice(0, 3);
        return (
          <g key={i} style={{ opacity: v }} transform={`translate(0 ${(1 - v) * 10})`}>
            <line x1={x} y1={y - 16} x2={x} y2={y + 16} stroke={INK} strokeWidth={3} />
            <circle cx={x} cy={y} r={6} fill={ACCENT} />
            <text x={x} y={y - 34} fontSize={dateSize} textAnchor="middle" fill={ACCENT} style={{ fontFamily: COURSE_FONT_STACK }}>{e.date}</text>
            {lines.map((l, k) => <text key={k} x={x} y={y + 52 + k * labelSize * 1.25} fontSize={labelSize} textAnchor="middle" fill={INK} fontWeight={600}>{l}</text>)}
          </g>
        );
      })}
      {dotX !== null && <circle cx={dotX} cy={y} r={9} style={{ fill: "#ff6b4a", stroke: "#ffffff" }} strokeWidth={2.5} />}
      <PenTip p={linePen} />
    </g>
  );
}

function BigNumber({ t, heading }: { t: Extract<BoardTemplate, { kind: "big-number" }>; heading: string }) {
  const uid = useId().replace(/:/g, "");
  const { time, at } = useTemplateClock(t.words);
  const m = t.display.match(/^(-?[\d,]*\.?\d+)(.*)$/);
  const digits = m ? m[1] : t.display;
  const suffix = m ? m[2] : "";
  const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
  const grouped = digits.includes(",");
  const target = Number(digits.replace(/,/g, ""));
  const p = 1 - Math.pow(1 - win(time, at(t.at, 0.1), 1.7), 3);
  const now = Number.isFinite(target) ? target * p : 0;
  const shown = Number.isFinite(target)
    ? `${grouped ? now.toLocaleString("en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : now.toFixed(decimals)}${suffix}`
    : t.display;
  const size = fitSize([t.display], 860, 150, 64, 1.12);
  const labelP = ease(win(time, at(t.at, 0) + 0.6, 0.6));
  const wp = t.working && t.workingAt ? ease(win(time, at(t.workingAt, 0.1), Math.max(1.2, t.working.length * 0.06))) : 0;
  const ww = t.working ? measure(t.working, 34, 400, COURSE_FONT_STACK) : 0;
  const pen = t.working ? tipAt(PANEL_W / 2, 452, ww, 34, wp, "middle") : null;
  return (
    <g data-no-marker="" data-template="big-number">
      <text x={PANEL_W / 2} y={128} fontSize={18} fontWeight={800} fill={ACCENT} textAnchor="middle" letterSpacing={3}>{heading.toUpperCase().slice(0, 60)}</text>
      <text x={PANEL_W / 2} y={300} fontSize={size} fontWeight={800} fill={INK} textAnchor="middle" style={{ fontVariantNumeric: "tabular-nums", opacity: p > 0 ? 1 : 0 }}>{p > 0 ? shown : t.display}</text>
      <text x={PANEL_W / 2} y={360} fontSize={30} fontWeight={600} fill={INK} textAnchor="middle" style={{ opacity: labelP }}>{t.label}</text>
      {t.working && <Written id={`${uid}-w`} x={PANEL_W / 2} y={452} text={t.working} size={34} p={wp} width={ww} fill={MUTED} weight={400} font={COURSE_FONT_STACK} anchor="middle" />}
      <PenTip p={pen} />
    </g>
  );
}

function Quote({ t, heading }: { t: Extract<BoardTemplate, { kind: "quote" }>; heading: string }) {
  const uid = useId().replace(/:/g, "");
  const { time, at } = useTemplateClock(t.words);
  let size = 48;
  let lines = wrap(t.text, 760, size);
  while (lines.length > 4 && size > 30) { size -= 4; lines = wrap(t.text, 760, size); }
  const lead = size * 1.32;
  const top = 250;
  const from = at(t.from, 0.1);
  const to = Math.max(from + 1.2, at(t.to, 0));
  const total = lines.reduce((n, l) => n + l.length, 0) || 1;
  const starts = lines.map((_, i) => lines.slice(0, i).reduce((n, l) => n + l.length, 0));
  const written = lines.map((l, i) => {
    const a = from + ((to - from) * starts[i]) / total;
    const b = from + ((to - from) * (starts[i] + l.length)) / total;
    const p = win(time, a, b - a);
    const y = top + i * lead;
    const w = measure(l, size, 400, COURSE_FONT_STACK);
    return { tip: tipAt(140, y, w, size, p), el: <Written key={i} id={`${uid}-q${i}`} x={140} y={y} text={l} size={size} p={p} width={w} weight={400} font={COURSE_FONT_STACK} /> };
  });
  const pen = pick(written.map((w) => w.tip));
  const whoP = ease(win(time, Math.max(at(t.whoAt, 0), to), 0.6));
  return (
    <g data-no-marker="" data-template="quote">
      <text x={64} y={130} fontSize={18} fontWeight={800} fill={ACCENT} letterSpacing={3}>{heading.toUpperCase().slice(0, 60)}</text>
      <text x={64} y={top + 44} fontSize={150} fontWeight={800} fill={ACCENT} style={{ opacity: 0.9 }}>“</text>
      {written.map((w) => w.el)}
      <text x={142} y={top + lines.length * lead + 26} fontSize={24} fill={MUTED} style={{ opacity: whoP }}>— {t.who}{t.source ? ` · ${t.source}` : ""}</text>
      <PenTip p={pen} />
    </g>
  );
}

/* ── picture templates (inside the picture card) ─────────────────────────────────────────────── */

type PictureProps = { stage: IllustrationStage; rect: Rect; heading: string; /** The picture's own paper colour. */ paper?: string; renderImage: (props: { width: number; height: number; href?: string }) => React.ReactNode };

/** 3. Full-screen scene opener: the picture fills the board, drifting slowly; the title written; one line under it. */
export function OpenerPicture({ rect, heading, renderImage, t }: PictureProps & { t: Extract<BoardTemplate, { kind: "opener" }> }) {
  const uid = useId().replace(/:/g, "");
  const { time, at, end, live } = useTemplateClock(t.words);
  const drift = live ? clamp(time / Math.max(1, end + 1)) : 1;
  const s = 1 + 0.06 * drift;
  const size = fitSize([heading], rect.w - 120, 58, 34, 1.1);
  const titleP = ease(win(time, 0.25, 1.4));
  const subP = ease(win(time, at(t.subtitleAt, 0.2), 0.6));
  const ty = rect.y + rect.h - 118;
  const tw = measure(heading, size, 800);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return (
    <g data-no-marker="" data-template="opener">
      <clipPath id={`${uid}-c`}><rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={22} /></clipPath>
      <g clipPath={`url(#${uid}-c)`}>
        <g transform={`translate(${cx} ${cy}) scale(${s}) translate(${-cx} ${-cy})`}>{renderImage({ width: rect.w, height: rect.h })}</g>
        <linearGradient id={`${uid}-g`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0.3" style={{ stopColor: "rgb(11,9,24)", stopOpacity: 0 }} />
          <stop offset="1" style={{ stopColor: "rgb(11,9,24)", stopOpacity: 0.9 }} />
        </linearGradient>
        <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} style={{ fill: `url(#${uid}-g)` }} />
        <clipPath id={`${uid}-t`}><rect x={rect.x + 50} y={ty - size * 1.1} width={titleP >= 1 ? rect.w : (tw + 12) * titleP} height={size * 1.6} /></clipPath>
        <text x={rect.x + 56} y={ty} fontSize={size} fontWeight={800} clipPath={`url(#${uid}-t)`} style={{ fill: "#ffffff" }}>{heading}</text>
        <text x={rect.x + 58} y={rect.y + rect.h - 72} fontSize={24} fontWeight={600} style={{ fill: "#ece8ff", opacity: subP }}>{t.subtitle}</text>
      </g>
      <PenTip p={tipAt(rect.x + 56, ty, tw, size, titleP)} />
    </g>
  );
}

/** 4. Full-screen picture with callouts: each named part lit and its card popping up; earlier cards become tags. */
export function CalloutsPicture({ stage, rect, heading, renderImage, t }: PictureProps & { t: Extract<BoardTemplate, { kind: "callouts" }> }) {
  const uid = useId().replace(/:/g, "");
  const { time, at, end, live } = useTemplateClock(t.words);
  const img = coverBox(rect);
  const pointOf = (name: string): Pt => {
    const part = stage.parts.find((p) => p.name.toLowerCase() === name.toLowerCase());
    const box = part ? partRegion(part) : null;
    const fx = part && Number.isFinite(part.x) ? part.x! : box ? box.x + box.w / 2 : 0.5;
    const fy = part && Number.isFinite(part.y) ? part.y! : box ? box.y + box.h / 2 : 0.5;
    return { x: img.x + fx * img.w, y: img.y + fy * img.h };
  };
  const times = t.cards.map((c) => at(c, 0.25));
  const cur = live ? times.reduce((k, tt, i) => (time >= tt ? i : k), -1) : -1;
  const over = !live || time > end + 0.4;
  const dim = cur >= 0 && !over ? 0.55 * ease(win(time, times[0], 0.6)) : 0;
  const curPt = cur >= 0 ? pointOf(t.cards[cur].part) : null;
  const tagW = textWidth(heading, 26) * 1.08 + 44;
  // Tags of the parts already named, so the card being shown is placed clear of them.
  const tags = t.cards.map((c, i) => {
    const pt = pointOf(c.part);
    const w = textWidth(c.part, 15) * 1.1 + 26;
    const left = pt.x + 14 + w > rect.x + rect.w - 8 ? pt.x - 14 - w : pt.x + 14;
    return { i, pt, rect: { x: left, y: pt.y - 15, w, h: 28 } };
  });
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  // A card stays open at least 1.4 s, even when the next part is named straight after ("rats and lice": the first card
  // lasted 0.4 s, browser test 2026-12-10) — two open cards side by side rather than the next one waiting: nothing is
  // shown later than it is said.
  const shownNow = (i: number) => !live || time >= times[i];
  const open = (i: number) => live && !over && shownNow(i) && (i === cur || time < times[i] + 1.4);
  const sizeOf = (i: number) => ({ cw: Math.min(340, Math.max(textWidth(t.cards[i].part, 20) * 1.1, textWidth(t.cards[i].note ?? "", 16) * 1.04) + 34), ch: t.cards[i].note ? 74 : 48 });
  const placed = new Map<number, Rect>();
  const taken: Rect[] = [];
  t.cards.forEach((_, i) => {
    if (!open(i)) return;
    const { cw, ch } = sizeOf(i);
    const pt = tags[i].pt;
    const avoid = [...tags.filter((g) => g.i !== i && shownNow(g.i) && !open(g.i)).map((g) => g.rect), ...taken];
    const spots: Rect[] = [
      { x: pt.x + 60, y: pt.y - ch - 50, w: cw, h: ch },
      { x: pt.x - 60 - cw, y: pt.y - ch - 50, w: cw, h: ch },
      { x: pt.x + 60, y: pt.y + 40, w: cw, h: ch },
      { x: pt.x - 60 - cw, y: pt.y + 40, w: cw, h: ch },
    ].map((r) => ({ ...r, x: clamp(r.x, rect.x + 16, rect.x + rect.w - cw - 16), y: clamp(r.y, rect.y + 96, rect.y + rect.h - ch - 16) }));
    const spot = spots.find((r) => !avoid.some((o) => overlaps(r, o)) && !(pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h)) ?? spots[0];
    placed.set(i, spot);
    taken.push(spot);
  });
  return (
    <g data-no-marker="" data-template="callouts">
      <clipPath id={`${uid}-c`}><rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={22} /></clipPath>
      <g clipPath={`url(#${uid}-c)`}>
        {renderImage({ width: rect.w, height: rect.h })}
        {dim > 0.001 && curPt && (
          <>
            <radialGradient id={`${uid}-r`}>
              <stop offset="0.45" style={{ stopColor: "rgb(0,0,0)" }} />
              <stop offset="1" style={{ stopColor: "rgb(255,255,255)" }} />
            </radialGradient>
            <mask id={`${uid}-m`} maskUnits="userSpaceOnUse" x={rect.x} y={rect.y} width={rect.w} height={rect.h}>
              <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} style={{ fill: "rgb(255,255,255)" }} />
              <circle cx={curPt.x} cy={curPt.y} r={Math.min(rect.w, rect.h) * 0.22} style={{ fill: `url(#${uid}-r)` }} />
            </mask>
            <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} style={{ fill: "rgb(6,5,15)", opacity: dim }} mask={`url(#${uid}-m)`} />
          </>
        )}
        {/* The title sits where a board's heading sits (y ≈ 66), not on the top edge: there it was cut off and covered
            by the player's "Explore parts" button (browser test, 2026-12-10). */}
        <rect x={rect.x + 32} y={rect.y + 34} width={Math.min(rect.w - 64, tagW)} height={54} rx={12} style={{ fill: "rgb(11,9,24)", opacity: 0.8 }} />
        <text x={rect.x + 54} y={rect.y + 70} fontSize={26} fontWeight={800} style={{ fill: "#ffffff" }}>{heading}</text>
      </g>
      {t.cards.map((c, i) => {
        if (live && time < times[i]) return null;
        const p = live ? ease(win(time, times[i], 0.4)) : 1;
        const { pt, rect: tag } = tags[i];
        const card = placed.get(i);
        if (!card) {
          return (
            <g key={i} style={{ opacity: p }}>
              <rect x={tag.x} y={tag.y} width={tag.w} height={tag.h} rx={14} style={{ fill: "rgb(255,255,255)", opacity: 0.94 }} />
              <text x={tag.x + 13} y={pt.y + 5} fontSize={15} fontWeight={700} style={{ fill: "rgb(21,18,41)" }}>{c.part}</text>
              <circle cx={pt.x} cy={pt.y} r={7} style={{ fill: "#f5b20a", stroke: "#ffffff" }} strokeWidth={2.5} />
            </g>
          );
        }
        const toLeft = card.x + card.w / 2 < pt.x;
        return (
          <g key={i} style={{ opacity: p }} transform={`translate(0 ${(1 - p) * 8})`}>
            <line x1={pt.x} y1={pt.y} x2={toLeft ? card.x + card.w : card.x} y2={card.y + card.h / 2} style={{ stroke: "#ffffff" }} strokeWidth={2.5} />
            <rect x={card.x} y={card.y} width={card.w} height={card.h} rx={14} style={{ fill: "rgb(255,255,255)" }} />
            <text x={card.x + 17} y={card.y + 31} fontSize={20} fontWeight={800} style={{ fill: "rgb(21,18,41)" }}>{c.part}</text>
            {c.note && <text x={card.x + 17} y={card.y + 57} fontSize={16} style={{ fill: "rgb(74,71,102)" }}>{c.note}</text>}
            <circle cx={pt.x} cy={pt.y} r={8} style={{ fill: "#f5b20a", stroke: "#ffffff" }} strokeWidth={2.5} />
          </g>
        );
      })}
    </g>
  );
}

/** 2. Picture drawn on: the picture's ink sketched by the pen, each named part coloured in as it is said, then the rest. */
export function DrawnOnPicture({ stage, rect, paper, renderImage, t }: PictureProps & { t: Extract<BoardTemplate, { kind: "drawn-on" }> }) {
  const uid = useId().replace(/:/g, "");
  const { time, timings, at, end, live } = useTemplateClock(t.words);
  const parts = useMemo(() => {
    const seen = new Set<string>();
    return (stage.motion?.keyframes ?? []).flatMap((k) => {
      if (!k.target || seen.has(k.target.toLowerCase())) return [];
      seen.add(k.target.toLowerCase());
      const part = stage.parts.find((p) => p.name.toLowerCase() === k.target!.toLowerCase());
      const box = part ? partRegion(part) : null;
      return box && part ? [{ name: part.name, box, point: Number.isFinite(part.x) ? { x: part.x!, y: part.y! } : undefined, m: { s: k.sentence, at: k.at } }] : [];
    }).slice(0, 6);
  }, [stage.motion, stage.parts]);
  // The brush paths, in the picture's own units (0–1), as zig-zags the pen sweeps.
  const zig = (box: Rect, rows: number) => {
    const pts: Array<[number, number]> = [];
    const n = Math.max(2, rows);
    for (let i = 0; i < n; i++) {
      const y = box.y + (box.h * (i + 0.5)) / n;
      pts.push(i % 2 ? [box.x + box.w, y] : [box.x, y], i % 2 ? [box.x, y] : [box.x + box.w, y]);
    }
    return pts;
  };
  const sweep = (pts: Array<[number, number]>, p: number) => {
    if (p <= 0) return { d: "", head: null as Pt | null };
    const seg: number[] = [];
    let len = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot((pts[i][0] - pts[i - 1][0]) * rect.w, (pts[i][1] - pts[i - 1][1]) * rect.h); seg.push(l); len += l; }
    let left = len * clamp(p);
    const X = (x: number) => rect.x + x * rect.w;
    const Y = (y: number) => rect.y + y * rect.h;
    let d = `M${X(pts[0][0])} ${Y(pts[0][1])}`;
    let head: Pt = { x: X(pts[0][0]), y: Y(pts[0][1]) };
    for (let i = 1; i < pts.length; i++) {
      const l = seg[i - 1];
      if (left >= l) { d += ` L${X(pts[i][0])} ${Y(pts[i][1])}`; head = { x: X(pts[i][0]), y: Y(pts[i][1]) }; left -= l; continue; }
      const f = l ? left / l : 0;
      head = { x: X(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f), y: Y(pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f) };
      d += ` L${head.x} ${head.y}`;
      break;
    }
    return { d, head: p < 1 ? head : null };
  };
  if (!live) return null; // not being taught: the ordinary picture card shows the finished picture
  const s0 = timings[0] ?? { start: 0, end: 3 };
  const firstPart = parts.length ? at(parts[0].m, 0.3) : s0.end;
  const inkEnd = Math.max(s0.start + 1.8, Math.min(s0.end - 0.1, firstPart - 0.1));
  const inkP = win(time, s0.start + 0.1, inkEnd - s0.start - 0.1);
  const ink = sweep(zig({ x: 0, y: 0, w: 1, h: 1 }, 9), inkP);
  const lastNamed = parts.length ? at(parts[parts.length - 1].m, 0) + 1.6 : s0.end;
  const restStart = Math.max(lastNamed, end - 1.6);
  const rest = sweep(zig({ x: 0, y: 0, w: 1, h: 1 }, 5), win(time, restStart, 1.6));
  const coloured = parts.map((p) => {
    const pad = 0.015;
    const box = { x: Math.max(0, p.box.x - pad), y: Math.max(0, p.box.y - pad), w: Math.min(1, p.box.w + pad * 2), h: Math.min(1, p.box.h + pad * 2) };
    const rows = Math.max(2, Math.round((box.h * rect.h) / 34));
    const sw = sweep(zig(box, rows), ease(win(time, at(p.m, 0.15), 1.4)));
    return { ...sw, width: (box.h * rect.h) / rows + 8 };
  });
  const pen = pick([ink.head, ...coloured.map((c) => c.head), rest.head]);
  // Only the part being named carries its label — every time it is named, not only the first — and it fades as the next
  // is named (six labels at once crossed each other on the heart, 2026-12-10). The finished board shows every label.
  const mentions = (stage.motion?.keyframes ?? [])
    .flatMap((k) => {
      const p = parts.find((x) => k.target && x.name.toLowerCase() === k.target.toLowerCase());
      return p ? [{ p, t: at({ s: k.sentence, at: k.at }, 0) }] : [];
    })
    .sort((a, b) => a.t - b.t);
  const labels = mentions.map(({ p, t: when }, i) => {
    const next = mentions[i + 1]?.t;
    const appear = ease(win(time, when + 0.3, 0.4)) * (next !== undefined ? 1 - ease(win(time, next + 0.1, 0.4)) : 1);
    return { id: `${p.name}-${i}`, text: p.name, appear, b: { x: rect.x + p.box.x * rect.w, y: rect.y + p.box.y * rect.h, w: p.box.w * rect.w, h: p.box.h * rect.h }, ...(p.point ? { at: { x: rect.x + p.point.x * rect.w, y: rect.y + p.point.y * rect.h } } : {}) };
  }).filter((l) => l.appear > 0.01);
  return (
    <g data-no-marker="" data-template="drawn-on">
      {/* The picture's own paper, so the uncovered picture has no edge against it (an off-white card under a white picture
          showed every reveal as a faint white box, browser test 2026-12-10). */}
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={16} style={{ fill: paper ?? "#ffffff" }} />
      {/* Feathered brush: colour comes in like paint, with soft edges, not as hard blocks past the outlines. */}
      <filter id={`${uid}-soft`} x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation={Math.max(4, rect.h / 70)} /></filter>
      <mask id={`${uid}-ink`} maskUnits="userSpaceOnUse" x={rect.x} y={rect.y} width={rect.w} height={rect.h}>
        <path d={ink.d} fill="none" style={{ stroke: "rgb(255,255,255)" }} strokeWidth={rect.h / 9 + 10} strokeLinecap="round" strokeLinejoin="round" />
      </mask>
      <mask id={`${uid}-col`} maskUnits="userSpaceOnUse" x={rect.x} y={rect.y} width={rect.w} height={rect.h}>
        <g filter={`url(#${uid}-soft)`}>
          {coloured.map((c, i) => <path key={i} d={c.d} fill="none" style={{ stroke: "rgb(255,255,255)" }} strokeWidth={c.width} strokeLinecap="round" strokeLinejoin="round" />)}
          <path d={rest.d} fill="none" style={{ stroke: "rgb(255,255,255)" }} strokeWidth={rect.h / 5 + 20} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </mask>
      <g mask={`url(#${uid}-ink)`}>{renderImage({ width: rect.w, height: rect.h, href: t.ink })}</g>
      <g mask={`url(#${uid}-col)`}>{renderImage({ width: rect.w, height: rect.h })}</g>
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={16} fill="none" style={{ stroke: "#e7e2d6" }} strokeWidth={2} />
      <Labels items={labels} rect={rect} />
      <PenTip p={pen} />
    </g>
  );
}
