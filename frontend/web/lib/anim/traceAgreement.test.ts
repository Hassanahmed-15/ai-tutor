import test from "node:test";
import assert from "node:assert/strict";
import { traceAgreement, traceAgreementProblems, traceGate, traceVoiceGap, unsaidTraceKeys } from "../canvas/traceAgreement";
import type { CanvasBoardSpec, DsOp } from "../canvas/types";

// The production board of 2026-12-05 (hashing lecture, board 3 "Quadratic probing spreads the checks").
const SCRIPT = [
  "Linear probing bunches keys together, so we change the checking rule.",
  "Quadratic probing uses f(i) = i², where i is the collision attempt.",
  "The key 89 enters cell 9 because f(0)=0.",
  "The key 18 enters cell 8 because f(0)=0.",
  "The key 58 starts at cell 8.",
  "It checks cell 9 using f(1)=1.",
  "It then checks cell 2 using f(2)=4 and enters there.",
  "The key 69 starts at cell 9.",
  "It then looks at cell 0.",
  "Next, it looks at cell 3 using the offset f(2)=2²=4, because (9+4) mod 10 = 3.",
  "Quadratic probing spreads the checks out, so keys bunch less.",
].join(" ");

type Step = { s: number; ops?: DsOp[]; note?: string };
const cells = () => Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, value: "·" }));
const set = (cell: number, value: string): DsOp => ({ op: "set", id: `b${cell}`, value });
const mark = (cell: number): DsOp => ({ op: "mark", id: `b${cell}`, as: "compare" });
const arrayBoard = (notes: Array<[string, number]>, steps: Step[]): CanvasBoardSpec => ({
  v: 1,
  heading: "Quadratic probing spreads the checks",
  notes: notes.map(([text, s], i) => ({ id: `say-${i + 1}`, text, s })),
  stage: { kind: "structure", structure: { kind: "array", nodes: cells(), edges: [] }, steps },
  cues: [],
}) as unknown as CanvasBoardSpec;

const PRODUCTION_NOTES: Array<[string, number]> = [
  ["Change the checking rule", 0],
  ["f(i) = i²", 1],
  ["i = collision attempt", 1],
  ["89 → 9; 18 → 8", 2],
  ["49: 9 → 0", 3],
  ["f(1) = 1", 3],
  ["f(0)=0", 4],
  ["58: 8 → 9 → 2", 6],
  ["f(2) = 4", 6],
  ["69: 9 → 0 → 3", 9],
  ["f(2)=2²=4", 9],
];
const PRODUCTION_STEPS: Step[] = [
  { s: 0, note: "Change the checking rule" },
  { s: 1 },
  { s: 2, ops: [set(9, "89")] },
  { s: 3, ops: [set(8, "18")] },
  { s: 4, ops: [mark(8)], note: "58 starts at cell 8" },
  { s: 5, ops: [mark(9)] },
  { s: 6, ops: [set(2, "58")] },
  { s: 7, ops: [mark(9)], note: "69 starts at cell 9" },
  { s: 8, ops: [mark(0)], note: "69: 9 → 0" },
  { s: 9, ops: [mark(3)], note: "f(2)=2²=4; 69: 9 → 0 → 3" },
  { s: 10, note: "Quadratic probing spreads the checks out" },
];

test("the production quadratic-probing board: 49 never placed or said, 69 passes an empty cell 0 and is never put in cell 3", () => {
  const problems = traceAgreement(arrayBoard(PRODUCTION_NOTES, PRODUCTION_STEPS), SCRIPT);
  const of = (kind: string, key: string) => problems.filter((p) => p.kind === kind && p.key === key);
  // 49: written "49: 9 → 0", never put in cell 0, never said.
  assert.equal(of("not-placed", "49").length, 1);
  assert.match(of("not-placed", "49")[0].text, /cell 0/);
  assert.match(of("not-placed", "49")[0].text, /"id": "b0", "value": "49"/);
  assert.equal(of("not-said", "49").length, 1);
  assert.equal(of("not-said", "49")[0].fix, "voice");
  // 69 passes cell 0 while it is empty, and the board's notes say 49 is what fills it.
  const passes = of("passes-empty", "69");
  assert.equal(passes.length, 1);
  assert.match(passes[0].text, /cell 0/);
  assert.match(passes[0].text, /put 49 in cell 0/);
  // 69 is only marked at cell 3, never set there.
  assert.equal(of("not-placed", "69").length, 1);
  assert.match(of("not-placed", "69")[0].text, /"id": "b3", "value": "69"/);
  // The keys that are drawn where they are written raise nothing.
  for (const key of ["89", "18", "58"]) assert.equal(problems.filter((p) => p.key === key).length, 0, key);
  // "f(1) = 1" goes up before "f(0)=0", which Aria says first.
  const order = problems.filter((p) => p.kind === "note-order");
  assert.ok(order.some((p) => p.key === "f(1) = 1" && /"f\(0\)=0"/.test(p.text)), JSON.stringify(order));
  assert.ok(traceAgreementProblems(arrayBoard(PRODUCTION_NOTES, PRODUCTION_STEPS), SCRIPT).every((t) => typeof t === "string" && t.length > 20));
});

