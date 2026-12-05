import test from "node:test";
import assert from "node:assert/strict";
import { planSummary, summaryPhrases, type SummaryPhrases } from "../planner/worksheet";
import { acceptPhrase, acceptRephrased, polishedSummary, type RephraseFn } from "../planner/summaryWording";
import { runPlannerTurn, type Complete } from "../planner/agent";
import type { Attachment, PlannerSlots } from "../planner/types";

/*
 * THE READY CARD'S LINE IN CLEAR WORDS (lib/planner/summaryWording.ts): only the student's own phrases (topic, focus,
 * a question asked of a file) are reworded, by an injected rewriter (faked here: no paid call); code's words stay;
 * anything doubtful — a failure, a slow call, junk — keeps the student's words; the plan's slots never change.
 */

const pdf: Attachment = { id: "a1", kind: "pdf", name: "notes.pdf" };
const messy: PlannerSlots = {
  mode: "lesson",
  topic: "explain hashing plz",
  level: "Undergraduate",
  goal: "exam",
  known: { allNew: true, parts: [] },
  teacher: "zara",
  practice: "some",
  focus: ["table", "formula plz"],
  source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "question", text: "wat does fig 5.11 show" } },
};
const tidy: SummaryPhrases = { topic: "Hashing", focus: ["Hash tables", "The hash formula"], question: "What Figure 5.11 shows" };
const fake = (reply: unknown, costUsd = 0.0001): { fn: RephraseFn; calls: SummaryPhrases[] } => {
  const calls: SummaryPhrases[] = [];
  return { calls, fn: async (phrases) => { calls.push(phrases); return { phrases: reply, costUsd }; } };
};
/** The strip with the student-worded bits blanked: what code wrote. */
const codeParts = (s: string) => s.split(" · ").filter((b) => !b.startsWith("focus:")).slice(1).map((b) => b.replace(/\(just: .*\)$/, "(just: …)"));

test("summaryPhrases collects only the student's words", () => {
  assert.deepEqual(summaryPhrases(messy), { topic: "explain hashing plz", focus: ["table", "formula plz"], question: "wat does fig 5.11 show" });
  assert.deepEqual(summaryPhrases({ mode: "lesson", level: "Undergraduate", teacher: "kai" }), {});
  assert.deepEqual(summaryPhrases({ mode: "lesson", topic: "T", source: { attachmentId: "a1", scope: { kind: "whole" } } }), { topic: "T" });
});

test("planSummary puts reworded phrases in place and keeps code's words exactly", () => {
  const plain = planSummary(messy, [pdf]);
  const worded = planSummary(messy, [pdf], tidy);
  assert.equal(plain, "explain hashing plz · Undergraduate · for an exam · all new · with Zara · a few quick checks · focus: table, formula plz · with notes.pdf as a reference (just: wat does fig 5.11 show)");
  assert.equal(worded, "Hashing · Undergraduate · for an exam · all new · with Zara · a few quick checks · focus: Hash tables, The hash formula · with notes.pdf as a reference (just: What Figure 5.11 shows)");
  assert.deepEqual(codeParts(worded), codeParts(plain));
  // A focus list of another length is not used; no words at all is the plain line.
  assert.match(planSummary(messy, [pdf], { focus: ["one"] }), /focus: table, formula plz/);
  assert.equal(planSummary(messy, [pdf], {}), plain);
});

test("polishedSummary: rewritten in place, slots untouched, cost counted", async () => {
  const before = JSON.stringify(messy);
  const f = fake({ topic: "Hashing", focus: ["Hash tables", "The hash formula"], question: "What does Figure 5.11 show?" }, 0.00007);
  const out = await polishedSummary(messy, [pdf], f.fn, 500);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0], summaryPhrases(messy));
  assert.equal(out.rewritten, true);
  assert.equal(out.costUsd, 0.00007);
  assert.equal(out.summary, "Hashing · Undergraduate · for an exam · all new · with Zara · a few quick checks · focus: Hash tables, The hash formula · with notes.pdf as a reference (just: What does Figure 5.11 show?)");
  assert.equal(JSON.stringify(messy), before, "the plan's slots are not changed");
});

