"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Crop, ImagePlus, Loader2, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import { verdictText, type Corners } from "@/lib/photos/crop";
import { dataUrlFile, preparePhoto as defaultPrepare, shrinkPhoto, type PrepareFn, type PreparedPhoto } from "@/lib/photos/client";
import { CropEditor } from "./CropEditor";

/**
 * CHECK YOUR PHOTOS (2026-12-03, owner: photos sent for a lesson were shown in it exactly as taken). Photos chosen on
 * the computer open here before they reach the lesson: each is cropped to its page and sharpened by the straightener
 * (/api/photos/prepare: free, OpenCV), shown BIG in a scrolling list, and can be cropped by hand, replaced, moved or
 * removed. A photo too blurry (or dark) to read says so and holds the button until it is replaced, removed or used
 * anyway. "Use these photos" hands the CLEANED pages on, so the lesson shows exactly what was checked here.
 */

type Item = {
  id: string;
  name: string;
  /** The photo as chosen (shrunk), what the crop editor shows and every re-crop starts from. */
  original: Blob;
  originalUrl: string;
  auto: Corners | null;
  autoKnown: boolean;
  corners: Corners | null;
  result: PreparedPhoto | null;
  busy: boolean;
  error: string | null;
  useAnyway: boolean;
};

const MAX = 20;
let seq = 0;
const nid = () => `p${Date.now().toString(36)}${(seq++).toString(36)}`;
const isImage = (f: File) => /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);

type Props = {
  files: File[];
  onDone: (pages: File[]) => void;
  onCancel: () => void;
  prepare?: PrepareFn;
};

