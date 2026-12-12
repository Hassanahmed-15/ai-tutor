import test from "node:test";
import assert from "node:assert/strict";
import { boxesThatAgree, isPlainTextbookPicture, partRegion, pictureMotionFor, ruleTemplate, varyTemplates } from "../canvas/pictureMotion";
import { buildTimeline, estimateTimingsFromWords, parseGrounding, stateAt, timeOf } from "./visualTemplates";
import type { CanvasBoardSpec, CanvasPlanBeat, IllustrationStage } from "../canvas/types";

/* Picture templates in the lecture (owner, 2026-12-09): the template moves as Aria NAMES each part. */

const SCRIPT = "The heart has four chambers. Blood from the body enters the right atrium. Fresh blood fills the left atrium and then the left ventricle. It leaves through the aorta.";
const STAGE: IllustrationStage = {
  kind: "illustration",
  subject: "the human heart",
  src: "/api/canvas-lecture/image/asset-x",
  labels: ["ra", "lv"],
  parts: [
    { id: "ra", name: "right atrium", s: 1, x: 0.4, y: 0.45, box: { x: 0.31, y: 0.34, w: 0.12, h: 0.25 } },
    { id: "la", name: "left atrium", s: 2, x: 0.66, y: 0.38 },
    { id: "lv", name: "left ventricle", s: 2, x: 0.63, y: 0.65, box: { x: 0.53, y: 0.47, w: 0.17, h: 0.47 } },
    { id: "ao", name: "aorta", s: 3, x: 0.5, y: 0.15, box: { x: 0.39, y: 0.02, w: 0.21, h: 0.34 } },
    { id: "lost", name: "septum", s: 2 },
  ],
};

test("moments come from where each located part is named, in the order said, several per sentence", () => {
  const m = pictureMotionFor(STAGE, SCRIPT, "tour")!;
  assert.deepEqual(m.words, [5, 8, 11, 5]);
  assert.deepEqual(m.keyframes.map((k) => [k.sentence, k.target]), [[1, "right atrium"], [2, "left atrium"], [2, "left ventricle"], [3, "aorta"]]);
  const [la, lv] = m.keyframes.filter((k) => k.sentence === 2);
  assert.ok(la.at > 0.2 && lv.at > la.at, "each is timed to its own word");
  // Labels follow the board's own label choice; an unlocated part never moves the camera.
  assert.deepEqual(m.keyframes.map((k) => k.label), [true, false, true, false]);
  assert.ok(!m.keyframes.some((k) => k.target === "septum"));
});

test("on the lesson's own clock the camera reaches each part as it is named", () => {
  const m = pictureMotionFor(STAGE, SCRIPT, "tour")!;
  const parts = STAGE.parts.flatMap((p) => (partRegion(p) ? [{ name: p.name, box: partRegion(p)! }] : []));
  const tl = buildTimeline({ template: m.template, keyframes: m.keyframes, parts, timings: estimateTimingsFromWords(m.words) });
  const lv = tl.shots.find((s) => s.labels[0]?.text === "left ventricle")!;
  // Before the word: still on the left atrium; well after it: on the left ventricle.
  const before = stateAt(tl, timeOf(tl, 2, 0.4))!;
  const after = stateAt(tl, timeOf(tl, 2, 0.98))!;
  assert.ok(before.view.y < lv.view.y || before.view.x !== lv.view.x);
  assert.deepEqual(after.view, lv.view);
});

test("a part's box is kept only when the checked point lies in it", () => {
  const out = boxesThatAgree(
    [{ name: "aorta", x: 0.5, y: 0.15 }, { name: "left ventricle", x: 0.63, y: 0.65 }, { name: "vena cava", x: 0.3, y: 0.2 }],
    [{ name: "Aorta", box: { x: 0.4, y: 0.02, w: 0.2, h: 0.3 } }, { name: "left ventricle", box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }],
  );
  assert.ok(out[0].box, "agrees");
  assert.equal(out[1].box, undefined, "a box elsewhere is the wrong part");
  assert.equal(out[2].box, undefined, "not boxed");
});

test("without a box a part still has a modest region round its point; without a point, none", () => {
  const r = partRegion({ x: 0.95, y: 0.5 })!;
  assert.ok(r.x + r.w <= 1 && r.w < 0.2);
  assert.equal(partRegion({}), null);
});

