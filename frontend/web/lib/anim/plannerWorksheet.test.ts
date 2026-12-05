import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanSlots,
  defaultsFor,
  emptySlots,
  fallbackQuestion,
  missingMustHaves,
  planSummary,
  toBrief,
  toExamPlan,
  toLearnerParts,
  toSourceScope,
  toTeachingChoices,
} from "../planner/worksheet";
import { attachmentFromParse, fullParseOf, sectionsOf } from "../planner/attachments";
import { teachingSettings } from "../teachingQuestions";
import { profileFromIntake } from "../intake";
import type { Attachment, PlannerSlots } from "../planner/types";

/*
 * CHAT PLANNER WORKSHEET (docs/chat-planner.md, owner 2026-11-29): the plan is kept by code. Slots are validated and
 * merged, the owner's must-haves are listed per mode, "Start now" fills defaults, and the finished plan becomes the
 * shapes the existing builders read.
 */

const pdf: Attachment = { id: "a1", kind: "pdf", name: "notes.pdf", title: "Some chapter", sections: ["Part one", "Part two"], excerpt: "Part one says things. Part two says more." };
const photo: Attachment = { id: "p1", kind: "photos", name: "photo.jpg", excerpt: "1. A question [2 marks]" };

const fullLesson = (over: Partial<PlannerSlots> = {}): PlannerSlots => ({
  mode: "lesson",
  topic: "Topic X",
  level: "Cambridge IGCSE",
  goal: "exam",
  known: { allNew: true, parts: [] },
  teacher: "aria",
  practice: "some",
  ...over,
});

test("cleanSlots keeps only valid enum values, clamps numbers and merges onto the previous plan", () => {
  const prev: PlannerSlots = { mode: "lesson", topic: "Old", goal: "exam", teacher: "kai" };
  const out = cleanSlots({ goal: "party", teacher: "Zara", practice: "LOTS", depth: "very", count: 99, minutes: 2, styles: ["mcq", "essay"], topic: "  New   topic ", level: "null" }, prev);
  assert.equal(out.goal, "exam", "an invalid goal leaves the old one");
  assert.equal(out.teacher, "zara", "case is forgiven");
  assert.equal(out.practice, "lots");
  assert.equal(out.depth, undefined);
  assert.equal(out.count, 15);
  assert.equal(out.minutes, 5);
  assert.deepEqual(out.styles, ["mcq"]);
  assert.equal(out.topic, "New topic");
  assert.equal(out.level, undefined, "a 'null' string is not a level");
  assert.equal(out.mode, "lesson");
});

test("cleanSlots: null clears, notes add up to 8, medium means balanced, request is never overwritten", () => {
  const prev: PlannerSlots = { mode: "practice", request: "first words", notes: ["a"], focus: ["x"] };
  const out = cleanSlots({ focus: null, notes: ["b", "a", "c"], difficulty: "medium", request: "later words", minutes: null }, prev);
  assert.equal(out.focus, undefined);
  assert.deepEqual(out.notes, ["a", "b", "c"]);
  assert.equal(out.difficulty, "balanced");
  assert.equal(out.request, "first words");
  assert.equal(out.minutes, null);
  const many = cleanSlots({ notes: Array.from({ length: 12 }, (_, i) => `n${i}`) }, prev);
  assert.equal(many.notes?.length, 8);
});

test("cleanSlots validates known parts and sources against the attachments", () => {
  const out = cleanSlots({ known: { parts: [{ label: "A", status: "known" }, { label: "B", status: "weird" }, { label: "a", status: "new" }] }, source: { attachmentId: "nope", fidelity: "strict" } }, emptySlots(), [pdf]);
  assert.deepEqual(out.known, { allNew: false, parts: [{ label: "A", status: "known" }] });
  assert.equal(out.source, undefined, "an unknown attachment is no source");
  const s1 = cleanSlots({ source: { attachmentId: "a1", fidelity: "strict" } }, emptySlots(), [pdf]);
  const s2 = cleanSlots({ source: { scope: { kind: "question", text: "Why X?" } } }, s1, [pdf]);
  assert.deepEqual(s2.source, { attachmentId: "a1", fidelity: "strict", scope: { kind: "question", text: "Why X?" } }, "a partial source merges onto the same file");
  const pages = cleanSlots({ source: { attachmentId: "a1", scope: { kind: "pages", pages: [3, "2", 3, -1] } } }, emptySlots(), [pdf]);
  assert.deepEqual(pages.source?.scope, { kind: "pages", pages: [2, 3] });
  const allNew = cleanSlots({ known: { allNew: true, parts: [] } }, emptySlots());
  assert.deepEqual(allNew.known, { allNew: true, parts: [] });
});

