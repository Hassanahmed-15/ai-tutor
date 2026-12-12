"use client";

/**
 * THE LESSON, SEEN AS IT IS MADE (Lesson Studio; owner 2026-12-10: "I want to see each slide being made — it takes 5
 * minutes"). Every board of the lesson in a grid from the start: a finished board shows itself (drawn still, the real
 * board), the one being made says so and shimmers, the rest wait their turn. A narrated-slides lesson shows each slide's
 * own picture at once, marked "Explaining…" until Aria's words for it are ready. A finished board opens the preview there.
 */
import { Check, Loader2, Play, RotateCcw } from "lucide-react";
import { CANVAS_CSS, CanvasPanel } from "@/components/canvas/CanvasPanel";
import { layoutPanel } from "@/lib/canvas/layout";
import { PANEL_H, PANEL_W, type CanvasBoardSpec } from "@/lib/canvas/types";
import type { Beat } from "@/lib/lessonContent";
import { chalkCss } from "@/lib/canvas/theme";
import { BOARD_FONT_FACES, BOARD_FONT_FAMILY, BOARD_FONT_STACK } from "@/lib/anim/boardFont";

/** The player's own board styling (components/canvas/LessonCanvas.tsx): its font and the slate's colour swaps. Without it a
 * still board drew paper colours with chalk ink — a cream board with faint writing (owner 2026-12-12). */
const THUMB_CSS = BOARD_FONT_FACES.map((f) => `@font-face{font-family:"${BOARD_FONT_FAMILY}";src:url("${f.url}") format("truetype");font-weight:${f.weight};font-display:swap;}`).join("") + CANVAS_CSS + chalkCss();

export type BuildCard = { index: number; title: string; state: "ready" | "making" | "waiting" | "failed"; beat?: Beat; image?: string; /** A slide drawn or changed in the studio chat. */ made?: "added" | "changed" | null };

function specOf(beat: Beat | undefined): CanvasBoardSpec | null {
  const op = (beat?.draw?.ops ?? []).find((o) => (o as { kind?: string }).kind === "canvasBoard") as { spec?: CanvasBoardSpec } | undefined;
  return op?.spec ?? null;
}

/** A finished board, drawn whole and still (the board's own renderer, nothing animating). */
export function BoardThumb({ beat }: { beat: Beat }) {
  const spec = specOf(beat);
  if (!spec) return <div className="grid h-full place-items-center px-3 text-center text-[0.8rem] text-[var(--hud-text-dim)]">{beat.title}</div>;
  let layout: ReturnType<typeof layoutPanel> | null = null;
  try { layout = layoutPanel(spec); } catch { layout = null; }
  if (!layout) return <div className="grid h-full place-items-center px-3 text-center text-[0.8rem]">{beat.title}</div>;
  return (
    <svg viewBox={`0 0 ${PANEL_W} ${PANEL_H}`} className="h-full w-full" aria-hidden="true" style={{ fontFamily: BOARD_FONT_STACK }}>
      <style>{THUMB_CSS}</style>
      <defs>
        <radialGradient id="cv-slate-light" cx="45%" cy="30%" r="75%"><stop offset="0%" stopColor="#ffffff" stopOpacity={0.07} /><stop offset="100%" stopColor="#000000" stopOpacity={0.12} /></radialGradient>
      </defs>
      <g className="cv-chalk cv-settled">
        <CanvasPanel layout={layout} spec={spec} shownThrough={1e6} sentenceProgress={1} live={false} reducedMotion theme="chalk" vars={{}} carryFrom={{}} />
      </g>
    </svg>
  );
}

