"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { AriaAvatar } from "./AriaAvatar";
import { DotAvatar, type DotGaze } from "./DotAvatar";
import { TutorAvatar, type TutorMotion } from "./TutorAvatar";
import type { TutorKey } from "@/lib/avatar/tutorFace";
import type { AvatarState } from "@/lib/avatar/face";
import { arcPoint, beam, covers, distanceTo, FLIGHT_GAP_S, FLY_S, gazeAt, HOP_GAP_S, LINGER_S, parkingSpot, REACH, RETURN_S, union, type Pt, type Rect } from "@/lib/avatar/dotFlight";
import { pointTarget, setDotPointer } from "@/lib/avatar/pointTarget";
import { restSpot } from "@/lib/canvas/renderFit";

/**
 * ARIA AT THE BOARD. Not a video tile in a box: she stands at the lower right of the board like a
 * teacher at the edge of her slide. Pointer events pass through, so nothing under her is lost.
 *
 * Two looks: "dot" (the cartoon orb, components/avatar/DotAvatar.tsx; the default) and "real" (the
 * photoreal head, components/avatar/AriaAvatar.tsx).
 *
 * She never covers a question, asked or answered:
 *  - "beside-panel": the questions panel is open. She stands just left of it, measured from its own
 *    edge, so the conversation and its input box are never under her.
 *  - "pip": a question is on the board (a checkpoint, a quiz) or she is drawing an answer there. She
 *    steps back to a small picture in the board's top-right corner and returns when it is done.
 *
 * DOT POINTS (`flies`, board mode only). When the board names one specific thing — the lesson
 * canvas publishes its pen target (lib/avatar/pointTarget.ts) — Dot flies to stand BESIDE it and
 * points with her eyes and a thin beam; the board draws the ring or highlighter itself. Rules and
 * their sources: lib/avatar/dotFlight.ts. Reduced motion: she stays home and only looks.
 *
 * THE 3D TUTOR (look "tutor", owner 2026-12-06): Hassan, Zara or Sana, the one that matches the
 * lesson's teacher (lib/avatar/tutorFace.ts). The same flights, but she WALKS onto the board: she
 * stands beside what is named, turns to it and presents it, talks with her hands, and walks back to
 * her corner (components/avatar/TutorAvatar.tsx reads where she is going from `motion`).
 */
export type BoardAvatarMode = "board" | "beside-panel" | "pip";
export type AvatarLook = "dot" | "real" | "tutor";

/** The tutor is a standing figure: her box at home (px) and the size she is measured as when parked. */
const TUTOR_W = 152;
const TUTOR_H = 256;

/** Dot's size at home and while she is away pointing (px). */
const HOME_PX = 164;
/** ~100 px while she travels and points: small enough not to crowd the board. */
const AWAY_SCALE = 0.62;

