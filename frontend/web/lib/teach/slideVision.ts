import "server-only";
import { createCanvas, loadImage } from "@napi-rs/canvas";

/**
 * WHAT CHANGED FROM ONE SLIDE TO THE NEXT, BY LOOKING (owner 2026-12-10: a graph-traversal deck built one example up
 * over 15 slides — pictures with no printed words, so comparing their text found nothing, and Aria introduced "an
 * example of graph traversal" fifteen times). Both slides are shrunk to a 192-pixel-wide grey picture and compared
 * pixel by pixel: the share that changed, and the box around the change (on a 48 × 27 grid, ignoring specks). Free.
 */
export type SlideChange = { fraction: number; box: { x: number; y: number; w: number; h: number } | null };

const W = 192;
const GX = 48;

async function grey(src: Buffer, h: number): Promise<Uint8ClampedArray> {
  const img = await loadImage(src);
  const c = createCanvas(W, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, h);
  ctx.drawImage(img, 0, 0, W, h);
  const px = ctx.getImageData(0, 0, W, h).data;
  const out = new Uint8ClampedArray(W * h);
  for (let i = 0; i < out.length; i++) out[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0;
  return out;
}

export async function slideChange(prev: Buffer, cur: Buffer, aspect: number): Promise<SlideChange> {
  const h = Math.max(24, Math.round(W / (aspect > 0.2 ? aspect : 16 / 9)));
  const [a, b] = await Promise.all([grey(prev, h), grey(cur, h)]);
  const gy = Math.max(8, Math.round(GX / (W / h)));
  const cellW = W / GX, cellH = h / gy;
  const cells = new Uint16Array(GX * gy);
  let changed = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    if (Math.abs(a[y * W + x] - b[y * W + x]) > 40) {
      changed += 1;
      cells[Math.min(gy - 1, Math.floor(y / cellH)) * GX + Math.min(GX - 1, Math.floor(x / cellW))] += 1;
    }
  }
  // A cell counts when a fair part of it changed (JPEG noise and anti-aliasing change single pixels).
  const enough = Math.max(2, Math.round(cellW * cellH * 0.12));
  let x0 = GX, y0 = gy, x1 = -1, y1 = -1;
  for (let cy = 0; cy < gy; cy++) for (let cx = 0; cx < GX; cx++) {
    if (cells[cy * GX + cx] < enough) continue;
    x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
  }
  const fraction = Number((changed / (W * h)).toFixed(4));
  if (x1 < 0) return { fraction, box: null };
  const pad = 1;
  const bx = Math.max(0, x0 - pad), by = Math.max(0, y0 - pad), bx1 = Math.min(GX, x1 + 1 + pad), by1 = Math.min(gy, y1 + 1 + pad);
  return { fraction, box: { x: Number((bx / GX).toFixed(4)), y: Number((by / gy).toFixed(4)), w: Number(((bx1 - bx) / GX).toFixed(4)), h: Number(((by1 - by) / gy).toFixed(4)) } };
}

/** A small copy of a slide for reading the whole deck at once (cheap "low detail" images). */
export async function thumbnail(src: Buffer, width = 512): Promise<string> {
  const img = await loadImage(src);
  const h = Math.round((width * img.height) / Math.max(1, img.width));
  const c = createCanvas(width, h);
  c.getContext("2d").drawImage(img, 0, 0, width, h);
  return `data:image/jpeg;base64,${(await c.encode("jpeg", 72)).toString("base64")}`;
}