export function BuildView({ title, cards, total, complete, onOpen, onPreview, onRetry }: { title: string; cards: BuildCard[]; total: number; complete: boolean; onOpen: (index: number) => void; onPreview: () => void; /** Make the missing ones again (narrated slides). */ onRetry?: () => void }) {
  const ready = cards.filter((c) => c.state === "ready").length;
  const making = cards.find((c) => c.state === "making");
  return (
    <div className="flex h-full min-h-0 flex-col" data-build-view="">
      <div className="flex flex-wrap items-center gap-3 px-6 pb-3 pt-6">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[1.35rem] font-bold">{title}</h2>
          <p className="mt-0.5 flex items-center gap-2 text-[0.9rem] text-[var(--text-muted)]" data-build-progress="">
            {complete ? <><Check size={15} className="text-[var(--accent)]" aria-hidden="true" /> All {total} ready</> : <><Loader2 size={14} className="animate-spin text-[var(--accent)]" aria-hidden="true" /> {ready} of {total || "?"} ready{making ? ` · making “${making.title}”` : ""}</>}
          </p>
          {!complete && total > 0 && <div className="mt-2 h-1.5 w-full max-w-[360px] overflow-hidden rounded-full bg-[var(--surface-2)]"><div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-700" style={{ width: `${Math.round((ready / total) * 100)}%` }} /></div>}
        </div>
        {onRetry && cards.some((c) => c.state === "failed") && (
          <button type="button" onClick={onRetry} className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] px-4 py-2.5 text-[0.9rem] hover:border-[var(--accent)]" data-build-retry="">
            <RotateCcw size={15} aria-hidden="true" /> Try the missing ones again
          </button>
        )}
        {ready > 0 && (
          <button type="button" onClick={onPreview} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-studio-preview="">
            <Play size={16} aria-hidden="true" /> Preview
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4" aria-label="Boards">
          {cards.map((c) => (
            <li key={c.index} data-build-card={c.state}>
              <button type="button" disabled={c.state !== "ready"} onClick={() => onOpen(c.index)} className="group block w-full text-left disabled:cursor-default">
                <div className={`relative aspect-[1000/560] overflow-hidden rounded-xl border ${c.state === "ready" ? "border-[var(--border)] group-hover:border-[var(--accent)]" : c.state === "making" ? "border-[var(--accent)]" : "border-dashed border-[var(--border)]"} bg-[#0b0b12]`}>
                  {c.image ? (
                    // A narrated slide: the teacher's own slide, from the start.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.image} alt="" className={`h-full w-full object-contain ${c.state === "ready" ? "" : "opacity-60"}`} />
                  ) : c.state === "ready" && c.beat ? (
                    <BoardThumb beat={c.beat} />
                  ) : (
                    <div className={`h-full w-full ${c.state === "making" ? "animate-pulse bg-[linear-gradient(110deg,transparent_30%,rgba(139,92,246,0.18)_50%,transparent_70%)]" : ""}`} />
                  )}
                  {c.made && <span className="absolute right-2 top-2 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[0.66rem] font-bold text-[var(--accent-on)]" data-build-made={c.made}>{c.made === "added" ? "New" : "Changed"}</span>}
                  {c.state === "making" && <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-black/60 px-2.5 py-1.5 text-[0.75rem] text-white"><Loader2 size={12} className="animate-spin" aria-hidden="true" /> {c.image ? "Explaining…" : "Drawing…"}</span>}
                  {c.state === "ready" && <span className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100"><Play size={26} className="text-white" aria-hidden="true" /></span>}
                  {c.state === "failed" && <span className="absolute inset-x-0 bottom-0 bg-[var(--danger)] px-2.5 py-1 text-[0.75rem] text-white">Could not be made</span>}
                </div>
                {/* The board's number beside its name, not on the picture: there it covered the start of the board's own heading. */}
                <p className={`mt-1.5 flex items-start gap-1.5 text-[0.85rem] ${c.state === "waiting" ? "text-[var(--text-faint)]" : ""}`}>
                  <span className={`mt-px grid size-5 shrink-0 place-items-center rounded-full text-[0.68rem] font-bold tabular-nums ${c.state === "ready" ? "bg-[var(--accent)] text-[var(--accent-on)]" : "bg-[var(--surface-2)] text-[var(--text-muted)]"}`}>{c.index + 1}</span>
                  <span className="line-clamp-2">{c.title}</span>
                </p>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