test("the corrected board — 49 said and put in cell 0, 69 put in cell 3 — has no problem", () => {
  const script = SCRIPT
    .replace("The key 58 starts at cell 8.", "The key 49 starts at cell 9, which is full, so it enters cell 0 using f(1)=1. The key 58 starts at cell 8.")
    .replace("Next, it looks at cell 3 using the offset f(2)=2²=4, because (9+4) mod 10 = 3.", "Next, it looks at cell 3 using the offset f(2)=2²=4, because (9+4) mod 10 = 3, and enters there.");
  // 49's sentence is now sentence 4; everything after it moves one on.
  const notes: Array<[string, number]> = [
    ["Change the checking rule", 0], ["f(i) = i²", 1], ["i = collision attempt", 1], ["f(0)=0", 2], ["89 → 9; 18 → 8", 3],
    ["49: 9 → 0", 4], ["f(1) = 1", 4], ["58: 8 → 9 → 2", 7], ["f(2) = 4", 7], ["69: 9 → 0 → 3", 10], ["f(2)=2²=4", 10],
  ];
  const steps: Step[] = [
    { s: 0 }, { s: 1 }, { s: 2, ops: [set(9, "89")] }, { s: 3, ops: [set(8, "18")] },
    { s: 4, ops: [set(0, "49")] },
    { s: 5, ops: [mark(8)], note: "58 starts at cell 8" }, { s: 6, ops: [mark(9)] }, { s: 7, ops: [set(2, "58")] },
    { s: 8, ops: [mark(9)], note: "69 starts at cell 9" }, { s: 9, ops: [mark(0)], note: "69: 9 → 0" },
    { s: 10, ops: [set(3, "69")], note: "f(2)=2²=4; 69: 9 → 0 → 3" }, { s: 11 },
  ];
  const board = arrayBoard(notes, steps);
  assert.deepEqual(traceAgreement(board, script), []);
  assert.deepEqual(traceGate(board, script), { sendBack: null, logged: [] });
});

test("a consistent linear-probing board passes", () => {
  const script = "Linear probing checks the next cell. The key 23 enters cell 3. The key 43 starts at cell 3, which is full. It moves to cell 4 and is stored in cell 4. The key 13 checks cells 3 and 4, then lands in cell 5. The cluster grows.";
  const notes: Array<[string, number]> = [["f(i) = i", 0], ["23 → 3", 1], ["43: 3 → 4", 3], ["13: 3 → 4 → 5", 4]];
  const steps: Step[] = [{ s: 0 }, { s: 1, ops: [set(3, "23")] }, { s: 2, ops: [mark(3)] }, { s: 3, ops: [set(4, "43")] }, { s: 4, ops: [mark(3), set(5, "13")] }, { s: 5 }];
  assert.deepEqual(traceAgreement(arrayBoard(notes, steps), script), []);
});

test("Aria saying a key enters a cell the drawing leaves empty is a problem", () => {
  const script = "The key 23 enters cell 3. The key 44 is stored in cell 4.";
  const problems = traceAgreement(arrayBoard([], [{ s: 0, ops: [set(3, "23")] }, { s: 1 }]), script);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].kind, "said-not-placed");
  assert.equal(problems[0].fix, "stage");
  assert.match(problems[0].text, /"id": "b4", "value": "44"/);
});