test("lesson must-haves: level or exam, goal, known, teacher and practice", () => {
  assert.deepEqual(missingMustHaves({ mode: "lesson" }, []), ["topic", "level", "goal", "known", "teacher", "practice"]);
  assert.deepEqual(missingMustHaves(fullLesson(), []), []);
  assert.deepEqual(missingMustHaves(fullLesson({ level: undefined, exam: "Cambridge 0620" }), []), [], "an exam stands for the level");
  assert.deepEqual(missingMustHaves(fullLesson({ known: { allNew: false, parts: [] } }), []), ["known"]);
});

test("lesson with a teaching file: source, fidelity and scope are must-haves; a student's answers file is not", () => {
  assert.deepEqual(missingMustHaves(fullLesson(), [pdf]), ["source", "fidelity", "scope"]);
  assert.deepEqual(missingMustHaves(fullLesson({ source: { attachmentId: "a1", fidelity: "reference" } }), [pdf]), ["scope"]);
  assert.deepEqual(missingMustHaves(fullLesson({ source: { attachmentId: "a1", fidelity: "strict", scope: { kind: "whole" } } }), [pdf]), []);
  assert.deepEqual(missingMustHaves(fullLesson(), [{ ...pdf, purpose: "answers" }]), []);
});

test("practice must-haves: count and difficulty, no known or teacher; an attachment must be placed", () => {
  const base: PlannerSlots = { mode: "practice", topic: "T", level: "IGCSE", goal: "revise" };
  assert.deepEqual(missingMustHaves(base, []), ["count", "difficulty"]);
  const set = { ...base, count: 8, difficulty: "balanced" as const };
  assert.deepEqual(missingMustHaves(set, []), []);
  assert.deepEqual(missingMustHaves(set, [photo]), ["source"], "a photo must be either examples or material");
  assert.deepEqual(missingMustHaves({ ...set, exampleAttachmentId: "p1" }, [photo]), []);
  assert.deepEqual(missingMustHaves({ ...set, source: { attachmentId: "p1" } }, [photo]), ["scope"]);
});

test("Start now fills every open must-have with the owner's defaults", () => {
  const lesson = defaultsFor({ mode: "lesson", topic: "T" }, { rememberedTeacher: "kai", learner: { level: "Grade 9", subjectLevel: null } });
  assert.equal(lesson.teacher, "kai");
  assert.equal(lesson.practice, "some");
  assert.deepEqual(lesson.known, { allNew: true, parts: [] });
  assert.equal(lesson.level, "Grade 9");
  assert.equal(lesson.goal, "understand");
  assert.deepEqual(missingMustHaves(lesson, []), []);

  const noMemory = defaultsFor({ mode: "lesson", topic: "T" }, { rememberedTeacher: "nobody" });
  assert.equal(noMemory.teacher, "aria");

  const withFile = defaultsFor({ mode: "lesson" }, { attachments: [pdf] });
  assert.equal(withFile.topic, "Some chapter", "the file's title names the topic");
  assert.deepEqual(withFile.source, { attachmentId: "a1", fidelity: "reference", scope: { kind: "whole" } });
  assert.deepEqual(missingMustHaves(withFile, [pdf]), []);

  const practice = defaultsFor({ mode: "practice", topic: "T", level: "IGCSE" }, { attachments: [{ ...photo, purpose: "example-questions" }] });
  assert.equal(practice.count, 6);
  assert.equal(practice.difficulty, "balanced");
  assert.deepEqual(practice.styles, ["mcq", "short", "worked"]);
  assert.equal(practice.minutes, null);
  assert.equal(practice.goal, "revise");
  assert.equal(practice.exampleAttachmentId, "p1");
  assert.equal(practice.teacher, undefined, "a practice test has no teacher");
  assert.deepEqual(missingMustHaves(practice, [photo]), []);
});

test("planSummary reads like a plan strip", () => {
  const s = planSummary(fullLesson({ teacher: "zara", practice: "lots", source: { attachmentId: "a1", fidelity: "strict", scope: { kind: "whole" } } }), [pdf]);
  assert.match(s, /^Topic X · Cambridge IGCSE · for an exam · all new · with Zara · lots of quick checks · strictly from notes\.pdf \(the whole of it\)$/);
  const p = planSummary({ mode: "practice", topic: "T", count: 8, difficulty: "hard", minutes: 20, exampleAttachmentId: "p1" }, [photo]);
  assert.equal(p, "T · 8 questions · mostly hard · 20 minutes · in the style of photo.jpg");
});

