"use client";

import { MOODS, type VoiceMood } from "@/lib/teachers";

/**
 * THE VOICE'S MOOD (owner 2026-12-14): Normal, Excited, Funny or Calm — chosen in the teacher's voice settings (their
 * default) and again while making a lesson (that lesson only). It changes the lesson's words and how they are said
 * (lib/teachers.ts MOODS).
 */
export function MoodPicker({ value, onChange, disabled, size = "md", label = "Mood" }: { value: VoiceMood; onChange: (m: VoiceMood) => void; disabled?: boolean; size?: "sm" | "md"; label?: string }) {
  const sm = size === "sm";
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5" data-teach-mood="">
      {label && <span className={`${sm ? "text-[0.74rem]" : "text-[0.82rem]"} mr-0.5 font-semibold text-[var(--text-muted)]`}>{label}</span>}
      {MOODS.map((m) => {
        const on = m.key === value;
        return (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={on}
            title={m.hint}
            disabled={disabled}
            onClick={() => onChange(m.key)}
            data-mood={m.key}
            className={`rounded-full border ${sm ? "px-2 py-0.5 text-[0.74rem]" : "px-3 py-1 text-[0.84rem]"} font-semibold transition-colors disabled:opacity-50 ${on ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-on)]" : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)]"}`}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}
