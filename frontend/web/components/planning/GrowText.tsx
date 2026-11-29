"use client";

import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

/**
 * A one-line text box that GROWS to show all its words: the outline's editable titles and descriptions were
 * single-line inputs, so a long description was cut off mid-word ("…absorbs light energy for photos"; QA 2026-11-29).
 * Enter does not add a line (it is still a one-line field), and the text wraps instead.
 */
export function GrowText({ value, onChange, className = "", ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "rows"> & { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  });
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
      onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
      className={`block resize-none overflow-hidden ${className}`}
      {...rest}
    />
  );
}
