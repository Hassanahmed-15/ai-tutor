"use client";

/**
 * The teacher app's small parts (owner 2026-12-10: "make this UI exceptional"): one look across Home, Lessons, Classes,
 * the class page, School and the Lesson Studio. Calm surfaces, one accent, numbers people can read at a glance, and
 * every share in the places teachers really use (copy, WhatsApp, Google Classroom).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, X } from "lucide-react";
import { classroomUrl, whatsappUrl } from "@/lib/teach/classRules";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export function Card({ children, className, as: As = "div", ...rest }: { children: ReactNode; className?: string; as?: "div" | "section" | "li" | "article" } & Record<string, unknown>) {
  return <As className={cx("rounded-[20px] border border-[var(--border)] bg-[var(--surface)]", className)} {...rest}>{children}</As>;
}

/** A page's title row: what it is, a line under it, and its main actions on the right. */
export function PageHead({ title, sub, children, eyebrow }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="mb-1 text-[0.78rem] font-semibold uppercase tracking-[0.08em] text-[var(--accent)]">{eyebrow}</p>}
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.02em] sm:text-[2rem]">{title}</h1>
        {sub && <p className="mt-1 text-[0.95rem] text-[var(--text-muted)]">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Button({ children, onClick, variant = "primary", size = "md", disabled, type = "button", className, ...rest }: { children: ReactNode; onClick?: () => void; variant?: "primary" | "ghost" | "outline" | "danger"; size?: "sm" | "md"; disabled?: boolean; type?: "button" | "submit"; className?: string } & Record<string, unknown>) {
  const v = variant === "primary" ? "bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)] shadow-[0_10px_24px_-14px_var(--accent)]"
    : variant === "outline" ? "border border-[var(--border-strong)] hover:border-[var(--accent)] hover:bg-[var(--surface-2)]"
    : variant === "danger" ? "text-[var(--danger)] hover:bg-[var(--danger-soft)]"
    : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]";
  const s = size === "sm" ? "gap-1.5 px-3 py-1.5 text-[0.82rem]" : "gap-2 px-4 py-2.5 text-[0.9rem]";
  return <button type={type} onClick={onClick} disabled={disabled} className={cx("inline-flex items-center justify-center rounded-full font-semibold transition disabled:pointer-events-none disabled:opacity-45", v, s, className)} {...rest}>{children}</button>;
}

