"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Maximize, RotateCw, Sparkles, X } from "lucide-react";
import { INSET, WHOLE, moveCorner, rotateCorners, sameCorners, type Corners } from "@/lib/photos/crop";
import { rotatePhoto } from "@/lib/photos/client";

/**
 * THE CROP EDITOR (2026-12-03), shared by the phone capture and the computer's photo check. The ORIGINAL photo, fitted
 * to the screen, with the crop as four corner handles: drag one (finger or mouse; a magnifier shows what is under
 * the finger) or move a focused one with the arrow keys. "Auto" goes back to the page Aria found, "Whole photo"
 * keeps everything, "Rotate" turns the photo a quarter. Save hands back the corners (fractions of the photo, TL TR
 * BR BL) and, when it was turned, the turned photo; the caller sends both to the straightener, which flattens and
 * sharpens the page inside them.
 *
 * Self-contained colours (it is a dark photo viewer in either theme), no globals.css.
 */

const LABELS = ["Top-left corner", "Top-right corner", "Bottom-right corner", "Bottom-left corner"];
const ZOOM = 2.6;
const LOUPE = 116;

type Props = {
  photo: Blob;
  /** The crop now in use; null = none yet (the page was not found). */
  corners: Corners | null;
  /** The crop Aria found by itself, for "Auto"; null when it found no page. */
  auto: Corners | null;
  onSave: (result: { corners: Corners; photo?: Blob }) => void;
  onCancel: () => void;
};

