import { test } from "node:test";
import assert from "node:assert/strict";
import { calcProblems, cleanStem, repeatOf, type Slot } from "../practice/rules";
import { cleanBlueprint, withTasks } from "../practice/paperPlan";
import type { StoredQuestion } from "../practice/types";

/*
 * PRACTICE PAPER QUALITY (2026-12-03 audit of every saved test): parallel batches repeated each other, maths papers
 * opened with definitions, stems printed their parts twice. Real questions from that audit are the cases here.
 */

const q = (n: number, over: Partial<StoredQuestion>): StoredQuestion => ({
  id: `q${n}`, n, difficulty: "easy", style: "short", marks: 2, subtopic: "", stem: "", parts: [], answerOn: "screen",
  scheme: { id: `q${n}`, points: [], working: [], commonErrors: [] }, ...over,
});
const slot = (over: Partial<Slot> = {}): Slot => ({ n: 1, difficulty: "easy", style: "mcq", subtopic: "", marks: [1, 1], ...over });

test("a stem that copied its parts keeps only its context", () => {
  const parts = [{ label: "(a)", text: "Simplify $5a+3-2a+7$." }, { label: "(b)", text: "Find the value of your answer when $a=4$." }];
  assert.equal(cleanStem("(a) Simplify $5a+3-2a+7$. [2]\n\n(b) Find the value of your answer when $a=4$. [1]", parts), "Answer these.");
  assert.equal(cleanStem("Two branches are connected in parallel. The resistances are $6\\ \\Omega$ and $3\\ \\Omega$. (a) State what is meant by parallel branches. [1] (b) Calculate R. [2]", parts), "Two branches are connected in parallel. The resistances are $6\\ \\Omega$ and $3\\ \\Omega$.");
  assert.equal(cleanStem("A charity receives $75.", parts), "A charity receives $75.");
  assert.equal(cleanStem("Expand and simplify $(x+4)(x-2)$.", [{ label: "(a)", text: "Expand and simplify $(x+4)(x-2)$." }]), "Answer these.");
  // No parts (a multiple choice): untouched.
  assert.equal(cleanStem("What is (a) here?", []), "What is (a) here?");
});

test("a near-copy is caught; a different question on the same topic is not", () => {
  const a = q(3, { stem: "The Umayyad Empire was very large. State the language used for government and explain how this helped administration.", parts: [{ label: "(a)", marks: 1, text: "State the language used for government." }, { label: "(b)", marks: 2, text: "Explain how using this language helped officials govern the empire." }] });
  const b = q(4, { stem: "Answer the following questions about Umayyad administration.", parts: [{ label: "(a)", marks: 1, text: "State the language used for government during the Umayyad Dynasty." }, { label: "(b)", marks: 1, text: "Explain why a central authority was needed to govern the Umayyad empire." }] });
  const c = q(2, { stem: "What happened in 712 CE during Umayyad expansion?", style: "mcq", options: { A: "Poitiers was defeated", B: "Sindh was captured", C: "Granada was besieged", D: "Abd al-Rahman ruled" } });
  assert.equal(repeatOf(b, [a])?.n, 3);
  assert.equal(repeatOf(b, [c]), null);
  assert.equal(repeatOf(a, []), null);
});

