import { test } from "node:test";
import assert from "node:assert/strict";
import { INSET, WHOLE, cleanAiCorners, moveCorner, rotateCorners, sameCorners, validCorners, verdictText } from "../photos/crop";
import { DIR_BLURRY, DIR_SHAKEN, DIR_TOO_BLURRY, FOCUS_BLURRY, FOCUS_TOO_BLURRY, holdsPhoto, photoProblem } from "../capture/rules";

test("a quarter turn moves the top-left corner to the top-right, and four turns change nothing", () => {
  const c = [0.1, 0.2, 0.9, 0.15, 0.85, 0.95, 0.05, 0.9];
  const once = rotateCorners(c, 1);
  // The old bottom-left (0.05, 0.9) is the new top-left: (1 - 0.9, 0.05).
  assert.deepEqual(once.slice(0, 2), [0.1, 0.05]);
  // The old top-left (0.1, 0.2) is the new top-right: (1 - 0.2, 0.1).
  assert.deepEqual(once.slice(2, 4), [0.8, 0.1]);
  assert.ok(sameCorners(rotateCorners(c, 4), c));
  assert.ok(sameCorners(rotateCorners(WHOLE, 1), WHOLE));
});

test("a dragged corner stays inside the photo and never crosses its neighbours", () => {
  const out = moveCorner(WHOLE, 0, -0.5, 2);
  assert.equal(out[0], 0);
  // TL dragged below BL stops just above it.
  assert.ok(out[1] < WHOLE[7]);
  const right = moveCorner(INSET, 0, 0.99, 0.1);
  assert.ok(right[0] < INSET[2], "top-left stays left of top-right");
  assert.ok(validCorners(right));
  assert.ok(!validCorners([0, 0, 1, 0, 1, 1, 0]));
  assert.ok(!validCorners([0, 0, 1, 0, 1, 1, 0, 3]));
});

test("what the student is told: too blurry blocks, a little blurry is sharpened and used", () => {
  assert.equal(verdictText("too-blurry").blocks, true);
  assert.equal(verdictText("too-blurry").tone, "bad");
  assert.match(verdictText("too-blurry").text, /too blurry/i);
  assert.equal(verdictText("blurry").blocks, false);
  assert.match(verdictText("blurry").text, /sharpened/);
  assert.equal(verdictText(null, { blurPx: 0 }).text, "Cropped and ready.");
  assert.equal(verdictText(null, { blurPx: 1.2 }).text, "Cropped and sharpened.");
  assert.equal(verdictText(null, { cropGiven: true }).text, "Cropped your way.");
  assert.equal(verdictText("dark").blocks, true);
});

test("the page's focus decides blur; an older straightener's photo is judged as before", () => {
  const ok = { sharpness: 900, brightness: 160, pageFound: true };
  assert.equal(photoProblem({ ...ok, focus: 96 }), null);
  assert.equal(photoProblem({ ...ok, focus: FOCUS_BLURRY - 1 }), "blurry");
  assert.equal(photoProblem({ ...ok, focus: FOCUS_TOO_BLURRY - 1 }), "too-blurry");
  // A sparse page's low whole-photo variance no longer reads as blurry when the print itself is sharp.
  assert.equal(photoProblem({ sharpness: 30, brightness: 160, pageFound: true, focus: 90 }), null);
  assert.equal(photoProblem({ sharpness: 20, brightness: 160, pageFound: true }), "blurry");
  assert.equal(photoProblem({ ...ok, brightness: 30, focus: 5 }), "dark");
  // The student's own crop is a page, edges or not.
  assert.equal(photoProblem({ sharpness: 80, brightness: 160, pageFound: false, focus: 80 }), "no-page");
  assert.equal(photoProblem({ sharpness: 80, brightness: 160, pageFound: false, focus: 80, cropGiven: true }), null);
  assert.ok(holdsPhoto("too-blurry") && holdsPhoto("dark") && holdsPhoto("no-page"));
  assert.ok(!holdsPhoto("blurry") && !holdsPhoto(null));
});

test("hand shake and the AI's look decide too blurry, not the plain focus score alone", () => {
  const ok = { sharpness: 900, brightness: 160, pageFound: true, focus: 50 };
  // Calibrated on realistic study photos (2026-12-03): shaken pages scored focus 30-50 yet nobody could read them.
  assert.equal(photoProblem({ ...ok, dirMin: DIR_TOO_BLURRY - 1, dirMax: 60 }), "too-blurry");
  assert.equal(photoProblem({ ...ok, dirMin: DIR_SHAKEN - 2, dirMax: 100 }), "too-blurry", "sharp only one way: shaken");
  assert.equal(photoProblem({ ...ok, dirMin: DIR_SHAKEN - 2, dirMax: 60 }), "blurry", "soft every way, still readable: sharpened");
  assert.equal(photoProblem({ ...ok, dirMin: DIR_BLURRY + 20, dirMax: 120 }), null);
  assert.equal(photoProblem({ ...ok, dirMin: 80, dirMax: 120, clarity: "too blurry" }), "too-blurry", "the AI saw unreadable print");
  assert.equal(photoProblem({ ...ok, dirMin: 80, dirMax: 120, clarity: "slightly blurry" }), "blurry");
  assert.equal(photoProblem({ ...ok, brightness: 30, dirMin: 80, dirMax: 120 }), "dark");
});

test("the AI's corners: four points inside the photo covering a real page, else none", () => {
  assert.deepEqual(cleanAiCorners({ found: true, corners: [[0.2, 0.07], [0.85, 0.15], [1.02, 0.88], [0.1, 0.91]] }), [0.2, 0.07, 0.85, 0.15, 1, 0.88, 0.1, 0.91]);
  assert.equal(cleanAiCorners({ found: false }), null);
  assert.equal(cleanAiCorners({ found: true, corners: [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]] }), null);
  assert.equal(cleanAiCorners({ found: true, corners: [[0.4, 0.4], [0.5, 0.4], [0.5, 0.5], [0.4, 0.5]] }), null, "a sliver is not a page");
  assert.equal(cleanAiCorners({ found: true, corners: [[0, 0], [2, 0], [1, 1], [0, 1]] }), null);
});
