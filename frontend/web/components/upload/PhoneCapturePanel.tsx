"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Crop, Loader2, RefreshCw, Smartphone, Trash2, TriangleAlert, X } from "lucide-react";
import { ensureSpendTag } from "@/lib/spendTag";
import type { CapturedDocument } from "@/lib/pendingBrief";
import { CropEditor } from "@/components/photos/CropEditor";
import { verdictText, type Corners, type PhotoVerdict } from "@/lib/photos/crop";

/**
 * "USE YOUR PHONE" ON THE COMPUTER (the QR capture). A QR code the student scans; their photos appear here as they
 * take them, each read the moment it arrives; "Use these pages" (or the phone's Send) assembles them into one
 * document and hands it on — the same next step as a PDF's pages: reference or strict.
 *
 * Since 2026-12-03 (owner) every page is shown BIG in a scrolling list, exactly as the lesson will show it — cropped to
 * the page by the AI and cleaned — and can be cropped by hand here too (the crop editor on the photo as taken; saved as
 * a new version, /api/capture/[id]/crop), used anyway when it was held, or removed.
 */

type Slot = { n: number; version: number; state: "reading" | "ready" | "failed" | "held" | "deleted"; problem: string | null; error: string | null; corners?: Corners | null; cropGiven?: boolean; blurPx?: number; straightened?: boolean; method?: string | null };
type Status = { status: "waiting" | "connected" | "sent" | "cancelled" | "expired"; expiresAt: number; order: number[]; slots: Slot[] };
type Created = { id: string; url: string; qrSvg: string; lan: boolean; expiresAt: number };


