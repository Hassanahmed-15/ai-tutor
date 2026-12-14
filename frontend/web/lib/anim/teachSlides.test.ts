import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanNarration, isFurniture, linesForModel, revealOf, slideBeat } from "../teach/slidesRules";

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
  // the title (loose, above all) comes in on sentence 0 — and, as that sentence names nothing else, is MARKED on it too
  // (the last entry, 2026-12-12); "Point one, more" (loose) rides with region one; regions on theirs
  assert.deepEqual(r.map((x) => x.s), [0, 1, 1, 2, 0]);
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

test("the whole deck: a slide's new lines, a build-up found from the printed lines, the run joined with the map, the context", async () => {
  const r = await import("../teach/slidesRules");
  const L = (t: string, y: number) => ({ t, x: 0.1, y, w: 0.5, h: 0.04 });
  const s1 = [L("Closest pair: 8 points", 0.1), L("Step 1: sort by x", 0.2)];
  const s2 = [L("Closest pair: 8 points", 0.1), L("Step 1: sort by x", 0.2), L("Step 2: split at the median", 0.3)];
  const d = r.slideDiff(s1, s2);
  assert.equal(d.buildsOn, true);
  assert.deepEqual(d.added.map((l) => l.t), ["Step 2: split at the median"]);
  assert.equal(r.slideDiff([L("Arrays", 0.1), L("Indexing", 0.2)], [L("Linked lists", 0.1), L("Nodes", 0.2)]).buildsOn, false);
  const map = r.cleanDeckMap({ summary: "Closest pair of points", sections: [{ from: 1, to: 3, title: "The algorithm" }, { from: 2, to: 9, title: "bad" }], runs: [{ from: 2, to: 2, what: "too short" }] }, 3);
  assert.ok(map);
  assert.equal(map.sections.length, 1);
  assert.equal(map.runs.length, 0);
  const runs = r.buildRuns(map, [false, true, true]);
  assert.deepEqual(runs.map((x) => [x.from, x.to]), [[1, 3]]);
  const ctx = r.slideContext(2, 3, map, runs, r.slideDiff(s2, [...s2, L("Step 3: check the strip", 0.4)]));
  assert.match(ctx, /step 3 of 3/);
  assert.match(ctx, /do not introduce it again/);
  assert.match(ctx, /New on this slide \(not on slide 2\): Step 3: check the strip/);
});

test("a drawn build-up: a small change is the next step; the rest shows at once, the change comes with its sentence", async () => {
  const r = await import("../teach/slidesRules");
  assert.equal(r.buildsVisually({ fraction: 0.003, box: { x: 0.23, y: 0.51, w: 0.12, h: 0.16 } }), true);
  assert.equal(r.buildsVisually({ fraction: 0.09, box: { x: 0, y: 0, w: 0.96, h: 0.95 } }), false, "a new slide");
  const box = { x: 0.2, y: 0.3, w: 0.2, h: 0.2 };
  const bands = r.bandsAround(box);
  assert.equal(bands.length, 4);
  const area = bands.reduce((t, b) => t + b.w * b.h, 0) + box.w * box.h;
  assert.ok(Math.abs(area - 1) < 0.01, "the bands and the box cover the slide");
  const beat = r.slideBeat({ lessonId: "x", n: 7, total: 9, imageUrl: "/i", narration: { title: "Step", sentences: ["Now vertex 4 is visited.", "Its neighbours go on the queue."], regions: [] }, pageText: "", aspect: 16 / 9, changeBox: box }) as unknown as { draw: { ops: Array<{ spec: { stage: { slide: { reveal: Array<{ s: number }> }; parts: Array<{ name: string }> } } }> } };
  const st = beat.draw.ops[0].spec.stage;
  assert.deepEqual(st.slide.reveal.map((x) => x.s), [-1, -1, -1, -1, 0]);
  assert.equal(st.parts[0].name, "the new step", "the tutor points at the change");
});


test("in step with what is said: book furniture never marked, a part goes to the sentence that reads it, no sentence left unmarked (owner 2026-12-12)", () => {
  const L = (t: string, y: number) => ({ t, x: 0.1, y, w: 0.8, h: 0.02 });
  const lines = [
    L("Cambridge University Press", 0.02), L("978-1-107-62606-5 – Cambridge Checkpoint Science", 0.04),
    L("1.1 Photosynthesis", 0.12),
    L("Boil some water in a beaker and add the leaf to break down the membranes.", 0.3),
    L("Put the leaf into warm ethanol to remove the green chlorophyll.", 0.5),
    L("Add iodine solution: starch turns blue-black.", 0.7),
    L("www.cambridge.org", 0.97),
  ];
  assert.ok(isFurniture(lines[0]) && isFurniture(lines[1]) && isFurniture(lines[6]) && !isFurniture(lines[3]));
  // The model's numbers one off (its opening link sentence), and its last sentence with no part.
  const narration = { title: "Testing a leaf", sentences: [
    "You might now ask how we test a leaf for starch.",
    "First we boil the leaf in water to break down the membranes.",
    "Then the leaf goes into warm ethanol, which removes the green chlorophyll.",
    "Finally iodine solution shows starch by turning blue-black.",
  ], regions: [
    { s: 0, name: "boil", box: { x: 0.09, y: 0.29, w: 0.82, h: 0.04 } },
    { s: 1, name: "ethanol", box: { x: 0.09, y: 0.49, w: 0.82, h: 0.04 } },
    { s: 2, name: "iodine", box: { x: 0.09, y: 0.69, w: 0.82, h: 0.04 } },
  ] };
  const parts = revealOf(narration, lines);
  const at = (y: number) => parts.filter((p) => Math.abs(p.y - y) < 0.02 && !p.quiet).map((p) => p.s);
  assert.deepEqual(at(0.3), [1], "boiling is marked when boiling is said");
  assert.deepEqual(at(0.5), [2], "ethanol when ethanol is said");
  assert.deepEqual(at(0.7), [3], "iodine when iodine is said — the last sentence is no longer empty");
  for (const y of [0.02, 0.04, 0.97]) assert.equal(parts.filter((p) => Math.abs(p.y - y) < 0.01).length, 0, "furniture never revealed or marked (faint until the slide is finished)");
  for (let s = 0; s < 4; s++) if (s > 0) assert.ok(parts.some((p) => p.s === s && !p.quiet), `sentence ${s} marks something`);
});


