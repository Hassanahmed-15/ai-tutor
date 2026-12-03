import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { appPath } from "@/lib/appPaths";
import { aiPageCorners, type Clarity } from "./pageCorners";

const execFileAsync = promisify(execFile);
const PYTHON = process.env.PDF_PYTHON_BINARY ?? "python3";
const SCRIPT = appPath("scripts", "pdf_pipeline.py");

export type StraightenedPhoto = {
  page: Buffer;
  vision: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  sharpness: number;
  brightness: number;
  pageFound: boolean;
  warped: boolean;
  /** The print's sharpness on the page itself (pdf_pipeline.py _focus_score; rules.ts FOCUS_*), before sharpening. */
  focus: number;
  /** The blur the sharpening undid, in pixels (0 = sharp already). */
  blurPx: number;
  /** The crop used, as fractions of the photo (TL TR BR BL, x y each), or null: no page edge found, none given. */
  corners: number[] | null;
  /** The print's sharpness in its weakest / strongest direction (hand shake; rules.ts photoProblem); -1 from an older script. */
  dirMin: number;
  dirMax: number;
  /** How the crop was found: the student's, the AI's (snapped to the paper), the paper-like region, the edge finder. */
  method: "student" | "ai" | "region" | "edges" | null;
  /** The AI's verdict on whether a student could read it (null: no AI look — the student cropped it, or the call failed). */
  clarity: Clarity | null;
  costUsd: number;
};

/** 8 numbers, each 0..1: the student's crop (TL TR BR BL). Anything else is no crop. */
export function cleanCorners(raw: unknown): number[] | null {
  const list = typeof raw === "string" ? raw.split(",").map(Number) : Array.isArray(raw) ? raw.map(Number) : null;
  if (!list || list.length !== 8 || list.some((v) => !Number.isFinite(v) || v < -0.01 || v > 1.01)) return null;
  return list.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000);
}

/**
 * A photographed page, flattened (scripts/pdf_pipeline.py `photo`): its outline found (or the student's own crop
 * used) and warped square, sharpened as much as its measured blur needs, a little contrast, and three copies — the page that is read, the strict panel's vision copy and a thumbnail — with the
 * measurements that say whether it is a good shot (lib/capture/rules.ts photoProblem). One Python process.
 */
export async function straightenPhoto(photo: Buffer, ext: "jpeg" | "png", options: { corners?: number[] | null; ai?: boolean } = {}): Promise<StraightenedPhoto> {
  // The AI finds the page (and says whether it is readable) unless the student set the crop; it never blocks: a
  // failed or slow call leaves the finding to the straightener's own finders.
  const given = cleanCorners(options.corners);
  const looked = !given && options.ai !== false
    ? await aiPageCorners(photo, { mime: ext === "png" ? "image/png" : "image/jpeg", ms: 20_000 }).catch((e: Error) => {
        console.warn(`[photo] AI page corners failed: ${e.message.slice(0, 160)}`);
        return null;
      })
    : null;
  const dir = await mkdtemp(path.join(os.tmpdir(), "aria-photo-"));
  try {
    const input = path.join(dir, `photo.${ext === "png" ? "png" : "jpg"}`);
    await writeFile(input, photo);
    const args = [SCRIPT, "photo", "--input", input, "--output-dir", dir, ...(given ? ["--corners", given.join(",")] : looked?.corners ? ["--ai-corners", looked.corners.join(",")] : [])];
    const { stdout } = await execFileAsync(PYTHON, args, {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });
    const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "{}";
    const m = JSON.parse(line) as Partial<StraightenedPhoto>;
    const [page, vision, thumb] = await Promise.all(["page.jpg", "vision.jpg", "thumb.jpg"].map((f) => readFile(path.join(dir, f))));
    return {
      page,
      vision,
      thumb,
      width: Number(m.width) || 0,
      height: Number(m.height) || 0,
      sharpness: Number(m.sharpness) || 0,
      brightness: Number(m.brightness) || 0,
      pageFound: m.pageFound === true,
      warped: m.warped === true,
      // An older script (no focus) is judged on its whole-photo sharpness, as before (rules.ts photoProblem).
      focus: Number.isFinite(Number(m.focus)) ? Number(m.focus) : -1,
      blurPx: Number(m.blurPx) || 0,
      corners: cleanCorners(m.corners),
      dirMin: Number.isFinite(Number(m.dirMin)) ? Number(m.dirMin) : -1,
      dirMax: Number.isFinite(Number(m.dirMax)) ? Number(m.dirMax) : -1,
      method: m.method === "student" || m.method === "ai" || m.method === "region" || m.method === "edges" ? m.method : null,
      clarity: looked?.clarity ?? null,
      costUsd: looked?.costUsd ?? 0,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
