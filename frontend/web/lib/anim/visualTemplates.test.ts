import test from "node:test";
import assert from "node:assert/strict";
import {
  boxFromGemini,
  buildTimeline,
  effectiveTemplate,
  estimateTimings,
  findPart,
  focusView,
  nameAt,
  timeOf,
  splitSentences,
  stateAt,
  wideView,
  type GroundedPart,
} from "./visualTemplates";

/* Dynamic picture templates (owner, 2026-12-09): camera + spotlight on ONE picture, synced to the sentences. */

// The heart drawn by MAI-Image-2.7 Flash in the lab, as Gemini Flash-Lite boxed it (checked by eye).
const HEART: GroundedPart[] = [
  { name: "aorta", box: boxFromGemini([18, 389, 355, 595])! },
  { name: "left ventricle", box: boxFromGemini([469, 529, 934, 698])! },
  { name: "right ventricle", box: boxFromGemini([343, 312, 874, 542])! },
  { name: "right atrium", box: boxFromGemini([336, 312, 584, 429])! },
];
const SENTENCES = [
  "The heart is a muscular pump with four chambers.",
  "Blood from the body enters the right atrium.",
  "The right ventricle pushes it to the lungs.",
  "The thick left ventricle pumps blood to the whole body.",
  "It leaves through the aorta, the largest artery.",
];
const KEYFRAMES = [
  { sentence: 0, target: null },
  { sentence: 1, target: "right atrium" },
  { sentence: 2, target: "Right Ventricle" },
  { sentence: 3, target: "left ventricle" },
  { sentence: 4, target: "aorta" },
];
const timings = estimateTimings(SENTENCES);
const inside = (v: { x: number; y: number; w: number; h: number }) => v.x >= -1e-9 && v.y >= -1e-9 && v.x + v.w <= 1 + 1e-9 && v.y + v.h <= 1 + 1e-9;

test("Gemini boxes: [ymin,xmin,ymax,xmax]/1000 → fractions; specks and whole-picture boxes are dropped", () => {
  const b = boxFromGemini([100, 200, 300, 600])!;
  for (const [got, want] of [[b.x, 0.2], [b.y, 0.1], [b.w, 0.4], [b.h, 0.2]]) assert.ok(Math.abs(got - want) < 1e-9);
  assert.equal(boxFromGemini([0, 0, 10, 10]), null);
  assert.equal(boxFromGemini([0, 0, 1000, 1000]), null);
  assert.equal(boxFromGemini([1, 2, 3]), null);
  assert.equal(boxFromGemini("nope"), null);
});

test("parts are matched by name loosely (case, punctuation, one name inside the other)", () => {
  assert.equal(findPart(HEART, "Right Ventricle")?.name, "right ventricle");
  assert.equal(findPart(HEART, "the aorta")?.name, "aorta");
  assert.equal(findPart(HEART, null), undefined);
  assert.equal(findPart(HEART, "spleen"), undefined);
});

test("sentences split on full stops and line breaks; timings never overlap", () => {
  assert.deepEqual(splitSentences("One. Two two!\nThree"), ["One.", "Two two!", "Three"]);
  const t = estimateTimings(["a b c", "d e f g h i j k"]);
  assert.ok(t[0].end - t[0].start >= 2);
  assert.ok(t[1].start > t[0].end);
});

test("the camera never stretches the picture or leaves it, and never zooms past its cap", () => {
  for (const imageAspect of [1.5, 1, 16 / 9]) {
    const wide = wideView(1.5, imageAspect);
    assert.ok(inside(wide));
    assert.ok(Math.abs((wide.w / wide.h) * imageAspect - 1.5) < 1e-9);
    for (const part of HEART) {
      const v = focusView(part.box, 1.5, imageAspect, 2, 0.6);
      assert.ok(inside(v), `${part.name} view inside the picture`);
      assert.ok(Math.abs((v.w / v.h) * imageAspect - 1.5) < 1e-9, "same shape as the frame");
      assert.ok(wide.h / v.h <= 2 + 1e-9, "zoom capped");
    }
  }
});

test("tour: wide on the opener, then each sentence frames and labels its own part", () => {
  const tl = buildTimeline({ template: "tour", keyframes: KEYFRAMES, parts: HEART, timings });
  assert.equal(tl.template, "tour");
  assert.equal(tl.shots.length, 5);
  assert.equal(tl.shots[0].view.w, 1);
  assert.ok(tl.shots[1].view.w < 1, "zoomed in on the right atrium");
  assert.deepEqual(tl.shots[3].labels.map((l) => l.text), ["left ventricle"]);
  // Holds still within a sentence: after the move has finished the view no longer changes.
  const s = tl.shots[2];
  const a = stateAt(tl, s.start + s.transition + 0.01)!;
  const b = stateAt(tl, s.end - 0.01)!;
  assert.deepEqual(a.view, b.view);
  // Mid-move it is between the two shots.
  const mid = stateAt(tl, s.start + s.transition / 2)!;
  assert.notDeepEqual(mid.view, s.view);
});

test("spotlight: one lit hole that moves from part to part, the rest dimmed", () => {
  const tl = buildTimeline({ template: "spotlight", keyframes: KEYFRAMES, parts: HEART, timings });
  assert.equal(tl.shots[0].dim, 0);
  assert.ok(tl.shots[2].dim > 0.4);
  assert.deepEqual(tl.shots[2].holes.map((h) => h.id), ["spot"]);
  const st = stateAt(tl, tl.shots[3].start + 0.3)!;
  assert.equal(st.holes.filter((h) => h.id === "spot").length, 1, "the same hole glides on, not a second one");
});

