/**
 * THE PLANNER'S QUICK CHECKS FROM AN ATTACHED FILE (owner, 2026-12-06): "some questions, basic level … from that context
 * to get an idea of where the user is standing, and focus more on that if the user fails to answer it". The digest of
 * the whole file (lib/planner/attachments.ts), the check rules in code (lib/intake.ts checkProblems), and a missed check
 * shaping the lesson (lib/planner/card.ts → focus → lib/pdfEmphasis.ts, toBrief, teaching choices). No model calls.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DIGEST_MAX, attachmentFromParse, digestOf, documentSummaryOf, fitLines, fullParseOf } from "../planner/attachments";
import { attachmentLines, plannerSystemPrompt, sanitizeTurnRequest } from "../planner/agent";
import { checkProblems, withValidChecks, ALL_NEW, NOT_SURE, type IntakeCheck, type IntakePart } from "../intake";
import { CHECK_FOCUS_MAX, answerCard, cleanCard, cleanPartChecks, focusAfterMiss, lessonCard, withKnownFromChat, withoutStrictCheckFocus } from "../planner/card";
import { planSummary, toBrief, toLearnerParts, toTeachingChoices, withFocusChoice, withFocusInBrief } from "../planner/worksheet";
import { emphasisFromChatPlan } from "../pdfEmphasis";
import type { PlannerSlots } from "../planner/types";

/* ── the digest ─────────────────────────────────────────────────────────────────────────────────────────── */

const para = (topic: string, n = 6) => Array.from({ length: n }, (_, i) => `${topic} sentence ${i + 1} explains one more idea about ${topic.toLowerCase()} in plain words.`).join(" ");

function chapter(sections: number) {
  return {
    sourceDocument: {
      lesson: { title: "Hashing" },
      contentBlocks: Array.from({ length: sections }, (_, i) => ({ heading: `Section ${i + 1} Topic${i + 1}`, text: para(`Topic${i + 1}`), sourceOrder: i + 1, pageNumber: Math.floor(i / 2) + 1 })),
    },
    fullDocumentText: Array.from({ length: sections }, (_, i) => para(`Topic${i + 1}`)).join("\n\n"),
    pageCount: Math.ceil(sections / 2),
  };
}

test("digest: every section in reading order, each heading with its first sentences", () => {
  const d = digestOf(fullParseOf(chapter(6)));
  const lines = d.split("\n");
  assert.equal(lines.length, 6);
  lines.forEach((l, i) => assert.ok(l.startsWith(`Section ${i + 1} Topic${i + 1}: Topic${i + 1} sentence 1`), l));
  assert.ok(lines.every((l) => l.length <= 181));
});

test("digest: a long file keeps every section, trimmed, within the cap (later sections never dropped)", () => {
  const d = digestOf(fullParseOf(chapter(40)));
  assert.ok(d.length <= DIGEST_MAX, `${d.length}`);
  const lines = d.split("\n");
  assert.equal(lines.length, 40);
  assert.match(lines[39], /^Section 40 Topic40/);
  // Trimmed lines end in "…".
  assert.ok(lines.some((l) => l.endsWith("…")));
});

test("digest: fitLines keeps short lines whole and trims only the long ones", () => {
  const out = fitLines(["short", "x".repeat(500), "also short"], 120);
  const lines = out.split("\n");
  assert.equal(lines[0], "short");
  assert.equal(lines[2], "also short");
  assert.ok(out.length <= 120);
});

test("digest: a file with no headings (photos) is cut by its pages", () => {
  const parse = fullParseOf({
    sourceDocument: { contentBlocks: [1, 2, 3, 4].map((p) => ({ heading: `Page ${p}`, text: para(`Page${p}idea`, 14), sourceOrder: p, pageNumber: p })) },
    ocrTranscript: [1, 2, 3, 4].map((p) => `--- page ${p} ---\n${para(`Page${p}idea`, 14)}`).join("\n\n"),
    pageCount: 4,
  });
  const lines = digestOf(parse).split("\n");
  assert.deepEqual(lines.map((l) => l.split(":")[0]), ["Page 1", "Page 2", "Page 3", "Page 4"]);
  assert.match(lines[3], /Page4idea sentence 1/);
});

