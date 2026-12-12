import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanQuestions, cleanSettings, finalResults, leaderboard, scoreOf, statusAfterAi, studentCanSee } from "../teach/exerciseRules";
import type { ExamResult } from "../practice/types";

/* Teacher mode phase 2 (owner 2026-12-09): the exercise's settings, questions made safe, final marks, the leaderboard. */

test("settings: bounded, unknown values fall back", () => {
  assert.deepEqual(cleanSettings({ source: "exact", count: 99, difficulty: "hard", styles: ["mcq", "essay", "mcq"], marking: "ai-review" }), { source: "exact", count: 15, difficulty: "hard", styles: ["mcq"], marking: "ai-review" });
  assert.deepEqual(cleanSettings(null), { source: "lesson", count: 8, difficulty: "balanced", styles: ["mcq", "short"], marking: "ai" });
});

test("questions from a model: MCQ needs four options and its key; written needs a scheme; numbered q1…", () => {
  const qs = cleanQuestions({ questions: [
    { style: "mcq", stem: "Which is a collision?", options: { A: "a", B: "b", C: "c", D: "d" }, scheme: { answer: "c" } },
    { style: "mcq", stem: "No key", options: { A: "a", B: "b", C: "c", D: "d" } },
    { style: "short", stem: "Explain probing.", parts: [{ label: "a", marks: 2, text: "Define it" }, { label: "b", marks: 3, text: "Example" }], scheme: { points: [{ label: "a", text: "checks next slot", marks: 2 }] } },
    { style: "short", stem: "No scheme at all", parts: [{ label: "", marks: 2, text: "" }] },
    { style: "worked", stem: "Insert 89, 18, 49 into a table of 10.", scheme: { working: ["89→9", "18→8", "49→9 taken→0"] } },
    { stem: "x" },
  ] }, "Hashing");
  assert.deepEqual(qs.map((q) => [q.id, q.style, q.marks, q.answerOn]), [["q1", "mcq", 1, "screen"], ["q2", "short", 5, "screen"], ["q3", "worked", 4, "paper"]]);
  assert.equal(qs[0].scheme.answer, "C");
  assert.equal(qs[2].scheme.points[0].marks, 4, "a worked question with only working gets one point worth its marks");
  assert.ok(qs.every((q) => q.subtopic === "Hashing" && q.scheme.id === q.id));
});

const ai: ExamResult = { examId: "x", total: 3, max: 6, percent: 50, grade: "C", costUsd: 0, mistakes: [], results: [
  { id: "q1", awarded: 1, max: 1, correct: true, studentAnswer: "C", feedback: "Right.", correctWorking: [] },
  { id: "q2", awarded: 2, max: 5, correct: false, studentAnswer: "it moves", feedback: "Say where it moves.", correctWorking: ["next slot"] },
] };

test("final marks: the teacher's mark (clamped) over Aria's, their comment shown", () => {
  const r = finalResults({ ai, teacher: { q2: { awarded: 9, comment: "Good example!" } } }, [{ id: "q1", marks: 1 }, { id: "q2", marks: 5 }, { id: "q3", marks: 4 }]);
  assert.deepEqual(r.map((x) => [x.id, x.awarded, x.max, x.feedback]), [["q1", 1, 1, "Right."], ["q2", 5, 5, "Good example!"], ["q3", 0, 4, ""]]);
  assert.deepEqual(scoreOf(r), { total: 6, max: 10, percent: 60 });
});

test("who sees what: Aria alone releases at once; review and teacher marking wait", () => {
  assert.equal(statusAfterAi("ai"), "released");
  assert.equal(statusAfterAi("ai-review"), "to-review");
  assert.equal(statusAfterAi("teacher"), "to-mark");
  assert.ok(studentCanSee({ status: "released" }) && !studentCanSee({ status: "to-review" }));
});

test("leaderboard: score first, then watched; no marks after; ties share a rank", () => {
  const rows = leaderboard(
    [{ studentId: "a", name: "Ali", percent: 100 }, { studentId: "b", name: "Bina", percent: 40 }, { studentId: "c", name: "Chen", percent: 90 }, { studentId: "d", name: "Dua", percent: 90 }],
    [{ studentId: "b", name: "Bina", status: "released", percent: 80 }, { studentId: "a", name: "Ali", status: "to-mark", percent: null }],
  );
  assert.deepEqual(rows.map((r) => [r.name, r.rank]), [["Bina", 1], ["Ali", 2], ["Chen", 3], ["Dua", 3]]);
});