test("build-up: lit parts accumulate and the whole picture is revealed at the end", () => {
  const keyframes = [...KEYFRAMES.slice(0, 4), { sentence: 4, target: null }];
  const tl = buildTimeline({ template: "build", keyframes, parts: HEART, timings });
  assert.equal(tl.shots[1].holes.length, 1);
  assert.equal(tl.shots[3].holes.length, 3);
  assert.equal(tl.shots[4].dim, 0, "revealed");
  assert.ok(tl.shots[2].dim > 0.5);
  // When the last sentence names a part, the reveal comes just after it.
  const named = buildTimeline({ template: "build", keyframes: KEYFRAMES, parts: HEART, timings });
  assert.equal(named.shots.length, 6);
  assert.equal(named.shots[5].dim, 0);
  assert.ok(named.duration > named.shots[5].start + named.shots[5].transition);
});

test("path: the route grows by one part per sentence, and the line draws along its newest leg", () => {
  const tl = buildTimeline({ template: "path", keyframes: KEYFRAMES, parts: HEART, timings });
  assert.deepEqual(tl.shots.map((s) => s.path.length), [0, 1, 2, 3, 4]);
  const s = tl.shots[3];
  const st = stateAt(tl, s.start + s.transition / 2)!;
  assert.ok(st.path.lastLeg > 0 && st.path.lastLeg < 1);
});

test("compare: two panels of the first two parts named; the one being talked about is lit", () => {
  const keyframes = [
    { sentence: 0, target: null },
    { sentence: 1, target: "left ventricle" },
    { sentence: 2, target: "right ventricle" },
    { sentence: 3, target: null },
  ];
  const tl = buildTimeline({ template: "compare", keyframes, parts: HEART, timings: timings.slice(0, 4) });
  assert.equal(tl.shots[0].split, undefined);
  assert.deepEqual(tl.shots[1].split?.captions, ["left ventricle", "right ventricle"]);
  assert.equal(tl.shots[1].split?.active, 0);
  assert.equal(tl.shots[2].split?.active, 1);
  assert.equal(tl.shots[3].split?.active, null);
  const end = stateAt(tl, tl.shots[2].end - 0.01)!;
  assert.equal(end.splitMix, 1);
  assert.ok(end.split!.activeMix[1] > 0.99 && end.split!.activeMix[0] < 0.01);
});

test("detail-first: opens close on the hook, then pulls back to the whole", () => {
  const tl = buildTimeline({ template: "detail-first", keyframes: [{ sentence: 0, target: "aorta" }, ...KEYFRAMES.slice(1)], parts: HEART, timings });
  assert.ok(tl.shots[0].view.w < 0.7);
  assert.equal(tl.shots[1].view.w, 1);
  assert.ok(tl.shots[1].transition >= 1.5, "a slow pull-back");
});

test("a template the picture cannot support steps down; nothing found → a slow drift", () => {
  assert.equal(effectiveTemplate("path", 2).template, "tour");
  assert.equal(effectiveTemplate("compare", 1).template, "spotlight");
  assert.equal(effectiveTemplate("tour", 0).template, "drift");
  const tl = buildTimeline({ template: "path", keyframes: KEYFRAMES, parts: [], timings });
  assert.equal(tl.template, "drift");
  assert.match(tl.fallbackReason ?? "", /needs 3/);
  // Drift is one steady push: each shot closer than the one before.
  for (let i = 1; i < tl.shots.length; i++) assert.ok(tl.shots[i].view.w < tl.shots[i - 1].view.w);
});

test("sync: a move starts as the part's NAME is said, not at the start of its sentence", () => {
  const sentences = ["Look at the heart.", "Fresh blood from the lungs fills the left atrium and then the left ventricle."];
  const tl = buildTimeline({
    template: "tour",
    keyframes: [{ sentence: 0, target: null }, { sentence: 1, target: "right atrium" }, { sentence: 1, target: "left ventricle" }],
    parts: HEART,
    timings: estimateTimings(sentences),
    sentences,
  });
  // Two moves in sentence 1, in the order the names are said.
  assert.deepEqual(tl.shots.map((s) => s.labels[0]?.text ?? null), [null, "right atrium", "left ventricle"]);
  const s1 = tl.timings[1];
  assert.ok(tl.shots[1].start > s1.start, "the first move waits for its word");
  assert.ok(tl.shots[2].start > tl.shots[1].start + 0.5, "the second move waits for its own word");
  assert.ok(tl.shots[2].start < s1.end);
});

test("sync: nameAt finds the name, or its last word, where it is said", () => {
  const s = "Fresh blood fills the left atrium and then the left ventricle.";
  assert.ok(nameAt(s, "left atrium") > 0.25 && nameAt(s, "left atrium") < 0.45);
  assert.ok(nameAt(s, "left ventricle") > nameAt(s, "left atrium"));
  assert.ok(nameAt("The ventricles squeeze.", "right ventricle") > 0, "found by its last word");
  assert.equal(nameAt(s, "spleen"), -1);
  assert.equal(nameAt("Aorta is the largest artery.", "aorta"), 0, "said first");
});

test("sync: the voice's sentence and progress map onto the timeline, and the sentence shown follows the voice", () => {
  const tl = buildTimeline({ template: "tour", keyframes: KEYFRAMES, parts: HEART, timings, sentences: SENTENCES });
  assert.equal(timeOf(tl, 0, 0), 0);
  assert.equal(timeOf(tl, 2, 0), tl.timings[2].start);
  assert.ok(Math.abs(timeOf(tl, 2, 0.5) - (tl.timings[2].start + tl.timings[2].end) / 2) < 1e-9);
  assert.ok(timeOf(tl, 9, 0) > tl.duration, "past the last sentence: the board's end");
  for (let i = 0; i < SENTENCES.length; i++) assert.equal(stateAt(tl, timeOf(tl, i, 0.6))!.sentence, i);
});