test("digest: no blocks and no page marks → even chunks of the text; a short file → no digest", () => {
  const text = Array.from({ length: 8 }, (_, i) => para(`Chunk${i + 1}`)).join("\n\n");
  const lines = digestOf(fullParseOf({ fullDocumentText: text })).split("\n");
  assert.ok(lines.length >= 4 && lines.length <= 8, `${lines.length}`);
  assert.match(lines[0], /^Part 1: Chunk1/);
  assert.match(lines.at(-1)!, /Chunk8/);
  assert.equal(digestOf(fullParseOf({ fullDocumentText: "A short note. ".repeat(20) })), "");
});

test("digest: the text layer's [page N] marks cut a headingless PDF", () => {
  const text = [1, 2, 3].map((p) => `[page ${p}] ${para(`Leaf${p}`, 14)}`).join("\n\n");
  const lines = digestOf(fullParseOf({ fullDocumentText: text })).split("\n");
  assert.deepEqual(lines.map((l) => l.split(":")[0]), ["Page 1", "Page 2", "Page 3"]);
});

test("the attachment carries its digest; the agent's lines and the intake's summary read it before the excerpt", () => {
  const parse = fullParseOf(chapter(30));
  const a = attachmentFromParse(parse, { id: "f1", kind: "pdf", name: "hashing.pdf", purpose: "teach-from" });
  assert.ok(a.digest && a.digest.includes("Section 30 Topic30"));
  // The client round-trip keeps it.
  const req = sanitizeTurnRequest({ slots: { mode: "lesson" }, attachments: [a], history: [], message: { text: "hi" } });
  assert.equal(req.attachments[0].digest, a.digest);
  const slots: PlannerSlots = { mode: "lesson", source: { attachmentId: "f1" } };
  const lines = attachmentLines([a], slots);
  assert.match(lines, /section by section \(the whole file\):/);
  assert.match(lines, /Section 30 Topic30/);
  assert.ok(lines.indexOf("Section 30 Topic30") < lines.indexOf("opening, word for word"));
  assert.ok(lines.length <= 6000 + 400);
  assert.match(plannerSystemPrompt(slots, [a], [], {}), /Section 30 Topic30/);
  const summary = documentSummaryOf(a);
  assert.match(summary, /^Title: Hashing/);
  // Within the intake's 6,000-character cut (lib/intakeParts.ts), the last section is there.
  assert.match(summary.slice(0, 6000), /Section 30 Topic30/);
  // A short file without a digest reads as before.
  assert.equal(documentSummaryOf({ id: "s", kind: "notes", name: "n.txt", excerpt: "Hello" }), "Hello");
  assert.match(attachmentLines([{ id: "s", kind: "notes", name: "n.txt", excerpt: "Hello" }], { mode: "lesson" }), /excerpt: Hello/);
});

/* ── the check rules ────────────────────────────────────────────────────────────────────────────────────── */

const GOOD: IntakeCheck = { question: "For a linear relationship, what stays constant?", options: ["The output's units", "The starting input", "The rate of change"], answer: 2 };
const bad = (patch: Partial<IntakeCheck>, label = "Linear relationships") => checkProblems({ ...GOOD, ...patch }, label);

test("checks: the good production check passes", () => {
  assert.deepEqual(checkProblems(GOOD, "Linear relationships"), []);
  assert.deepEqual(checkProblems({ question: "In BFS, which structure holds the vertices waiting to be visited?", options: ["A queue", "A stack", "A heap"], answer: 0 }, "BFS traversal"), []);
  assert.deepEqual(checkProblems({ question: "What is 6 × 7?", options: ["42", "36", "48"], answer: 0 }, "Times tables"), []);
});