test("fallback questions are written by code for every must-have", () => {
  const names = ["topic", "level", "goal", "known", "teacher", "practice", "source", "fidelity", "scope", "count", "difficulty"] as const;
  for (const n of names) {
    const q = fallbackQuestion(n, { mode: n === "count" || n === "difficulty" ? "practice" : "lesson" }, { attachments: [pdf] });
    assert.ok(q.reply.length > 5, n);
  }
  const t = fallbackQuestion("teacher", { mode: "lesson" }, { attachments: [], teachers: ["aria", "kai"], rememberedTeacher: "kai" });
  assert.equal(t.ui?.kind, "options");
  if (t.ui?.kind === "options") assert.deepEqual(t.ui.options.map((o) => o.value), ["kai", "aria"], "only offered teachers, the remembered first");
  const k = fallbackQuestion("known", { mode: "lesson" }, { attachments: [], parts: [{ label: "One" }, { label: "Two", about: "the second" }] });
  if (k.ui?.kind === "options") {
    assert.equal(k.ui.multi, true);
    assert.equal(k.ui.options.length, 3);
  } else assert.fail("known asks with chips");
});

test("handoff: teaching choices are read by teachingSettings", () => {
  const choices = toTeachingChoices(fullLesson({ practice: "lots", depth: "deep", focus: ["Part one"], style: "visual", code: "python" }));
  const s = teachingSettings(choices);
  assert.equal(s.practice, "lots");
  assert.equal(s.depth, "deep");
  assert.deepEqual(s.focus, ["Part one"]);
  assert.equal(s.examples, "visual");
  assert.deepEqual(s.code, { include: true, language: "python" });
  assert.deepEqual(teachingSettings(toTeachingChoices(fullLesson({ code: "none" }))).code, { include: false });
});

test("handoff: brief, learner parts and source scope", () => {
  assert.deepEqual(toBrief(fullLesson({ exam: "Cambridge 0610" })), { goal: "exam", curriculum: "Cambridge 0610", level: "Cambridge IGCSE", scope: "the whole topic" });
  assert.deepEqual(toBrief(fullLesson({ goal: "curious", source: { attachmentId: "a1", scope: { kind: "question", text: "Why X?" } } })).goal, "question");
  const parts = toLearnerParts(fullLesson({ known: { allNew: false, parts: [{ label: "A", status: "known" }, { label: "B", status: "shaky" }, { label: "C", status: "new" }] } }));
  const profile = profileFromIntake("Topic X", parts);
  assert.deepEqual(profile.masteredConcepts, ["A"]);
  assert.deepEqual(profile.weakConcepts, ["B"]);
  assert.deepEqual(toLearnerParts(fullLesson({ known: { allNew: true, parts: [{ label: "A", status: "known" }] } })), [{ label: "A", status: "new" }]);
  assert.deepEqual(toSourceScope(fullLesson({ source: { attachmentId: "a1", fidelity: "strict", scope: { kind: "whole" } } })), { breadth: { kind: "whole" }, fidelity: "strict", documentLabels: [] });
  assert.deepEqual(toSourceScope(fullLesson({ source: { attachmentId: "a1", fidelity: "reference", scope: { kind: "question", text: "Why X?" } } })).breadth, { kind: "section", focus: "Why X?" });
});

test("handoff: the practice exam plan, with the example as its source", () => {
  const slots: PlannerSlots = { mode: "practice", topic: "T", level: "IGCSE", exam: "Cambridge 0620", goal: "exam", count: 8, difficulty: "hard", exampleAttachmentId: "p1", focus: ["Sub"] };
  const plan = toExamPlan(slots, [photo]);
  assert.equal(plan.count, 8);
  assert.equal(plan.mix.easy + plan.mix.medium + plan.mix.hard, 8);
  assert.ok(plan.mix.hard >= plan.mix.easy);
  assert.equal(plan.board, "Cambridge 0620");
  assert.deepEqual(plan.subtopics, ["Sub"]);
  assert.deepEqual(plan.styles, ["mcq", "short", "worked"]);
  assert.equal(plan.minutes, null);
  assert.equal(plan.source?.kind, "lecture");
  assert.match(plan.source!.text, /^Write questions in the style of these examples:\n1\. A question/);
  // Material to test on, with the examples riding along for the style.
  const both = toExamPlan({ ...slots, source: { attachmentId: "a1", scope: { kind: "whole" } } }, [pdf, photo], { a1: "The full text of the chapter." });
  assert.equal(both.source?.text, "The full text of the chapter.");
  assert.deepEqual(both.source?.examples, ["1. A question [2 marks]"]);
});