test("a sheet the teacher marks alone still shows what the student typed", () => {
  const r = finalResults({ answers: { q1: { choice: "B" }, q2: { text: "slot 9" } }, teacher: { q1: { awarded: 1 } } }, [{ id: "q1", marks: 1 }, { id: "q2", marks: 2 }]);
  assert.deepEqual(r.map((x) => x.studentAnswer), ["B", "slot 9"]);
});

test("the same question twice is kept once; an MCQ's first point is its reason, not the bare letter", () => {
  const mcq = { style: "mcq", stem: "Which is NOT a collision method?", options: { A: "linear probing", B: "quadratic probing", C: "binary search", D: "double hashing" }, scheme: { answer: "C", points: [{ text: "C" }] } };
  const qs = cleanQuestions({ questions: [mcq, { ...mcq, stem: "Which is NOT  a collision method ?" }] }, "Hashing");
  assert.equal(qs.length, 1);
  assert.equal(qs[0].scheme.points[0].text, "binary search is the correct option.");
});

test("a teacher's own sheet: a written answer goes on paper only when the question asks for working or a drawing", () => {
  const raw = { questions: [
    { style: "worked", stem: "In which slot does key 23 go?", parts: [{ label: "", marks: 1, text: "" }], scheme: { points: [{ text: "slot 2", marks: 1 }] } },
    { style: "worked", stem: "Insert 15 and 22. Show your working.", parts: [{ label: "", marks: 3, text: "" }], scheme: { points: [{ text: "15→1, 22→2", marks: 3 }] } },
  ] };
  assert.deepEqual(cleanQuestions(raw, "Hashing", { paperOnlyWhenAsked: true }).map((q) => q.answerOn), ["screen", "paper"]);
  assert.deepEqual(cleanQuestions(raw, "Hashing").map((q) => q.answerOn), ["paper", "paper"], "Aria's own sheets keep her choice");
});

test("'questions like mine' never returns the teacher's own question", async () => {
  const { copiedFromSheet } = await import("../teach/exerciseRules");
  const sheet = "Hashing worksheet\n\n1. A hash table has 7 slots and uses h(k) = k mod 7. In which slot does the key 23 go? [1]\n\n2. Keys 15 and 22 are inserted using linear probing with h(k) = k mod 7. Give the slot of each key. [2]";
  const q = (stem: string) => ({ stem, parts: [{ label: "", text: "", marks: 1 }], options: undefined });
  const got = copiedFromSheet([
    q("A hash table has 7 slots, numbered 0 to 6, and uses $h(k)=k\\bmod 7$. In which slot does the key 23 go?"),
    q("A hash table has 11 slots and uses $h(k)=k\\bmod 11$. Keys 36 and 47 are inserted with linear probing. Give each key's slot."),
  ] as never, sheet);
  assert.deepEqual(got, [0]);
});

test("a photo's transcript with bold numbering still finds the copy; a 3-choice question keeps its choices", async () => {
  const { copiedFromSheet, cleanQuestions } = await import("../teach/exerciseRules");
  const sheet = "**Hashing worksheet**\n**1.** A hash table has 7 slots and uses h(k) = k mod 7. In which slot does the key 23 go? [1]\n**2.** Keys 15 and 22 are inserted with linear probing. [2]";
  const q = { stem: "A hash table has 7 slots numbered 0 to 6 and uses $h(k)=k\\bmod 7$. In which slot does the key 23 go?", parts: [{ label: "", text: "", marks: 1 }] };
  assert.deepEqual(copiedFromSheet([q] as never, sheet), [0]);
  const out = cleanQuestions({ questions: [{ style: "mcq", stem: "Which of these is NOT a collision-handling method?", options: { A: "linear probing", B: "quadratic probing", C: "binary search" }, parts: [{ label: "", marks: 1, text: "" }], scheme: { answer: "C", points: [{ label: "", text: "C", marks: 1 }] } }] }, "Hashing", { paperOnlyWhenAsked: true });
  assert.equal(out[0].style, "short");
  assert.match(out[0].stem, /C\) binary search/);
  const printed = cleanQuestions({ questions: [{ style: "mcq", stem: "3. Which is NOT a collision-handling method? [1]", options: { A: "linear probing", B: "quadratic probing", C: "binary search" }, scheme: { answer: "C", points: [{ label: "", text: "C", marks: 1 }] } }] }, "Hashing", { paperOnlyWhenAsked: true });
  assert.equal(printed[0].marks, 1, "the sheet's printed [1] is the question's marks");
});
