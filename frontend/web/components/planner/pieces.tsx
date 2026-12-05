"use client";

/**
 * THE CHAT PLANNER'S SMALL PIECES (docs/chat-planner.md "Client"): Aria's revealed text, the inline ui pieces under
 * her latest bubble (answer chips, the upload card, the plan card), the plan strip and the attachment chip. Theme
 * tokens only (--surface, --border, --accent, --text…), Tailwind classes, no globals.css.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowRight, Check, ChevronDown, FileText, Image as ImageIcon, Loader2, Pencil, Play, Presentation, Smartphone, Sparkles, TriangleAlert, Upload, X } from "lucide-react";
import { LEVEL_PICKS, revealedText, type StripChip } from "./strip";
import type { Attachment, PlannerUi } from "./types";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Aria's words, revealed a word at a time (all at once with reduced motion, or when already shown). */
export function AriaText({ text, animate, onDone, onProgress }: { text: string; animate: boolean; onDone?: () => void; onProgress?: () => void }) {
  const [shown, setShown] = useState("");
  const [still] = useState(() => !animate || prefersReducedMotion());
  const doneRef = useRef(onDone);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    doneRef.current = onDone;
    progressRef.current = onProgress;
  });
  useEffect(() => {
    if (still) {
      doneRef.current?.();
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const s = revealedText(text, performance.now() - start);
      setShown(s);
      progressRef.current?.();
      if (s.length < text.length) raf = requestAnimationFrame(tick);
      else doneRef.current?.();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, still]);
  const visible = still ? text : shown;
  // Screen readers get the whole message from the live region, not each word.
  return (
    <p className="whitespace-pre-wrap text-[1rem] leading-[1.65] text-[var(--text)]" aria-hidden={visible !== text ? true : undefined}>
      {visible}
      {visible !== text && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-[var(--accent)]" />}
    </p>
  );
}

export function ThinkingDots({ name = "Aria" }: { name?: string }) {
  return (
    <span className="inline-flex items-center gap-1 py-2" role="status" aria-label={`${name} is thinking`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 rounded-full bg-[var(--text-muted)] motion-safe:animate-bounce" style={{ animationDelay: `${i * 140}ms`, animationDuration: "1s" }} />
      ))}
    </span>
  );
}

// Long words wrap inside the chip (QA 2026-11-30: a 100-character chemistry term spilled over its neighbours).
const chipBase =
  "min-w-0 max-w-full break-words [overflow-wrap:anywhere] border text-left text-[0.92rem] leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50";

/** "None of these, it's all new to me" and its kin: a multi-pick answer that rules out every other one. */
const NONE_OPTION = /^none\b|\bnone of (?:these|them|this)\b|\ball new\b|\bnothing yet\b|\bnew to me\b/i;

