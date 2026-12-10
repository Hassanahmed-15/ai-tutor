import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanNarration, linesForModel, slideBeat } from "../teach/slidesRules";

/* "Your slides, narrated" (owner 2026-12-09): the slide shown as made; Aria's words and the pen's boxes made safe. */

const lines = [
  { t: "Linear probing", x: 0.1, y: 0.08, w: 0.4, h: 0.06 },
  { t: "If the slot is full, try the next one", x: 0.1, y: 0.3, w: 0.7, h: 0.04 },
  { t: "Search follows the same path", x: 0.1, y: 0.36, w: 0.6, h: 0.04 },
];

test("lines go to the model numbered, with rounded boxes", () => {
  assert.equal(linesForModel(lines).split("\n")[1], "L2 [0.100,0.300,0.700,0.040] If the slot is full, try the next one");
});

test("narration: sentences kept, regions tied to real sentences, printed lines joined exactly, slivers and strays dropped", () => {
  const n = cleanNarration({ title: "Linear probing", sentences: ["This slide is about linear probing.", "When a slot is full we try the next one.", "Searching walks the same path."], regions: [
    { s: 1, name: "the rule", lines: [2, 3] },
    { s: 0, name: "title", box: [0.1, 0.08, 0.4, 0.06] },
    { s: 9, name: "no such sentence", lines: [1] },
    { s: 2, name: "sliver", box: [0.5, 0.5, 0.001, 0.2] },
  ] }, lines, "Slide 2")!;
  assert.equal(n.sentences.length, 3);
  assert.deepEqual(n.regions.map((r) => [r.s, r.name]), [[1, "the rule"], [0, "title"]]);
  const b = n.regions[0].box;
  assert.ok(Math.abs(b.x - 0.092) < 1e-9 && Math.abs(b.y - 0.292) < 1e-9 && Math.abs(b.w - 0.716) < 1e-9 && Math.abs(b.h - 0.116) < 1e-9, JSON.stringify(b));
  assert.equal(cleanNarration({ sentences: [] }, lines, "x"), null);
  assert.equal(cleanNarration({ script: "One. Two." }, lines, "Slide 3")!.title, "Slide 3");
});

test("a slide is a picture board of the page itself, the pen circling each region on its sentence", () => {
  const n = cleanNarration({ title: "Linear probing", sentences: ["First we read the title.", "Then the rule."], regions: [{ s: 1, name: "rule", lines: [2] }] }, lines, "x")!;
  const beat = slideBeat({ lessonId: "abc", n: 2, total: 5, imageUrl: "/api/canvas-lecture/image/slide-abc-2", narration: n, pageText: "Linear probing…", aspect: 16 / 9 }) as unknown as { script: string; draw: { ops: Array<{ kind: string; spec: { notes: unknown[]; stage: { kind: string; src: string; fromDocument: { page: number }; parts: Array<{ id: string; s: number; x: number }> }; cues: Array<{ s: number; action: string; target: string }> } }> } };
  const spec = beat.draw.ops[0].spec;
  assert.equal(beat.draw.ops[0].kind, "canvasBoard");
  assert.equal(spec.stage.kind, "illustration");
  assert.equal(spec.stage.src, "/api/canvas-lecture/image/slide-abc-2");
  assert.equal(spec.stage.fromDocument.page, 2);
  assert.deepEqual(spec.notes, []);
  assert.deepEqual(spec.cues, [{ s: 1, at: 0.15, action: "circle", target: "r1" }]);
  assert.equal(beat.script, "First we read the title. Then the rule.");
});

