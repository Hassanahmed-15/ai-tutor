"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Crop, X } from "lucide-react";

/**
 * CROP A PAGE PHOTO BEFORE IT IS SENT (owner, 2026-11-30: "after taking the image the user should be given an option to
 * crop the image — wherever there is a QR code scanner"). Every QR code in the app opens the same phone page
 * (components/capture/PhoneCapture.tsx), so this one step serves lessons, the chat planner, practice material and
 * practice answers alike.
 *
 * The photo is shown whole; a frame with corner and edge handles is dragged with a finger (or the frame itself moved).
 * The result is in photo coordinates, 0–1 on each side, so the caller crops the full-resolution image, not the preview.
 */
export type CropBox = { x: number; y: number; w: number; h: number };
const MIN = 0.08;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export function CropPhoto({ src, page, remaining, onDone, onCancel }: {
  src: string;
  /** The page this photo will be ("Page 2"), and how many more are waiting after it (gallery picks). */
  page: number;
  remaining: number;
  /** null: the whole photo. */
  onDone: (box: CropBox | null) => void;
  onCancel: () => void;
}) {
  const [box, setBox] = useState<CropBox>({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ handle: Handle; x: number; y: number; start: CropBox } | null>(null);
  /** Where the photo sits inside its box (object-contain), measured: the frame is drawn over exactly that. */
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Where the photo sits on screen (object-contain), for turning a finger's movement into photo coordinates.
  useEffect(() => {
    const el = imgRef.current;
    if (!el) return;
    const measure = () => setRect({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("orientationchange", measure);
    return () => { ro.disconnect(); window.removeEventListener("orientationchange", measure); };
  }, [src]);

  const start = (handle: Handle, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { handle, x: e.clientX, y: e.clientY, start: box };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !rect) return;
    const dx = (e.clientX - d.x) / rect.width;
    const dy = (e.clientY - d.y) / rect.height;
    const s = d.start;
    let { x, y, w, h } = s;
    if (d.handle === "move") {
      x = clamp(s.x + dx, 0, 1 - s.w);
      y = clamp(s.y + dy, 0, 1 - s.h);
    } else {
      if (d.handle.includes("w")) { const nx = clamp(s.x + dx, 0, s.x + s.w - MIN); w = s.w + (s.x - nx); x = nx; }
      if (d.handle.includes("e")) w = clamp(s.w + dx, MIN, 1 - s.x);
      if (d.handle.includes("n")) { const ny = clamp(s.y + dy, 0, s.y + s.h - MIN); h = s.h + (s.y - ny); y = ny; }
      if (d.handle.includes("s")) h = clamp(s.h + dy, MIN, 1 - s.y);
    }
    setBox({ x, y, w, h });
  };
  const end = () => { drag.current = null; };

  const whole = box.x <= 0.005 && box.y <= 0.005 && box.w >= 0.99 && box.h >= 0.99;
  const handles: Array<{ h: Handle; style: React.CSSProperties }> = [
    { h: "nw", style: { left: 0, top: 0, transform: "translate(-50%,-50%)" } },
    { h: "ne", style: { right: 0, top: 0, transform: "translate(50%,-50%)" } },
    { h: "sw", style: { left: 0, bottom: 0, transform: "translate(-50%,50%)" } },
    { h: "se", style: { right: 0, bottom: 0, transform: "translate(50%,50%)" } },
    { h: "n", style: { left: "50%", top: 0, transform: "translate(-50%,-50%)" } },
    { h: "s", style: { left: "50%", bottom: 0, transform: "translate(-50%,50%)" } },
    { h: "w", style: { left: 0, top: "50%", transform: "translate(-50%,-50%)" } },
    { h: "e", style: { right: 0, top: "50%", transform: "translate(50%,-50%)" } },
  ];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--page)]" role="dialog" aria-modal="true" aria-label={`Crop page ${page}`}>
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <div>
          <p className="text-[1.05rem] font-semibold text-[var(--hud-text)]">Crop page {page}</p>
          <p className="text-[0.8rem] text-[var(--hud-text-dim)]">Drag the corners to keep only the page{remaining > 0 ? ` · ${remaining} more after this` : ""}</p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Cancel this photo" className="grid size-10 place-items-center rounded-full text-[var(--hud-text-dim)] hover:bg-[var(--hud-surface-2)]">
          <X size={20} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1 select-none px-4 py-3" style={{ touchAction: "none" }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <div className="relative mx-auto flex h-full w-full items-center justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local photo the student just took, shown as it is */}
          <img ref={imgRef} src={src} alt="" draggable={false} className="max-h-full max-w-full object-contain" onLoad={(e) => { const el = e.currentTarget; setRect({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }); }} />
          {rect && (
            <div
              className="pointer-events-none absolute"
              style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
            >
              {/* The part cut away is dimmed — inside the photo only, so the buttons below stay bright. */}
              <div className="absolute inset-0 overflow-hidden">
                <div className="absolute" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`, boxShadow: "0 0 0 9999px rgba(9,8,17,0.62)" }} />
              </div>
              {/* The frame is what is kept. */}
              <div
                className="pointer-events-auto absolute cursor-move border-2 border-[var(--accent)]"
                style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
                onPointerDown={(e) => start("move", e)}
              >
                {handles.map(({ h, style }) => (
                  <span
                    key={h}
                    onPointerDown={(e) => start(h, e)}
                    aria-hidden="true"
                    className={`absolute grid place-items-center ${h.length === 2 ? "size-9" : "size-8"}`}
                    style={style}
                  >
                    <span className={`block rounded-full border-2 border-white bg-[var(--accent)] ${h.length === 2 ? "size-5" : "size-3.5"}`} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 px-4 pb-6 pt-2">
        <button type="button" onClick={() => onDone(null)} className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--hud-line-strong)] px-4 py-3.5 text-[0.95rem] font-semibold text-[var(--hud-text)]">
          Use whole photo
        </button>
        <button type="button" onClick={() => onDone(whole ? null : box)} className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 py-3.5 text-[0.95rem] font-semibold text-[var(--accent-on)]">
          {whole ? <Check size={18} /> : <Crop size={18} />} {whole ? "Use photo" : "Crop & use"}
        </button>
      </div>
    </div>
  );
}
