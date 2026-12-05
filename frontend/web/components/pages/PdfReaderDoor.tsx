"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FileText, GraduationCap, MousePointerClick, PenLine, X } from "lucide-react";
import { useDesktopApp } from "@/lib/desktopApp";
import { READER_URL, shelfItems, shelvePdf, type ShelfItem } from "@/lib/readerShelf";

/**
 * OPEN A PDF (owner, 2026-12-05: "I wanted it on the website"): a "PDF" door in the front page's top
 * bar, for everyone signed in (in the desktop app it sits beside Mark). It opens a small panel with one
 * big "Open a PDF" button, the three steps and the keys, and the PDFs read before. The PDF opens at once
 * in the reader (public/screen/read.html), in this browser; there Aria explains anything marked and
 * turns it into a lesson. A dot on the door until it has been opened once.
 */
const SEEN_KEY = "aria.reader.door.seen";

/** Puts the PDF on the reader's shelf (this browser) and opens the reader with it. Throws if it cannot. */
async function openInReader(file: File): Promise<void> {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) throw new Error("not a pdf");
  const id = await shelvePdf(file);
  window.location.href = `${READER_URL}?id=${encodeURIComponent(id)}`;
}

const KEYS: Array<[string, string]> = [
  ["↵", "Explain"],
  ["L", "Lesson"],
  ["P", "Practice"],
  ["/", "Ask the page"],
  ["?", "All keys"],
];

