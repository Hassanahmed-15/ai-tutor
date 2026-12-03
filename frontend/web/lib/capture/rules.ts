import { createHash, timingSafeEqual } from "node:crypto";

/**
 * THE PHONE CAPTURE'S RULES (pure, unit-tested in lib/anim/capture.test.ts): how long a QR code works, how many
 * photos it takes, what a photo must be, what counts as a bad shot, and how the phone's token is checked.
 */

export const CAPTURE_TTL_MS = 15 * 60_000;
export const MAX_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export type SlotState = "reading" | "ready" | "failed" | "held" | "deleted";
export type PhotoProblem = "blurry" | "too-blurry" | "dark" | "no-page";

export type CaptureSession = {
  id: string;
  userId: string;
  /** The lesson's spend tag (lib/spendTag.ts): the photos' reading is filed under it. */
  spendTag: string | null;
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
  /**
   * What the pages are for (2026-11-27): "lesson" (taught like a PDF, the default) or "answers" (a practice test's
   * paper answers, marked by Aria). Only the phone's wording changes. Absent on sessions made before it existed.
   */
  purpose?: CapturePurpose;
};

export type CapturePurpose = "lesson" | "answers";

export type SlotRecord = {
  n: number;
  /** Raised on every new photo in this slot: a read of an older photo can never mark the slot ready. */
  version: number;
  state: SlotState;
  problem?: PhotoProblem | null;
  error?: string | null;
  startedAt: number;
  width?: number;
  height?: number;
  /** The crop used (TL TR BR BL as fractions of the photo), from the page found or the student's own (2026-12-03). */
  corners?: number[] | null;
  /** True when the student set the crop themselves. */
  cropGiven?: boolean;
  /** The page's focus score (rules FOCUS_*) and the blur the sharpening undid, in pixels. */
  focus?: number;
  blurPx?: number;
  /** The print's weakest / strongest-direction sharpness, how the crop was found, and the AI's readability look. */
  dirMin?: number;
  dirMax?: number;
  method?: "student" | "ai" | "region" | "edges" | null;
  clarity?: "clear" | "slightly blurry" | "too blurry" | null;
};

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Constant-time: a wrong token takes as long to refuse as a nearly right one. */
export function tokenMatches(token: string | null | undefined, tokenHash: string): boolean {
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(tokenHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const isExpired = (session: Pick<CaptureSession, "expiresAt">, now = Date.now()) => now > session.expiresAt;

export const validSlot = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_PHOTOS;

/** JPEG or PNG, by their first bytes (the type a phone claims is not trusted). */
export function imageKind(bytes: Uint8Array): "jpeg" | "png" | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  return null;
}

/**
 * The page's focus score (scripts/pdf_pipeline.py _focus_score), calibrated 2026-12-03 on photographed pages blurred
 * on purpose: ~95-125 sharp, ~56 a slight blur, ~22 soft but readable once sharpened, <=13.5 too blurry for small
 * print even sharpened. Below FOCUS_TOO_BLURRY the student is asked to take it again; below FOCUS_BLURRY it is
 * sharpened and read, and they are told it was.
 */
export const FOCUS_TOO_BLURRY = 16;
export const FOCUS_BLURRY = 45;

/**
 * The print's sharpness in its WEAKEST direction (pdf_pipeline.py _directional_focus), calibrated 2026-12-03 on 6
 * realistic study photos × 9 blur levels against how much text Tesseract still read: below DIR_TOO_BLURRY, or below
 * DIR_SHAKEN while sharp only one way (weakest < half the strongest: hand shake), under a third of the text survived
 * on every photo; above DIR_BLURRY nearly all of it did. The AI's own look ("too blurry") is the other half: alone it
 * called some unreadable shaken pages "slightly blurry"; the measure alone was fooled by small print.
 */
export const DIR_TOO_BLURRY = 28;
export const DIR_SHAKEN = 45;
export const DIR_BLURRY = 50;

/**
 * What is wrong with a shot, from the straightener's measurements (scripts/pdf_pipeline.py photo): too dark to
 * read, far too blurry, a little blurry (sharpened, still read), or no page in it. `focus` is measured on the page
 * itself; a photo straightened by an older script has none (-1) and is judged on the whole photo's sharpness.
 * Too dark, too blurry or no page: held, unread, until the student retakes it or says "use anyway", so nothing is
 * spent on a photo that cannot be read.
 */
export function photoProblem(m: { sharpness: number; brightness: number; pageFound: boolean; focus?: number; cropGiven?: boolean; dirMin?: number; dirMax?: number; clarity?: "clear" | "slightly blurry" | "too blurry" | null }): PhotoProblem | null {
  if (m.brightness < 55) return "dark";
  if (m.clarity === "too blurry") return "too-blurry";
  const focus = typeof m.focus === "number" && m.focus >= 0 ? m.focus : null;
  const dirMin = typeof m.dirMin === "number" && m.dirMin >= 0 ? m.dirMin : null;
  if (dirMin !== null) {
    const oneWay = typeof m.dirMax === "number" && m.dirMax > 0 && dirMin / m.dirMax < 0.5;
    if (dirMin < DIR_TOO_BLURRY || (dirMin < DIR_SHAKEN && oneWay)) return "too-blurry";
    if (m.clarity === "slightly blurry" || dirMin < DIR_BLURRY) return "blurry";
  } else if (focus !== null) {
    if (focus < FOCUS_TOO_BLURRY) return "too-blurry";
    if (focus < FOCUS_BLURRY) return "blurry";
  } else if (m.sharpness < 45) return "blurry";
  // The student's own crop is a page, whatever its edges look like.
  if (!m.pageFound && !m.cropGiven && m.sharpness < 120) return "no-page";
  return null;
}

/** A problem that holds the photo unread (the student retakes it, or says "use anyway"). */
export const holdsPhoto = (problem: PhotoProblem | null | undefined) => problem === "dark" || problem === "no-page" || problem === "too-blurry";

/** The slots in the student's order: their chosen order first, then any other live slot by number. */
export function slotsInOrder(slots: SlotRecord[], order: number[] | null | undefined): SlotRecord[] {
  const live = slots.filter((s) => s.state !== "deleted");
  const byN = new Map(live.map((s) => [s.n, s]));
  const out: SlotRecord[] = [];
  for (const n of order ?? []) { const s = byN.get(n); if (s && !out.includes(s)) out.push(s); }
  for (const s of [...live].sort((a, b) => a.n - b.n)) if (!out.includes(s)) out.push(s);
  return out;
}