test("the slide comes alive: named parts on their sentence, the other lines with the part before them, photos in bands", async () => {
  const { revealOf } = await import("../teach/slidesRules");
  const L = [
    { t: "Title", x: 0.1, y: 0.05, w: 0.5, h: 0.06 },
    { t: "Point one", x: 0.1, y: 0.3, w: 0.6, h: 0.04 },
    { t: "Point one, more", x: 0.1, y: 0.35, w: 0.6, h: 0.04 },
    { t: "Point two", x: 0.1, y: 0.5, w: 0.6, h: 0.04 },
  ];
  const n = { title: "T", sentences: ["Intro.", "First point.", "Second point."], regions: [{ s: 1, name: "one", box: { x: 0.09, y: 0.29, w: 0.62, h: 0.06 } }, { s: 2, name: "two", box: { x: 0.09, y: 0.49, w: 0.62, h: 0.06 } }] };
  const r = revealOf(n, L);
  // the title (loose, above all) on sentence 0; "Point one, more" (loose) rides with region one; regions on theirs
  assert.deepEqual(r.map((x) => x.s), [0, 1, 1, 2]);
  const spread = revealOf({ ...n, regions: [] }, L);
  assert.deepEqual(spread.map((x) => x.s), [0, 0, 1, 2]);
  const photo = revealOf(n, []);
  assert.equal(photo.length, 2, "named boxes only when there are no printed lines");
  const bare = revealOf({ ...n, regions: [] }, []);
  assert.deepEqual(bare.map((x) => [x.y, x.s]), [[0, 0], [0.3333, 1], [0.6667, 2]]);
});

test("a model's note to itself is never said, and a dropped sentence takes its regions' numbering with it", () => {
  const n = cleanNarration({ title: "Probing", sentences: ["Next, linear probing. [regions?]", "[x]", "Search follows the same path."], regions: [
    { s: 0, name: "title", lines: [1] },
    { s: 2, name: "search", lines: [3] },
  ] }, lines, "x");
  assert.ok(n);
  assert.deepEqual(n.sentences, ["Next, linear probing.", "Search follows the same path."]);
  assert.deepEqual(n.regions.map((r) => [r.s, r.name]), [[0, "title"], [1, "search"]]);
});

test("exact marking: a part is its printed lines when they fill it; a picture box stays", async () => {
  const { exactRegion } = await import("../teach/slidesRules");
  const ex = exactRegion({ x: 0.08, y: 0.28, w: 0.75, h: 0.14 }, lines);
  assert.equal(ex.lines.length, 2);
  assert.deepEqual([ex.box.x, ex.box.y, ex.box.w, Number(ex.box.h.toFixed(6))], [0.1, 0.3, 0.7, 0.1]);
  const pic = exactRegion({ x: 0, y: 0.2, w: 1, h: 0.8 }, lines);
  assert.equal(pic.lines.length, 0, "a big picture box with a caption in it stays the picture");
});

test("the slides chat: plans made safe; taken-out slides follow inserts and moves; a template slide; the crop", async () => {
  const r = await import("../teach/slidesRules");
  const plan = r.cleanChatPlan({ reply: "On it.", ops: [
    { op: "explain", slides: [2, 9], instruction: "skip the chart" },
    { op: "add", after: 2, title: "Pricing", points: ["Rs 100,000 once"] },
    { op: "add", after: 7, title: "Out of range" },
    { op: "move", slide: 3, to: 3 },
    { op: "remove", slide: 1 },
    { op: "nonsense" },
  ] }, 4);
  assert.ok(plan);
  assert.deepEqual(plan.ops, [{ op: "explain", slides: [2], instruction: "skip the chart" }, { op: "add", after: 2, title: "Pricing", points: ["Rs 100,000 once"] }, { op: "remove", slides: [1] }]);
  assert.deepEqual(r.hiddenAfterInsert([0, 3], 2), [0, 4]);
  assert.deepEqual(r.hiddenAfterMove([1], 1, 3), [3]);
  assert.deepEqual(r.moved(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  const pages = [{ lines: [] }, { lines: lines }, { lines: [] }];
  assert.equal(r.templateSlide(pages, 3), 1, "the nearest slide with body text");
  assert.equal(r.templateSlide([{ lines }, { lines: [] }, { lines }], 1), 2, "not the title slide, though it is nearest");
  assert.deepEqual(r.cropToAspect(1536, 1024, 16 / 9), { x: 0, y: 80, w: 1536, h: 864 });
});
