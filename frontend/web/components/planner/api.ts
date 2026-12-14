/**
 * THE CHAT PLANNER'S DEFAULT CALLS (docs/chat-planner.md "Server"): POST /api/planner/turn and POST
 * /api/planner/attach. ChatPlanner takes these as injectable props, so /planner-lab runs on a scripted mock instead.
 */
import { ensureSpendTag } from "@/lib/spendTag";
import { isPhotoSet, type AttachFn, type Attachment, type PlannerTurnRequest, type PlannerTurnResponse, type TurnFn } from "./types";

function spendHeader(): Record<string, string> {
  try {
    const tag = ensureSpendTag();
    return tag ? { "x-aria-spend": tag } : {};
  } catch {
    return {};
  }
}

async function errorText(res: Response, fallback: string): Promise<string> {
  try {
    const j = (await res.json()) as { error?: string };
    if (j?.error) return j.error;
  } catch { /* not JSON */ }
  return fallback;
}

/** A turn that failed in a way the student can act on; `retry: false` when Try again cannot help (a used-up budget). */
export class PlannerCallError extends Error {
  constructor(message: string, readonly retry = true) {
    super(message);
  }
}

/** The server bounds a turn at 50 s (app/api/planner/turn); past this the page stops waiting (QA 2026-11-30: 70 s of "…"). */
export const TURN_TIMEOUT_MS = 60_000;

export const defaultTurn: TurnFn = async (request: PlannerTurnRequest, opts): Promise<PlannerTurnResponse> => {
  let res: Response;
  try {
    res = await fetch("/api/planner/turn", {
      method: "POST",
      headers: { "content-type": "application/json", ...spendHeader() },
      body: JSON.stringify(request),
      signal: opts?.signal,
    });
  } catch (e) {
    if (opts?.signal?.aborted) throw e;
    // "Failed to fetch" means nothing to a student (QA 2026-11-30).
    throw new PlannerCallError("I can't reach Aria right now. Check your internet connection and try again.");
  }
  if (res.status === 429) throw new PlannerCallError(await errorText(res, "You've used today's planning allowance. It resets tomorrow."), false);
  if (res.status === 401) throw new PlannerCallError("Please sign in again to keep planning.", false);
  if (!res.ok) throw new PlannerCallError(res.status < 500 ? await errorText(res, "Aria couldn't answer just now. Please try again.") : "Aria couldn't answer just now. Please try again.");
  try {
    return (await res.json()) as PlannerTurnResponse;
  } catch {
    throw new PlannerCallError("Aria's reply didn't come through. Please try again.");
  }
};

/**
 * A FILE READ IN THE BACKGROUND (app/api/planner/attach GET ?job=): asked every few seconds until it is ready. A long
 * read used to end in "Aria could not read that file (504)": Azure's gateway closes a request at 240 s (2026-12-13).
 */
async function readingDone(job: string): Promise<Attachment> {
  const started = Date.now();
  let misses = 0;
  while (Date.now() - started < 15 * 60_000) {
    await new Promise((r) => setTimeout(r, 2500));
    const res = await fetch(`/api/planner/attach?job=${encodeURIComponent(job)}`, { cache: "no-store" }).catch(() => null);
    // A blip (a replica starting, the connection dropping for a moment) is asked again; many in a row is real.
    if (!res || res.status >= 500 || res.status === 404) {
      if (++misses >= 8) throw new Error("Aria lost track of that file. Please try again.");
      continue;
    }
    misses = 0;
    const body = (await res.json().catch(() => null)) as { status?: string; attachment?: Attachment; error?: string } | null;
    if (!res.ok) throw new Error(body?.error ?? `Aria could not read that file (${res.status}).`);
    if (body?.status === "done" && body.attachment) return body.attachment;
    if (body?.status === "failed") throw new Error(body.error ?? "Aria could not read that file.");
  }
  throw new Error("Reading that file took too long. Please try again, or send fewer pages at a time.");
}

/** A file goes up as form data (XHR, for the upload progress); a phone capture as `{ documentId }`. */
export const defaultAttach: AttachFn = (input, options) => {
  if (!(input instanceof File) && !isPhotoSet(input)) {
    return fetch("/api/planner/attach", {
      method: "POST",
      headers: { "content-type": "application/json", ...spendHeader() },
      body: JSON.stringify({ documentId: input.documentId, name: input.name, parse: input.parse, purpose: options?.purpose, async: true }),
    }).then(async (res) => {
      if (!res.ok) throw new Error(await errorText(res, `Aria could not read those pages (${res.status}).`));
      const body = (await res.json()) as Attachment | { job: string };
      const done = "job" in body ? await readingDone(body.job) : body;
      options?.onProgress?.(1);
      return done;
    });
  }
  return new Promise<Attachment>((resolve, reject) => {
    const form = new FormData();
    // Checked photos go as one set (the attach route makes them one document, a page each, in this order).
    if (isPhotoSet(input)) for (const f of input.photos) form.append("file", f, f.name);
    else form.append("file", input);
    if (options?.purpose) form.append("purpose", options.purpose);
    form.append("async", "1");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/planner/attach");
    for (const [k, v] of Object.entries(spendHeader())) xhr.setRequestHeader(k, v);
    // Uploading is the first 70%; the server's reading the rest (it gives no progress, so the chip waits at 0.7).
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) options?.onProgress?.(0.7 * (e.loaded / e.total)); };
    xhr.onload = () => {
      let body: unknown = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status === 202 && body && typeof (body as { job?: unknown }).job === "string") {
        // Read in the background (the server answers at once): asked until it is ready.
        readingDone((body as { job: string }).job).then((a) => { options?.onProgress?.(1); resolve(a); }, reject);
      } else if (xhr.status >= 200 && xhr.status < 300 && body) {
        options?.onProgress?.(1);
        resolve(body as Attachment);
      } else {
        reject(new Error((body as { error?: string } | null)?.error ?? `Aria could not read that file (${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
    xhr.send(form);
  });
};
