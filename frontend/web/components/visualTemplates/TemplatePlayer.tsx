"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { stateAt, toFrame, type Box, type Timeline, type View } from "@/lib/anim/visualTemplates";

/**
 * Plays a picture template (lib/anim/visualTemplates.ts) on one picture: the camera, the dimming and its lit
 * holes, the labels and the drawn route, all from `stateAt(timeline, t)`, so scrubbing shows exactly what playing
 * shows. Lab-only for now; timings are estimated from the words (no voice), at about Aria's pace.
 */
export function TemplatePlayer({
  src,
  timeline,
  sentences,
  showBoxes,
  allParts,
}: {
  src: string;
  timeline: Timeline;
  sentences: string[];
  showBoxes?: boolean;
  /** Every grounded part, for the debug overlay. */
  allParts?: Array<{ name: string; box: Box }>;
}) {
  // Give it a React `key` per picture + template: a new key starts playback again from the beginning.
  const frameRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const timeRef = useRef(0);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const from = timeRef.current;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = from + (now - t0) / 1000;
      if (t >= timeline.duration) {
        timeRef.current = timeline.duration;
        setTime(timeline.duration);
        setPlaying(false);
        return;
      }
      timeRef.current = t;
      setTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, timeline]);

  const state = useMemo(() => stateAt(timeline, time), [timeline, time]);
  const { w: W, h: H } = size;
  if (!state) return null;

  const frameBox = (b: Box, view: View) => {
    const f = toFrame(b, view);
    return { x: f.x * W, y: f.y * H, w: f.w * W, h: f.h * H };
  };
  const single = 1 - state.splitMix;

  const scrub = (t: number) => {
    timeRef.current = t;
    setTime(t);
  };

  return (
    <div className="space-y-3">
      <div ref={frameRef} className="relative w-full overflow-hidden rounded-2xl bg-black shadow-xl" style={{ aspectRatio: "3 / 2" }}>
        {/* The single view */}
        {single > 0.001 && (
          <div className="absolute inset-0" style={{ opacity: single }}>
            <PictureInView src={src} view={state.view} w={W} h={H} />
            <svg className="absolute inset-0" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
              <defs>
                <filter id="vt-soft" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation={Math.max(6, W / 90)} />
                </filter>
                <mask id="vt-mask">
                  <rect x={0} y={0} width={W} height={H} fill="white" />
                  {state.holes.map((hole) => {
                    const b = frameBox(hole.box, state.view);
                    const s = hole.open;
                    return <rect key={hole.id} x={b.x + (b.w * (1 - s)) / 2} y={b.y + (b.h * (1 - s)) / 2} width={b.w * s} height={b.h * s} rx={Math.min(b.w, b.h) * 0.25} fill="black" filter="url(#vt-soft)" />;
                  })}
                </mask>
              </defs>
              {state.dim > 0.001 && <rect x={0} y={0} width={W} height={H} fill="#05070d" opacity={state.dim} mask="url(#vt-mask)" />}
              {/* The route, drawn part to part */}
              {state.path.points.length > 0 && (() => {
                const pts = state.path.points.map((p) => ({ x: ((p.x - state.view.x) / state.view.w) * W, y: ((p.y - state.view.y) / state.view.h) * H }));
                const drawn = pts.slice(0, -1);
                const last = pts[pts.length - 1];
                if (pts.length >= 2) {
                  const prev = pts[pts.length - 2];
                  drawn.push({ x: prev.x + (last.x - prev.x) * state.path.lastLeg, y: prev.y + (last.y - prev.y) * state.path.lastLeg });
                } else drawn.push(last);
                const head = drawn[drawn.length - 1];
                return (
                  <g>
                    <polyline points={drawn.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#000" strokeOpacity={0.35} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
                    <polyline points={drawn.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#fbbf24" strokeWidth={5} strokeDasharray="14 10" strokeLinecap="round" strokeLinejoin="round" />
                    {pts.slice(0, pts.length - (state.path.lastLeg < 1 ? 1 : 0)).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={7} fill="#fbbf24" stroke="#1f2937" strokeWidth={2} />)}
                    <circle cx={head.x} cy={head.y} r={10} fill="#fde68a" stroke="#b45309" strokeWidth={3} />
                  </g>
                );
              })()}
              {/* Debug: every box the grounding model returned */}
              {showBoxes && allParts?.map((p) => {
                const b = frameBox(p.box, state.view);
                return (
                  <g key={p.name}>
                    <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#22d3ee" strokeWidth={2} strokeDasharray="6 4" />
                    <text x={b.x + 4} y={b.y + 16} fontSize={13} fill="#22d3ee" fontWeight={700}>{p.name}</text>
                  </g>
                );
              })}
            </svg>
            {/* Labels: a dot on the part and a tag beside it */}
            {placeLabels(state.labels.map((label) => ({ label, b: frameBox(label.box, state.view) })), W, H).map(({ label, b, tagX, tagY, above }) => {
              const cx = b.x + b.w / 2;
              const cy = b.y + b.h / 2;
              const a = label.appear;
              return (
                <div key={label.id} className="pointer-events-none absolute inset-0" style={{ opacity: a }}>
                  <svg className="absolute inset-0" width={W} height={H}>
                    <line x1={cx} y1={cy} x2={tagX} y2={above ? tagY + 34 : tagY} stroke="white" strokeWidth={2.5} strokeOpacity={0.9} />
                    <circle cx={cx} cy={cy} r={6 + 3 * a} fill="#fbbf24" stroke="white" strokeWidth={2.5} />
                  </svg>
                  <div
                    className="absolute -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-4 py-1.5 text-[15px] font-semibold text-slate-900 shadow-lg"
                    style={{ left: tagX, top: tagY, transform: `translateX(-50%) scale(${0.7 + 0.3 * a})`, transformOrigin: above ? "bottom center" : "top center" }}
                  >
                    {label.text}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {/* Side by side */}
        {state.split && state.splitMix > 0.001 && (
          <div className="absolute inset-0 flex justify-between bg-slate-950" style={{ opacity: state.splitMix }}>
            {([0, 1] as const).map((side) => {
              const pw = W * 0.485;
              const view = side === 0 ? state.split!.left : state.split!.right;
              const lit = state.split!.activeMix[side];
              return (
                <div key={side} className="relative h-full overflow-hidden rounded-xl" style={{ width: pw }}>
                  <PictureInView src={src} view={view} w={pw} h={H} />
                  <div className="absolute inset-0 bg-slate-950" style={{ opacity: (1 - lit) * 0.62 }} />
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-4 py-1.5 text-[15px] font-semibold text-slate-900 shadow-lg" style={{ opacity: 0.55 + 0.45 * lit }}>
                    {state.split!.captions[side]}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="min-h-12 rounded-xl bg-white/5 px-4 py-2 text-[15px] leading-snug text-white/90">
        <span className="mr-2 text-xs font-semibold text-amber-300">{state.sentence + 1}/{sentences.length}</span>
        {sentences[state.sentence]}
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            if (time >= timeline.duration) scrub(0);
            setPlaying((p) => !p);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 text-slate-900 hover:bg-amber-300"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button type="button" onClick={() => { scrub(0); setPlaying(true); }} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Restart">
          <RotateCcw className="h-4 w-4" />
        </button>
        <div className="relative flex-1">
          <input
            type="range"
            min={0}
            max={timeline.duration}
            step={0.01}
            value={time}
            onChange={(e) => { setPlaying(false); scrub(Number(e.target.value)); }}
            className="w-full accent-amber-400"
            aria-label="Scrub"
          />
          <div className="pointer-events-none absolute inset-x-0 top-full flex">
            {timeline.shots.map((s, i) => (
              <span key={i}className="absolute h-1.5 w-px bg-white/40" style={{ left: `${(s.start / timeline.duration) * 100}%` }} />
            ))}
          </div>
        </div>
        <span className="w-20 text-right font-mono text-xs text-white/60">{time.toFixed(1)} / {timeline.duration.toFixed(1)}s</span>
      </div>
    </div>
  );
}

const TAG_H = 36;

/**
 * Where each label's tag goes: above its part, else below, else beside, the first place that is inside the frame
 * and clear of the tags already placed (labels are placed in order, so a part named earlier keeps its spot).
 * Tag widths are estimated from the text (15px semibold ≈ 8.6px a character, plus padding).
 */
function placeLabels<T extends { label: { text: string }; b: { x: number; y: number; w: number; h: number } }>(items: T[], W: number, H: number) {
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  return items.map((item) => {
    const { b } = item;
    const tw = item.label.text.length * 8.6 + 34;
    const cx = b.x + b.w / 2;
    const clampX = (x: number) => Math.min(Math.max(x, tw / 2 + 6), W - tw / 2 - 6);
    const clampY = (y: number) => Math.min(Math.max(y, 6), H - TAG_H - 6);
    const candidates = [
      { x: clampX(cx), y: clampY(b.y - TAG_H - 10), above: true },
      { x: clampX(cx), y: clampY(b.y + b.h + 10), above: false },
      { x: clampX(b.x - tw / 2 - 14), y: clampY(b.y + b.h / 2 - TAG_H / 2), above: true },
      { x: clampX(b.x + b.w + tw / 2 + 14), y: clampY(b.y + b.h / 2 - TAG_H / 2), above: true },
      { x: clampX(cx), y: clampY(b.y - TAG_H * 2 - 18), above: true },
      { x: clampX(cx), y: clampY(b.y + b.h + TAG_H + 18), above: false },
    ];
    const clash = (c: { x: number; y: number }) => placed.some((p) => Math.abs(p.x + p.w / 2 - c.x) < (p.w + tw) / 2 + 6 && Math.abs(p.y - c.y) < TAG_H + 4);
    const spot = candidates.find((c) => !clash(c)) ?? candidates[0];
    placed.push({ x: spot.x - tw / 2, y: spot.y, w: tw, h: TAG_H });
    return { ...item, tagX: spot.x, tagY: spot.y, above: spot.above };
  });
}

/** The picture placed so that `view` (fractions of the picture) exactly fills a w × h box. */
function PictureInView({ src, view, w, h }: { src: string; view: View; w: number; h: number }) {
  const iw = w / view.w;
  const ih = h / view.h;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      draggable={false}
      className="absolute max-w-none select-none"
      style={{ width: iw, height: ih, left: 0, top: 0, transform: `translate(${-view.x * iw}px, ${-view.y * ih}px)`, willChange: "transform, width, height" }}
    />
  );
}
