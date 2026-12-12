"use client";

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { buildTimeline, estimateTimingsFromWords, stateAt, timeOf, toFrame, type Box, type GroundedPart, type View } from "@/lib/anim/visualTemplates";
import { partRegion } from "@/lib/canvas/pictureMotion";
import type { IllustrationStage } from "@/lib/canvas/types";

/**
 * A PICTURE THAT MOVES WITH THE TEACHER (owner, 2026-12-09: "everything should stay in sync with what the teacher is
 * saying"). On a typed lecture's textbook picture, while its board is being taught, the picture plays the template
 * the picture agent chose (lib/anim/visualTemplates.ts): the camera goes to each part as Aria NAMES it, the rest dims
 * or the part lights up, labels pop in, a route is drawn.
 *
 * WHAT DRIVES IT is the voice, never a timer of its own: the sentence Aria is on and how far through it she is
 * (the player's narration clock, LessonPlayer → LessonCanvas). Between the voice's updates a local clock carries the
 * motion on smoothly, never more than half a second ahead of the voice, and it stops when she is paused.
 * When the board is done (or revisited, or reduced motion is on) the picture is put up still, as before, with its
 * labels — so everything placed on the unmoved picture (the pointer, the tap-to-explore spots) is right again.
 */

export type PictureMotionClock = {
  /** The sentence of the live board Aria is on, and how far through it (0–1). */
  sentence: number;
  progress: number;
  playing: boolean;
  speed: number;
};

/** Provided by LessonCanvas around the LIVE board only, in the standard lecture only. */
export const PictureMotionContext = createContext<PictureMotionClock | null>(null);

/** Whether this board's picture is moving right now (the board then leaves its still-picture overlays off). */
export function usePictureMotionLive(stage: IllustrationStage | null): boolean {
  const clock = useContext(PictureMotionContext);
  return Boolean(clock && stage?.motion && stage.src && clock.sentence >= 0 && clock.sentence < Number.MAX_SAFE_INTEGER);
}

/**
 * A board template's clock (components/canvas/BoardTemplateView.tsx): the voice's place on the board's sentence clock,
 * carried on smoothly between its updates — or Infinity (everything shown) when the board is not being taught.
 */
export function useBoardTime(timings: Array<{ start: number; end: number }>): { time: number; live: boolean } {
  const clock = useContext(PictureMotionContext);
  const target = clock ? timeOf({ timings }, clock.sentence, clock.progress) : Number.POSITIVE_INFINITY;
  const time = useVoiceTime(target, clock?.playing ?? false, clock?.speed ?? 1);
  return { time: clock ? time : Number.POSITIVE_INFINITY, live: Boolean(clock) };
}