test("an upload's parse becomes an attachment: title, headings once, excerpt capped", () => {
  const parse = fullParseOf({
    sourceDocument: { lesson: { title: "Doc" }, contentBlocks: [{ heading: "B", sourceOrder: 2, text: "b" }, { heading: "A", sourceOrder: 1, text: "a" }, { heading: "A", sourceOrder: 3 }, { heading: "(untitled section)", sourceOrder: 4 }, { heading: "Page 1", sourceOrder: 5 }, { heading: "page 2 of 3", sourceOrder: 6 }, { heading: "Page 3: Probing", sourceOrder: 7 }] },
    documentId: "doc-1",
    fullDocumentText: "x".repeat(5000),
    pageCount: 3,
  });
  assert.equal(parse.title, "Doc");
  assert.deepEqual(sectionsOf(parse.sourceDocument), ["A", "B", "Page 3: Probing"]);
  const a = attachmentFromParse(parse, { id: "z1", kind: "pdf", name: "doc.pdf", purpose: "teach-from" });
  assert.equal(a.documentId, "doc-1");
  assert.equal(a.pageCount, 3);
  assert.equal(a.excerpt?.length, 4000);
  assert.equal(a.purpose, "teach-from");
});

/* ── QA round 2 (2026-11-29) ─────────────────────────────────────────────────────────────────────────────── */
import { knownFromChips as kfc, withoutPlacedParts as wpp, reconcileLevel as rl, plannerTrait as pt } from "../planner/worksheet";

test("tapped 'what you know' chips are saved exactly: tapped known, the rest new, nothing invented", () => {
  const k = kfc(undefined, ["Recursive calls", "Call stack"], ["Recursive calls", "Base cases", "Call stack", "None of these, it's all new to me"]);
  assert.deepEqual(k.parts, [{ label: "Recursive calls", status: "known" }, { label: "Base cases", status: "new" }, { label: "Call stack", status: "known" }]);
  assert.equal(k.allNew, false);
});

test("parts placed from their own words survive the chips; 'all new' marks everything new", () => {
  const prev = { allNew: false, parts: [{ label: "Base cases", status: "shaky" as const }] };
  const k = kfc(prev, ["Call stack"], ["Recursive calls", "Call stack"]);
  assert.deepEqual(k.parts.find((p) => p.label === "Base cases"), { label: "Base cases", status: "shaky" });
  const none = kfc(undefined, ["None of these, it's all new to me"], ["A part", "B part", "None of these, it's all new to me"]);
  assert.equal(none.allNew, true);
  assert.deepEqual(none.parts.map((p) => p.status), ["new", "new"]);
});

test("chips never offer a part their words already placed", () => {
  const opts = wpp([{ label: "Base cases" }, { label: "Call stack" }, { label: "None of these, it's all new to me", value: "none" }], { allNew: false, parts: [{ label: "base cases", status: "shaky" }] });
  assert.deepEqual(opts.map((o) => o.label), ["Call stack", "None of these, it's all new to me"]);
});

test("a profile level the student never said is not kept beside the exam they named", () => {
  assert.equal(rl({ mode: "lesson", exam: "IGCSE", level: "Undergraduate" }, "Undergraduate", "photosynthesis for my igcse exam").level, "IGCSE");
  assert.equal(rl({ mode: "lesson", exam: "IGCSE", level: "Undergraduate" }, "Undergraduate", "I'm an undergraduate doing IGCSE tutoring").level, "Undergraduate");
  assert.equal(rl({ mode: "lesson", level: "Undergraduate" }, "Undergraduate", "x").level, "Undergraduate");
});

test("no teacher is called 'strict' in the planner", () => {
  assert.doesNotMatch(pt({ trait: "Strict and focused" }), /strict/i);
  assert.equal(pt({ trait: "Calm and patient" }), "Calm and patient");
});

test("a changed topic forgets what they knew of the old one (QA 2026-11-29)", () => {
  const prev = { mode: "lesson" as const, topic: "The heart", known: { allNew: false, parts: [{ label: "Heart anatomy", status: "known" as const }] }, focus: ["Valves"] };
  const changed = cleanSlots({ topic: "How the heart's electrical signals work" }, prev);
  assert.equal(changed.known, undefined);
  assert.equal(changed.focus, undefined);
  assert.ok(missingMustHaves(changed, []).includes("known"));
  const same = cleanSlots({ topic: "the heart", goal: "exam" }, prev);
  assert.deepEqual(same.known, prev.known);
  const withKnown = cleanSlots({ topic: "Heart signals", known: { allNew: true, parts: [] } }, prev);
  assert.equal(withKnown.known?.allNew, true);
});
