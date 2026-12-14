"use client";

/**
 * "NARRATE MY SLIDES" (Teacher mode; lib/teach/slides.ts). The teacher's PDF is rendered page by page right here by
 * pdf.js (the PDF reader's copy in /pdfjs), each page kept as an exact picture with its printed lines and their places;
 * photos of slides are used as they are. Then POST /api/teach/slides and the Lesson Studio opens while Aria writes each
 * slide's words. PowerPoint: saved as PDF first (a browser cannot draw a .pptx exactly).
 */
import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, Presentation, X } from "lucide-react";
import type { SlideLine } from "@/lib/teach/slidesRules";
import type { VoiceMood } from "@/lib/teachers";
import { MoodPicker } from "./MoodPicker";

type Page = { image: string; text: string; lines: SlideLine[]; aspect: number };
const WIDTH = 1600;
/** The most slides one narrated lesson takes (owner 2026-12-10: "20 is far too few, about 50" — then 60). */
const MAX = 60;
// pdf.js is loaded from the site (public/pdfjs), not bundled: the PDF reader's copy.
const load = new Function("u", "return import(u)") as (u: string) => Promise<{ getDocument: (o: { data: Uint8Array }) => { promise: Promise<PdfDoc> }; GlobalWorkerOptions: { workerSrc: string } }>;
type PdfItem = { str: string; transform: number[]; width: number };
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number; scale: number; convertToViewportPoint: (x: number, y: number) => [number, number] }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> }; getTextContent: () => Promise<{ items: PdfItem[] }> }> };

/** Text runs on one baseline joined into a line, with its box as fractions of the page. */
function linesOf(items: PdfItem[], vp: { width: number; height: number; scale: number; convertToViewportPoint: (x: number, y: number) => [number, number] }): SlideLine[] {
  const runs = items.filter((i) => i.str?.trim()).map((i) => {
    const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
    const h = Math.abs(i.transform[3]) * vp.scale;
    return { t: i.str, x, y: y - h, w: i.width * vp.scale, h: h * 1.25 };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Array<{ t: string; x: number; y: number; r: number; b: number }> = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - r.y) < r.h * 0.5 && r.x - last.r < r.h * 3) {
      last.t = `${last.t}${r.x - last.r > r.h * 0.15 ? " " : ""}${r.t}`;
      last.r = Math.max(last.r, r.x + r.w);
      last.b = Math.max(last.b, r.y + r.h);
    } else out.push({ t: r.t, x: r.x, y: r.y, r: r.x + r.w, b: r.y + r.h });
  }
  return out.slice(0, 120).map((l) => ({ t: l.t.trim(), x: l.x / vp.width, y: l.y / vp.height, w: (l.r - l.x) / vp.width, h: (l.b - l.y) / vp.height }));
}

/** How many pages the last PDF had (a longer deck is cut to MAX, and the teacher is told). */
let lastTotal = 0;

async function pdfPages(file: File, onProgress: (n: number, of: number) => void): Promise<Page[]> {
  const lib = await load("/pdfjs/pdf.min.mjs");
  lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: Page[] = [];
  lastTotal = doc.numPages;
  for (let n = 1; n <= Math.min(doc.numPages, MAX); n++) {
    onProgress(n, Math.min(doc.numPages, MAX));
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const lines = linesOf((await page.getTextContent()).items, vp);
    out.push({ image: c.toDataURL("image/jpeg", 0.86), text: lines.map((l) => l.t).join("\n"), lines, aspect: vp.width / vp.height });
  }
  return out;
}

async function photoPages(files: File[]): Promise<Page[]> {
  const out: Page[] = [];
  for (const f of files.slice(0, MAX)) {
    const img = await createImageBitmap(f);
    const scale = Math.min(1, WIDTH / img.width);
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    out.push({ image: c.toDataURL("image/jpeg", 0.86), text: "", lines: [], aspect: c.width / c.height });
  }
  return out;
}

