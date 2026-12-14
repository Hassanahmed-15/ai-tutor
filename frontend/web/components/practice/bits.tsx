"use client";

import type React from "react";
import type { Difficulty } from "./types";
import { MathText } from "@/components/MathText";
import { repairLatexCommands } from "@/lib/practice/jsonRepair";

/** The app font turns "(c)" into "©" with a ligature: off on the paper, where part labels and working must read exactly. */
export const EXACT: React.CSSProperties = { fontVariantLigatures: "none", fontFeatureSettings: '"liga" 0, "clig" 0, "calt" 0, "dlig" 0' };

const TAG: Record<Difficulty, string> = {
  easy: "border-[var(--success)]/40 bg-[var(--success-soft)] text-[var(--success)]",
  medium: "border-[var(--hud-cyan)]/40 bg-[var(--hud-cyan)]/[0.10] text-[var(--hud-cyan)]",
  hard: "border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]",
};

export function DifficultyTag({ level }: { level: Difficulty }) {
  return (
    <span className={`inline-flex h-5 items-center rounded-full border px-2 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] ${TAG[level]}`}>
      {level}
    </span>
  );
}

/**
 * "Aria is writing your test…" as a LOADER (owner, 2026-11-30: "remove 'She checks every answer twice…' and 'This is
 * taking longer than usual…', instead add a loader"): a spinning ring, the line, and a sweeping bar — the motion says
 * it is working, so no note is needed however long it takes. The ring and the sweep are the app's own
 * (`aria-boot-spin`, `.entry-sweep` in app/globals.css); with less motion asked for they stand still.
 */
export function Waiting({ line }: { line: string }) {
  return (
    <main className="hud-canvas hud-grain theme-glow flex min-h-screen items-center justify-center px-4 sm:px-6" data-practice-phase="waiting">
      <div className="flex flex-col items-center gap-6 text-center" role="status" aria-live="polite">
        <div className="relative grid size-16 place-items-center" aria-hidden="true">
          <span className="absolute inset-0 rounded-full border-[3px] border-[var(--hud-line)] border-t-[var(--hud-cyan)] motion-reduce:animate-none" style={{ animation: "aria-boot-spin 900ms linear infinite" }} />
          <span className="aria-breathe size-3 rounded-full bg-[var(--hud-cyan)]" />
        </div>
        <span className="font-display text-[1.6rem] italic text-[var(--hud-text)]">{line}</span>
        <div className="entry-sweep h-[3px] w-56 overflow-hidden rounded-full bg-[var(--hud-surface-2)]" aria-hidden="true">
          <div className="h-full w-1/3 rounded-full bg-[var(--hud-cyan)]" />
        </div>
      </div>
    </main>
  );
}

/**
 * Maths in exam text. Practice questions, schemes and feedback write every formula as `$…$` (docs/practice-exam.md),
 * but MathText only reads `$…$` as maths when it holds TeX (so "$5" stays money) — "$x+y=9$" showed raw. Here every
 * single-dollar span is maths: it is turned into \( … \) first; `$$ … $$` stays as it is.
 */
export function ExamMath({ text }: { text: string }) {
  // A model sometimes breaks the line or leaves a space right after "$" ("$\n\\mathrm{CH_2O}$", 2026-11-28): the pair may
  // span a line break, and what is inside is trimmed, so it still renders as maths.
  // A question saved with a garbled command ("\amma" for \gamma, a stray "[0m" from a terminal code) reads right too
  // (lib/practice/jsonRepair.ts): questions written before the repair are shown fixed, not in red.
  const fixed = repairLatexCommands(String(text ?? "").replace(/\x1b?\[[0-9;]*m(?=\s*\$|\s*\\\))/g, ""));
  const tex = fixed.replace(/(?<!\$)\$(?!\$)([^$]{1,400}?)(?<!\$)\$(?!\$)/g, (_, m: string) => `\\(${m.replace(/\s+/g, " ").trim()}\\)`);
  return <MathText text={tex} />;
}