export function PdfReaderDoor() {
  const { mac } = useDesktopApp();
  const seenStored = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(SEEN_KEY) === "1";
      } catch {
        return true;
      }
    },
    () => true,
  );
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const [recent, setRecent] = useState<ShelfItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The desktop app 1.3+ opens a PDF from anywhere with ⌘O / Ctrl+O (desktop-app/main.js).
  const appOpens = useSyncExternalStore(() => () => {}, () => typeof window !== "undefined" && "ariaDesktop" in window, () => false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    shelfItems().then((items) => live && setRecent(items.slice(0, 3)));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      live = false;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  function toggle() {
    setOpen((o) => !o);
    setSeen(true);
    setError(null);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // A blocked store shows the dot again next time.
    }
  }

  async function openFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      await openInReader(file);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error && err.message === "not a pdf" ? "That isn't a PDF. Choose a PDF file." : "Couldn't open it here. Try again, or drop the PDF on the reader page.");
    }
  }

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls="pdf-reader-door"
        // A highlighted pill (owner 2026-12-06: "make the PDF thing more prominent"), not a grey icon.
        className={`home-pdf-pill relative ${open ? "is-open" : ""}`}
      >
        <FileText aria-hidden="true" size={17} strokeWidth={2} />
        <span className="hidden sm:inline">Read a PDF</span>
        <span className="sm:hidden">PDF</span>
        {!seen && !seenStored && <span aria-hidden="true" className="aria-breathe absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-[var(--hud-cyan)] ring-2 ring-[var(--page)]" />}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a PDF to read with Aria"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void openFile(f);
        }}
      />

      {open && (
        <section
          id="pdf-reader-door"
          aria-labelledby="pdf-reader-title"
          // A phone: a sheet across the screen under the header (the door is not at the right edge there).
          className="fixed inset-x-4 top-[4.5rem] z-30 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-[16px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-[3.25rem] sm:w-[min(24rem,calc(100vw-2rem))] border border-[var(--hud-line)] bg-[var(--hud-surface)] p-5 text-left shadow-[var(--elev-2)]"
        >
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="absolute right-3 top-3 grid size-8 place-items-center rounded-full text-[var(--hud-text-faint)] hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)]">
            <X aria-hidden="true" size={15} />
          </button>
          <h2 id="pdf-reader-title" className="pr-8 font-display text-[1.3rem] leading-tight text-[var(--hud-text)]">Read a PDF with Aria</h2>
          <p className="mt-1 text-[0.8125rem] text-[var(--hud-text-dim)]">It opens at once, right here. Mark anything and Aria explains it.</p>

          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--hud-cyan)] text-[0.95rem] font-semibold text-[var(--hud-bg)] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <FileText aria-hidden="true" size={17} strokeWidth={2} />
            {busy ? "Opening…" : "Open a PDF"}
          </button>
          {appOpens && <p className="mt-1.5 text-center text-[0.72rem] text-[var(--hud-text-faint)]">Or press {mac ? "⌘ O" : "Ctrl + O"} anywhere in Aria</p>}
          {error && <p role="alert" className="mt-2 text-[0.8rem] text-[var(--hud-text-dim)]">{error}</p>}

          <ol className="mt-4 grid gap-2.5 text-[0.85rem] text-[var(--hud-text)]">
            <Step icon={<MousePointerClick size={16} strokeWidth={1.8} />}>
              <b className="font-medium">Mark it:</b> circle, box or highlight anything, or tap a word.
            </Step>
            <Step icon={<PenLine size={16} strokeWidth={1.8} />}>
              <b className="font-medium">Explain</b> (or Enter): Aria explains it, and draws it when a drawing helps.
            </Step>
            <Step icon={<GraduationCap size={16} strokeWidth={1.8} />}>
              <b className="font-medium">Make a lesson</b> (L) turns it into a whole lesson; <b className="font-medium">Practice</b> (P) gives practice questions.
            </Step>
          </ol>

          {/* Keys mean nothing on a phone: the reader's buttons do the same there. */}
          <div className="mt-3.5 hidden flex-wrap gap-x-3 gap-y-1.5 [@media(pointer:fine)]:flex" aria-label="Keys in the reader">
            {KEYS.map(([k, what]) => (
              <span key={k} className="flex items-center gap-1.5 text-[0.75rem] text-[var(--hud-text-dim)]">
                <kbd className="min-w-[1.4rem] rounded-[6px] border border-[var(--hud-line-strong)] border-b-[2px] bg-[var(--hud-surface-2)] px-1.5 text-center font-sans text-[0.75rem] font-semibold text-[var(--hud-text)]">{k}</kbd>
                {what}
              </span>
            ))}
          </div>

          {recent.length > 0 && (
            <div className="mt-4 border-t border-[var(--hud-line)] pt-3">
              <h3 className="text-[0.7rem] font-semibold uppercase tracking-[0.08em] text-[var(--hud-text-faint)]">Open again</h3>
              <ul className="mt-1.5 grid gap-1">
                {recent.map((r) => (
                  <li key={r.id}>
                    <a href={`${READER_URL}?id=${encodeURIComponent(r.id)}`} className="flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 text-[0.85rem] text-[var(--hud-text)] hover:bg-[var(--hud-surface-2)]">
                      <span className="truncate">{r.name.replace(/\.pdf$/i, "")}</span>
                      <span className="shrink-0 text-[0.72rem] text-[var(--hud-text-faint)]">page {r.page}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Step({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden="true" className="mt-px grid size-6 shrink-0 place-items-center rounded-full bg-[var(--hud-surface-2)] text-[var(--hud-cyan)]">{icon}</span>
      <span className="leading-snug">{children}</span>
    </li>
  );
}

/**
 * THE PDF CARD on the front page's Explore shelf: across the whole shelf, first, marked New, with its
 * own "Open a PDF" button — the reader as one of the front page's main doors (owner, 2026-12-06).
 */
export function PdfShelfCard() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="home-row is-feature" role="group" aria-labelledby="home-pdf-title">
      <span className="home-ico" aria-hidden="true"><FileText size={22} strokeWidth={1.9} /></span>
      <span className="home-rb">
        <b id="home-pdf-title">Read a PDF with Aria <span className="home-new">New</span></b>
        <span>{error ?? "Open any PDF and mark a line, a formula or a picture. Aria explains it, and turns it into a lesson."}</span>
      </span>
      <button
        type="button"
        className="home-pdf-go"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
      >
        {busy ? "Opening…" : "Open a PDF"}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a PDF to read with Aria (shelf)"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          setError(null);
          openInReader(f).catch((err) => {
            setBusy(false);
            setError(err instanceof Error && err.message === "not a pdf" ? "That isn't a PDF. Choose a PDF file." : "Couldn't open it here. Try again.");
          });
        }}
      />
    </div>
  );
}

/**
 * READ PDF in the ask box (owner 2026-12-06: "replace YouTube with read PDF"), where the Video chip
 * was: one tap picks a PDF and opens it in the reader. A YouTube link pasted in the box still works
 * (LandingPage opens the video launcher for it).
 */
export function ReadPdfPill() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="relative inline-flex">
      <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="home-pill is-pdf" aria-label="Read a PDF with Aria" title="Open a PDF: mark anything and Aria explains it">
        <FileText aria-hidden="true" size={14} strokeWidth={2} /> <span className="home-pill-label">{busy ? "Opening…" : "Read PDF"}</span>
      </button>
      {error && <span role="alert" className="absolute left-0 top-full z-30 mt-2 whitespace-nowrap rounded-[8px] bg-[var(--hud-text)] px-2.5 py-1.5 text-[0.75rem] text-[var(--hud-bg)]">{error}</span>}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a PDF to read with Aria (ask box)"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          setError(null);
          openInReader(f).catch((err) => {
            setBusy(false);
            setError(err instanceof Error && err.message === "not a pdf" ? "That isn't a PDF." : "Couldn't open it. Try again.");
          });
        }}
      />
    </span>
  );
}
