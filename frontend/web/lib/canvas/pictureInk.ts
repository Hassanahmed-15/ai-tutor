import { createCanvas, loadImage } from "@napi-rs/canvas";

/**
 * A PICTURE'S OWN OUTLINES AS INK, for the "drawn-on" board template (lib/canvas/boardTemplates.ts; owner 2026-12-10).
 * The board sketches the picture in ink first, then colours each part in as it is named. The ink is traced from the
 * picture itself — its dark outlines, and the edges between its colours — so ink and colour line up exactly, and the
 * reveal can never draw a line the picture does not have (how whiteboard-animation tools reveal pictures, research
 * 2026-12-10). A transparent PNG, same size and aspect as the stored picture, made once; no model call.
 */
export async function pictureInk(picture: Buffer, maxWidth = 1000): Promise<Buffer> {
  const img = await loadImage(picture);
  const W = Math.min(maxWidth, img.width);
  const H = Math.round((W * img.height) / img.width);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, W, H);
  const src = ctx.getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H);
  const top = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    lum[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
    top[i] = Math.max(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
  }
  const out = ctx.createImageData(W, H);
  const d = out.data;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      // Sobel: the edges between colours (a red chamber beside a blue one has no dark line between them).
      const gx = lum[i - W + 1] + 2 * lum[i + 1] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - 1] - lum[i + W - 1];
      const gy = lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - W] - lum[i - W + 1];
      const edge = Math.min(1, Math.max(0, (Math.hypot(gx, gy) - 70) / 160));
      // The picture's own dark outlines (textbook pictures are drawn with them): dark in every channel — a deep red
      // or blue part is colour, not line (a red chamber came out as a grey wash when darkness was brightness alone).
      const dark = Math.min(1, Math.max(0, (95 - top[i]) / 50));
      const a = Math.max(dark, edge * 0.85);
      d[i * 4] = 28;
      d[i * 4 + 1] = 24;
      d[i * 4 + 2] = 46;
      d[i * 4 + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas.encode("png");
}

/** How much of the picture the ink covers (0–1): a photo-like picture with no clear outlines comes out as noise. */
export async function inkCoverage(ink: Buffer): Promise<number> {
  const img = await loadImage(ink);
  const w = Math.min(300, img.width);
  const h = Math.round((w * img.height) / img.width);
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let inked = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 96) inked++;
  return inked / (w * h);
}