test("studio chat: a title-only new slide is never made — Aria asks what goes on it; up to 5 new slides at once (owner 2026-12-12)", async () => {
  const r = await import("../teach/slidesRules");
  const plan = r.cleanChatPlan({ reply: "Adding the recap topics.", ops: [
    { op: "add", after: 2, title: "Graphs", points: ["Vertices and edges", "Directed or undirected"] },
    { op: "add", after: 2, title: "BFS", points: ["Visits level by level", "Uses a queue"] },
    { op: "add", after: 2, title: "Recap" },
  ] }, 6)!;
  assert.equal(plan.ops.length, 2);
  assert.match(plan.reply, /haven't added “Recap” yet — what should go on it\?/);
  const many = r.cleanChatPlan({ reply: "ok", ops: Array.from({ length: 8 }, (_, i) => ({ op: "add", after: 1, title: `T${i}`, points: ["a", "b"] })) }, 6)!;
  assert.equal(many.ops.length, 5);
  const ask = r.cleanChatPlan({ reply: "Should I add one slide for each of the 4 recap topics?", ops: [] }, 6)!;
  assert.deepEqual(ask.ops, []);
});

test("a deck's running footer (owner 2026-12-14, 'Data Structures and Algorithms · Hashing · 3 / 23'): never marked, never pointed at; a table's index in the middle is content", async () => {
  const { runningLines, onlyFurniture } = await import("../teach/slidesRules");
  const foot = (n: number) => [
    { t: "Data Structures and Algorithms", x: 0.073, y: 0.966, w: 0.187, h: 0.029 },
    { t: "Hashing", x: 0.477, y: 0.966, w: 0.047, h: 0.029 },
    { t: `${n} / 23`, x: 0.956, y: 0.966, w: 0.033, h: 0.029 },
  ];
  const pages = [1, 2, 3, 4].map((n) => ({ lines: [
    { t: n === 1 ? "Hashing" : `Slide topic ${n}`, x: 0.02, y: 0.023, w: 0.3, h: 0.084 },
    { t: "Insert 49 → cell 9 taken!", x: 0.085, y: 0.45, w: 0.293, h: 0.059 },
    { t: "3", x: 0.674, y: 0.414, w: 0.009, h: 0.039 },
    ...foot(n),
  ] }));
  const marked = runningLines(pages);
  for (const p of marked) {
    assert.ok(p.slice(3).every(isFurniture), "the footer is furniture on every slide");
    assert.ok(!isFurniture(p[0]) && !isFurniture(p[1]), "the title and the body are not");
    assert.ok(!isFurniture(p[2]), "a lone number in the middle (a table's index) is content");
  }
  assert.ok(isFurniture({ t: "7 / 23", x: 0.9, y: 0.5, w: 0.03, h: 0.03 }), "'n / N' is a slide number anywhere");
  // The model's "course footer" part is dropped: not revealed on a sentence, not pointed at.
  const L = marked[1];
  const footerBox = { x: 0.065, y: 0.958, w: 0.931, h: 0.042 };
  assert.ok(onlyFurniture(footerBox, L));
  const narration = { title: "A collision", sentences: ["Here two keys want the same cell.", "And that is our footer."], regions: [
    { s: 0, name: "collision", box: { x: 0.08, y: 0.44, w: 0.3, h: 0.07 } },
    { s: 1, name: "course footer and slide number", box: footerBox },
  ] };
  const parts = revealOf(narration, L);
  assert.equal(parts.filter((p) => p.y > 0.95).length, 0, "the footer is never revealed (no bright box on the dimmed slide) and never marked");
  const beat = slideBeat({ lessonId: "x", n: 2, total: 4, imageUrl: "/i", narration, pageText: "", aspect: 16 / 9, lines: L }) as unknown as { draw: { ops: Array<{ spec: { stage: { parts: Array<{ name: string }> }; cues: unknown[] } }> } };
  assert.deepEqual(beat.draw.ops[0].spec.stage.parts.map((p) => p.name), ["collision"], "the tutor never points at the footer");
  // The model is told, and a part it gives by the footer's line numbers is thrown away.
  assert.match(linesForModel(L).split("\n")[3], /page furniture/);
  const clean = cleanNarration({ title: "t", sentences: ["a", "b b"], regions: [{ s: 1, name: "footer", lines: [4, 5, 6] }] }, L, "t");
  assert.equal(clean?.regions.length, 0);
});