export function BoardAvatar({
  state,
  mode,
  board,
  panel,
  onUnavailable,
  look = "dot",
  flies = true,
  tutor = "sana",
}: {
  state: AvatarState;
  mode: BoardAvatarMode;
  /** The teaching board's element. */
  board: RefObject<HTMLElement | null>;
  /** The questions panel's element, when it is open. */
  panel: RefObject<HTMLElement | null>;
  onUnavailable?: () => void;
  look?: AvatarLook;
  /** Dot may leave her corner to point at what the board names. */
  flies?: boolean;
  /** Which 3D tutor, for look "tutor". */
  tutor?: TutorKey;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ right: number; top?: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const parent = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      if (!parent) return;
      const p = panel.current?.getBoundingClientRect();
      const panelLeft = p && p.width > 0 ? p.left : Infinity;
      if (mode === "beside-panel" && panelLeft < Infinity) {
        setPlace({ right: Math.max(8, parent.right - panelLeft + 12) });
        return;
      }
      const b = board.current?.getBoundingClientRect();
      if (mode === "pip" && b) {
        // The board's top-right corner, or the part of it the panel does not cover.
        const edge = Math.min(b.right, panelLeft - 6);
        setPlace({ right: Math.max(8, parent.right - edge + 10), top: Math.max(8, b.top - parent.top + 10) });
        return;
      }
      setPlace(null);
    };
    measure();
    // The panel slides in over ~300 ms: measure again once it has arrived.
    const late = window.setTimeout(measure, 380);
    const ro = new ResizeObserver(measure);
    for (const n of [el.offsetParent, board.current, panel.current]) if (n) ro.observe(n as Element);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(late);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mode, board, panel]);

  const small = mode === "pip";
  const anchorClass = `pointer-events-none absolute z-30 hidden transition-[right,top,bottom] duration-500 ease-out md:block ${place ? "" : "bottom-[4.75rem] right-2 lg:right-4"}`;
  const anchorStyle = place ? { right: place.right, ...(place.top !== undefined ? { top: place.top } : { bottom: "4.75rem" }) } : undefined;

  if (look === "real") {
    return (
      <div ref={ref} className={anchorClass} style={anchorStyle}>
        <div
          aria-hidden="true"
          className={`absolute left-1/2 top-[58%] -z-10 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[opacity,width,height] duration-500 ${small ? "size-[8rem]" : "size-[16rem]"}`}
          style={{ background: "radial-gradient(circle, var(--hud-cyan-glow) 0%, rgba(0,0,0,0) 68%)", opacity: state === "speaking" ? 1 : state === "listening" ? 0.55 : 0.25 }}
        />
        <AriaAvatar
          state={state}
          transparent
          className={`transition-[width,height] duration-500 ease-out ${small ? "h-[9.5rem] w-[7.5rem]" : "h-[19rem] w-[15rem] lg:h-[21rem] lg:w-[16.5rem]"}`}
          onUnavailable={onUnavailable}
        />
      </div>
    );
  }
  return <DotAtBoard anchorRef={ref} anchorClass={anchorClass} anchorStyle={anchorStyle} state={state} mode={mode} board={board} panel={panel} flies={flies} small={small} tutor={look === "tutor" ? tutor : null} onUnavailable={onUnavailable} />;
}

type Phase = "home" | "fly" | "parked" | "return";