export function CropEditor({ photo, corners, auto, onSave, onCancel }: Props) {
  const [blob, setBlob] = useState<Blob>(photo);
  const [turned, setTurned] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [pts, setPts] = useState<Corners>(corners ?? auto ?? INSET);
  const [autoNow, setAutoNow] = useState<Corners | null>(auto);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [rotating, setRotating] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an object URL is outside React: made with its blob, revoked with it
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Esc closes, as every dialog does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // The photo's rectangle on screen ("contain" in the stage, with room round it for the handles).
  const PAD = 22;
  const rect = (() => {
    if (!box || !natural) return null;
    const k = Math.min((box.w - PAD * 2) / natural.w, (box.h - PAD * 2) / natural.h);
    const w = natural.w * k;
    const h = natural.h * k;
    return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
  })();

  const toPhoto = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg || !rect) return null;
    const r = svg.getBoundingClientRect();
    return { x: (clientX - r.left) / rect.w, y: (clientY - r.top) / rect.h };
  }, [rect]);

  const onPointerDown = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    svgRef.current?.setPointerCapture(e.pointerId);
    setDrag(i);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const p = toPhoto(e.clientX, e.clientY);
    if (p) setPts((c) => moveCorner(c, drag, p.x, p.y));
  };
  const endDrag = () => setDrag(null);

  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.02 : 0.005;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    setPts((c) => moveCorner(c, i, c[i * 2] + d[0], c[i * 2 + 1] + d[1]));
  };

  const rotate = async () => {
    if (rotating) return;
    setRotating(true);
    try {
      const next = await rotatePhoto(blob, 1);
      setBlob(next);
      setNatural(null);
      setTurned((t) => (t + 1) % 4);
      setPts((c) => rotateCorners(c, 1));
      setAutoNow((a) => (a ? rotateCorners(a, 1) : a));
    } finally {
      setRotating(false);
    }
  };

  const save = () => onSave({ corners: pts, ...(turned ? { photo: blob } : {}) });

  const P = (i: number) => (rect ? { x: pts[i * 2] * rect.w, y: pts[i * 2 + 1] * rect.h } : { x: 0, y: 0 });
  const quad = [0, 1, 2, 3].map(P);
  const loupeAt = drag !== null && rect ? P(drag) : null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Crop the page" className="fixed inset-0 z-[90] flex flex-col bg-[#0b0b0f] text-white" style={{ touchAction: "none" }}>
      <div className="flex shrink-0 items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={onCancel} className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[0.92rem] text-white/80 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a78bfa]">
          <X size={18} aria-hidden="true" /> Cancel
        </button>
        <p className="flex-1 text-center text-[0.95rem] font-semibold">Drag the corners to the page</p>
        <button type="button" onClick={save} disabled={!natural || rotating} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#8b5cf6] px-4 text-[0.92rem] font-semibold text-white hover:bg-[#7c3aed] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
          <Check size={18} aria-hidden="true" /> Save
        </button>
      </div>

      <div ref={stageRef} className="relative min-h-0 flex-1 select-none overflow-hidden">
        {src && (
          // eslint-disable-next-line @next/next/no-img-element -- the student's own photo, in this browser
          <img
            src={src}
            alt="Your photo"
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            className="pointer-events-none absolute"
            style={rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : { opacity: 0 }}
          />
        )}
        {rect && (
          <svg
            ref={svgRef}
            className="absolute overflow-visible"
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, touchAction: "none" }}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {/* Outside the crop dimmed: the photo's rectangle with the crop cut out of it. */}
            <path
              d={`M0 0H${rect.w}V${rect.h}H0Z M${quad.map((p) => `${p.x} ${p.y}`).join(" L")} Z`}
              fillRule="evenodd"
              fill="rgba(0,0,0,0.58)"
            />
            <polygon points={quad.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#c4b5fd" strokeWidth={2} />
            {quad.map((p, i) => (
              <g
                key={i}
                role="slider"
                tabIndex={0}
                aria-label={LABELS[i]}
                aria-valuetext={`${Math.round(pts[i * 2] * 100)}% across, ${Math.round(pts[i * 2 + 1] * 100)}% down`}
                onPointerDown={onPointerDown(i)}
                onKeyDown={onKey(i)}
                className="cursor-grab outline-none [&:focus-visible>circle:last-child]:stroke-[#facc15]"
              >
                <circle cx={p.x} cy={p.y} r={26} fill="transparent" />
                <circle cx={p.x} cy={p.y} r={drag === i ? 13 : 11} fill="rgba(139,92,246,0.35)" stroke="#fff" strokeWidth={3} />
              </g>
            ))}
          </svg>
        )}
        {/* What is under the finger, magnified, on the side away from it. */}
        {loupeAt && rect && src && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-3 overflow-hidden rounded-full border-[3px] border-white shadow-xl"
            style={{
              width: LOUPE,
              height: LOUPE,
              ...(rect.x + loupeAt.x < (box?.w ?? 0) / 2 ? { right: 12 } : { left: 12 }),
              backgroundImage: `url(${src})`,
              backgroundRepeat: "no-repeat",
              backgroundSize: `${rect.w * ZOOM}px ${rect.h * ZOOM}px`,
              backgroundPosition: `${LOUPE / 2 - loupeAt.x * ZOOM}px ${LOUPE / 2 - loupeAt.y * ZOOM}px`,
              backgroundColor: "#000",
            }}
          >
            <span className="absolute left-1/2 top-1/2 h-5 w-px -translate-x-1/2 -translate-y-1/2 bg-[#facc15]" />
            <span className="absolute left-1/2 top-1/2 h-px w-5 -translate-x-1/2 -translate-y-1/2 bg-[#facc15]" />
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
        <Tool onClick={() => setPts(autoNow ?? INSET)} active={Boolean(autoNow) && sameCorners(pts, autoNow)} disabled={!autoNow}>
          <Sparkles size={16} aria-hidden="true" /> Auto
        </Tool>
        <Tool onClick={() => setPts(WHOLE)} active={sameCorners(pts, WHOLE)}>
          <Maximize size={16} aria-hidden="true" /> Whole photo
        </Tool>
        <Tool onClick={() => void rotate()} disabled={rotating}>
          <RotateCw size={16} aria-hidden="true" /> Rotate
        </Tool>
      </div>
    </div>
  );
}

function Tool({ children, onClick, active, disabled }: { children: React.ReactNode; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[0.88rem] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a78bfa] ${active ? "border-[#c4b5fd] bg-white/15 text-white" : "border-white/25 text-white/85 hover:bg-white/10"}`}
    >
      {children}
    </button>
  );
}
