import test from "node:test";
import assert from "node:assert/strict";
import {
  checkEmphasisPlan,
  cleanEmphasis,
  emphasisApplies,
  emphasisCoverageNote,
  emphasisedSubtopics,
  emphasisField,
  emphasisFromChatPlan,
  emphasisOutlineInstruction,
  emphasisPlanLog,
  emphasisRewriteRequest,
  acceptEmphasisRewrite,
} from "../pdfEmphasis";
import type { SourceScope } from "../sourceScope";
import type { PlannerSlots } from "../planner/types";

/*
 * PRODUCTION, 2026-12-05: a textbook section on hashing (Figure 5.11's table of 89, 18, 49, 58, 69 in a size-10
 * table; linear vs random probing; I(λ) = (1/λ)∫₀^λ 1/(1−x) dx) with "emphasis on the table and on the formula".
 * The 4-board reference lecture weighed an overview, the table, quadratic probing (barely in the pages) and the
 * integral equally.
 */
const hashingPages = [
  "5.4.1 Linear Probing. In linear probing, f is a linear function of i, typically f(i) = i. This amounts to trying cells sequentially (with wraparound) in search of an empty cell.",
  "Figure 5.11 shows the result of inserting keys {89, 18, 49, 58, 69} into a hash table using the same hash function as before and the collision resolution strategy, f(i) = i.",
  "The first collision occurs when 49 is inserted; it is put in the next available spot, namely spot 0, which is open. The key 58 collides with 18, 89, and then 49 before an empty cell is found three away.",
  "The expected number of probes using linear probing is roughly 1/2(1 + 1/(1 − λ)^2) for insertions and unsuccessful searches. For random collision resolution the expected number of probes is the integral I(λ) = (1/λ) ∫ 1/(1 − x) dx = (1/λ) ln 1/(1 − λ).",
  "The cost of an insertion with random probing follows from the formula above. Primary clustering makes linear probing worse than random probing; quadratic probing, described next, eliminates it.",
].join("\n");

const whole = (fidelity: "reference" | "strict" = "reference"): SourceScope => ({ fidelity, breadth: { kind: "whole" }, documentLabels: [] });
const section = (focus: string, fidelity: "reference" | "strict" = "reference"): SourceScope => ({ fidelity, breadth: { kind: "section", focus }, documentLabels: [] });

const chat = (extra: Partial<PlannerSlots> = {}): PlannerSlots => ({
  mode: "lesson",
  topic: "Hashing: Linear Probing",
  source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "whole" } },
  ...extra,
});

test("cleanEmphasis keeps up to five distinct parts and drops 'the whole thing'", () => {
  assert.deepEqual(cleanEmphasis(["  the table. ", "The Table", "the whole topic", "", 7, "the formula", "everything"]), ["the table", "the formula"]);
  assert.deepEqual(cleanEmphasis(["a1", "a2", "a3", "a4", "a5", "a6"]).length, 5);
  assert.deepEqual(cleanEmphasis("the table"), []);
  assert.deepEqual(cleanEmphasis(undefined), []);
  assert.ok(cleanEmphasis(["x".repeat(200)])[0].length <= 80);
});

test("the chat plan's focus slot is the emphasis of a reference lecture on the whole file", () => {
  assert.deepEqual(emphasisFromChatPlan(chat({ focus: ["the table", "the formula"] })), ["the table", "the formula"]);
});

test("a chat plan's emphasis is read from the card's focus answers, its brief and the student's notes too", () => {
  const teaching = [{ kind: "focus" as const, question: "Which parts should get more time?", answer: "Probe table", values: ["Probe table"] }];
  assert.deepEqual(emphasisFromChatPlan(chat(), teaching), ["Probe table"]);
  assert.deepEqual(emphasisFromChatPlan(chat({ card: { topic: "x", pending: [], asked: 0, brief: { scope: "the whole topic, stressing the table and the formula" } } })), ["the table", "the formula"]);
  assert.deepEqual(emphasisFromChatPlan(chat({ card: { topic: "x", pending: [], asked: 0, brief: { scope: "the whole topic" } } })), []);
  assert.deepEqual(emphasisFromChatPlan(chat({ notes: ["emphasis on the table and on the formula"] })), ["the table", "the formula"]);
  assert.deepEqual(emphasisFromChatPlan(chat({ notes: ["use simple words"] })), []);
});

