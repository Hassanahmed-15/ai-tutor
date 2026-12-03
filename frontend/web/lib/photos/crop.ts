/**
 * PHOTO CROPS, PURE (unit-tested in lib/anim/photoCrop.test.ts): the crop editor's corner maths and what the student
 * is told about a checked photo. Shared by the phone capture (components/capture/PhoneCapture.tsx) and the computer's
 * photo check (components/photos/PhotoReview.tsx); the server's straightener is scripts/pdf_pipeline.py `photo`.
 *
 * Corners are 8 numbers: TL, TR, BR, BL as x, y fractions of the photo (0..1).
 */

export type Corners = number[];
export type PhotoVerdict = "blurry" | "too-blurry" | "dark" | "no-page" | null;

export const WHOLE: Corners = [0, 0, 1, 0, 1, 1, 0, 1];

/** A slightly inset frame: where the handles start when no page edge was found (easy to grab, clearly a crop). */
export const INSET: Corners = [0.06, 0.06, 0.94, 0.06, 0.94, 0.94, 0.06, 0.94];

export function validCorners(c: unknown): c is Corners {
  return Array.isArray(c) && c.length === 8 && c.every((v) => typeof v === "number" && Number.isFinite(v) && v >= -0.01 && v <= 1.01);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The corners after the photo is turned a quarter clockwise, `turns` times: (x, y) -> (1 - y, x), and the list
 *  re-ordered so it still starts at the new top-left. */
export function rotateCorners(c: Corners, turns: number): Corners {
  let pts = [0, 1, 2, 3].map((i) => [c[i * 2], c[i * 2 + 1]] as [number, number]);
  for (let t = 0; t < ((turns % 4) + 4) % 4; t++) {
    const mapped = pts.map(([x, y]) => [1 - y, x] as [number, number]);
    pts = [mapped[3], mapped[0], mapped[1], mapped[2]];
  }
  return pts.flatMap(([x, y]) => [round(x), round(y)]);
}

const round = (v: number) => Math.round(clamp01(v) * 10_000) / 10_000;

/** Corner i moved to (x, y), kept inside the photo and never crossed over its neighbours (a crop never turns inside out). */
export function moveCorner(c: Corners, i: number, x: number, y: number): Corners {
  const next = [...c];
  const gap = 0.04;
  let nx = clamp01(x);
  let ny = clamp01(y);
  // TL/BL stay left of TR/BR; TL/TR stay above BL/BR.
  const left = i === 0 || i === 3;
  const top = i === 0 || i === 1;
  const across = left ? (i === 0 ? 1 : 2) : i === 1 ? 0 : 3;
  const vertical = top ? (i === 0 ? 3 : 2) : i === 2 ? 1 : 0;
  nx = left ? Math.min(nx, c[across * 2] - gap) : Math.max(nx, c[across * 2] + gap);
  ny = top ? Math.min(ny, c[vertical * 2 + 1] - gap) : Math.max(ny, c[vertical * 2 + 1] + gap);
  next[i * 2] = round(nx);
  next[i * 2 + 1] = round(ny);
  return next;
}

export const sameCorners = (a: Corners | null | undefined, b: Corners | null | undefined) =>
  Boolean(a && b && a.length === 8 && b.length === 8 && a.every((v, i) => Math.abs(v - b[i]) < 0.002));

/** What the student is told under a checked photo. `tone` colours it; `blocks` means it is not used until retaken
 *  (or "use anyway"). */
export function verdictText(problem: PhotoVerdict, opts: { blurPx?: number; cropGiven?: boolean; pageFound?: boolean; answers?: boolean } = {}): { text: string; tone: "ok" | "warn" | "bad"; blocks: boolean } {
  if (problem === "too-blurry") return { text: "Too blurry to read. Please take it again, holding the phone still.", tone: "bad", blocks: true };
  if (problem === "dark") return { text: "Too dark to read. Please take it again in better light.", tone: "bad", blocks: true };
  if (problem === "no-page") return { text: "No page found. Crop it yourself, or take it again.", tone: "warn", blocks: true };
  if (problem === "blurry") return { text: "It was a little blurry, so it has been sharpened. Check you can read it.", tone: "warn", blocks: false };
  const sharpened = (opts.blurPx ?? 0) >= 0.6;
  if (opts.cropGiven) return { text: sharpened ? "Cropped your way and sharpened." : "Cropped your way.", tone: "ok", blocks: false };
  if (opts.pageFound === false) return { text: sharpened ? "Sharpened. Crop it if there is more than the page." : "Ready. Crop it if there is more than the page.", tone: "ok", blocks: false };
  return { text: sharpened ? "Cropped and sharpened." : "Cropped and ready.", tone: "ok", blocks: false };
}

/** The AI's page corners (lib/capture/pageCorners.ts) as 8 fractions TL TR BR BL, or null when they are not four sane points covering at least 8 % of the photo. */
export function cleanAiCorners(raw: { found?: unknown; corners?: unknown }): number[] | null {
  if (raw.found === false || !Array.isArray(raw.corners) || raw.corners.length !== 4) return null;
  const pts = raw.corners.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN]));
  if (pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05)) return null;
  const flat = pts.flatMap(([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
  // A sliver is not a page: the quad must cover at least 8 % of the photo.
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    area += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  return Math.abs(area) / 2 >= 0.08 ? flat.map((v) => Math.round(v * 10_000) / 10_000) : null;
}