/** The nearest scrolling ancestor (the chat's list), whose position a tick must not move. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

export function OptionsPiece({ ui, disabled, onChoose, onOtherText }: { ui: Extract<PlannerUi, { kind: "options" }>; disabled: boolean; onChoose: (values: string[], labels: string[]) => void; /** Their own words, alone: sent as a typed message, read as the box's text always was. */ onOtherText: (text: string) => void }) {
  // Picked BY POSITION (QA 2026-11-29: four chips sharing the value "Page 1" all ticked at one tap).
  const [picked, setPicked] = useState<number[]>([]);
  // "Other…" opens a box right here among the options (owner, 2026-12-05: "other doesn't work in planning"; it used to
  // only move the cursor to the chat box at the foot of the page). In a multi-pick its words go with the ticks.
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState("");
  const typed = otherText.trim();
  const rich = ui.options.some((o) => o.description);
  const valueOf = (o: (typeof ui.options)[number]) => o.value ?? o.label;
  // "None of these" and a real part cannot both be ticked (UX audit 2026-12-04): ticking one clears the other. Only
  // what is ticked changes; the answer sent is built exactly as before.
  const exclusive = (i: number) => {
    const o = ui.options[i];
    return Boolean(o) && (NONE_OPTION.test(o.label) || NONE_OPTION.test(valueOf(o)));
  };
  // The chat must not move under the student's pointer while they tick (UX audit 2026-12-04: the next tap landed on
  // the wrong card): its scroll position is noted as the tap starts and put back after the tick is drawn.
  const groupRef = useRef<HTMLDivElement>(null);
  const keep = useRef<{ el: HTMLElement; top: number; at: number } | null>(null);
  // Noted on pointer down (before the browser scrolls a focused card into view), or at the tick itself (keyboard).
  // `at` is the event's own time stamp: a note left by a pointer down that never became a tap is not reused later.
  const noteScroll = (at: number, fresh = false) => {
    if (!fresh && keep.current && at - keep.current.at < 1000) return;
    const el = scrollParent(groupRef.current);
    keep.current = el ? { el, top: el.scrollTop, at } : null;
  };
  useLayoutEffect(() => {
    const k = keep.current;
    keep.current = null;
    if (k && Math.abs(k.el.scrollTop - k.top) > 1) k.el.scrollTop = k.top;
  }, [picked]);
  const toggle = (i: number, at: number) => {
    noteScroll(at);
    // "None of these" rules out their own words too.
    if (exclusive(i) && !picked.includes(i)) { setOtherText(""); setOtherOpen(false); }
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : exclusive(i) ? [i] : [...p.filter((x) => !exclusive(x)), i]));
  };
  const send = () => {
    const opts = ui.options.filter((_, i) => picked.includes(i));
    // Only their own words: a typed answer, exactly as the chat box sends one. With ticks: one more chosen answer.
    if (!opts.length) { if (typed) onOtherText(typed); return; }
    onChoose([...opts.map(valueOf), ...(typed ? [typed] : [])], [...opts.map((o) => o.label), ...(typed ? [typed] : [])]);
  };
  const typeOther = (v: string) => {
    setOtherText(v);
    if (v.trim()) setPicked((p) => p.filter((x) => !exclusive(x)));
  };
  const otherKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); setOtherOpen(false); setOtherText(""); return; }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (ui.multi) send();
      else if (typed) onOtherText(typed);
    }
  };
  const count = picked.length + (typed ? 1 : 0);
  return (
    <div ref={groupRef} role="group" aria-label={ui.question} className="mt-3 [overflow-anchor:none]">
      <div className={rich ? "grid gap-2 sm:grid-cols-2" : "flex flex-wrap gap-2"}>
        {ui.options.map((o, i) => {
          const v = valueOf(o);
          const on = picked.includes(i);
          return (
            <button
              key={`${i}-${v}`}
              type="button"
              disabled={disabled}
              aria-pressed={ui.multi ? on : undefined}
              onPointerDown={ui.multi ? (e) => noteScroll(e.timeStamp, true) : undefined}
              onClick={(e) => (ui.multi ? toggle(i, e.timeStamp) : onChoose([v], [o.label]))}
              className={`${chipBase} ${rich ? "rounded-2xl px-4 py-3" : "rounded-full px-3.5 py-2"} ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]"}`}
            >
              <span className="flex min-w-0 items-center gap-1.5 font-medium">
                {ui.multi && <span className={`grid size-4 shrink-0 place-items-center rounded-[5px] border ${on ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-on)]" : "border-[var(--border-strong)]"}`}>{on && <Check size={11} strokeWidth={3} />}</span>}
                <span className="min-w-0">{o.label}</span>
              </span>
              {o.description && <span className="mt-0.5 block text-[0.8rem] font-normal text-[var(--text-muted)]">{o.description}</span>}
            </button>
          );
        })}
        {ui.allowOther && !otherOpen && (
          <button type="button" disabled={disabled} onClick={() => setOtherOpen(true)} className={`${chipBase} ${rich ? "rounded-2xl px-4 py-3" : "rounded-full px-3.5 py-2"} border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]`} data-planner-other="">
            <span className="flex items-center gap-1.5"><Pencil size={13} aria-hidden="true" /> Other…</span>
          </button>
        )}
        {ui.allowOther && otherOpen && (
          <div className={`flex items-center gap-2 border ${rich ? "rounded-2xl px-3 py-2 sm:col-span-2" : "w-full rounded-full px-3 py-1.5"} ${typed ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--accent)] bg-[var(--surface)]"}`}>
            <Pencil size={13} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
            <input
              autoFocus
              type="text"
              value={otherText}
              disabled={disabled}
              maxLength={200}
              onChange={(e) => typeOther(e.target.value)}
              onKeyDown={otherKey}
              placeholder={ui.multi ? "Type your own (it goes with what you tick)" : "Type your own answer"}
              aria-label="Your own answer"
              className="min-w-0 flex-1 bg-transparent py-1 text-[0.95rem] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
              data-planner-other-input=""
            />
            {!ui.multi && (
              <button type="button" disabled={disabled || !typed} onClick={() => onOtherText(typed)} aria-label="Send your answer" className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] transition-opacity disabled:opacity-40">
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={() => { setOtherOpen(false); setOtherText(""); }} aria-label="Close your own answer" className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {ui.multi && (
        <button type="button" disabled={disabled || !count} onClick={send} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.9rem] font-semibold text-[var(--accent-on)] transition-opacity hover:bg-[var(--accent-hover)] disabled:opacity-40">
          Continue{count ? ` (${count})` : ""} <ArrowRight size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function UploadPiece({ ui, disabled, upload, onPickFile, onDropFile, onPhone }: { ui: Extract<PlannerUi, { kind: "upload" }>; disabled: boolean; upload: PendingUpload | null; onPickFile: () => void; onDropFile: (f: File) => void; onPhone: () => void }) {
  const [over, setOver] = useState(false);
  const files = ui.accept.includes("file");
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !disabled && files) onDropFile(f);
  };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); if (files) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={`mt-3 rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${over ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--surface)]"}`}
    >
      <Upload size={22} className="mx-auto text-[var(--accent)]" aria-hidden="true" />
      <p className="mt-2 text-[0.95rem] font-medium text-[var(--text)]">{ui.prompt}</p>
      <p className="mt-0.5 text-[0.8rem] text-[var(--text-muted)]">{files ? "PDF, slides or photos — drop it here" : "Photograph the pages with your phone"}</p>
      {upload && <div className="mx-auto mt-3 max-w-[320px]"><AttachmentChip upload={upload} /></div>}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {ui.accept.includes("file") && (
          <button type="button" disabled={disabled} onClick={onPickFile} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.9rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-40">
            <FileText size={15} aria-hidden="true" /> Choose a file
          </button>
        )}
        {ui.accept.includes("phone") && (
          <button type="button" disabled={disabled} onClick={onPhone} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-[0.9rem] font-medium text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40">
            <Smartphone size={15} aria-hidden="true" /> Use my phone (QR)
          </button>
        )}
      </div>
    </div>
  );
}

export function ReadyPiece({ ui, disabled, onStart }: { ui: Extract<PlannerUi, { kind: "ready" }>; disabled: boolean; onStart: () => void }) {
  const parts = ui.summary.split(/\s+·\s+/).filter(Boolean);
  return (
    <section aria-label="Your plan" className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
      <h3 className="flex items-center gap-1.5 text-[0.85rem] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]"><Sparkles size={14} aria-hidden="true" /> Your plan</h3>
      {parts.length > 1 ? (
        <ul className="mt-2 grid gap-1 text-[0.92rem] text-[var(--text)] sm:grid-cols-2">
          {parts.map((p) => {
            const i = p.indexOf(": ");
            return <li key={p} className="min-w-0 break-words [overflow-wrap:anywhere]">{i > 0 ? <><span className="text-[var(--text-muted)]">{p.slice(0, i)}:</span> {p.slice(i + 2)}</> : p}</li>;
          })}
        </ul>
      ) : (
        <p className="mt-2 text-[0.95rem] leading-relaxed text-[var(--text)]">{ui.summary}</p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" disabled={disabled} onClick={onStart} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-40">
          <Play size={15} aria-hidden="true" fill="currentColor" /> Start
        </button>
        <span className="text-[0.82rem] text-[var(--text-muted)]">or tell me anything to change</span>
      </div>
    </section>
  );
}

export function PlanStrip({ chips, onChip, onPick, onStartNow, startLabel, disabled }: { chips: StripChip[]; onChip: (c: StripChip) => void; onPick?: (c: StripChip, value: string) => void; onStartNow: () => void; startLabel: string; disabled: boolean }) {
  // On a phone the full plan took 44% of the screen (QA 2026-11-30): there it folds into "Your plan (8)", opened on a tap.
  const [open, setOpen] = useState(false);
  // The Level chip opens a short list of levels (UX audit 2026-12-04); every other chip puts "Change …:" in the box.
  const [menu, setMenu] = useState<StripChip | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // One row that scrolls sideways (UX audit 2026-12-04: two rows of chips), with a fade at the edge while more chips
  // are hidden past it — the hint QA 2026-11-29 found missing when Teacher sat off the edge.
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = rowRef.current;
    setMore(Boolean(el) && el!.scrollWidth - el!.scrollLeft - el!.clientWidth > 2);
  }, []);
  useEffect(() => {
    const raf = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", measure); };
  }, [chips, open, measure]);
  useEffect(() => {
    if (!menu) return;
    // A tap outside closes the list; a tap on the Level chip itself is its own toggle.
    const close = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!menuRef.current?.contains(t) && !t?.closest?.("[data-level-chip]")) setMenu(null);
    };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", esc); };
  }, [menu]);
  const tap = (c: StripChip) => {
    if (c.key === "level" && onPick) setMenu((m) => (m ? null : c));
    else onChip(c);
  };
  return (
    <div className="relative flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 sm:flex-nowrap sm:items-center">
      {menu && (
        <div ref={menuRef} role="menu" aria-label="Change level" className="absolute bottom-full left-0 z-30 mb-2 flex w-[min(15rem,100%)] flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.14)]">
          <span className="px-2.5 pb-1 pt-1 text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Change level</span>
          {LEVEL_PICKS.map((l) => {
            const current = menu.value.toLowerCase().includes(l.toLowerCase());
            return (
              <button key={l} type="button" role="menuitem" disabled={disabled} onClick={() => { setMenu(null); onPick?.(menu, l); }} className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[0.88rem] text-[var(--text)] hover:bg-[var(--surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-40">
                {l} {current && <Check size={14} className="text-[var(--accent)]" aria-label="Current level" />}
              </button>
            );
          })}
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onChip(menu); }} className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            <Pencil size={13} aria-hidden="true" /> Something else…
          </button>
        </div>
      )}
      {chips.length > 0 && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="plan-strip-chips" className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[0.78rem] font-medium text-[var(--text)] hover:border-[var(--accent)] sm:hidden">
          Your plan ({chips.length}) <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      )}
      {/* Opened on a phone the chips wrap at full width under the row; on wider screens they are one sideways-scrolling row. */}
      <div className={`${chips.length && !open ? "hidden sm:block" : "block"} relative order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1`}>
        <div ref={rowRef} onScroll={measure} id="plan-strip-chips" className={`flex min-w-0 flex-wrap gap-1.5 py-1 [scrollbar-width:thin] sm:flex-nowrap sm:overflow-x-auto sm:overflow-y-hidden ${open ? "max-h-[30vh] overflow-y-auto sm:max-h-none" : ""}`} role="list" aria-label="Your plan so far">
          {chips.length ? (
            chips.map((c) => (
              <button
                key={c.key}
                role="listitem"
                type="button"
                onClick={() => tap(c)}
                title={c.key === "level" && onPick ? `Change level: ${c.value}` : `Change ${c.thing}: ${c.value}`}
                aria-label={`${c.label}: ${c.value}. Change ${c.thing}`}
                data-level-chip={c.key === "level" && onPick ? "" : undefined}
                aria-haspopup={c.key === "level" && onPick ? "menu" : undefined}
                aria-expanded={c.key === "level" && onPick ? menu?.key === c.key : undefined}
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[0.78rem] text-[var(--text)] hover:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] sm:max-w-[18rem] sm:shrink-0"
              >
                {!c.bare && <span className="shrink-0 text-[var(--text-muted)]">{c.label}</span>}
                <span className="min-w-0 truncate font-medium">{c.value}</span>
                {c.key === "level" && onPick && <ChevronDown size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />}
              </button>
            ))
          ) : (
            <span className="px-1 text-[0.78rem] text-[var(--text-faint)]">Your plan builds here as we talk</span>
          )}
        </div>
        {more && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 hidden w-10 bg-gradient-to-l from-[var(--page)] to-transparent sm:block" />}
      </div>
      <span className="flex-1 sm:hidden" aria-hidden="true" />
      <button type="button" disabled={disabled} onClick={onStartNow} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent)] px-3 py-1.5 text-[0.8rem] font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] disabled:opacity-40">
        <Play size={12} aria-hidden="true" fill="currentColor" /> {startLabel}
      </button>
    </div>
  );
}

