// The chat planner's pure client helpers (components/planner/strip.ts) and the lab's scripted agent
// (components/planner/mockAgent.ts): strip chips, turn requests, history trimming, transcript, reveal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { attachmentKindOf, buildTurnRequest, changePrompt, greetingFor, HISTORY_LIMIT, knownLabel, plannerTranscript, revealedText, stripChips, trimHistory } from "../../components/planner/strip";
import { mockTurn } from "../../components/planner/mockAgent";
import type { Attachment, PlannerSlots, PlannerTurnRequest } from "../../components/planner/types";

test("strip: one chip per set slot, in order, with the 'Change' wording", () => {
  const slots: PlannerSlots = { mode: "lesson", topic: "Photosynthesis", level: "Cambridge IGCSE", goal: "exam", teacher: "zara", practice: "some", known: { allNew: false, parts: [{ label: "A", status: "known" }, { label: "B", status: "new" }] } };
  const chips = stripChips(slots);
  assert.deepEqual(chips.map((c) => c.key), ["topic", "level", "goal", "known", "practice", "teacher"]);
  assert.equal(chips.find((c) => c.key === "goal")!.value, "Exam prep");
  assert.equal(chips.find((c) => c.key === "known")!.value, "Knows 1 of 2");
  assert.equal(chips.find((c) => c.key === "teacher")!.value, "Zara");
  assert.equal(changePrompt(chips.find((c) => c.key === "known")!), "Change what you know: ");
  assert.equal(stripChips({ mode: "lesson" }).length, 0);
});

test("strip: source chip names the file, fidelity and scope; practice slots only in practice", () => {
  const att: Attachment = { id: "a1", kind: "pdf", name: "notes.pdf" };
  const s = stripChips({ mode: "lesson", source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "whole" } }, count: 8 }, [att]);
  assert.equal(s.find((c) => c.key === "source")!.value, "notes.pdf · reference · whole");
  assert.equal(s.find((c) => c.key === "count"), undefined);
  const p = stripChips({ mode: "practice", count: 8, difficulty: "hard", styles: ["mcq", "worked"], minutes: null, exampleAttachmentId: "a1", practice: "lots" }, [att]);
  assert.deepEqual(p.map((c) => c.key), ["example", "count", "difficulty", "styles", "minutes"]);
  assert.equal(p.find((c) => c.key === "minutes")!.value, "Untimed");
  assert.equal(p.find((c) => c.key === "styles")!.value, "Multiple choice, Worked");
});

test("knownLabel covers all-new, all-known and shaky", () => {
  assert.equal(knownLabel({ allNew: true, parts: [] }), "All new");
  assert.equal(knownLabel({ allNew: false, parts: [{ label: "a", status: "known" }] }), "Knows it all");
  assert.equal(knownLabel({ allNew: false, parts: [{ label: "a", status: "shaky" }, { label: "b", status: "new" }] }), "Shaky on 1");
});

test("history: trimmed to the last 24 non-empty turns", () => {
  const h = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "aria" : "student") as "aria" | "student", text: i === 39 ? "  " : `t${i}` }));
  const t = trimHistory(h);
  assert.equal(t.length, HISTORY_LIMIT);
  assert.equal(t[t.length - 1].text, "t38");
  assert.equal(t[0].text, "t15");
});

test("buildTurnRequest: contract shape, optional fields only when set", () => {
  const req = buildTurnRequest({ slots: { mode: "lesson" }, attachments: [], history: [{ role: "aria", text: "Hi " }], message: { text: " photosynthesis ", choice: [] } });
  assert.deepEqual(req, { slots: { mode: "lesson" }, attachments: [], history: [{ role: "aria", text: "Hi" }], message: { text: "photosynthesis" } });
  const r2 = buildTurnRequest({ slots: { mode: "practice" }, attachments: [], history: [], message: { text: "", startNow: true, attachmentId: "a1", choice: ["x"] }, learner: { level: "IGCSE" } });
  assert.deepEqual(r2.message, { text: "", choice: ["x"], attachmentId: "a1", startNow: true });
  assert.deepEqual(r2.learner, { level: "IGCSE" });
  assert.equal(r2.rememberedTeacher, undefined);
  assert.equal(buildTurnRequest({ slots: { mode: "lesson" }, attachments: [], history: [], message: { text: "x" }, rememberedTeacher: "kai" }).rememberedTeacher, "kai");
});

