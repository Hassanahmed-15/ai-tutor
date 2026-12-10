import { test } from "node:test";
import assert from "node:assert/strict";
import { assignmentSummary, biggestDrop, boardFunnel, cleanCode, cleanDue, cleanInsightsAi, dueLabel, dueState, marksBook, marksCsv, newCode, parentReport, reminderText, reteachBrief, whatsappUrl, type AssignmentData } from "../teach/classRules";

/* Teacher mode: classes, insights, parents (owner 2026-12-10). */

const NOW = Date.parse("2026-12-10T12:00:00Z");
const day = 86_400_000;

test("codes: 6 capitals and digits without look-alikes; typed codes cleaned", () => {
  const c = newCode();
  assert.match(c, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(cleanCode("k7p 2qx"), "K7P2QX");
  assert.equal(cleanCode("K7P2Q0"), "", "0 is never in a code");
  assert.equal(cleanCode("ABC"), "");
});

test("due dates: a picked day is the end of that day; states and labels", () => {
  assert.equal(cleanDue("2026-12-14"), "2026-12-14T23:59:00.000Z");
  assert.equal(cleanDue("nonsense"), undefined);
  assert.equal(dueState(undefined, false, NOW), "no-date");
  assert.equal(dueState(new Date(NOW - day).toISOString(), false, NOW), "late");
  assert.equal(dueState(new Date(NOW - day).toISOString(), true, NOW), "done");
  assert.equal(dueState(new Date(NOW + day).toISOString(), false, NOW), "due-soon");
  assert.equal(dueState(new Date(NOW + 5 * day).toISOString(), false, NOW), "open");
  assert.equal(dueLabel(new Date(NOW + day).toISOString(), NOW), "Due tomorrow");
  assert.equal(dueLabel(new Date(NOW - 3 * day).toISOString(), NOW), "3 days late");
});

const a1: AssignmentData = {
  assignment: { lessonId: "L1", shareId: "S1", title: "Cells", dueAt: new Date(NOW - day).toISOString(), assignedAt: "2026-12-01" },
  views: [{ studentId: "ali", percent: 100, completed: true }, { studentId: "sara", percent: 40, completed: false }],
  subs: [{ studentId: "ali", status: "released", percent: 80 }, { studentId: "sara", status: "to-mark", percent: null }],
  hasExercise: true,
};
const a2: AssignmentData = { assignment: { lessonId: "L2", shareId: "S2", title: "Osmosis, \"part 2\"", assignedAt: "2026-12-05" }, views: [], subs: [], hasExercise: false };
const members = [{ studentId: "sara", name: "Sara", email: "s@x" }, { studentId: "ali", name: "Ali", email: "a@x" }, { studentId: "zed", name: "Zed", email: "=cmd()" }];

test("marks book: every member on every assignment, late counted, only released scores shown", () => {
  const book = marksBook(members, [a1, a2], NOW);
  assert.deepEqual(book.map((r) => r.name), ["Ali", "Sara", "Zed"]);
  const ali = book[0];
  assert.equal(ali.marks[0].score, 80);
  assert.equal(ali.marks[0].state, "done");
  assert.equal(ali.late, 0);
  const sara = book[1];
  assert.equal(sara.marks[0].score, null, "not released yet");
  assert.equal(sara.marks[0].exercise, "handed-in");
  assert.equal(sara.late, 1);
  assert.equal(book[2].marks[0].opened, false);
  const sum = assignmentSummary(a1, members.map((m) => m.studentId), NOW);
  assert.deepEqual(sum, { total: 3, done: 1, late: 2, notOpened: 1, handedIn: 2, averageScore: 80 });
});

test("CSV: quoted where needed, formula-looking cells defused", () => {
  const csv = marksCsv("9-B", [a1.assignment, a2.assignment], marksBook(members, [a1, a2], NOW));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0], "Class: 9-B");
  assert.ok(lines[1].includes('"Osmosis, ""part 2"" - watched %"'));
  assert.ok(lines.some((l) => l.includes("'=cmd()")), "a cell starting with = is made text");
  assert.ok(lines.some((l) => l.startsWith("Sara,s@x,40,,Late")));
});

test("funnel: everyone who opened is on board 1; the biggest drop found", () => {
  const f = boardFunnel([{ seen: [0, 1, 2, 3], completed: true }, { seen: [0, 1], completed: false }, { seen: [], completed: false }, { seen: [0, 1], completed: false }], 4);
  assert.deepEqual(f, [4, 3, 1, 1]);
  assert.deepEqual(biggestDrop(f), { index: 2, lost: 2 });
  assert.equal(biggestDrop([3, 3, 3]), null);
});

test("Aria's reading made safe; re-teach brief; share texts", () => {
  const ai = cleanInsightsAi({ summary: "Most struggled with osmosis.", groups: [{ theme: "What is a membrane", count: 4, boards: [2, 9], examples: ["what is membrane"] }, { theme: "" }], reteach: ["Osmosis direction"] }, "q4", 5);
  assert.ok(ai);
  assert.deepEqual(ai.groups, [{ theme: "What is a membrane", count: 4, boards: [1], examples: ["what is membrane"] }]);
  assert.equal(cleanInsightsAi({}, "x", 3), null);
  assert.match(reteachBrief("Cells", ["Osmosis direction.", "Water potential"], "9-B"), /found these hard: Osmosis direction; Water potential\./);
  assert.equal(whatsappUrl("a b&c"), "https://wa.me/?text=a%20b%26c");
  assert.match(reminderText({ title: "Cells", dueAt: new Date(NOW + day).toISOString() }, "https://x/l/1", "Ms A", NOW), /It's due tomorrow\.\nhttps:\/\/x\/l\/1$/);
});

test("parent report: the child's assignments and the week", () => {
  const r = parentReport({ studentName: "Sara", className: "9-B", teacherName: "Ms A", data: [a1, a2], studentId: "sara", activity: [new Date(NOW - day).toISOString(), "2026-11-01T00:00:00Z"] }, NOW);
  assert.equal(r.summary.assigned, 2);
  assert.equal(r.summary.late, 1);
  assert.equal(r.summary.thisWeek, 1);
  assert.equal(r.assignments[0].watched, 40);
});