/** A file on its way up (or up): the composer's chip and the upload card's. */
export type PendingUpload = { localId: string; name: string; kind: Attachment["kind"]; progress: number; attachment?: Attachment; error?: string };

const KIND_ICON = { pdf: FileText, pptx: Presentation, photos: ImageIcon, notes: FileText } as const;

export function AttachmentChip({ upload, onRemove }: { upload: PendingUpload; onRemove?: () => void }) {
  const Icon = KIND_ICON[upload.kind] ?? FileText;
  const done = Boolean(upload.attachment);
  return (
    <div className="relative flex min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-left">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--surface)] text-[var(--accent)]">
        {upload.error ? <TriangleAlert size={16} className="text-[var(--danger,#d33)]" aria-hidden="true" /> : done ? <Icon size={16} aria-hidden="true" /> : <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.85rem] font-medium text-[var(--text)]">{upload.name}</span>
        <span className="block truncate text-[0.74rem] text-[var(--text-muted)]" role="status">
          {upload.error ? upload.error : done ? `${upload.attachment?.pageCount ? `${upload.attachment.pageCount} page${upload.attachment.pageCount === 1 ? "" : "s"}` : "Ready"}${upload.attachment?.title ? ` · ${upload.attachment.title}` : ""}` : upload.progress < 0.7 ? `Uploading… ${Math.round((upload.progress / 0.7) * 100)}%` : "Reading it…"}
        </span>
      </span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${upload.name}`} className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface)]">
          <X size={14} aria-hidden="true" />
        </button>
      )}
      {!done && !upload.error && (
        <span className="absolute bottom-0 left-0 h-[2px] bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${Math.round(upload.progress * 100)}%` }} aria-hidden="true" />
      )}
    </div>
  );
}