test("transcript, greeting, attachment kind, reveal", () => {
  assert.equal(plannerTranscript([{ role: "aria", text: "Hi" }, { role: "student", text: "Cells" }], "Kai"), "Kai: Hi\nStudent: Cells");
  assert.equal(greetingFor("practice"), "What would you like to practise?");
  assert.equal(greetingFor("lesson"), "What would you like to learn?");
  assert.equal(attachmentKindOf("Notes.PDF"), "pdf");
  assert.equal(attachmentKindOf("deck.pptx"), "pptx");
  assert.equal(attachmentKindOf("IMG_1.heic"), "photos");
  assert.equal(attachmentKindOf("x", "image/png"), "photos");
  const text = "one two three four";
  assert.equal(revealedText(text, 0), "");
  assert.equal(revealedText(text, 60), "one ");
  assert.equal(revealedText(text, 99_999), text);
});

function walk(first: PlannerTurnRequest, answer: (req: PlannerTurnRequest, ui: ReturnType<typeof mockTurn>["ui"]) => PlannerTurnRequest["message"] | null, max = 12) {
  let req = first;
  for (let i = 0; i < max; i++) {
    const res = mockTurn(req);
    if (res.ui?.kind === "ready") return res;
    const msg = answer(req, res.ui);
    if (!msg) return res;
    req = { ...req, slots: res.slots, history: [...req.history, { role: "student", text: req.message.text }, { role: "aria", text: res.reply }], message: msg };
  }
  throw new Error("never ready");
}

test("mock agent: typed lesson reaches ready with every must-have, inferring level and goal", () => {
  const res = walk({ slots: { mode: "lesson" }, attachments: [], history: [], message: { text: "Photosynthesis for my IGCSE exam" } }, (_r, ui) => {
    assert.equal(ui?.kind, "options");
    const o = ui!.kind === "options" ? ui!.options[0] : null;
    return { text: o!.label, choice: [o!.value ?? o!.label] };
  });
  assert.equal(res.ui?.kind, "ready");
  assert.equal(res.slots.topic, "Photosynthesis");
  assert.equal(res.slots.level, "Cambridge IGCSE");
  assert.equal(res.slots.goal, "exam");
  assert.ok(res.slots.known && res.slots.teacher && res.slots.practice);
  assert.deepEqual(res.missing, []);
});

test("mock agent: notes request offers an upload; start now fills defaults", () => {
  const r1 = mockTurn({ slots: { mode: "lesson" }, attachments: [], history: [], message: { text: "Can you teach me from my class notes?" } });
  assert.equal(r1.ui?.kind, "upload");
  const att: Attachment = { id: "a1", kind: "pdf", name: "notes.pdf", title: "Photosynthesis", sections: ["Limiting factors"], purpose: "teach-from" };
  const r2 = mockTurn({ slots: r1.slots, attachments: [att], history: [], message: { text: "", attachmentId: "a1" } });
  assert.equal(r2.slots.source?.attachmentId, "a1");
  assert.equal(r2.ui?.kind, "options");
  const r3 = mockTurn({ slots: r2.slots, attachments: [att], history: [], message: { text: "Start now", startNow: true } });
  assert.equal(r3.ui?.kind, "ready");
  assert.equal(r3.slots.source?.fidelity, "reference");
  assert.deepEqual(r3.slots.source?.scope, { kind: "whole" });
  assert.equal(r3.slots.teacher, "aria");
});

test("mock agent: 'Change level: A Level' replaces that slot", () => {
  const r = mockTurn({ slots: { mode: "lesson", topic: "Cells", level: "Cambridge IGCSE" }, attachments: [], history: [], message: { text: "Change level: A Level" } });
  assert.equal(r.slots.level, "Cambridge A Level");
});

test("a tapped chip's question and offered chips reach the server (QA 2026-11-29)", () => {
  const req = buildTurnRequest({ slots: { mode: "lesson" }, attachments: [], history: [], message: { text: "A, B", choice: ["A", "B"], about: "known", offered: ["A", "B", "C"] } });
  assert.equal(req.message.about, "known");
  assert.deepEqual(req.message.offered, ["A", "B", "C"]);
});