export function PhotoReview({ files, onDone, onCancel, prepare = defaultPrepare }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);
  const started = useRef(false);
  const live = useRef<Item[]>([]);
  useEffect(() => { live.current = items; }, [items]);

  const runs = useRef(new Map<string, string>());
  const patch = useCallback((id: string, p: Partial<Item>) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...p } : it))), []);

  /** Crop and sharpen one photo (with the student's corners, or Aria's own). A newer run for the same photo wins. */
  const run = useCallback(async (id: string, photo: Blob, corners: Corners | null) => {
    const token = nid();
    runs.current.set(id, token);
    patch(id, { busy: true, error: null });
    try {
      const r = await prepare(photo, corners);
      if (runs.current.get(id) !== token) return;
      setItems((list) => list.map((it) => (it.id !== id ? it : {
        ...it,
        busy: false,
        result: r,
        corners: r.corners,
        // The first look (no corners sent) is what "Auto" goes back to.
        ...(corners ? {} : { auto: r.corners, autoKnown: true }),
        useAnyway: false,
      })));
    } catch (e) {
      if (runs.current.get(id) !== token) return;
      patch(id, { busy: false, error: e instanceof Error ? e.message : "That photo could not be checked." });
    }
  }, [patch, prepare]);
  const addFiles = useCallback(async (list: File[], replace?: string) => {
    const photos = list.filter(isImage);
    if (photos.length < list.length) setNotice("Only photos (JPEG or PNG) can be checked here.");
    const room = MAX - live.current.length + (replace ? 1 : 0);
    if (photos.length > room) setNotice(`Up to ${MAX} photos at a time.`);
    const chosen = photos.slice(0, Math.max(0, room));
    for (const [k, f] of chosen.entries()) {
      let original: Blob;
      try {
        original = await shrinkPhoto(f);
      } catch {
        setNotice(`"${f.name}" could not be opened. Is it a photo?`);
        continue;
      }
      const url = URL.createObjectURL(original);
      if (replace && k === 0) {
        const old = live.current.find((it) => it.id === replace);
        if (old) URL.revokeObjectURL(old.originalUrl);
        patch(replace, { name: f.name, original, originalUrl: url, auto: null, autoKnown: false, corners: null, result: null, useAnyway: false });
        void run(replace, original, null);
      } else {
        const id = nid();
        setItems((l) => [...l, { id, name: f.name, original, originalUrl: url, auto: null, autoKnown: false, corners: null, result: null, busy: true, error: null, useAnyway: false }]);
        void run(id, original, null);
      }
    }
  }, [patch, run]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void addFiles(files);
  }, [addFiles, files]);

  useEffect(() => () => live.current.forEach((it) => URL.revokeObjectURL(it.originalUrl)), []);

  // Esc leaves (the crop editor has its own).
  useEffect(() => {
    if (editing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, onCancel]);

  const remove = (id: string) => setItems((l) => {
    const it = l.find((x) => x.id === id);
    if (it) URL.revokeObjectURL(it.originalUrl);
    return l.filter((x) => x.id !== id);
  });
  const move = (id: string, by: -1 | 1) => setItems((l) => {
    const i = l.findIndex((x) => x.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= l.length) return l;
    const next = [...l];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const busy = items.some((it) => it.busy);
  const blocked = items.filter((it) => !it.busy && (it.error || (it.result && verdictText(it.result.problem).blocks && !it.useAnyway)));
  // The pages that will be used: checked, and either fine or "use anyway".
  const ready = items.filter((it) => it.result && !it.busy && !it.error && (!verdictText(it.result.problem).blocks || it.useAnyway));
  const canUse = !busy && !finishing && items.length > 0 && blocked.length === 0;

  const finish = async () => {
    if (!canUse) return;
    setFinishing(true);
    try {
      const pages = await Promise.all(ready.map((it, i) => dataUrlFile(it.result!.image, `page-${i + 1}.jpg`)));
      onDone(pages);
    } catch {
      setNotice("The pages could not be prepared. Please try again.");
      setFinishing(false);
    }
  };

  const editingItem = items.find((it) => it.id === editing) ?? null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Check your photos" className="fixed inset-0 z-[80] flex flex-col bg-[var(--page)] text-[var(--text)]">
      <input ref={addRef} type="file" accept="image/*" multiple className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; void addFiles(l); }} />
      <input ref={replaceRef} type="file" accept="image/*" className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length && replaceTarget.current) void addFiles(l.slice(0, 1), replaceTarget.current); }} />

      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2.5 sm:px-5">
        <button type="button" onClick={onCancel} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          <X size={16} aria-hidden="true" /> Cancel
        </button>
        <h1 className="flex-1 truncate text-center text-[0.95rem] font-semibold">Check your photos</h1>
        <span className="w-[76px]" aria-hidden="true" />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 pb-8 pt-5 sm:px-6">
          <p className="text-[0.9rem] text-[var(--text-muted)]">Aria cropped each photo to its page and sharpened it. This is exactly what your lesson will show. Crop any of them yourself if the page is not quite right.</p>
          {notice && (
            <p role="status" className="flex items-start gap-2 rounded-[var(--radius-md,12px)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[0.85rem] text-[var(--text-muted)]">
              <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" /> <span className="flex-1">{notice}</span>
              <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="text-[var(--text-faint)] hover:text-[var(--text)]"><X size={14} /></button>
            </p>
          )}
          {items.length === 0 && (
            <div className="grid place-items-center gap-2 py-16 text-[var(--text-muted)]">
              <Loader2 className="animate-spin" size={24} aria-hidden="true" />
              <p className="text-[0.9rem]">Opening your photos…</p>
            </div>
          )}
          <ol className="flex flex-col gap-6" aria-label="Your pages">
            {items.map((it, i) => {
              const verdict = it.result ? verdictText(it.result.problem, { blurPx: it.result.blurPx, cropGiven: it.result.cropGiven, pageFound: Boolean(it.result.corners) }) : null;
              const bad = it.error || (verdict?.blocks && !it.useAnyway);
              return (
                <li key={it.id} className={`overflow-hidden rounded-[var(--radius-lg,16px)] border bg-[var(--surface)] ${bad ? "border-[var(--danger,#ef4444)]" : "border-[var(--border)]"}`}>
                  <div className="flex items-center gap-2 px-3 py-2 text-[0.85rem]">
                    <span className="font-semibold">Page {i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-[var(--text-faint)]">{it.name}</span>
                  </div>
                  <div className="relative bg-[var(--surface-2)]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the student's own photo, in this browser */}
                    <img
                      src={it.result?.image ?? it.originalUrl}
                      alt={`Page ${i + 1}${it.result ? ", cropped and sharpened" : ""}`}
                      className={`mx-auto block max-h-[78vh] w-auto max-w-full object-contain transition-opacity ${it.busy ? "opacity-50" : ""}`}
                    />
                    {it.busy && (
                      <span className="absolute inset-0 grid place-items-center">
                        <span className="inline-flex items-center gap-2 rounded-full bg-black/70 px-3.5 py-2 text-[0.88rem] text-white"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Finding the page and cleaning it…</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 px-3 py-3">
                    {it.error ? (
                      <p className="flex items-start gap-1.5 text-[0.88rem] text-[var(--danger,#ef4444)]"><TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" /> {it.error}</p>
                    ) : verdict && !it.busy ? (
                      <p className={`flex items-start gap-1.5 text-[0.88rem] ${verdict.tone === "bad" ? "text-[var(--danger,#ef4444)]" : verdict.tone === "warn" ? "text-[var(--warn,#d97706)]" : "text-[var(--text-muted)]"}`}>
                        {verdict.tone === "ok" ? <Check size={15} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" /> : <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />}
                        <span>{verdict.blocks && it.useAnyway ? "Used anyway, as you asked." : verdict.text}</span>
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <Btn onClick={() => setEditing(it.id)} disabled={it.busy}><Crop size={14} aria-hidden="true" /> Crop</Btn>
                      <Btn onClick={() => { replaceTarget.current = it.id; replaceRef.current?.click(); }} strong={Boolean(bad)}><RefreshCw size={14} aria-hidden="true" /> Replace</Btn>
                      {verdict?.blocks && !it.useAnyway && !it.busy && <Btn onClick={() => patch(it.id, { useAnyway: true })}>Use anyway</Btn>}
                      <Btn onClick={() => remove(it.id)} label={`Remove page ${i + 1}`}><Trash2 size={14} aria-hidden="true" /> Remove</Btn>
                      <span className="ml-auto flex gap-2">
                        <Btn onClick={() => move(it.id, -1)} disabled={i === 0} label={`Move page ${i + 1} up`}><ArrowUp size={14} aria-hidden="true" /></Btn>
                        <Btn onClick={() => move(it.id, 1)} disabled={i === items.length - 1} label={`Move page ${i + 1} down`}><ArrowDown size={14} aria-hidden="true" /></Btn>
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--page)] px-3 py-3 sm:px-5">
        <button type="button" onClick={() => addRef.current?.click()} disabled={items.length >= MAX} className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-4 text-[0.9rem] hover:border-[var(--accent)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          <ImagePlus size={16} aria-hidden="true" /> Add photos
        </button>
        {/* On a phone the hint has its own line above the buttons; beside them it squeezed into a one-word column. */}
        <span className={`order-first basis-full text-[0.82rem] text-[var(--text-faint)] sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto ${busy || blocked.length ? "" : "hidden sm:block"}`}>
          {busy ? "Checking…" : blocked.length ? `Replace or remove ${blocked.length === 1 ? "the photo" : `the ${blocked.length} photos`} marked in red first.` : ""}
        </span>
        <span className="flex-1 sm:hidden" aria-hidden="true" />
        <button type="button" onClick={() => void finish()} disabled={!canUse} className="inline-flex h-11 items-center gap-2 rounded-full bg-[var(--accent)] px-5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          {finishing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
          {ready.length ? `Use ${ready.length === 1 ? "this photo" : `these ${ready.length} photos`}` : "Use these photos"}
        </button>
      </footer>

      {editingItem && (
        <CropEditor
          photo={editingItem.original}
          corners={editingItem.corners}
          auto={editingItem.auto}
          onCancel={() => setEditing(null)}
          onSave={({ corners, photo }) => {
            setEditing(null);
            if (photo) {
              const url = URL.createObjectURL(photo);
              URL.revokeObjectURL(editingItem.originalUrl);
              // Turned: Aria's own crop of the turned photo is found again (its old one is in the old photo's terms).
              patch(editingItem.id, { original: photo, originalUrl: url, auto: null, autoKnown: false });
            }
            void run(editingItem.id, photo ?? editingItem.original, corners);
          }}
        />
      )}
    </div>
  );
}

function Btn({ children, onClick, disabled, label, strong }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; label?: string; strong?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[0.84rem] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${strong ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-on)]" : "border-[var(--border-strong)] text-[var(--text)] hover:border-[var(--accent)]"}`}
    >
      {children}
    </button>
  );
}