test("boards that are not array traces pass untouched", () => {
  const equation = { v: 1, heading: "Working", notes: [{ id: "n1", text: "89 → 9", s: 0 }], stage: { kind: "equation", tokens: [{ id: "t1", text: "89 mod 10 = 9" }], steps: [{ s: 0, order: ["t1"] }] }, cues: [] } as unknown as CanvasBoardSpec;
  const table = { v: 1, heading: "Chaining vs probing", notes: [{ id: "n1", text: "49: 9 → 0", s: 0 }], stage: { kind: "compare", left: { id: "l", title: "Chaining", items: [{ id: "x", text: "a list per cell", s: 0 }] }, right: { id: "r", title: "Probing", items: [{ id: "y", text: "one key per cell", s: 0 }] } }, cues: [] } as unknown as CanvasBoardSpec;
  const noStage = { v: 1, heading: "Hashing", notes: [{ id: "n1", text: "49: 9 → 0", s: 0 }], stage: { kind: "flow", nodes: [], arrows: [] }, cues: [] } as unknown as CanvasBoardSpec;
  const tree = { v: 1, heading: "BST", notes: [{ id: "n1", text: "49: 9 → 0", s: 0 }], stage: { kind: "structure", structure: { kind: "tree", variant: "bst", nodes: [{ id: "n9", value: "9" }, { id: "n0", value: "0" }], edges: [{ from: "n9", to: "n0", side: "left" }] }, steps: [{ s: 0 }] }, cues: [] } as unknown as CanvasBoardSpec;
  const script = "The hash of 89 is 9. Another key goes on.";
  for (const board of [equation, table, noStage, tree]) {
    assert.deepEqual(traceAgreement(board, script), [], board.stage.kind);
    assert.equal(traceGate(board, script).sendBack, null);
  }
  // A searched array (no empty cells, nothing set): its pointer moves are not keys placed.
  const search = {
    v: 1, heading: "Binary search", notes: [{ id: "n1", text: "lo: 0 → 4", s: 1 }, { id: "n2", text: "mid → 4", s: 1 }, { id: "n3", text: "9 → 2", s: 2 }],
    stage: { kind: "structure", structure: { kind: "array", nodes: ["1", "3", "5", "7", "9", "11"].map((v, i) => ({ id: `a${i}`, value: v })), edges: [] }, steps: [{ s: 0, ops: [{ op: "point", name: "mid", to: "a2" }] }, { s: 1, ops: [{ op: "point", name: "mid", to: "a4" }] }, { s: 2, ops: [{ op: "mark", id: "a4", as: "found" }] }] },
    cues: [],
  } as unknown as CanvasBoardSpec;
  assert.deepEqual(traceAgreement(search, "We look for 9. The middle is 5, so lo moves to 3. The middle is now 9, found."), []);
});

test("the board writer's gate sends back only what the writer can fix, and logs the rest", () => {
  const gate = traceGate(arrayBoard(PRODUCTION_NOTES, PRODUCTION_STEPS), SCRIPT);
  // What the rewrite is told: every stage fault, numbered, with the exact ops.
  assert.ok(gate.sendBack);
  assert.match(gate.sendBack!, /fix ALL of these/);
  assert.match(gate.sendBack!, /"id": "b0", "value": "49"/);
  assert.match(gate.sendBack!, /"id": "b3", "value": "69"/);
  assert.match(gate.sendBack!, /passes cell 0/);
  // What the writer cannot change (Aria's words, when notes go up) is never in the rewrite.
  assert.doesNotMatch(gate.sendBack!, /never says/);
  assert.ok(gate.logged.some((l) => /Aria never says 49/.test(l)));
  assert.ok(gate.logged.some((l) => /"f\(1\) = 1" is written/.test(l)));
});

test("a planned board's trace key the narration never says is found before the board is drawn", () => {
  const planned = PRODUCTION_NOTES.map(([text, s]) => ({ text, s }));
  assert.deepEqual(unsaidTraceKeys(planned, SCRIPT).map((u) => u.key), ["49"]);
  const gap = traceVoiceGap("b3", unsaidTraceKeys(planned, SCRIPT));
  assert.equal(gap.board, "b3");
  assert.match(gap.missing[0], /key 49: the board writes "49: 9 → 0"/);
  // Said: nothing to repair. Not a trace ("5 → 6" may be a probe moving on; "f(i) = i²"): nothing either.
  assert.deepEqual(unsaidTraceKeys([{ text: "49: 9 → 0" }], "The key 49 enters cell 0."), []);
  assert.deepEqual(unsaidTraceKeys([{ text: "5 → 6" }, { text: "f(i) = i²" }, { text: "Na → Na⁺" }], "A probe moves on."), []);
  assert.deepEqual(unsaidTraceKeys([{ text: "149 → 9" }], "The key 149 enters cell 9."), []);
});
