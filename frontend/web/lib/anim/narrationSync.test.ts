import assert from "node:assert/strict";
import test from "node:test";
import { alignToNarration, anchorNotes, releaseFirstSentence, unshownSentences } from "../canvas/narrationSync";
import type { CanvasBoardSpec } from "../canvas/types";

const script = "The testes produce sperm cells. Sperm travel through the sperm ducts. The urethra carries semen out of the body. Predict: which tube also carries urine? The urethra does.";

test("every label appears on the sentence that first names it — not before, not after", () => {
  const spec = { v: 1, heading: "Male system", notes: [], cues: [{ s: 0, at: 0.2, action: "point", target: "urethra" }], stage: { kind: "figure", component: "library", parts: [{ id: "testis", name: "Testes", s: 2 }, { id: "sperm-duct", name: "Sperm duct", s: 0 }, { id: "urethra", name: "Urethra", s: 0 }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script });
  const parts = (spec.stage as unknown as { parts: Array<{ id: string; s: number }> }).parts;
  assert.deepEqual(parts.map((p) => p.s), [0, 1, 2], "\"sperm duct\" is not named by \"sperm cells\"");
  assert.equal(spec.cues[0].s, 2, "the pen never points at something not yet drawn");
});

test("an arrow appears only once both things it joins are on the board", () => {
  const spec = { v: 1, heading: "Route", notes: [], cues: [], stage: { kind: "flow", arrangement: "chain", nodes: [{ id: "testes", label: "Testes", s: 0 }, { id: "urethra", label: "Urethra", s: 0 }], arrows: [{ id: "a", from: "testes", to: "urethra", s: 0 }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script });
  assert.equal((spec.stage as unknown as { arrows: Array<{ s: number }> }).arrows[0].s, 2);
});

test("an equation builds as Aria works it", () => {
  const spec = { v: 1, heading: "Area", notes: [], cues: [], stage: { kind: "equation", tokens: [{ id: "k", text: "k² = 9" }, { id: "a", text: "18 × 9 = 162" }], steps: [{ s: 0, order: ["k"], highlight: [] }, { s: 0, order: ["k", "a"], highlight: [] }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script: "Areas scale by the square of k. Here k is 3, so k² = 9. Multiply the area by 9: 18 × 9 = 162 square metres." });
  assert.deepEqual((spec.stage as unknown as { steps: Array<{ s: number }> }).steps.map((x) => x.s), [1, 2]);
});

test("spoken teaching sentences with nothing on the board are found; a whole label counts as shown", () => {
  const spec = { v: 1, heading: "Electrolysis", notes: [], cues: [], stage: { kind: "scene", items: [{ id: "anode", kind: "box", label: "Anode (+)", cell: "B2", s: 0 }], arrows: [] } } as unknown as CanvasBoardSpec;
  const bare = unshownSentences(spec, { script: "The positive electrode is called the anode in every cell. Pressure inside the container rises steadily as gas collects there." });
  assert.deepEqual(bare, [1]);
});

test("the heart lecture (2026-12-10): a card appears when its label is said, a bare arrow with its ends, a note where all its words are said", () => {
  const heart = "The cardiac cycle is one complete heartbeat. First, the atria contract and push blood into the ventricles. Next, the ventricles contract and force blood into the arteries. Finally, the heart muscle relaxes and the chambers fill again. Valves are flaps that prevent backflow. The atrioventricular valves lie between the atria and ventricles. They close when the ventricles contract. The semilunar valves lie between the ventricles and arteries. They close when the ventricles relax. This keeps blood moving in one direction. The sinoatrial node, or pacemaker, starts each heartbeat by producing an electrical signal. The signal spreads across the atria, then reaches the ventricles through the conducting system. For example, during ventricular contraction, the atrioventricular valves are closed and the semilunar valves are open.";
  const spec = { v: 1, heading: "The cardiac cycle", notes: [{ id: "say-1", text: "Cardiac cycle", s: 0 }], cues: [], stage: { kind: "flow", arrangement: "cycle",
    nodes: [{ id: "a", label: "Atrial contraction", sub: "Atria push blood down", s: 0 }, { id: "v", label: "Ventricular contraction", sub: "AV closed; semilunar open", s: 12 }, { id: "r", label: "Relaxation", sub: "Chambers fill; semilunar closed", s: 3 }],
    arrows: [{ id: "a-v", from: "a", to: "v", s: 12 }, { id: "v-r", from: "v", to: "r", s: 12 }, { id: "r-a", from: "r", to: "a", label: "SA signal", s: 10 }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script: heart });
  const stage = spec.stage as unknown as { nodes: Array<{ s: number }>; arrows: Array<{ s: number }> };
  assert.equal(stage.nodes[1].s, 2, "\"the ventricles contract\" names the Ventricular contraction card — its sub-line is said only in the closing example");
  assert.deepEqual(stage.arrows.map((a) => a.s), [2, Math.max(2, stage.nodes[2].s), 10], "unlabelled arrows come with their ends; a labelled one waits for its words");
  const notes = anchorNotes([{ text: "Heart relaxes", s: 3 }, { text: "Chambers fill", s: 6 }, { text: "Valves prevent backflow", s: 7 }, { text: "Pacemaker starts signal", s: 10 }], heart);
  assert.deepEqual(notes.map((n) => n.s), [3, 3, 4, 10], "a note numbered late goes back to the sentence that says all of it");
  // One shared word is still not enough to move a note far back.
  assert.equal(anchorNotes([{ text: "Blood moves one way", s: 9 }], heart)[0].s, 9);
});

test("once a note is on the first sentence, a diagram item pulled there goes back to where it is said (heart lecture 2, 2026-12-10)", () => {
  const script = "The cardiac cycle is one complete sequence of filling and contraction. First, the atria contract and push blood into the ventricles. This is atrial systole. Next, the ventricles contract. This is ventricular systole.";
  const spec = { v: 1, heading: "The cardiac cycle", notes: [], cues: [{ s: 0, at: 0.3, action: "point", target: "as" }], stage: { kind: "flow", arrangement: "chain",
    nodes: [{ id: "as", label: "Atrial systole", s: 2 }, { id: "vs", label: "Ventricular systole", s: 4 }], arrows: [{ id: "as-vs", from: "as", to: "vs", s: 4 }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script });
  const nodes = (spec.stage as unknown as { nodes: Array<{ s: number }> }).nodes;
  assert.equal(nodes[0].s, 0, "with no notes yet, the first item fills the first sentence");
  assert.equal(releaseFirstSentence(spec, { script }), 0, "nothing changes while the first sentence has no note");
  spec.notes = [{ id: "say-1", text: "Cardiac cycle", s: 0 }] as CanvasBoardSpec["notes"];
  assert.ok(releaseFirstSentence(spec, { script }) > 0);
  assert.equal(nodes[0].s, 2, "Atrial systole appears on \"This is atrial systole\"");
  assert.equal(spec.cues[0].s, 2, "the pen waits for it too");
});

test("notes on heart lecture 3 (2026-12-10): O₂ is oxygen, arteries is artery, ties go to the words said together", () => {
  const beat = "The pumping action is called the cardiac cycle, meaning one complete heartbeat. First, the atria contract and push blood into the ventricles. Next, the ventricles contract and force blood into the pulmonary artery and aorta. The valves between the atria and ventricles close when the ventricles contract, preventing backflow. The valves at the exits of the ventricles also open during this contraction. Finally, the whole heart relaxes, so blood flows into the atria again.";
  const notes = anchorNotes([{ text: "Cardiac cycle = one heartbeat", s: 0 }, { text: "Atria contract", s: 1 }, { text: "Blood enters ventricles", s: 2 }, { text: "Ventricles contract", s: 3 }, { text: "Blood enters arteries", s: 4 }, { text: "Valves prevent backflow", s: 5 }, { text: "Exit valves open", s: 5 }, { text: "Heart relaxes", s: 5 }], beat);
  assert.deepEqual(notes.map((n) => n.s), [0, 1, 1, 2, 2, 3, 4, 5]);
  const circ = "Oxygenated blood returns to the left atrium. The body cells use the oxygen for aerobic respiration, which releases energy. For example, blood leaving the left ventricle reaches an arm muscle.";
  assert.equal(anchorNotes([{ text: "O₂ used in respiration", s: 2 }], circ)[0].s, 1);
  // One shared word does not pull a note off the sentence that defines it.
  const def = "The left side receives oxygenated blood from the lungs. Oxygenated means that the blood has gained oxygen.";
  assert.equal(anchorNotes([{ text: "Oxygenated: more O₂", s: 1 }], def)[0].s, 1);
});

test("a cycle's steps go up in order; a 'then' arrow comes with its ends (heart lecture 4, 2026-12-10)", () => {
  const script = "The cardiac cycle is one complete sequence of filling and contraction. First, the atria contract and push blood into the ventricles. Next, the ventricles contract and force blood into the pulmonary artery and aorta. Finally, the heart muscle relaxes and the chambers refill. For example, during ventricular systole, the left ventricle contracts and its aortic semilunar valve opens.";
  const spec = { v: 1, heading: "The cardiac cycle", notes: [{ id: "say-1", text: "Cardiac cycle", s: 0 }], cues: [], stage: { kind: "flow", arrangement: "cycle",
    nodes: [{ id: "a", label: "Atrial systole", sub: "Atria contract; ventricles fill", s: 1 }, { id: "v", label: "Ventricular systole", sub: "AV valves closed; semilunar open", s: 10 }, { id: "d", label: "Diastole", sub: "Heart relaxes; chambers refill", s: 3 }],
    arrows: [{ id: "a-v", from: "a", to: "v", label: "then", s: 10 }, { id: "v-d", from: "v", to: "d", label: "next", s: 10 }, { id: "d-a", from: "d", to: "a", label: "repeat", s: 3 }] } } as unknown as CanvasBoardSpec;
  alignToNarration(spec, { script });
  const stage = spec.stage as unknown as { nodes: Array<{ s: number }>; arrows: Array<{ s: number }> };
  assert.deepEqual(stage.nodes.map((n) => n.s), [1, 2, 3], "Ventricular systole goes up between its neighbours, on \"the ventricles contract\"");
  assert.deepEqual(stage.arrows.slice(0, 2).map((a) => a.s), [2, 3]);
});