test("no emphasis for a strict source, a question scope or a lesson with no file", () => {
  assert.deepEqual(emphasisFromChatPlan(chat({ focus: ["the table"], source: { attachmentId: "a1", fidelity: "strict", scope: { kind: "whole" } } })), []);
  assert.deepEqual(emphasisFromChatPlan(chat({ focus: ["the table"], source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "question", text: "how does linear probing work?" } } })), []);
  assert.deepEqual(emphasisFromChatPlan(chat({ focus: ["the table"], source: undefined })), []);
  // Chosen pages keep it.
  assert.deepEqual(emphasisFromChatPlan(chat({ focus: ["the table"], source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "pages", pages: [3, 4] } } })), ["the table"]);
});

test("the request field is sent only for a reference lecture on the whole file or on chosen pages", () => {
  const e = ["the table", "the formula"];
  assert.deepEqual(emphasisField(whole(), e), { emphasis: e });
  assert.deepEqual(emphasisField(section("pages 3, 4"), e), { emphasis: e });
  assert.deepEqual(emphasisField(section("how does linear probing work?"), e), {});
  assert.deepEqual(emphasisField(whole("strict"), e), {});
  assert.deepEqual(emphasisField(section("pages 3, 4", "strict"), e), {});
  assert.deepEqual(emphasisField(whole(), []), {});
  assert.deepEqual(emphasisField(null, e), {});
  assert.equal(emphasisApplies(whole()), true);
  assert.equal(emphasisApplies(undefined), false);
});

test("the outline prompt carries the emphasis rules only when there is an emphasis", () => {
  assert.equal(emphasisOutlineInstruction([]), "");
  assert.equal(emphasisOutlineInstruction(["the whole topic"]), "");
  assert.equal(emphasisCoverageNote([]), "");
  const line = emphasisOutlineInstruction(["the table", "the formula"]);
  assert.match(line, /WHAT THE STUDENT ASKED TO EMPHASISE: "the table", "the formula"/);
  assert.match(line, /still covers the whole selected document/);
  assert.match(line, /TWO-THIRDS of the subtopics/);
  assert.match(line, /row by row/);
  assert.match(line, /term by term/);
  assert.match(line, /worked once with a real number/);
  assert.match(line, /mention in passing/);
  // The planner's system prompt forbids recap subtopics: the brief ones are never called that.
  assert.doesNotMatch(line, /recap/i);
  assert.match(emphasisCoverageNote(["the table"]), /OTHER, brief subtopics/);
});

test("the guard: the production plan gave the emphasis only half the boards and a board to a passing mention", () => {
  const plan = [
    { title: "Hashing with Linear Probing", caption: "what a collision is and how probing finds another cell" },
    { title: "Linear Probing Table", caption: "Figure 5.11: inserting 89, 18, 49, 58, 69" },
    { title: "Quadratic Probing", caption: "probing i squared cells away" },
    { title: "Expected Probes Integral", caption: "I(λ) for random probing" },
  ];
  const e = ["the table", "the formula"];
  const check = checkEmphasisPlan(plan, e, hashingPages);
  assert.deepEqual(check.emphasised, [1, 3]);
  assert.equal(check.share, 0.5);
  assert.deepEqual(check.passing, ["Quadratic Probing"]);
  assert.match(emphasisPlanLog(check, plan.length, e), /2\/4 subtopics on it; maybe only mentioned in passing: "Quadratic Probing"/);
});

test("the guard: a plan weighted the way the student asked passes, and too little emphasis is flagged", () => {
  const e = ["the table", "the formula"];
  const good = [
    { title: "Linear Probing", caption: "trying the next cell until one is empty, in brief" },
    { title: "Building the Table: 89, 18, 49", caption: "the table row by row up to the first collision" },
    { title: "Finishing the Table: 58 and 69", caption: "each collision and where the key lands" },
    { title: "The Formula's Terms", caption: "I(λ) term by term: λ, the integral, 1/(1−x)" },
    { title: "Working the Formula", caption: "λ = 0.5 gives about 1.39 probes" },
    { title: "Random Probing", caption: "why linear probing does worse than random probing, briefly" },
  ];
  const ok = checkEmphasisPlan(good, e, hashingPages);
  assert.deepEqual(ok.emphasised, [1, 2, 3, 4]);
  assert.equal(ok.enough, true);
  assert.deepEqual(ok.passing, []);
  const thin = checkEmphasisPlan([good[0], good[5], good[1]], e, hashingPages);
  assert.equal(thin.enough, false);
  assert.match(emphasisPlanLog(thin, 3, e), /FEWER THAN HALF/);
});

test("emphasis words match plural and related words, and no emphasis matches nothing", () => {
  assert.deepEqual([...emphasisedSubtopics([{ title: "Hash Tables" }, { title: "Probe Equation" }, { title: "Load Factor" }], ["the table", "the formula"])], [0, 1]);
  assert.equal(emphasisedSubtopics([{ title: "Hash Tables" }], []).size, 0);
  assert.deepEqual(checkEmphasisPlan([{ title: "Hash Tables" }], [], hashingPages).emphasised, []);
});