export function PhoneCapturePanel({ onClose, onDocument, purpose = "lesson" }: { onClose: () => void; onDocument: (doc: CapturedDocument) => void; /** "answers": a practice test's paper answers (the phone says "Submit my answers"). */ purpose?: "lesson" | "answers" }) {
  const [created, setCreated] = useState<Created | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const finishingRef = useRef(false);
  const doneRef = useRef(false);
  /** The page being cropped here: its photo as taken (fetched on demand) and the crop it has now. */
  const [cropping, setCropping] = useState<{ n: number; photo: Blob; corners: Corners | null; auto: Corners | null } | null>(null);
  const [opening, setOpening] = useState<number | null>(null);

  const create = useCallback(async () => {
    setError(null);
    setStatus(null);
    setCreated(null);
    try {
      ensureSpendTag();
      const res = await fetch("/api/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start the phone capture.");
      setCreated(data as Created);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [purpose]);

  // Exactly one capture per panel: development runs effects twice, and a second session made the panel watch a
  // code the phone never scanned.
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void create();
  }, [create]);

  const finish = useCallback(async () => {
    if (!created || finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    setError(null);
    try {
      const res = await fetch(`/api/capture/${created.id}/finish`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The pages could not be read.");
      doneRef.current = true;
      onDocument(data as CapturedDocument);
    } catch (e) {
      setError((e as Error).message);
      finishingRef.current = false;
      setFinishing(false);
    }
  }, [created, onDocument]);

  // Polled every second: the phone connecting, each photo arriving and being read, the phone's Send.
  useEffect(() => {
    if (!created) return;
    let stop = false;
    const tick = async () => {
      if (stop || doneRef.current) return;
      const res = await fetch(`/api/capture/${created.id}`, { cache: "no-store" }).catch(() => null);
      const data = res && res.ok ? ((await res.json().catch(() => null)) as Status | null) : null;
      if (!stop && data) setStatus(data);
      if (!stop) setTimeout(tick, 1000);
    };
    void tick();
    return () => { stop = true; };
  }, [created]);

  const live = (status?.slots ?? []).filter((s) => s.state !== "deleted");
  const ordered = [...live].sort((a, b) => {
    const ia = status?.order.indexOf(a.n) ?? -1;
    const ib = status?.order.indexOf(b.n) ?? -1;
    return (ia < 0 ? 99 + a.n : ia) - (ib < 0 ? 99 + b.n : ib);
  });
  const ready = live.filter((s) => s.state === "ready").length;
  const reading = live.filter((s) => s.state === "reading").length;
  const usable = ready > 0;

  // The phone pressed Send: carry on by ourselves once nothing is still being read.
  useEffect(() => {
    if (status?.status === "sent" && usable && reading === 0 && !finishingRef.current && !doneRef.current) void finish();
  }, [status?.status, usable, reading, finish]);

  const close = () => {
    if (created && !doneRef.current) void fetch(`/api/capture/${created.id}`, { method: "DELETE" }).catch(() => undefined);
    onClose();
  };

  const expired = status?.status === "expired" || status?.status === "cancelled";
  const connected = status && status.status !== "waiting";

  const act = async (body: Record<string, unknown>) => {
    if (!created) return;
    await fetch(`/api/capture/${created.id}/phone`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
  };
  const openCrop = async (s: Slot) => {
    if (!created) return;
    setOpening(s.n);
    setError(null);
    try {
      const res = await fetch(`/api/capture/${created.id}/image/${s.n}?v=${s.version}&original=1`, { cache: "no-store" });
      if (!res.ok) throw new Error("The photo as taken is not here any more. Please take it again on your phone.");
      const photo = await res.blob();
      setCropping({ n: s.n, photo, corners: s.corners ?? null, auto: s.cropGiven ? null : s.corners ?? null });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening(null);
    }
  };
  const saveCrop = async (n: number, corners: Corners, photo?: Blob) => {
    if (!created) return;
    setCropping(null);
    const form = new FormData();
    form.append("n", String(n));
    form.append("corners", corners.join(","));
    if (photo) form.append("photo", photo, `page-${n}.jpg`);
    const res = await fetch(`/api/capture/${created.id}/crop`, { method: "POST", body: form }).catch(() => null);
    if (!res || !res.ok) setError("That crop could not be saved. Please try again.");
  };

  const hasPages = ordered.length > 0;

  return (
    <div role="dialog" aria-modal="true" aria-label="Use your phone" className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-3 backdrop-blur-sm sm:p-4" onClick={close}>
      <div className={`flex max-h-[94vh] w-full flex-col rounded-[var(--radius-lg)] border border-[var(--hud-line)] bg-[var(--hud-surface)] p-4 shadow-[var(--elev-2)] sm:p-5 ${hasPages ? "h-[94vh] max-w-[1040px]" : "max-w-[620px]"}`} onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-[1.35rem] text-[var(--hud-text)]"><Smartphone size={20} /> Use your phone</h2>
            <p className="mt-1 text-[0.85rem] text-[var(--hud-text-dim)]">{purpose === "answers" ? "Scan the code with your phone’s camera, then photograph each page of your working (up to 6). They appear here as they arrive." : <>Scan the code with your phone&apos;s camera, then take or choose up to 6 pages. Aria crops, cleans and reads each one as it arrives.</>}</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--hud-text-dim)] hover:bg-[var(--hud-surface-2)]"><X size={18} /></button>
        </div>

        <div className={`mt-4 grid min-h-0 flex-1 gap-4 ${hasPages ? "grid-rows-[auto_1fr] sm:grid-cols-[180px_1fr] sm:grid-rows-1" : "sm:grid-cols-[220px_1fr]"}`}>
          <div className={`flex items-center gap-2 ${hasPages ? "flex-row sm:flex-col" : "flex-col"}`}>
            {created && !expired ? (
              <div className={`${hasPages ? "size-[110px] sm:size-[180px]" : "size-[220px]"} shrink-0 overflow-hidden rounded-xl bg-white p-2 [&_svg]:block [&_svg]:h-full [&_svg]:w-full`} role="img" aria-label="QR code to open on your phone" dangerouslySetInnerHTML={{ __html: created.qrSvg }} />
            ) : (
              <div className="grid size-[180px] place-items-center rounded-xl border border-dashed border-[var(--hud-line)] text-center text-[0.8rem] text-[var(--hud-text-dim)]">
                {expired ? <button type="button" onClick={() => void create()} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hud-line)] px-3 py-1.5 text-[var(--hud-text)]"><RefreshCw size={14} /> New code</button> : <Loader2 className="animate-spin" size={20} />}
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-1 sm:items-center">
              <p className="text-[0.72rem] text-[var(--hud-text-faint)] sm:text-center">
                {expired ? "This code has expired." : connected ? "Phone connected" : "Waiting for your phone…"}
              </p>
              {created?.lan && !expired && <p className="text-[0.7rem] text-[var(--hud-text-faint)] sm:text-center">Your phone must be on the same Wi-Fi as this computer.</p>}
              {/* Development only: the QR opens the live site (PUBLIC_BASE_URL); this opens the same phone page on THIS
                  server, so a change to it can be tried in a browser here (the capture store is shared). */}
              {process.env.NODE_ENV !== "production" && created && !expired && (
                <a href={`/capture/${created.id}#t=${created.url.split("#t=")[1] ?? ""}`} target="_blank" rel="noreferrer" className="text-[0.7rem] text-[var(--hud-cyan)] underline sm:text-center">
                  Dev: open the phone page here
                </a>
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-col">
            <p className="shrink-0 text-[0.8rem] font-semibold text-[var(--hud-text-dim)]">
              {hasPages ? `${live.length} of 6 pages · cropped and cleaned, exactly as your lesson will show them` : "Your pages appear here, big, as you take them"}
            </p>
            {hasPages ? (
              <ol aria-label="Your pages" className="mt-2 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
                {ordered.map((s, i) => {
                  const verdict = s.straightened ? verdictText((s.problem ?? null) as PhotoVerdict, { blurPx: s.blurPx, cropGiven: s.cropGiven, pageFound: Boolean(s.corners) }) : null;
                  const bad = s.state === "failed" || (s.state === "held" && verdict?.blocks);
                  return (
                    <li key={s.n} className={`overflow-hidden rounded-xl border bg-[var(--hud-surface-2)] ${bad ? "border-[var(--hud-warn)]" : "border-[var(--hud-line)]"}`}>
                      <div className="flex items-center gap-2 px-3 py-2 text-[0.85rem] text-[var(--hud-text)]">
                        <span className="font-semibold">Page {i + 1}</span>
                        <span className="ml-auto inline-flex items-center gap-1 text-[0.75rem] text-[var(--hud-text-dim)]">
                          {s.state === "ready" ? <><Check size={12} className="text-[var(--hud-cyan)]" /> Read</> : s.state === "reading" ? <><Loader2 size={12} className="animate-spin" /> {s.straightened ? "Aria is reading it…" : "Cropping and cleaning…"}</> : s.state === "held" ? <><TriangleAlert size={12} /> Not used yet</> : <><TriangleAlert size={12} /> Take it again</>}
                        </span>
                      </div>
                      <div className="relative grid min-h-[200px] place-items-center bg-black/25">
                        {s.straightened ? (
                          // eslint-disable-next-line @next/next/no-img-element -- the student's own page, private to them
                          <img src={`/api/capture/${created?.id}/image/${s.n}?v=${s.version}`} alt={`Page ${i + 1}, cropped and cleaned`} className="block max-h-[72vh] w-auto max-w-full object-contain" />
                        ) : (
                          <span className="inline-flex items-center gap-2 rounded-full bg-black/70 px-3.5 py-2 text-[0.85rem] text-white"><Loader2 size={15} className="animate-spin" /> Finding the page and cleaning it…</span>
                        )}
                      </div>
                      <div className="space-y-2 px-3 py-2.5">
                        {s.state === "failed" ? (
                          <p className="flex items-start gap-1.5 text-[0.83rem] text-[var(--hud-warn)]"><TriangleAlert size={14} className="mt-0.5 shrink-0" /> {s.error || "This page could not be read. Take it again on your phone."}</p>
                        ) : verdict ? (
                          <p className={`flex items-start gap-1.5 text-[0.83rem] ${verdict.tone === "ok" ? "text-[var(--hud-text-dim)]" : "text-[var(--hud-warn)]"}`}>
                            {verdict.tone === "ok" ? <Check size={14} className="mt-0.5 shrink-0 text-[var(--hud-cyan)]" /> : <TriangleAlert size={14} className="mt-0.5 shrink-0" />}
                            <span>{verdict.text}{verdict.blocks && s.state === "held" ? " Take it again on your phone, crop it, or use it anyway." : ""}</span>
                          </p>
                        ) : null}
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" disabled={!s.straightened || opening === s.n} onClick={() => void openCrop(s)} className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--hud-line)] px-3 text-[0.8rem] text-[var(--hud-text)] hover:border-[var(--hud-cyan)] disabled:opacity-40">
                            {opening === s.n ? <Loader2 size={13} className="animate-spin" /> : <Crop size={13} />} Crop
                          </button>
                          {s.state === "held" && <button type="button" onClick={() => void act({ action: "use", n: s.n })} className="inline-flex h-8 items-center rounded-full border border-[var(--hud-line)] px-3 text-[0.8rem] text-[var(--hud-text)] hover:border-[var(--hud-cyan)]">Use anyway</button>}
                          <button type="button" onClick={() => void act({ action: "delete", n: s.n })} aria-label={`Remove page ${i + 1}`} className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--hud-line)] px-3 text-[0.8rem] text-[var(--hud-text)] hover:border-[var(--hud-warn)]"><Trash2 size={13} /> Remove</button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="mt-2 grid min-h-[200px] flex-1 place-items-center rounded-xl border border-dashed border-[var(--hud-line)] text-center text-[0.82rem] text-[var(--hud-text-faint)]">
                <span className="max-w-[260px] px-4">Each photo is cropped to the page and cleaned the moment it arrives. You can crop it again here.</span>
              </div>
            )}
            {error && <p role="alert" className="mt-2 shrink-0 text-[0.8rem] text-[var(--hud-danger)]">{error}</p>}
            <button
              type="button"
              disabled={!usable || reading > 0 || finishing}
              onClick={() => void finish()}
              className="hud-btn-primary mt-3 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-[0.92rem] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {finishing ? <><Loader2 size={16} className="animate-spin" /> Aria is putting your pages together…</> : reading > 0 ? <><Loader2 size={16} className="animate-spin" /> Reading {reading} page{reading === 1 ? "" : "s"}…</> : `Use ${ready || ""} page${ready === 1 ? "" : "s"}`.replace("  ", " ")}
            </button>
          </div>
        </div>
      </div>
      {cropping && (
        <div onClick={(e) => e.stopPropagation()}>
          <CropEditor
            photo={cropping.photo}
            corners={cropping.corners}
            auto={cropping.auto}
            onCancel={() => setCropping(null)}
            onSave={({ corners, photo }) => void saveCrop(cropping.n, corners, photo)}
          />
        </div>
      )}
    </div>
  );
}