test("no two picture boards in a row move the same way", () => {
  const b = (id: string, t?: CanvasPlanBeat["pictureTemplate"], alt?: CanvasPlanBeat["pictureTemplateAlt"]) => ({ id, stage: "illustration", pictureTemplate: t, pictureTemplateAlt: alt } as unknown as CanvasPlanBeat);
  const out = varyTemplates([b("1", "tour"), { id: "x", stage: "flow" } as unknown as CanvasPlanBeat, b("2", "tour", "build"), b("3", "build"), b("4", "spotlight")]);
  assert.deepEqual(out.map((x) => x.pictureTemplate), ["tour", undefined, "build", "spotlight", "tour"]);
});

test("the board's own best fit when the agent chose none", () => {
  const parts = [{ name: "right atrium", s: 0 }, { name: "right ventricle", s: 1 }, { name: "lungs", s: 2 }];
  assert.equal(ruleTemplate(parts, ["Blood enters the right atrium.", "It flows into the right ventricle.", "Then to the lungs."]), "path");
  assert.equal(ruleTemplate(parts, ["A cell is made of parts.", "The right atrium.", "The lungs."]), "build");
  assert.equal(ruleTemplate(parts.slice(0, 2), ["One.", "Two."]), "tour");
  assert.equal(ruleTemplate([], ["A scene."]), "drift");
});

test("only a typed lecture's own textbook picture moves", () => {
  const spec = (stage: Partial<IllustrationStage>, extra: Record<string, unknown> = {}) => ({ stage: { ...STAGE, ...stage }, cues: [], ...extra } as unknown as CanvasBoardSpec);
  assert.equal(isPlainTextbookPicture(spec({})), true);
  assert.equal(isPlainTextbookPicture(spec({ coursePicture: true })), false);
  assert.equal(isPlainTextbookPicture(spec({ onBoard: true })), false);
  assert.equal(isPlainTextbookPicture(spec({ fromDocument: { page: 1, caption: "" } })), false);
  assert.equal(isPlainTextbookPicture(spec({ labelsInPicture: ["a"] })), false);
  assert.equal(isPlainTextbookPicture(spec({ src: undefined })), false);
  assert.equal(isPlainTextbookPicture(spec({}, { course: { id: "c" } })), false);
});

test("the grounding reply is read whether it is an object, a bare list or fenced", () => {
  const asked = ["aorta", "left ventricle"];
  const obj = parseGrounding('{"parts":[{"name":"Aorta","found":true,"box_2d":[18,389,355,595]}]}', asked);
  assert.deepEqual(obj.parts.map((p) => p.name), ["aorta"]);
  assert.deepEqual(obj.missing, ["left ventricle"]);
  const list = parseGrounding('```json\n[{"name":"left ventricle","found":true,"box_2d":[469,529,934,698]},{"name":"aorta","found":false,"box_2d":[0,0,1,1]}]\n```', asked);
  assert.deepEqual(list.parts.map((p) => p.name), ["left ventricle"]);
  assert.deepEqual(parseGrounding("not json", asked).parts, []);
});

test("a part the board reveals early is not pointed at until a sentence says it (heart lecture, 2026-12-09)", () => {
  const stage: IllustrationStage = { ...STAGE, parts: [{ id: "ra", name: "Right atrium", s: 0, x: 0.4, y: 0.45 }, { id: "rv", name: "Right ventricle", s: 1, x: 0.45, y: 0.6 }] };
  const m = pictureMotionFor(stage, "Think of the heart as two pumps working side by side. The heart has four chambers: the right atrium and right ventricle.", "spotlight")!;
  assert.deepEqual(m.keyframes.map((k) => [k.sentence, k.target]), [[1, "Right atrium"], [1, "Right ventricle"]]);
});

test("grounding replies in other shapes are still read: prose round the JSON, boxes as strings or objects, near names", () => {
  const asked = ["Magma chamber", "Volcanic ash cloud", "Crater"];
  const prose = parseGrounding('Here are the boxes:\n{"parts":[{"name":"magma chamber","found":true,"box_2d":["623","292","960","695"]}]}\nDone.', asked);
  assert.deepEqual(prose.parts.map((p) => p.name), ["Magma chamber"]);
  const objects = parseGrounding('{"objects":[{"label":"volcanic ash cloud","box":{"ymin":18,"xmin":342,"ymax":340,"xmax":674}},{"name":"The crater","bbox":[327,442,377,560]},{"name":"Ash of the volcano","box_2d":[1,2,300,400]}]}', asked);
  // A box as an object, under "objects"/"label"; a name with "The" in front; a different name is NOT taken for another part.
  assert.deepEqual(objects.parts.map((p) => p.name).sort(), ["Crater", "Volcanic ash cloud"]);
});