test("polishedSummary: a failure, a timeout or no rewriter keeps the original line", async () => {
  const plain = planSummary(messy, [pdf]);
  const failing: RephraseFn = async () => { throw new Error("boom"); };
  assert.deepEqual(await polishedSummary(messy, [pdf], failing, 500), { summary: plain, costUsd: 0, rewritten: false });

  let aborted = false;
  const slow: RephraseFn = (_p, signal) => new Promise((resolve) => {
    signal.addEventListener("abort", () => { aborted = true; });
    setTimeout(() => resolve({ phrases: tidy, costUsd: 0.001 }), 1_000);
  });
  const t0 = Date.now();
  const timed = await polishedSummary(messy, [pdf], slow, 40);
  assert.equal(timed.summary, plain);
  assert.ok(Date.now() - t0 < 900, "it does not wait for the slow call");
  assert.ok(aborted, "the slow call is aborted");

  assert.equal((await polishedSummary(messy, [pdf], undefined)).summary, plain);
});

test("polishedSummary: junk output keeps the original line", async () => {
  const plain = planSummary(messy, [pdf]);
  for (const junk of [null, "Hashing", [], {}, { topic: "" }, { topic: 42 }, { topic: "x".repeat(200) }, { topic: "Hashing · Zara" }, { question: "What Figure 5 shows" }, { focus: ["a"] }]) {
    const out = await polishedSummary(messy, [pdf], fake(junk).fn, 500);
    assert.equal(out.summary, plain, JSON.stringify(junk));
  }
});

test("acceptRephrased keeps each bad phrase's original and the good ones", () => {
  const original = summaryPhrases(messy);
  const got = acceptRephrased(original, { topic: "Hashing", focus: ["Hash tables", "y".repeat(80)], question: "What Figure 5.12 shows" });
  assert.deepEqual(got, { topic: "Hashing", focus: ["Hash tables", "formula plz"] });
  assert.equal(acceptPhrase("fig 5.11", "Figure 5.11"), "Figure 5.11");
  assert.equal(acceptPhrase("fig 5.11", "the figure"), null, "a figure number is never dropped");
  assert.equal(acceptPhrase("hashing", "Hashing (chapter 3)"), null, "no new numbers");
  assert.equal(acceptPhrase("hashing", "\"Hashing.\""), "Hashing");
  assert.equal(acceptPhrase("hashing", "Hashing\nand more"), null);
});

test("no student phrases: no call", async () => {
  const f = fake(tidy);
  const slots: PlannerSlots = { mode: "lesson", level: "Undergraduate", teacher: "kai", practice: "none" };
  const out = await polishedSummary(slots, [], f.fn, 500);
  assert.equal(f.calls.length, 0);
  assert.equal(out.summary, planSummary(slots, []));
});

const noModel: Complete = async () => { throw new Error("no model call expected"); };

test("runPlannerTurn: the ready card's line is reworded, the slots keep the student's words", async () => {
  const slots: PlannerSlots = { mode: "lesson", topic: "explain hashing plz", focus: ["table", "formula plz"], level: "Undergraduate", goal: "exam" };
  const f = fake({ topic: "Hashing", focus: ["Hash tables", "The hash formula"] }, 0.0001);
  const r = await runPlannerTurn({ slots, attachments: [], history: [], message: { text: "", startNow: true } }, { complete: noModel, rephrase: f.fn }, { rememberedTeacher: null });
  assert.equal(r.ui?.kind, "ready");
  assert.equal(f.calls.length, 1);
  const summary = r.ui?.kind === "ready" ? r.ui.summary : "";
  assert.match(summary, /^Hashing · Undergraduate · for an exam/);
  assert.match(summary, /focus: Hash tables, The hash formula/);
  assert.equal(r.slots.topic, "explain hashing plz");
  assert.deepEqual(r.slots.focus, ["table", "formula plz"]);
  assert.ok(r.costUsd >= 0.0001);
  // Without a rewriter, or with no time left in the turn, the line is the plain one.
  const plain = await runPlannerTurn({ slots, attachments: [], history: [], message: { text: "", startNow: true } }, { complete: noModel }, { rememberedTeacher: null });
  assert.match(plain.ui?.kind === "ready" ? plain.ui.summary : "", /^explain hashing plz · /);
  const late = fake(tidy);
  const r2 = await runPlannerTurn({ slots, attachments: [], history: [], message: { text: "", startNow: true } }, { complete: noModel, rephrase: late.fn, now: () => 10_000 }, { rememberedTeacher: null, deadline: 11_000 });
  assert.equal(late.calls.length, 0);
  assert.match(r2.ui?.kind === "ready" ? r2.ui.summary : "", /^explain hashing plz · /);
});