function DotAtBoard({
  anchorRef,
  anchorClass,
  anchorStyle,
  state,
  mode,
  board,
  panel,
  flies,
  small,
  tutor,
  onUnavailable,
}: {
  anchorRef: RefObject<HTMLDivElement | null>;
  anchorClass: string;
  anchorStyle?: CSSProperties;
  state: AvatarState;
  mode: BoardAvatarMode;
  board: RefObject<HTMLElement | null>;
  panel: RefObject<HTMLElement | null>;
  flies: boolean;
  small: boolean;
  /** The 3D tutor instead of Dot (she walks where Dot flies). */
  tutor: TutorKey | null;
  onUnavailable?: () => void;
}) {
  const flyerRef = useRef<HTMLDivElement>(null);
  const motion = useRef<TutorMotion>({ walking: false, dir: 0, face: 0, atBoard: false });
  // Sizes she is measured by: Dot is a 164 px ball; the tutor a standing figure (her height counts).
  const isTutor = tutor !== null;
  const HOME = isTutor ? (TUTOR_W + TUTOR_H) / 2 : HOME_PX;
  const AWAY = isTutor ? TUTOR_H * AWAY_SCALE * 0.9 : HOME_PX * AWAY_SCALE;
  const beamRef = useRef<SVGSVGElement>(null);
  const gaze = useRef<DotGaze>(null);
  const [parked, setParked] = useState(false);
  const modeRef = useRef(mode);
  const fliesRef = useRef(flies);
  useEffect(() => {
    modeRef.current = mode;
    fliesRef.current = flies;
  }, [mode, flies]);

  // While Dot can point, the board leaves its pen body out (it used to sit on what it showed).
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setDotPointer(flies && mode === "board" && !reduced);
    return () => setDotPointer(false);
  }, [flies, mode]);

  useEffect(() => {
    const anchor = anchorRef.current;
    const flyer = flyerRef.current;
    const svg = beamRef.current;
    if (!anchor || !flyer || !svg) return;
    const line = svg.querySelector("line") as SVGLineElement;
    const tip = svg.querySelector("circle") as SVGCircleElement;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let phase: Phase = "home";
    let key = "";
    let pos: Pt | null = null;          // her centre on screen while away
    let from: Pt = { x: 0, y: 0 };
    let to: Pt = { x: 0, y: 0 };
    let rel: Pt = { x: 0, y: 0 };       // parked spot relative to the target's centre (follows the camera)
    let started = 0;
    let pending = false;                // a target named whose flight is still to be decided
    let flightKey = "";                 // the target the current flight set off for
    let shown = 1;                      // the size she was last drawn at
    let fromScale = 1;                  // her size when the current flight began
    let lastDepart = -Infinity;
    let lastMove = -Infinity;
    let lostAt: number | null = null;
    let arrivedAt = 0;
    let beamOn = 0;
    let wasParked = false;
    let lastMs = performance.now();

    const rectOf = (el: Element): Rect => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const homeCentre = (): Pt => {
      const r = anchor.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    // What is on the board being taught: every board of the lecture stays on the canvas, and with
    // the first 400 texts read off the whole canvas, a late board's words (an exam board's, a
    // compare board's cards) were never measured at all (audit 2026-10-17).
    const liveBoard = (b: Element): Element => b.querySelector('[data-live="true"]') ?? b;
    // The canvas's own HTML on top of the board — task cards, camera buttons — and the questions panel.
    const uiOn = (b: Element): Rect[] => {
      const out: Rect[] = [];
      const nodes = b.querySelectorAll("[data-card], button, [role='radiogroup'], label");
      for (let i = 0; i < nodes.length && i < 80; i++) {
        const r = nodes[i].getBoundingClientRect();
        if (r.width > 2 && r.height > 2) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
      const p = panel.current?.getBoundingClientRect();
      if (p && p.width > 2) out.push({ x: p.left, y: p.top, w: p.width, h: p.height });
      return out;
    };
    const inkOn = (b: Element): Rect[] => {
      const out: Rect[] = [];
      // A teacher's slide is one picture over the whole board: its words are its parts (SlideReveal marks each with
      // data-slide-ink), not the picture — counted whole, every spot "covered words" and she stayed in her corner.
      const nodes = b.querySelectorAll("text, foreignObject, img, image, [data-slide-ink]");
      for (let i = 0; i < nodes.length && i < 400; i++) {
        if (nodes[i].tagName.toLowerCase() === "image" && nodes[i].closest("[data-slide-reveal]")) continue;
        const r = nodes[i].getBoundingClientRect();
        if (r.width > 2 && r.height > 2) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
      // Arrows too, as small boxes along each line (a whole diagonal arrow's bounding box would wall
      // off empty board): she sat on an arrow between two boxes (audit 2026-10-17).
      const lines = b.querySelectorAll("[data-arrow] path");
      for (let i = 0; i < lines.length && i < 40; i++) {
        const path = lines[i] as SVGPathElement;
        const ctm = path.getScreenCTM?.();
        const total = typeof path.getTotalLength === "function" ? path.getTotalLength() : 0;
        if (!ctm || !(total > 0)) continue;
        for (let k = 0; k <= 10; k++) {
          const p = path.getPointAtLength((total * k) / 10);
          const x = ctm.a * p.x + ctm.c * p.y + ctm.e, y = ctm.b * p.x + ctm.d * p.y + ctm.f;
          out.push({ x: x - 8, y: y - 8, w: 16, h: 16 });
        }
      }
      return out;
    };
    // Filled boxes smaller than the board itself: code listings, tables, cards.
    const cardsOn = (b: Element, bounds: Rect): Rect[] => {
      const out: Rect[] = [];
      const nodes = b.querySelectorAll("rect");
      for (let i = 0; i < nodes.length && i < 600; i++) {
        const n = nodes[i];
        const fill = n.getAttribute("fill");
        if (!fill || fill === "none" || fill === "transparent" || n.getAttribute("fill-opacity") === "0") continue;
        const r = n.getBoundingClientRect();
        if (r.width < 24 || r.height < 16 || r.width * r.height > bounds.w * bounds.h * 0.4) continue;
        out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
      return out;
    };
    // A drawn figure or a graph's plot is one obstacle she never stands on — kept even when the part
    // she points at is inside it (she sat on the carrier protein she was explaining, 2026-10-17).
    const figuresOn = (b: Element, bounds: Rect): Rect[] => {
      const out: Rect[] = [];
      const drawn = b.querySelectorAll("[data-figure]");
      for (let i = 0; i < drawn.length && i < 8; i++) {
        const r = drawn[i].getBoundingClientRect();
        if (r.width > 24 && r.height > 24 && r.width * r.height < bounds.w * bounds.h * 0.8) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
      return out;
    };
    const spotFor = (target: Rect, near: Pt, el: Element): Pt | null => {
      const b = board.current;
      if (!b) return null;
      // Inside the board panel the target belongs to (the chalkboard, not its frame or the page).
      const whole = rectOf(b);
      const panelEl = el.closest("[data-panel]");
      const p = panelEl ? rectOf(panelEl) : whole;
      const x0 = Math.max(whole.x, p.x) + 10, y0 = Math.max(whole.y, p.y) + 10;
      const x1 = Math.min(whole.x + whole.w, p.x + p.w) - 10, y1 = Math.min(whole.y + whole.h, p.y + p.h) - 10;
      const bounds = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
      const mine = (r: Rect) => !covers({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, 2, target);
      const root = panelEl ?? liveBoard(b);
      // A part inside a figure: she parks beside the whole figure (still pointing at the part).
      const figures = figuresOn(root, bounds);
      const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
      const figure = figures.find((r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h);
      // The figure and the part together: a part whose box sticks out of its figure (a margin label)
      // was covered by a spot beside the figure, so every frame she stepped aside to the same spot
      // and pulsed big-small-big (owner, 2026-10-21).
      const around = figure ? union(figure, target) : target;
      const got = parkingSpot(around, AWAY, bounds, [...inkOn(root).filter(mine), ...figures.filter((r) => r !== figure)], near, cardsOn(root, bounds).filter(mine));
      if (process.env.NODE_ENV !== "production") (window as unknown as { __tutorSpot?: unknown }).__tutorSpot = { target, bounds, size: AWAY, got };
      return got;
    };
    /*
     * WHERE THE TUTOR LOOKS AND GOES (owner, 2026-12-06: "most of the time it doesn't move … the user's attention
     * should be at the point where the teacher is teaching"). The pen only names a part on some sentences, so
     * the 3D tutor also follows what the sentence being said has just put on the board: every mark carries the
     * sentence that brings it (`data-s`), and the newest sentence's marks (not its heading) are what is being
     * taught right now. A pen target always comes first. Dot keeps the pen's targets only.
     */
    type Focus = { el: Element; key: string; els: Element[] };
    let sentenceFocus: Focus | null = null;
    let sentenceCheckedAt = -1;
    const newestMarks = (now: number): Focus | null => {
      if (now - sentenceCheckedAt < 0.25) return sentenceFocus && sentenceFocus.el.isConnected ? sentenceFocus : null;
      sentenceCheckedAt = now;
      const b = board.current;
      if (!b) return (sentenceFocus = null);
      const root = liveBoard(b);
      let best = -1;
      let els: Element[] = [];
      const nodes = root.querySelectorAll("[data-s]");
      for (let i = 0; i < nodes.length && i < 600; i++) {
        const n = nodes[i];
        if (n.getAttribute("data-kind") === "heading" || n.parentElement?.closest("[data-s]")) continue;
        const sv = Number(n.getAttribute("data-s"));
        if (!Number.isFinite(sv) || sv < best) continue;
        const r = n.getBoundingClientRect();
        if (r.width < 3 || r.height < 3) continue;
        if (sv > best) {
          best = sv;
          els = [];
        }
        els.push(n);
      }
      if (best < 0 || !els.length) return (sentenceFocus = null);
      // Several marks from one sentence: all of them, unless together they fill much of the board (then the last).
      const area = rectOf(root);
      const all = els.map(rectOf).reduce((u, r) => union(u, r));
      if (all.w * all.h > area.w * area.h * 0.4) els = [els[els.length - 1]];
      const key = `s${best}-${els.length}-${(els[0] as HTMLElement).dataset?.mark ?? ""}`;
      sentenceFocus = sentenceFocus?.key === key ? sentenceFocus : { el: els[0], key, els };
      return sentenceFocus;
    };
    const focusRect = (f: { el: Element; els?: Element[] }): Rect => (f.els && f.els.length > 1 ? f.els.map(rectOf).reduce((u, r) => union(u, r)) : rectOf(f.el));

    // A walk (the tutor) takes as long as the way is long, in a straight line; Dot's flight is a quick arc.
    let travelS = FLY_S;
    const walkSeconds = (a: Pt, b: Pt) => Math.max(0.6, Math.min(1.6, Math.hypot(b.x - a.x, b.y - a.y) / 650));
    const along = (a: Pt, b: Pt, k: number): Pt => {
      if (!isTutor) return arcPoint(a, b, k);
      const t = Math.max(0, Math.min(1, k));
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
    };

    const flyTo = (dest: Pt, now: number, target: Rect) => {
      from = pos ?? rest ?? homeCentre();
      to = dest;
      rel = { x: dest.x - (target.x + target.w / 2), y: dest.y - (target.y + target.h / 2) };
      started = now;
      travelS = isTutor ? walkSeconds(from, dest) : FLY_S;
      fromScale = shown;
      flightKey = key;
      phase = "fly";
    };

    // HER RESTING SPOT NEVER COVERS THE BOARD. The corner she rests in held the exam board's
    // "loses marks" line and a flow node in real lectures (audit 2026-10-17): when anything written,
    // drawn or carded is under her, she rests at the nearest clear spot on the board, smaller if she
    // must; on a full board, in the frame's corner where she covers least (lib/canvas/renderFit.ts).
    // In the corner picture (a question is up) she stays where she is put.
    let freeHome: { at: Pt; scale: number; covers?: boolean } | null = null;
    let homeCheckedAt = -1;
    const restingSpot = (now: number): { at: Pt; scale: number; covers?: boolean } => {
      const raw = homeCentre();
      const b = board.current;
      if (!b || modeRef.current === "pip") return { at: raw, scale: 1 };
      if (now - homeCheckedAt < 0.8) return freeHome ?? { at: raw, scale: 1 };
      homeCheckedAt = now;
      const whole = rectOf(b);
      const root = liveBoard(b);
      const area = rectOf(root);
      const busy = [...inkOn(root), ...cardsOn(root, area), ...figuresOn(root, area), ...uiOn(b)];
      const spot = restSpot(raw, HOME, { x: whole.x + 8, y: whole.y + 8, w: whole.w - 16, h: whole.h - 16 }, busy, AWAY_SCALE);
      freeHome = spot.scale === 1 && spot.at.x === raw.x && spot.at.y === raw.y ? null : spot;
      return spot;
    };
    // Where she is drawn at rest: her corner, or gliding to and from a spot clear of the board's
    // writing (a change of spot is a glide, not a jump).
    let rest: Pt | null = null;
    let restScale = 1;
    let restMs = performance.now();
    let gliding = false;
    const loop = (nowMs: number) => {
      const now = nowMs / 1000;
      const raw = homeCentre();
      const spot = restingSpot(now);
      const free = spot.at.x !== raw.x || spot.at.y !== raw.y || spot.scale !== 1;
      if (free) gliding = true;
      const ease = Math.min(1, (nowMs - restMs) / 260);
      restMs = nowMs;
      if (!gliding || !rest) {
        rest = spot.at;
        restScale = spot.scale;
      } else {
        rest = { x: rest.x + (spot.at.x - rest.x) * ease, y: rest.y + (spot.at.y - rest.y) * ease };
        restScale += (spot.scale - restScale) * ease;
        if (!free && Math.hypot(rest.x - spot.at.x, rest.y - spot.at.y) < 0.5 && Math.abs(restScale - 1) < 0.005) gliding = false;
      }
      const home = rest;
      const pen = pointTarget();
      const t: { el: Element; key: string; els?: Element[] } | null = pen ?? (isTutor && modeRef.current === "board" ? newestMarks(now) : null);
      const target = t ? focusRect(t) : null;
      if (process.env.NODE_ENV !== "production" && isTutor) (window as unknown as { __tutorFocus?: unknown }).__tutorFocus = target ? { ...target, from: pen ? "pen" : "sentence", key: t?.key } : null;
      const allowed = fliesRef.current && modeRef.current === "board" && !reduced && target !== null && target.w > 0;

      // A new thing named — or one named while a hop was too soon, retried until she may go: she used
      // to point at it from wherever she stood for the whole sentence (owner, 2026-10-21).
      if (t && t.key !== key) {
        key = t.key;
        lostAt = null;
        pending = true;
      }
      if (t && pending && allowed && target) {
        pending = false;
        if ((phase === "parked" || phase === "fly") && pos && !covers(pos, AWAY, target) && distanceTo(pos, target) < REACH) {
          // She can point at it from where she stands: a new beam, not another flight.
          rel = { x: pos.x - (target.x + target.w / 2), y: pos.y - (target.y + target.h / 2) };
          if (phase === "fly") to = pos;
        } else {
          const away = phase === "parked" || phase === "fly";
          // From her corner at most every FLIGHT_GAP_S; a hop while out at most every HOP_GAP_S,
          // unless she would be standing on the new target (she never covers what is named).
          const due = away ? now - lastMove >= HOP_GAP_S || (pos !== null && covers(pos, AWAY, target)) : now - lastDepart >= FLIGHT_GAP_S;
          const spot = due ? spotFor(target, pos ?? home, t.el) : null;
          if (!due) pending = true;
          if (spot) {
            if (!away) lastDepart = now;
            lastMove = now;
            flyTo(spot, now, target);
          } else if (phase === "parked" && pos) {
            // Too soon to hop: point from where she stands until she may go (mid-flight she lands first).
            rel = { x: pos.x - (target.x + target.w / 2), y: pos.y - (target.y + target.h / 2) };
          }
        }
      }
      if (!t) {
        if (phase !== "home" && phase !== "return") {
          lostAt ??= now;
          if (now - lostAt > LINGER_S) {
            from = pos ?? home;
            started = now;
            travelS = isTutor ? walkSeconds(from, home) : RETURN_S;
            phase = "return";
          }
        }
        key = "";
      }
      /*
       * OFF THE BOARD. Parked, she keeps her spot beside what she named as the camera moves — so when the camera goes
       * to the next slide she went with the old one, off the screen, and the "too soon to hop, point from here" rule
       * kept her there: 14 s with no tutor on slide 2 (owner 2026-12-10: "on the next slides she comes very late").
       * Out of sight, she walks straight back in beside what is being taught now — or to her corner until it has a spot.
       */
      if (phase === "parked" || phase === "fly") {
        const b = board.current ? rectOf(board.current) : null;
        const q = phase === "fly" ? to : pos;
        if (b && q && (q.x < b.x || q.x > b.x + b.w || q.y < b.y || q.y > b.y + b.h)) {
          const back = t && allowed && target ? spotFor(target, home, t.el) : null;
          if (back) {
            lastMove = now;
            pending = false;
            flyTo(back, now, target!);
          } else {
            from = pos ?? home;
            started = now;
            travelS = isTutor ? walkSeconds(from, home) : RETURN_S;
            phase = "return";
            pending = Boolean(t);
          }
        }
      }
      // A question came up, or flying was switched off: straight home.
      if ((modeRef.current !== "board" || !fliesRef.current) && (phase === "fly" || phase === "parked")) {
        from = pos ?? home;
        started = now;
        travelS = isTutor ? walkSeconds(from, home) : RETURN_S;
        phase = "return";
      }

      // Move.
      let scale = 1;
      if (phase === "fly") {
        // The target may move under the camera mid-flight: aim at where her spot is now.
        // Only the target she set off for: a newer one waiting its turn would get the old offset.
        if (target && t?.key === key && key === flightKey) to = { x: target.x + target.w / 2 + rel.x, y: target.y + target.h / 2 + rel.y };
        const k = (now - started) / travelS;
        pos = along(from, to, k);
        // Shrinks from the size she had when she set off: a hop while out stays small, never a jump
        // back to her corner size.
        scale = fromScale - (fromScale - AWAY_SCALE) * Math.min(1, k * 1.4);
        if (k >= 1) {
          phase = "parked";
          arrivedAt = now;
        }
      } else if (phase === "parked") {
        scale = AWAY_SCALE;
        if (target && t?.key === key) {
          const want = { x: target.x + target.w / 2 + rel.x, y: target.y + target.h / 2 + rel.y };
          if (covers(want, AWAY, target)) {
            // The camera zoomed and her spot now covers the target: step aside.
            const spot = t ? spotFor(target, want, t.el) : null;
            // Only to somewhere new: stepping "aside" to the spot she already stands on restarted
            // her flight every frame.
            if (spot && Math.hypot(spot.x - want.x, spot.y - want.y) > 4) flyTo(spot, now, target);
            else pos = want;
          } else pos = want;
        }
      } else if (phase === "return") {
        const k = (now - started) / travelS;
        pos = along(from, home, k);
        scale = AWAY_SCALE + (restScale - AWAY_SCALE) * Math.min(1, k);
        if (k >= 1) {
          phase = "home";
          pos = null;
        }
      } else scale = restScale;
      shown = scale;
      const at = pos ?? home;
      // Moved from where her corner really is (`raw`): measured from her resting spot instead, a
      // moved resting spot was never drawn at all and her flights landed off by the difference.
      const dx = at.x - raw.x, dy = at.y - raw.y;
      flyer.style.transform = pos || Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(scale - 1) > 0.005 ? `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${scale.toFixed(3)})` : "";
      // At rest over the writing (a full board has no clear spot): faded, so what is under her still reads
      // (QA report 2026-11-27: she sat on a flow diagram and on the maths).
      const fade = !pos && spot.covers ? "0.35" : "";
      if (flyer.style.opacity !== fade) flyer.style.opacity = fade;

      // Eyes on what is named, wherever she is; the beam only once she stands beside it.
      gaze.current = target ? gazeAt(at, target) : null;
      const showBeam = phase === "parked" && target && now - arrivedAt > 0.12;
      beamOn += ((showBeam ? 1 : 0) - beamOn) * Math.min(1, (nowMs - lastMs) / 90);
      lastMs = nowMs;
      const parent = svg.getBoundingClientRect();
      const b = showBeam && target ? beam(at, (AWAY) / (isTutor ? 3 : 2) - 10, target) : null;
      if (b && beamOn > 0.02) {
        line.setAttribute("x1", (b.from.x - parent.left).toFixed(1));
        line.setAttribute("y1", (b.from.y - parent.top).toFixed(1));
        line.setAttribute("x2", (b.to.x - parent.left).toFixed(1));
        line.setAttribute("y2", (b.to.y - parent.top).toFixed(1));
        tip.setAttribute("cx", (b.to.x - parent.left).toFixed(1));
        tip.setAttribute("cy", (b.to.y - parent.top).toFixed(1));
        svg.style.opacity = beamOn.toFixed(2);
      } else svg.style.opacity = "0";

      // What the 3D tutor does at this spot: walking (and which way), or showing (and on which side).
      const walkTo = phase === "fly" ? to : phase === "return" ? home : null;
      motion.current = {
        walking: phase === "fly" || phase === "return",
        dir: walkTo ? Math.sign(walkTo.x - at.x) : 0,
        face: phase === "parked" && target ? Math.sign(target.x + target.w / 2 - at.x) : 0,
        atBoard: phase === "parked",
      };

      const nowParked = phase === "parked";
      if (nowParked !== wasParked) {
        wasParked = nowParked;
        setParked(nowParked);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [anchorRef, board, panel, HOME, AWAY, isTutor]);

  const sizeClass = isTutor ? (small ? "h-[8.5rem] w-[5rem]" : "h-[16rem] w-[9.5rem]") : small ? "size-[6.5rem]" : "size-[10.25rem]";
  return (
    <>
      {/* The beam: a thin line of light from her to what she names, ending in a small dot. */}
      <svg ref={beamRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible" style={{ opacity: 0 }}>
        <line style={{ stroke: "var(--dot-trail)" }} strokeOpacity={0.75} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="1 6" />
        <circle r={3.5} style={{ fill: "var(--dot-trail)" }} />
      </svg>
      <div ref={anchorRef} className={anchorClass} style={anchorStyle}>
        <div ref={flyerRef} className={`${sizeClass} origin-center transition-[width,height,opacity] duration-500 ease-out will-change-transform`}>
          {tutor ? (
            <TutorAvatar tutor={tutor} state={state} motion={motion} onUnavailable={onUnavailable} className="h-full w-full drop-shadow-[0_8px_16px_rgba(0,0,0,0.45)]" />
          ) : (
            <DotAvatar state={state} gaze={gaze} still={parked} className="h-full w-full drop-shadow-[0_6px_18px_var(--dot-shadow)]" />
          )}
        </div>
      </div>
    </>
  );
}