/** `initialFile`: a file the teacher already chose (the teacher app's composer): read at once. */
export function SlidesDialog({ onClose, initialFile, defaultMood = "normal" }: { onClose: () => void; initialFile?: File; /** The mood in the teacher's voice settings; this lesson can have its own. */ defaultMood?: VoiceMood }) {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [title, setTitle] = useState("");
  const [fidelity, setFidelity] = useState<"strict" | "reference">("strict");
  const [mood, setMood] = useState<VoiceMood>(defaultMood);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cut, setCut] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = async (files: File[]) => {
    setError(null);
    if (!files.length) return;
    const f = files[0];
    if (/\.(pptx?|key)$/i.test(f.name)) { setError("Save your slides as a PDF first (in PowerPoint: File → Save As → PDF), then add the PDF here."); return; }
    try {
      setBusy("Reading your slides…");
      const got = /\.pdf$/i.test(f.name) || f.type === "application/pdf" ? await pdfPages(f, (n, of) => setBusy(`Reading slide ${n} of ${of}…`)) : await photoPages(files.filter((x) => x.type.startsWith("image/")));
      if (!got.length) throw new Error("No slides were found in that file.");
      setCut(/\.pdf$/i.test(f.name) || f.type === "application/pdf" ? Math.max(0, lastTotal - got.length) : Math.max(0, files.length - got.length));
      setPages(got);
      setTitle((t) => t || f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").slice(0, 120));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setBusy(null);
    }
  };
  const first = useRef(initialFile);
  useEffect(() => {
    const f = first.current;
    first.current = undefined;
    if (f) queueMicrotask(() => void pick([f]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with the file it opened with
  }, []);
  const make = async () => {
    if (!pages) return;
    setBusy("Sending your slides…");
    setError(null);
    try {
      // The pictures go first, a few at a time (owner 2026-12-12: a 58-slide deck sent as one ~20 MB request "could
      // not be sent"); each small request is tried three times. Then the lesson is made (once: a retry could narrate it twice) from the words and places alone.
      const post = async (url: string, body: unknown, tries = 3) => {
        for (let attempt = 0; ; attempt++) {
          const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
          const d = res ? await res.json().catch(() => null) : null;
          if (res?.ok && d) return d;
          if (attempt >= tries - 1 || (res && res.status < 500 && res.status !== 408 && res.status !== 429)) throw new Error(d?.error || "Your slides could not be sent. Check your connection and try again.");
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      };
      let id: string | undefined;
      for (let i = 0; i < pages.length; ) {
        const batch: Array<{ n: number; image: string }> = [];
        let size = 0;
        while (i < pages.length && batch.length < 12 && (batch.length === 0 || size + pages[i].image.length <= 3_000_000)) {
          batch.push({ n: i + 1, image: pages[i].image });
          size += pages[i].image.length;
          i++;
        }
        setBusy(`Sending slide ${i} of ${pages.length}…`);
        id = (await post("/api/teach/slides/pages", { ...(id ? { id } : {}), pages: batch })).id;
      }
      setBusy("Starting your lesson…");
      const d = await post("/api/teach/slides", { id, title, fidelity, mood, pages: pages.map(({ text, lines, aspect }) => ({ text, lines, aspect })) }, 1);
      window.location.assign(`/teach/lesson/${encodeURIComponent(d.lesson.id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your slides could not be sent.");
      setBusy(null);
    }
  };
  const radio = (on: boolean) => `flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left ${on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`;
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-[var(--scrim)] p-4" role="dialog" aria-label="Narrate my slides">
      <div className="max-h-[92dvh] w-full max-w-[620px] overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text)]" data-slides-dialog="">
        <div className="flex items-start gap-3">
          <Presentation size={26} className="mt-0.5 text-[var(--accent)]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.35rem] font-bold">Your slides, narrated</h2>
            <p className="mt-1 text-[0.9rem] text-[var(--text-muted)]">Your slides, exactly as they are. Aria explains each one.</p>
          </div>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </div>
        {!pages ? (
          <div className="mt-5 rounded-2xl border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">
            <button type="button" onClick={() => fileRef.current?.click()} disabled={Boolean(busy)} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] disabled:opacity-60" data-slides-pick="">
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <FileUp size={16} aria-hidden="true" />} {busy ?? "Choose slides (PDF)"}
            </button>
            <p className="mt-2 text-[0.8rem] text-[var(--text-muted)]">PowerPoint? Save as PDF first.</p>
            <input ref={fileRef} type="file" accept=".pdf,image/*,.ppt,.pptx" multiple className="hidden" data-slides-file="" onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; void pick(fs); }} />
          </div>
        ) : (
          <>
            <div className="mt-4 flex gap-2 overflow-x-auto pb-1" aria-label="Your slides">
              {pages.slice(0, 12).map((p, i) => <img key={i} src={p.image} alt={`Slide ${i + 1}`} className="h-20 shrink-0 rounded-md border border-[var(--border)] bg-white" />)}
              {pages.length > 12 && <span className="self-center px-2 text-[0.8rem] text-[var(--text-muted)]">+{pages.length - 12} more</span>}
            </div>
            <p className="mt-1 text-[0.8rem] text-[var(--text-muted)]">{pages.length} slide{pages.length === 1 ? "" : "s"}</p>
            {cut > 0 && <p role="status" className="mt-1 rounded-lg bg-[var(--warning-soft)] px-2.5 py-1.5 text-[0.8rem]" data-slides-cut="">Only the first {MAX} slides are used ({cut} more left out). Split the deck into parts of {MAX} to narrate the rest.</p>}
            <label className="mt-3 block text-[0.85rem] font-semibold">Lesson title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--page)] px-3 py-2 text-[0.95rem] outline-none focus:border-[var(--accent)]" /></label>
            <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="How Aria explains them">
              <button type="button" role="radio" aria-checked={fidelity === "strict"} onClick={() => setFidelity("strict")} className={radio(fidelity === "strict")}><span className="text-[0.9rem] font-semibold">Only what is on my slides</span></button>
              <button type="button" role="radio" aria-checked={fidelity === "reference"} onClick={() => setFidelity("reference")} className={radio(fidelity === "reference")}><span className="text-[0.9rem] font-semibold">Aria may add examples</span></button>
            </div>
            <div className="mt-3"><MoodPicker value={mood} onChange={setMood} disabled={Boolean(busy)} label="Voice mood" /></div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => void make()} disabled={Boolean(busy) || !title.trim()} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-[0.98rem] font-semibold text-[var(--accent-on)] disabled:opacity-50" data-slides-make="">{busy ?? "Make the lesson"}</button>            </div>
          </>
        )}
        {error && <p role="alert" className="mt-3 text-[0.88rem] text-[var(--danger)]">{error}</p>}
      </div>
    </div>
  );
}
