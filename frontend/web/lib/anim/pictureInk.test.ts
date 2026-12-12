import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { inkCoverage, pictureInk } from "../canvas/pictureInk";

/* A picture's own outlines as ink (the "drawn-on" board template, 2026-12-10). */

test("ink is the picture's outlines: dark where it has a line, clear on its plain background", async () => {
  const c = createCanvas(400, 300);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fbfaf6";
  ctx.fillRect(0, 0, 400, 300);
  ctx.fillStyle = "#d33"; // a red part, with a black outline
  ctx.fillRect(100, 80, 200, 140);
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 6;
  ctx.strokeRect(100, 80, 200, 140);
  const ink = await pictureInk(await c.encode("png"));
  const img = await loadImage(ink);
  assert.equal(img.width, 400);
  const k = createCanvas(400, 300);
  const kx = k.getContext("2d");
  kx.drawImage(img, 0, 0);
  const alpha = (x: number, y: number) => kx.getImageData(x, y, 1, 1).data[3];
  assert.ok(alpha(100, 150) > 200, "the outline is ink");
  assert.ok(alpha(30, 30) < 10, "the background is clear");
  assert.ok(alpha(200, 150) < 10, "a part's flat colour is clear (it comes in with the colour)");
  const cover = await inkCoverage(ink);
  assert.ok(cover > 0.01 && cover < 0.2);
});