test("the emphasis rewrite request asks for two-thirds, names the passing subtopics, and keeps statuses", () => {
  const req = emphasisRewriteRequest({ topic: "Hashing", subtopics: [{ title: "A", status: "new" }, { title: "B" }, { title: "C" }, { title: "D" }, { title: "E" }, { title: "Quadratic Probing Overview" }] }, ["the table", "the formula"], ["Quadratic Probing Overview"]);
  assert.match(req, /4 of its 6 subtopics/);
  assert.match(req, /check each against the document[^"]*"Quadratic Probing Overview"/);
  assert.match(req, /"mentionedOnly"/);
  assert.match(req, /"teaches": one of "the table", "the formula"/);
  assert.match(req, /"status":"new"/);
  assert.doesNotMatch(req, /\\"/);
  assert.doesNotMatch(req, /was refused/);
  assert.match(emphasisRewriteRequest({ topic: "Hashing", subtopics: [{ title: "A" }] }, ["the table"], [], ["no subtopic teaches \"the table\""]), /Your last answer was refused: no subtopic teaches "the table"/);
});

test("the emphasis rewrite is kept only when it does what was asked", () => {
  const E = ["the table", "the formula"];
  const before = [{ title: "Old 1", status: "new" }, { title: "Old 2", status: "known" }, { title: "Old 3", status: "new" }];
  const good = { mentionedOnly: ["quadratic probing"], subtopics: [
    { title: "Open Addressing in Brief", caption: "the idea", teaches: null },
    { title: "Building Figure 5.11 Row by Row", caption: "keys 89 and 18", teaches: "the table" },
    { title: "Collisions in the Table: 49, 58, 69", caption: "wraparound", teaches: "table" },
    { title: "The Integral Formula Term by Term", caption: "I(λ) at λ = 0.5", teaches: "The formula" },
  ] };
  const kept = acceptEmphasisRewrite(good, before, E);
  assert.equal(kept.ok, true);
  if (!kept.ok) return;
  assert.equal(kept.emphasised, 3);
  assert.equal(kept.subtopics.length, 4);
  assert.ok(kept.subtopics.every((s) => s.status === "new" && !("teaches" in s)));
  const refused = (r: ReturnType<typeof acceptEmphasisRewrite>) => (r.ok ? [] : r.reasons).join(" | ");
  // The production shape: the formula twice, the table never, quadratic probing kept.
  const prod = { mentionedOnly: ["Quadratic probing"], subtopics: [
    { title: "Hash Tables With Linear Probing", teaches: null },
    { title: "Understanding the Formula Components", teaches: "the formula" },
    { title: "Applying the Formula With Values", teaches: "the formula" },
    { title: "Analyzing the Hash Table Performance", teaches: null },
    { title: "Quadratic Probing as a Solution", teaches: null },
  ] };
  assert.match(refused(acceptEmphasisRewrite(prod, before, E)), /only 2 of 5/);
  assert.match(refused(acceptEmphasisRewrite(prod, before, E)), /no subtopic teaches "the table"/);
  assert.match(refused(acceptEmphasisRewrite(prod, before, E)), /"Quadratic Probing as a Solution" is on Quadratic probing/);
  // Too few subtopics, or junk.
  assert.match(refused(acceptEmphasisRewrite({ subtopics: good.subtopics.slice(0, 2) }, before, E)), /2 subtopics/);
  assert.match(refused(acceptEmphasisRewrite("nonsense", before, E)), /no subtopics/);
});

test("'the table' and 'table' are one emphasised part", () => {
  assert.deepEqual(cleanEmphasis(["table", "formula", "the table", "The Formula"]), ["table", "formula"]);
});

test("the emphasis typed in the chat survives a later 'Whole section' answer, read from the student's own lines", () => {
  const slots = { source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "whole" } } } as unknown as PlannerSlots;
  const lines = ["explain this section of my book. emphasis shud be on the table and on the formula mostly, the rest just quickly", "Whole section"];
  assert.deepEqual(emphasisFromChatPlan(slots, [], lines), ["the table", "the formula"]);
  assert.deepEqual(emphasisFromChatPlan(slots, [], ["please focus on the integral, but keep it short"]), ["the integral"]);
  assert.deepEqual(emphasisFromChatPlan(slots, [], ["teach me the whole thing"]), []);
  // Strict never takes an emphasis, whatever was typed.
  assert.deepEqual(emphasisFromChatPlan({ ...slots, source: { ...slots.source!, fidelity: "strict" } } as PlannerSlots, [], lines), []);
});