/** The voice's position on the board's timeline, carried on smoothly between the voice's own updates. */
export function useVoiceTime(target: number, playing: boolean, speed: number): number {
  const [shown, setShown] = useState(target);
  const ref = useRef({ shown: target, target });
  useEffect(() => {
    ref.current.target = target;
  }, [target]);
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const r = ref.current;
      let next = r.shown;
      // A jump (a replay, a skip back, a long gap): go straight there.
      if (r.target < next - 0.75 || r.target > next + 1.5) next = r.target;
      else {
        if (playing) next += dt * speed;
        // Never behind the voice, and never more than half a second ahead of it.
        next = Math.min(Math.max(next, r.target), r.target + 0.5);
      }
      if (Math.abs(next - r.shown) > 0.004) {
        r.shown = next;
        setShown(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);
  return shown;
}

type Rect = { x: number; y: number; w: number; h: number };

/** The moving picture, drawn in the picture's rect on the board (board units). */
export function MovingPicture({ stage, rect, paper, renderImage }: { stage: IllustrationStage; rect: Rect; paper?: string; renderImage: (props: { width: number; height: number }) => React.ReactNode }) {
  const clock = useContext(PictureMotionContext);
  const motion = stage.motion!;
  const id = useId().replace(/:/g, "");
  const timeline = useMemo(() => {
    const parts: GroundedPart[] = stage.parts.flatMap((p) => {
      const box = partRegion(p);
      return box ? [{ name: p.name, box, ...(Number.isFinite(p.x) && Number.isFinite(p.y) ? { point: { x: p.x!, y: p.y! } } : {}) }] : [];
    });
    return buildTimeline({ template: motion.template, keyframes: motion.keyframes, parts, timings: estimateTimingsFromWords(motion.words), frameAspect: rect.w / rect.h, imageAspect: rect.w / rect.h });
  }, [stage.parts, motion, rect.w, rect.h]);
  const target = clock ? timeOf(timeline, clock.sentence, clock.progress) : 0;
  const time = useVoiceTime(target, clock?.playing ?? false, clock?.speed ?? 1);
  const state = stateAt(timeline, time);
  if (!state) return null;

  const { w: W, h: H } = rect;
  const toBoard = (b: Box, view: View) => {
    const f = toFrame(b, view);
    return { x: rect.x + f.x * W, y: rect.y + f.y * H, w: f.w * W, h: f.h * H };
  };
  const viewBox = (v: View, w: number, h: number) => `${v.x * w} ${v.y * h} ${v.w * w} ${v.h * h}`;
  const single = 1 - state.splitMix;
  const holes = state.holes.map((hole) => ({ ...hole, b: toBoard(hole.box, state.view) }));

  return (
    <g data-motion={timeline.template} data-sentence={state.sentence} pointerEvents="none">
      <rect x={rect.x} y={rect.y} width={W} height={H} rx={16} fill={paper ?? "#f5f3ee"} />
      <clipPath id={`${id}-clip`}>
        <rect x={rect.x} y={rect.y} width={W} height={H} rx={16} />
      </clipPath>
      <g clipPath={`url(#${id}-clip)`}>
        {single > 0.001 && (
          <g style={{ opacity: single }}>
            <svg x={rect.x} y={rect.y} width={W} height={H} viewBox={viewBox(state.view, W, H)} preserveAspectRatio="none" overflow="hidden">
              {renderImage({ width: W, height: H })}
            </svg>
            {state.dim > 0.001 && (
              <>
                <defs>
                  <filter id={`${id}-soft`} x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation={Math.max(5, W / 70)} />
                  </filter>
                  <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x={rect.x} y={rect.y} width={W} height={H}>
                    {/* Colours as styles: the board's dark theme recolours white and black fills. */}
                    <rect x={rect.x} y={rect.y} width={W} height={H} style={{ fill: "rgb(255,255,255)" }} />
                    {holes.map(({ id: hid, b, open }) => (
                      <rect key={hid} x={b.x + (b.w * (1 - open)) / 2} y={b.y + (b.h * (1 - open)) / 2} width={b.w * open} height={b.h * open} rx={Math.min(b.w, b.h) * 0.25} style={{ fill: "rgb(0,0,0)" }} filter={`url(#${id}-soft)`} />
                    ))}
                  </mask>
                </defs>
                <rect x={rect.x} y={rect.y} width={W} height={H} style={{ fill: "rgb(6,8,14)", opacity: state.dim }} mask={`url(#${id}-mask)`} />
              </>
            )}
            <Route points={state.path.points.map((p) => ({ x: rect.x + ((p.x - state.view.x) / state.view.w) * W, y: rect.y + ((p.y - state.view.y) / state.view.h) * H }))} lastLeg={state.path.lastLeg} />
            <Labels items={state.labels.map((l) => ({ id: l.id, text: l.text, appear: l.appear, b: toBoard(l.box, state.view), at: l.point ? toBoard({ ...l.point, w: 0, h: 0 }, state.view) : undefined }))} rect={rect} />
          </g>
        )}
        {state.split && state.splitMix > 0.001 && (
          <g style={{ opacity: state.splitMix }}>
            <rect x={rect.x} y={rect.y} width={W} height={H} style={{ fill: "rgb(15,23,42)" }} />
            {([0, 1] as const).map((side) => {
              const pw = W * 0.485;
              const px = side === 0 ? rect.x : rect.x + W - pw;
              const v = side === 0 ? state.split!.left : state.split!.right;
              const lit = state.split!.activeMix[side];
              const caption = state.split!.captions[side];
              const cw = caption.length * 9 + 28;
              return (
                <g key={side}>
                  <svg x={px} y={rect.y} width={pw} height={H} viewBox={viewBox(v, W, H)} preserveAspectRatio="none" overflow="hidden">
                    {renderImage({ width: W, height: H })}
                  </svg>
                  <rect x={px} y={rect.y} width={pw} height={H} style={{ fill: "rgb(6,8,14)", opacity: (1 - lit) * 0.6 }} />
                  <g style={{ opacity: 0.55 + 0.45 * lit }}>
                    <rect x={px + pw / 2 - cw / 2} y={rect.y + H - 46} width={cw} height={32} rx={16} style={{ fill: "rgb(255,255,255)" }} />
                    <text x={px + pw / 2} y={rect.y + H - 24} textAnchor="middle" fontSize={17} fontWeight={700} style={{ fill: "rgb(15,23,42)" }}>{caption}</text>
                  </g>
                </g>
              );
            })}
          </g>
        )}
      </g>
      <rect x={rect.x} y={rect.y} width={W} height={H} rx={16} fill="none" stroke="#e7e2d6" strokeWidth={2} />
    </g>
  );
}

/** The route drawn part to part (the path template): its newest leg grows as the camera travels it. */
function Route({ points, lastLeg }: { points: Array<{ x: number; y: number }>; lastLeg: number }) {
  if (!points.length) return null;
  const drawn = points.slice(0, -1);
  const last = points[points.length - 1];
  if (points.length >= 2) {
    const prev = points[points.length - 2];
    drawn.push({ x: prev.x + (last.x - prev.x) * lastLeg, y: prev.y + (last.y - prev.y) * lastLeg });
  } else drawn.push(last);
  const head = drawn[drawn.length - 1];
  const line = drawn.map((p) => `${p.x},${p.y}`).join(" ");
  return (
    <g>
      <polyline points={line} fill="none" style={{ stroke: "rgb(0,0,0)", strokeOpacity: 0.3 }} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={line} fill="none" style={{ stroke: "rgb(251,191,36)" }} strokeWidth={4.5} strokeDasharray="13 9" strokeLinecap="round" strokeLinejoin="round" />
      {points.slice(0, points.length - (lastLeg < 1 ? 1 : 0)).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={6} style={{ fill: "rgb(251,191,36)", stroke: "rgb(31,41,55)" }} strokeWidth={2} />)}
      <circle cx={head.x} cy={head.y} r={8.5} style={{ fill: "rgb(253,230,138)", stroke: "rgb(180,83,9)" }} strokeWidth={3} />
    </g>
  );
}

