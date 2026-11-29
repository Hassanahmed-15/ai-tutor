/**
 * THE CHAT PLANNER'S DEFAULT CALLS (docs/chat-planner.md "Server"): POST /api/planner/turn and POST
 * /api/planner/attach. ChatPlanner takes these as injectable props, so /planner-lab runs on a scripted mock instead.
 */
import { ensureSpendTag } from "@/lib/spendTag";
import type { AttachFn, Attachment, PlannerTurnRequest, PlannerTurnResponse, TurnFn } from "./types";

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

export const defaultTurn: TurnFn = async (request: PlannerTurnRequest): Promise<PlannerTurnResponse> => {
  const res = await fetch("/api/planner/turn", {
    method: "POST",
    headers: { "content-type": "application/json", ...spendHeader() },
    body: JSON.stringify(request),
  });
  if (!res.ok) throw new Error(await errorText(res, `Aria could not answer (${res.status}).`));
  return (await res.json()) as PlannerTurnResponse;
};

/** A file goes up as form data (XHR, for the upload progress); a phone capture as `{ documentId }`. */
export const defaultAttach: AttachFn = (input, options) => {
  if (!(input instanceof File)) {
    return fetch("/api/planner/attach", {
      method: "POST",
      headers: { "content-type": "application/json", ...spendHeader() },
      body: JSON.stringify({ documentId: input.documentId, name: input.name, parse: input.parse, purpose: options?.purpose }),
    }).then(async (res) => {
      if (!res.ok) throw new Error(await errorText(res, `Aria could not read those pages (${res.status}).`));
      options?.onProgress?.(1);
      return (await res.json()) as Attachment;
    });
  }
  return new Promise<Attachment>((resolve, reject) => {
    const form = new FormData();
    form.append("file", input);
    if (options?.purpose) form.append("purpose", options.purpose);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/planner/attach");
    for (const [k, v] of Object.entries(spendHeader())) xhr.setRequestHeader(k, v);
    // Uploading is the first 70%; the server's reading the rest (it gives no progress, so the chip waits at 0.7).
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) options?.onProgress?.(0.7 * (e.loaded / e.total)); };
    xhr.onload = () => {
      let body: unknown = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && body) {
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