/** A bar for a share of a whole (0–100): the accent, or green/amber/red for how well it went. */
export function Bar({ value, tone = "accent", className, label }: { value: number; tone?: "accent" | "score"; className?: string; label?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const color = tone === "score" ? (v >= 70 ? "var(--success)" : v >= 45 ? "var(--warning)" : "var(--danger)") : "var(--accent)";
  return (
    <div className={cx("h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]", className)} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={label}>
      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${v}%`, background: color }} />
    </div>
  );
}

/** A number with what it counts, big enough to read across a room. */
export function Stat({ value, label, tone, icon }: { value: ReactNode; label: ReactNode; tone?: "accent" | "warn" | "ok" | "danger"; icon?: ReactNode }) {
  const color = tone === "warn" ? "text-[var(--warning)]" : tone === "ok" ? "text-[var(--success)]" : tone === "danger" ? "text-[var(--danger)]" : tone === "accent" ? "text-[var(--accent)]" : "";
  return (
    <div className="min-w-0">
      <p className={cx("flex items-center gap-1.5 text-[1.55rem] font-bold leading-none tabular-nums tracking-[-0.02em]", color)}>{icon}{value}</p>
      <p className="mt-1.5 truncate text-[0.78rem] text-[var(--text-muted)]">{label}</p>
    </div>
  );
}

export function Chip({ children, tone = "plain", className }: { children: ReactNode; tone?: "plain" | "accent" | "ok" | "warn" | "danger"; className?: string }) {
  const t = tone === "accent" ? "bg-[var(--accent-soft)] text-[var(--text)]" : tone === "ok" ? "bg-[var(--success-soft)] text-[var(--success)]" : tone === "warn" ? "bg-[var(--warning-soft)] text-[var(--warning)]" : tone === "danger" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--surface-2)] text-[var(--text-muted)]";
  return <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.74rem] font-semibold", t, className)}>{children}</span>;
}

/** Initials in a soft circle, coloured by the name (so the same student always looks the same). */
export function Initials({ name, size = 32 }: { name: string; size?: number }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const text = ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  return <span className="grid shrink-0 place-items-center rounded-full font-bold text-white" style={{ width: size, height: size, fontSize: size * 0.38, background: `var(--map-${(hash(name) % 8) + 1})` }} aria-hidden="true">{text}</span>;
}

export const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/**
 * A LESSON'S COVER (owner 2026-12-10: "the covers are no fun — make them better"). Three kinds:
 *  - the teacher's own slides: three of its slides fanned like cards in a hand (the first, one from the middle, one from
 *    near the end — where the diagrams usually are), spreading on hover, with the slide count;
 *  - a lesson Aria made: a small chalkboard with its title written in chalk;
 *  - anything else: the lesson's colour with its first letter.
 */
export function Cover({ title, image, fan, board, count, className, children }: { title: string; image?: string | null; /** Slide pictures to fan (1–3). */ fan?: string[]; /** Aria's own lesson: a chalkboard. */ board?: boolean; /** Slides or boards in it. */ count?: number; className?: string; children?: ReactNode }) {
  const c = `var(--map-${(hash(title) % 8) + 1})`;
  const field = { background: `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${c} 55%, transparent), transparent 60%), linear-gradient(135deg, color-mix(in srgb, ${c} 26%, var(--surface)), var(--surface-2))` };
  if (fan?.length) {
    const cards = fan.slice(0, 3);
    // Where each card sits in the fan (the middle one on top), and where it goes when the card is hovered.
    const place = cards.length === 1 ? ["z-20 rotate-0"] : cards.length === 2
      ? ["z-10 -translate-x-[22%] -rotate-[7deg] group-hover:-translate-x-[30%] group-hover:-rotate-[10deg]", "z-20 translate-x-[22%] rotate-[5deg] group-hover:translate-x-[30%] group-hover:rotate-[8deg]"]
      : ["z-10 -translate-x-[40%] translate-y-[10%] -rotate-[10deg] group-hover:-translate-x-[52%] group-hover:-rotate-[14deg]", "z-30 -translate-y-[2%] group-hover:-translate-y-[7%]", "z-20 translate-x-[40%] translate-y-[10%] rotate-[10deg] group-hover:translate-x-[52%] group-hover:rotate-[14deg]"];
    const order = cards.length === 3 ? [cards[1], cards[0], cards[2]] : cards;
    return (
      <div className={cx("relative overflow-hidden", className)} style={field}>
        <div className="absolute inset-0 opacity-[0.18]" style={{ backgroundImage: "radial-gradient(currentColor 1px, transparent 1px)", backgroundSize: "14px 14px", color: c }} aria-hidden="true" />
        <div className="absolute inset-x-0 bottom-0 top-[22%] flex justify-center">
          {order.map((src, i) => (
            <div key={`${src}-${i}`} className={cx("absolute top-0 aspect-[16/10] w-[50%] origin-bottom overflow-hidden rounded-lg bg-white shadow-[0_14px_30px_-12px_rgba(0,0,0,0.6)] ring-1 ring-black/10 transition-transform duration-500 ease-out", place[cards.length === 3 ? [1, 0, 2][i] : i])}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" loading="lazy" className="h-full w-full object-cover object-top" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
            </div>
          ))}
        </div>
        {count ? <span className="absolute bottom-2.5 right-3 z-40 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] font-semibold text-white backdrop-blur-sm">{count} slides</span> : null}
        {children}
      </div>
    );
  }
  if (board) {
    return (
      <div className={cx("relative overflow-hidden", className)} style={field}>
        {/* The board's own handwriting, declared here (React puts it in the page once, whichever card renders first). */}
        <style href="teach-cover-chalk" precedence="default">{`@font-face{font-family:"Teach Chalk";src:url("/fonts/PatrickHand-Regular.ttf") format("truetype");font-display:swap}@keyframes teach-cover-chalk{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}`}</style>
        {/* A small chalkboard in a wooden frame, the title written on it. */}
        <div className="absolute inset-x-[9%] bottom-[12%] top-[24%] rounded-[10px] border-[5px] border-[#8a6a45] bg-[#1f2a26] shadow-[0_14px_30px_-12px_rgba(0,0,0,0.65),inset_0_0_30px_rgba(0,0,0,0.5)] transition-transform duration-500 group-hover:-rotate-1 group-hover:scale-[1.03]">
          <div className="absolute inset-0 rounded-[5px] opacity-40" style={{ background: "radial-gradient(80% 60% at 30% 30%, rgba(255,255,255,0.08), transparent 70%)" }} aria-hidden="true" />
          <p className="absolute inset-x-4 top-1/2 line-clamp-2 -translate-y-1/2 text-center text-[1.35rem] leading-[1.15] text-[#f3f1e6] [text-shadow:0_0_1px_rgba(255,255,255,0.6)]" style={{ fontFamily: '"Teach Chalk", "Patrick Hand", cursive', animation: "teach-cover-chalk 1.2s ease-out both" }}>{title}</p>
          <span className="absolute -bottom-[5px] right-5 h-[5px] w-10 rounded-sm bg-[#e9e4d4]" aria-hidden="true" />
        </div>
        {count ? <span className="absolute bottom-2.5 right-3 z-10 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] font-semibold text-white backdrop-blur-sm">{count} boards</span> : null}
        {children}
      </div>
    );
  }
  return (
    <div className={cx("relative overflow-hidden", className)} style={field}>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="absolute -bottom-6 right-3 select-none text-[6.5rem] font-black leading-none opacity-25" style={{ color: c }} aria-hidden="true">{title.trim()[0]?.toUpperCase() ?? "A"}</span>
      )}
      {children}
    </div>
  );
}

/** A centred empty state: an icon, a line saying what goes here, and the one action that fills it. */
export function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-[24px] border border-dashed border-[var(--border-strong)] px-6 py-12 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">{icon}</span>
      <p className="mt-4 text-[1.05rem] font-semibold">{title}</p>
      {text && <p className="mt-1 max-w-[380px] text-[0.9rem] text-[var(--text-muted)]">{text}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function useCopy(): [string | null, (text: string, key?: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [copied, (text, key = text) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(null), 1600);
    }).catch(() => undefined);
  }];
}

/** WhatsApp's mark (its brand glyph, drawn small; lucide has none). */
export function WhatsAppIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}

/** Google Classroom's mark, simplified (a board with a person). */
export function ClassroomIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <circle cx="12" cy="10" r="2.2" />
      <path d="M8 16c.8-1.6 2.2-2.4 4-2.4s3.2.8 4 2.4M9 21h6" />
    </svg>
  );
}

/** The three ways a teacher passes a link on: copy it, send it on WhatsApp, or post it in Google Classroom. */
export function ShareRow({ url, title, message, compact }: { url: string; title: string; /** The WhatsApp text (the link is added when it is not in it). */ message?: string; compact?: boolean }) {
  const [copied, copy] = useCopy();
  const text = message ? (message.includes(url) ? message : `${message}\n${url}`) : `${title}\n${url}`;
  const btn = "inline-flex items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] font-semibold transition hover:border-[var(--accent)] hover:bg-[var(--surface-2)]";
  const size = compact ? "size-8" : "px-3 py-1.5 text-[0.8rem]";
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-share-row="">
      <button type="button" onClick={() => copy(url)} className={cx(btn, size)} aria-label="Copy the link" title="Copy the link" data-share-copy="">
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{!compact && (copied ? "Copied" : "Copy link")}
      </button>
      <a href={whatsappUrl(text)} target="_blank" rel="noreferrer" className={cx(btn, size, "text-[#1fa855]")} aria-label="Send on WhatsApp" title="Send on WhatsApp" data-share-whatsapp="">
        <WhatsAppIcon />{!compact && "WhatsApp"}
      </a>
      <a href={classroomUrl(url, title)} target="_blank" rel="noreferrer" className={cx(btn, size, "text-[#188038]")} aria-label="Post in Google Classroom" title="Post in Google Classroom" data-share-classroom="">
        <ClassroomIcon />{!compact && "Classroom"}
      </a>
    </div>
  );
}

/** A dialog over the page: a title, its body, closed by Escape, the ✕ or a click outside. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-[2px]" />
      <div className={cx("relative flex max-h-[min(88dvh,760px)] w-full flex-col rounded-[24px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--elev-2)]", wide ? "max-w-[640px]" : "max-w-[460px]")}>
        <div className="flex items-center gap-2 px-5 pb-2 pt-4">
          <h2 className="flex-1 text-[1.1rem] font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Close"><X size={16} aria-hidden="true" /></button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}

export const fieldClass = "w-full rounded-xl border border-[var(--border-strong)] bg-[var(--page)] px-3 py-2.5 text-[0.95rem] outline-none transition focus:border-[var(--accent)] placeholder:text-[var(--text-faint)]";

/** "today", "yesterday", "3 Dec". */
export function shortDate(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = Math.floor(now / 86_400_000) - Math.floor(t / 86_400_000);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