test("checks: every bad pattern is refused", () => {
  assert.match(bad({ question: "In Figure 5.11, where does 58 go?", options: ["Cell 8", "Cell 1", "Cell 9"], answer: 0 }, "Linear probing").join(), /document in view/);
  assert.match(bad({ question: "What does the passage say a linear relationship keeps?" }).join(), /document in view/);
  assert.match(bad({ question: "According to the text, what stays constant?" }).join(), /document in view/);
  assert.match(bad({ question: "Which of these is NOT constant in a linear relationship?" }).join(), /negative/);
  assert.match(bad({ question: "Which one is constant, EXCEPT for curves?" }).join(), /negative/);
  assert.match(bad({ question: "Which statement about linear relationships is false?" }).join(), /negative/);
  assert.match(bad({ options: ["The output's units", "The starting input", "All of the above"] }).join(), /all\/none/);
  assert.match(bad({ options: ["The output's units", "None of these", "The rate of change"] }).join(), /all\/none/);
  assert.match(bad({ question: "If y = 3x + 2 and x = 4 then y doubles, what is half of y times 2?" }).join(), /calculation|longer/);
  assert.match(bad({ question: "What is 3 × 4 + 2?", options: ["14", "18", "12"], answer: 0 }).join(), /calculation step/);
  assert.match(bad({ question: "For a straight line graph that goes through the origin and keeps going up steadily forever, what is it that stays constant along it?" }).join(), /longer than 20 words/);
  assert.match(bad({ options: ["The output's units", "The starting input value of the function at zero, always, every time", "The rate of change"] }).join(), /longer than 10 words/);
  assert.match(bad({ options: ["The rate of change", "Rate of change", "The starting input"], answer: 0 }).join(), /overlapping/);
  assert.match(bad({ options: ["Change", "The rate of change", "The starting input"], answer: 1 }).join(), /overlapping/);
  assert.match(bad({ answer: 5 }).join(), /answer is not one of the options/);
  assert.match(bad({ options: ["The output's units", "The rate of change"], answer: 1 }).join(), /3 are asked for/);
  assert.match(bad({ question: "What stays constant in a linear relationship?", options: ["Linear relationship", "The output's units", "The rate of change"], answer: 2 }).join(), /question's own words/);
  assert.match(bad({ options: ["The output's units", "Not sure", "The rate of change"] }).join(), /Not sure/);
});

test("checks: a part whose check breaks the rules is kept, unchecked", () => {
  const parts: IntakePart[] = [
    { id: "a", label: "Linear relationships", check: GOOD },
    { id: "b", label: "Probing", check: { question: "In Figure 5.11, where does 58 go?", options: ["Cell 8", "Cell 1", "Cell 9"], answer: 0 } },
  ];
  const v = withValidChecks(parts);
  assert.equal(v.parts[0].check, GOOD);
  assert.equal(v.parts[1].check, null);
  assert.equal(v.parts[1].label, "Probing");
  assert.equal(v.dropped.length, 1);
  assert.match(v.dropped[0].problems.join(), /document in view/);
});

/* ── a missed check shapes the lesson ───────────────────────────────────────────────────────────────────── */

const PARTS: IntakePart[] = [
  { id: "a", label: "Hash functions", check: { question: "What does a hash function turn a key into?", options: ["A table index", "A sorted list", "A new key"], answer: 0 } },
  { id: "b", label: "Linear probing", check: { question: "In linear probing, where does a colliding key try next?", options: ["The next cell", "The first cell", "A new table"], answer: 0 } },
  { id: "c", label: "Load factor", check: { question: "What does the load factor measure?", options: ["How full the table is", "How long keys are", "How fast hashing is"], answer: 0 } },
  { id: "d", label: "Random probing cost", check: null },
];

function afterTicks(ticked: string[], source?: PlannerSlots["source"]): PlannerSlots {
  const slots: PlannerSlots = { mode: "lesson", topic: "Hashing", ...(source ? { source } : {}), card: lessonCard({ topic: "Hashing", parts: PARTS }) };
  return answerCard(slots, { text: ticked.join(", "), choice: ticked }).slots;
}
const reference: PlannerSlots["source"] = { attachmentId: "f1", fidelity: "reference", scope: { kind: "whole" } };

test("missed check (wrong): shaky, full teaching, added to focus, shown on the plan strip", () => {
  let slots = afterTicks(["Hash functions", "Linear probing"], reference);
  assert.deepEqual(slots.card!.pending.slice(0, 2).map((i) => i.part), ["Hash functions", "Linear probing"]);
  let a = answerCard(slots, { text: "A sorted list", choice: ["A sorted list"] });
  slots = a.slots;
  assert.match(a.say ?? "", /Not quite: it's “A table index”\. I'll give that part extra time\./);
  assert.deepEqual(slots.focus, ["Hash functions"]);
  assert.deepEqual(slots.card!.missed, ["Hash functions"]);
  a = answerCard(slots, { text: "The next cell", choice: ["The next cell"] });
  slots = a.slots;
  assert.equal(a.say, "That's right.");
  assert.deepEqual(slots.focus, ["Hash functions"], "a right answer adds nothing");
  const readings = Object.fromEntries(toLearnerParts(slots).map((p) => [p.label, p.status]));
  assert.equal(readings["Hash functions"], "shaky");
  assert.equal(readings["Linear probing"], "known");
  assert.equal(readings["Load factor"], "new");
  const strip = planSummary(slots, [{ id: "f1", kind: "pdf", name: "hashing.pdf" }]);
  assert.match(strip, /knows Linear probing; shaky on Hash functions/);
  assert.match(strip, /focus: Hash functions/);
  // The card round-trips through the browser with what was missed.
  assert.deepEqual(cleanCard(JSON.parse(JSON.stringify(slots.card)))?.missed, ["Hash functions"]);
});

test("missed check (\"Not sure\") is like a wrong answer", () => {
  let slots = afterTicks(["Load factor"]);
  const a = answerCard(slots, { text: NOT_SURE, choice: [NOT_SURE] });
  slots = a.slots;
  assert.equal(a.say, "No problem, I'll teach it properly and give it extra time.");
  assert.deepEqual(slots.focus, ["Load factor"]);
  assert.equal(slots.known!.parts.find((p) => p.label === "Load factor")?.status, "shaky");
});

test("all ticked parts missed: all stressed while other parts are left; never every part", () => {
  let slots = afterTicks(["Hash functions", "Linear probing", "Load factor"]);
  for (const wrong of ["A new key", "A new table", "How long keys are"]) slots = answerCard(slots, { text: wrong, choice: [wrong] }).slots;
  assert.deepEqual(slots.focus, ["Hash functions", "Linear probing", "Load factor"]);
  // Two parts, both ticked and both missed: stressing both would stress nothing, so the last is not added.
  assert.deepEqual(focusAfterMiss(["Hash functions"], "Linear probing", ["Hash functions", "Linear probing"]), null);
  assert.deepEqual(focusAfterMiss([], "Hash functions", ["Hash functions", "Linear probing"]), ["Hash functions"]);
  // Deduped and capped.
  assert.equal(focusAfterMiss(["hash functions"], "Hash functions", ["Hash functions", "X", "Y"]), null);
  assert.equal(focusAfterMiss(Array.from({ length: CHECK_FOCUS_MAX }, (_, i) => `F${i}`), "Hash functions", ["Hash functions", "X"]), null);
});

test("'it's all new' asks no checks and stresses nothing", () => {
  const slots = afterTicks([ALL_NEW]);
  assert.equal(slots.known?.allNew, true);
  assert.equal(slots.card!.pending.filter((i) => i.kind === "check").length, 0);
  assert.equal(slots.focus, undefined);
});

test("strict never changes: a missed part is not stressed, and leaves the focus if strict is chosen later", () => {
  let slots = afterTicks(["Hash functions"], { attachmentId: "f1", fidelity: "strict", scope: { kind: "whole" } });
  slots = answerCard(slots, { text: "A new key", choice: ["A new key"] }).slots;
  assert.equal(slots.focus, undefined);
  assert.equal(slots.known!.parts.find((p) => p.label === "Hash functions")?.status, "shaky");
  // Missed while the fidelity was open, then strict: the focus goes, a focus the student named stays.
  let later = afterTicks(["Hash functions"]);
  later = answerCard(later, { text: "A new key", choice: ["A new key"] }).slots;
  later = { ...later, focus: ["the table", ...(later.focus ?? [])], source: { attachmentId: "f1", fidelity: "strict" } };
  assert.deepEqual(withoutStrictCheckFocus(later).focus, ["the table"]);
  assert.deepEqual(withoutStrictCheckFocus({ ...later, source: reference }).focus, ["the table", "Hash functions"]);
  assert.deepEqual(withFocusChoice([], later), []);
  assert.deepEqual(withFocusInBrief({ scope: "the whole topic" }, later), { scope: "the whole topic" });
});

test("the reference PDF's emphasis picks up a missed part (whole file); a question scope does not", () => {
  let slots = afterTicks(["Load factor"], reference);
  slots = answerCard(slots, { text: "How fast hashing is", choice: ["How fast hashing is"] }).slots;
  assert.deepEqual(emphasisFromChatPlan(slots), ["Load factor"]);
  assert.deepEqual(emphasisFromChatPlan({ ...slots, source: { attachmentId: "f1", fidelity: "reference", scope: { kind: "question", text: "what is probing?" } } }), []);
});

test("a typed lesson keeps the missed part: toBrief stresses it, the card's brief keeps it, the teaching choices give it time", () => {
  let slots = afterTicks(["Linear probing"]);
  slots = answerCard(slots, { text: "A new table", choice: ["A new table"] }).slots;
  assert.match(toBrief(slots).scope ?? "", /stressing Linear probing/);
  // The intent's brief replaced toBrief's scope: the focus is put back.
  assert.equal(withFocusInBrief({ goal: "understand", scope: "the whole topic" }, slots).scope, "the whole topic, stressing Linear probing");
  assert.equal(withFocusInBrief({ scope: "the whole topic, stressing Linear probing" }, slots).scope, "the whole topic, stressing Linear probing");
  assert.deepEqual(withFocusInBrief({ goal: "question", scope: "how probing works" }, slots), { goal: "question", scope: "how probing works" });
  // The card's teaching answers (no focus question) get one; a focus answer gets the part added.
  const none = withFocusChoice([{ kind: "depth", question: "How deep?", answer: "Balanced", values: ["balanced"] }], slots);
  assert.deepEqual(none.find((c) => c.kind === "focus")?.values, ["Linear probing"]);
  const had = withFocusChoice([{ kind: "focus", question: "Which parts should get more time?", answer: "Hash functions", values: ["Hash functions"] }], slots);
  assert.deepEqual(had[0].values, ["Hash functions", "Linear probing"]);
  // toTeachingChoices already has it: nothing doubled.
  assert.deepEqual(withFocusChoice(toTeachingChoices(slots), slots).filter((c) => c.kind === "focus").map((c) => c.values), [["Linear probing"]]);
});

test("what they know was already said in the chat: no second parts question, but checks on the claimed parts", () => {
  const card = lessonCard({ topic: "Hashing", parts: PARTS });
  assert.ok(card.pending.some((i) => i.kind === "parts"));
  // The e2e shape: the file's own chips answered first ("Hash functions", "Linear probing" known).
  const known = { allNew: false, parts: [{ label: "Hash functions", status: "known" as const }, { label: "Linear Probing", status: "known" as const }, { label: "Load factor", status: "new" as const }] };
  const next = withKnownFromChat(card, known);
  assert.ok(!next.pending.some((i) => i.kind === "parts"), "the parts question is not asked again");
  const checks = next.pending.filter((i) => i.kind === "check");
  assert.deepEqual(checks.map((c) => c.part), ["Hash functions", "Linear probing"]);
  assert.equal(checks[0].options.at(-1)?.label, NOT_SURE);
  // "All new": no checks, no second question; no known slot: the card is unchanged.
  const allNew = withKnownFromChat(card, { allNew: true, parts: [] });
  assert.ok(!allNew.pending.some((i) => i.kind === "parts" || i.kind === "check"));
  assert.equal(withKnownFromChat(card, undefined), card);
});

test("the chips' checks travel with the plan only when well formed", () => {
  const good = { label: "Linear probing", check: { question: "In linear probing, where does a colliding key try next?", options: ["The next cell", "The first cell", "A new table"], answer: 0 } };
  assert.deepEqual(cleanPartChecks([good, { label: "", check: good.check }, { label: "X", check: { ...good.check, answer: 7 } }, { label: "Y" }, "junk"]), [good]);
  assert.deepEqual(cleanPartChecks(undefined), []);
});
