/**
 * THE CHAT PLANNER'S TYPES on the client. The contract itself is lib/planner/types.ts (docs/chat-planner.md
 * "Types"), shared with the server; this adds only the client's call shapes. Relative import so node --test can load it.
 */
import type { Attachment, PlannerTurnRequest, PlannerTurnResponse } from "../../lib/planner/types";

export type * from "../../lib/planner/types";

export type PlannerHistoryTurn = PlannerTurnRequest["history"][number];
export type PlannerMessage = PlannerTurnRequest["message"];

/**
 * What attach() takes: a file from the 📎 button or the drop zone, or a phone capture's document — with `parse`, the
 * CapturedDocument the capture's finish answered (the session is gone after that, so its text comes from the page).
 */
export type AttachInput =
  | File
  | { documentId: string; name?: string; pageCount?: number; parse?: Record<string, unknown> }
  /** Photos checked on the computer (components/photos/PhotoReview.tsx): the cleaned pages, in order, one attachment. */
  | { photos: File[]; name?: string };

export const isPhotoSet = (input: AttachInput): input is { photos: File[]; name?: string } => !(input instanceof File) && "photos" in input;
export type AttachOptions = { onProgress?: (fraction: number) => void; purpose?: Attachment["purpose"] };

/** `signal` aborts a turn the page stopped waiting for (its timeout, or the student left). */
export type TurnFn = (request: PlannerTurnRequest, opts?: { signal?: AbortSignal }) => Promise<PlannerTurnResponse>;
export type AttachFn = (input: AttachInput, options?: AttachOptions) => Promise<Attachment>;