const TAG_H = 30;

/** Labels popping in beside their parts, each placed clear of the ones before it and inside the picture. */
export function Labels({ items, rect }: { items: Array<{ id: string; text: string; appear: number; b: Rect; /** The part's own point, when known. */ at?: { x: number; y: number } }>; rect: Rect }) {
  const placed: Rect[] = [];
  return (
    <>
      {items.map(({ id, text, appear, b, at }) => {
        const tw = text.length * 9.2 + 28;
        // The dot on the part itself: its checked point (a tall box's centre can sit on a neighbour).
        const cx = at?.x ?? b.x + b.w / 2;
        const cy = at?.y ?? b.y + b.h / 2;
        const clampX = (x: number) => Math.min(Math.max(x, rect.x + tw / 2 + 6), rect.x + rect.w - tw / 2 - 6);
        const clampY = (y: number) => Math.min(Math.max(y, rect.y + 6), rect.y + rect.h - TAG_H - 6);
        const spots = [
          { x: clampX(cx), y: clampY(b.y - TAG_H - 10) },
          { x: clampX(cx), y: clampY(b.y + b.h + 10) },
          { x: clampX(b.x - tw / 2 - 12), y: clampY(cy - TAG_H / 2) },
          { x: clampX(b.x + b.w + tw / 2 + 12), y: clampY(cy - TAG_H / 2) },
          { x: clampX(cx), y: clampY(b.y - TAG_H * 2 - 16) },
        ];
        const clash = (s: { x: number; y: number }) => placed.some((p) => Math.abs(p.x + p.w / 2 - s.x) < (p.w + tw) / 2 + 5 && Math.abs(p.y - s.y) < TAG_H + 4);
        const spot = spots.find((s) => !clash(s)) ?? spots[0];
        placed.push({ x: spot.x - tw / 2, y: spot.y, w: tw, h: TAG_H });
        const below = spot.y > cy;
        const scale = 0.75 + 0.25 * appear;
        return (
          <g key={id} style={{ opacity: appear }}>
            <line x1={cx} y1={cy} x2={spot.x} y2={below ? spot.y : spot.y + TAG_H} style={{ stroke: "rgb(255,255,255)" }} strokeWidth={2.5} />
            <circle cx={cx} cy={cy} r={5 + 2.5 * appear} style={{ fill: "rgb(251,191,36)", stroke: "rgb(255,255,255)" }} strokeWidth={2.5} />
            <g transform={`translate(${spot.x} ${spot.y + TAG_H / 2}) scale(${scale}) translate(${-spot.x} ${-(spot.y + TAG_H / 2)})`}>
              <rect x={spot.x - tw / 2} y={spot.y} width={tw} height={TAG_H} rx={TAG_H / 2} style={{ fill: "rgb(255,255,255)" }} />
              <text x={spot.x} y={spot.y + 20.5} textAnchor="middle" fontSize={16.5} fontWeight={700} style={{ fill: "rgb(15,23,42)" }}>{text}</text>
            </g>
          </g>
        );
      })}
    </>
  );
}