test("a calculation slot refuses definitions and statement choices, and accepts worked questions", () => {
  const definition = q(1, { style: "mcq", stem: "Which statement correctly describes simultaneous equations?", options: { A: "Equations that have no variables", B: "Equations solved together to find common values of the variables", C: "Equations that always have two different solutions", D: "Equations containing multiplication only" }, scheme: { id: "q1", answer: "B", points: [], working: ["B is the meaning of simultaneous equations."], commonErrors: [] } });
  assert.ok(calcProblems(definition, slot({ calc: true })).length >= 1);
  assert.deepEqual(calcProblems(definition, slot({ calc: false })), [], "a written slot may ask for a definition");
  const computed = q(1, { style: "mcq", stem: "Solve $x+y=9$ and $x-y=3$.", options: { A: "$x=3$, $y=6$", B: "$x=6$, $y=3$", C: "$x=6$, $y=-3$", D: "$x=12$, $y=6$" }, scheme: { id: "q1", answer: "B", points: [], working: ["Adding: 2x = 12, so x = 6", "y = 9 − 6 = 3"], commonErrors: [] } });
  assert.deepEqual(calcProblems(computed, slot({ calc: true })), []);
  const wordy = q(3, { style: "short", stem: "A 12 V supply is connected across two parallel branches of 6 Ω and 3 Ω.", parts: [{ label: "(a)", marks: 1, text: "State the voltage across the 6 Ω resistor." }, { label: "(b)", marks: 1, text: "State the voltage across the 3 Ω resistor." }, { label: "(c)", marks: 1, text: "Explain why the combined resistance is lower than 3 Ω." }], scheme: { id: "q3", points: [], working: ["Each branch has the supply voltage.", "More paths lower the resistance."], commonErrors: [] } });
  assert.ok(calcProblems(wordy, slot({ calc: true, style: "short" })).length >= 1);
  const inequality = q(5, { style: "short", stem: "The equation $x^2+(k-2)x+9=0$ has two distinct real roots.", parts: [{ label: "(a)", marks: 2, text: "Determine the range of values of $k$." }], scheme: { id: "q5", points: [], working: ["(k − 2)² − 36 > 0", "k − 2 > 6 or k − 2 < −6, so k > 8 or k < −4"], commonErrors: [] } });
  assert.deepEqual(calcProblems(inequality, slot({ calc: true, style: "short" })), []);
  // Moving or plotting points is doing the maths too (the 2026-12-03 rerun refused every coordinates question).
  const moved = q(2, { style: "mcq", stem: "Point $Q$ is at the origin. It moves 5 units left and 3 units down. Where is it now?", options: { A: "$(-5,-3)$", B: "$(-3,-5)$", C: "$(5,3)$", D: "$(5,-3)$" }, scheme: { id: "q2", answer: "A", points: [], working: ["5 left from 0 gives x −5; 3 down gives y −3", "New position (−5, −3)"], commonErrors: [] } });
  assert.deepEqual(calcProblems(moved, slot({ calc: true })), []);
});

test("the paper's plan: one different skill per slot, held to its kind", () => {
  const slots: Slot[] = [1, 2, 3].map((n) => slot({ n, style: n === 3 ? "worked" : "mcq" }));
  const plan = cleanBlueprint({ practice: "numerical", slots: [{ n: 1, task: "find a quarter of an amount", calc: false }, { n: 2, task: "Find a quarter of an amount!", calc: true }, { n: 3, task: "find the whole from a fraction of it", calc: true }] }, slots);
  assert.ok(plan);
  assert.equal(plan!.practice, "numerical");
  assert.equal(plan!.tasks.get(1)!.calc, true, "numerical: every slot is worked out");
  assert.equal(plan!.tasks.has(2), false, "the same skill twice is dropped");
  const written = withTasks(slots, plan);
  assert.equal(written[1].calc, true, "a numerical paper's slot without a task is still a calculation");
  assert.equal(written[1].task, undefined);
  assert.equal(cleanBlueprint({ practice: "essay" }, slots), null);
  const history = cleanBlueprint({ practice: "written", slots: [{ n: 1, task: "explain why Arabic became the language of government", calc: true }] }, slots);
  assert.equal(history!.tasks.get(1)!.calc, false);
  const mixed = cleanBlueprint({ practice: "mixed", slots: [{ n: 1, task: "state what parallel branches are", calc: false }, { n: 3, task: "calculate the combined resistance of two branches", calc: true }] }, slots);
  assert.equal(mixed!.tasks.get(1)!.calc, false);
  assert.equal(mixed!.tasks.get(3)!.calc, true);
  assert.deepEqual(withTasks(slots, null), slots);
});
