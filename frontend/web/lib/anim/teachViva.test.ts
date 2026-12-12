import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMarking, cleanQuestions, cleanSettings, cleanVivaPlan, DEFAULT_SETTINGS, examinerInstruction, hesitationOf, lookingAway, newCode, transcriptForMarking, VIVA_CODE, warningNote, type VivaQuestion, type VivaTurn } from "../teach/vivaRules";

/* Viva mode (owner brief 2026-12-12). */

const Q: VivaQuestion[] = [
  { id: "aaaa1111", text: "What is osmosis?", points: ["water moves", "through a partially permeable membrane", "from dilute to concentrated solution"], marks: 3 },
  { id: "bbbb2222", text: "Why does a plant cell not burst in pure water?", points: ["cell wall", "turgor pressure resists"], marks: 2 },
];

test("settings: kept in range, unknown voices refused, null = no time limit", () => {
  assert.deepEqual(cleanSettings({ minutes: 500, voice: "Nobody", warnings: 9, revealAnswers: "yes" }), { minutes: 60, voice: DEFAULT_SETTINGS.voice, warnings: 5, revealAnswers: false });
  assert.equal(cleanSettings({ minutes: null }).minutes, null);
  assert.equal(cleanSettings({}, { ...DEFAULT_SETTINGS, minutes: 7 }).minutes, 7, "a field not sent keeps its value");
  assert.equal(cleanSettings({ voice: "Kore", warnings: 2 }).voice, "Kore");
});

test("questions: ids kept for unchanged questions, the teacher's exact flag survives, junk dropped, at most 20", () => {
  const out = cleanQuestions([{ id: "aaaa1111", text: "  What is   osmosis? ", points: ["a", "", "b"], marks: 0 }, { text: "" }, { text: "New one", points: ["x"] }], [{ ...Q[0], exact: true }], () => "newid123");
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { id: "aaaa1111", text: "What is osmosis?", points: ["a", "b"], marks: 2, exact: true });
  assert.equal(out[1].id, "newid123");
  assert.equal(cleanQuestions(Array.from({ length: 30 }, (_, i) => ({ text: `Q${i}` }))).length, 20);
  assert.deepEqual(cleanQuestions("nope", Q), Q, "not a list: nothing changes");
});

test("chat plan: needs a reply; questions only when it sent a list", () => {
  assert.equal(cleanVivaPlan({ questions: [] }), null);
  assert.deepEqual(cleanVivaPlan({ reply: "Done.", questions: null, settings: { minutes: 5 } }), { reply: "Done.", questions: null, settings: { minutes: 5 }, title: null });
});

test("examiner: a teacher who never gives answers away — and the answers' points are NOT in it unless the teacher allows explaining", () => {
  const closed = examinerInstruction({ title: "Osmosis", teacherName: "Ms Khan", studentName: "Ali", questions: Q, settings: DEFAULT_SETTINGS });
  assert.match(closed, /Never give an answer, a hint, a model answer/);
  assert.match(closed, /1\. What is osmosis\?/);
  assert.match(closed, /next_question/);
  assert.match(closed, /\(Exam system:/);
  assert.ok(!closed.includes("partially permeable membrane"), "points stay out of the student's browser");
  const open = examinerInstruction({ title: "Osmosis", teacherName: "Ms Khan", studentName: "Ali", questions: Q, settings: { ...DEFAULT_SETTINGS, revealAnswers: true } });
  assert.match(open, /AFTER the student has given their answer/);
  assert.ok(open.includes("partially permeable membrane"));
  assert.match(examinerInstruction({ title: "x", teacherName: "t", studentName: "s", questions: Q, settings: { ...DEFAULT_SETTINGS, minutes: null } }), /There are 2 questions|2 questions/);
});

test("warnings: numbered, the last one says so, past the limit the viva is ended", () => {
  assert.match(warningNote("away", 1, 3), /warning 1 of 3/);
  assert.match(warningNote("away", 1, 3), /after 3 warnings the viva will be ended/);
  assert.match(warningNote("phone", 3, 3), /final warning/);
  assert.match(warningNote("faces", 4, 3), /viva is now ended[\s\S]*end_viva/);
  for (const k of ["away", "no-face", "faces", "phone", "tab"] as const) assert.ok(warningNote(k, 1, 2).startsWith("(Exam system:"));
});

test("looking away: a turned head or eyes hard to the side; straight ahead is fine", () => {
  assert.equal(lookingAway({ yawDeg: 5, pitchDeg: 3, gazeSide: 0.1, gazeDown: 0.2 }), false);
  assert.equal(lookingAway({ yawDeg: 40, pitchDeg: 0, gazeSide: 0, gazeDown: 0 }), true);
  assert.equal(lookingAway({ yawDeg: 0, pitchDeg: 0, gazeSide: 0.8, gazeDown: 0 }), true);
  assert.equal(lookingAway({ yawDeg: 0, pitchDeg: 30, gazeSide: 0, gazeDown: 0 }), true);
});

test("hesitation: wait before answering, fillers, restarts, 'I don't know'", () => {
  const turns: VivaTurn[] = [
    { role: "examiner", text: "What is osmosis?", start: 0, end: 2000, q: 1 },
    { role: "student", text: "Um, it is it is when, uh, water moves.", start: 6500, end: 10_000, q: 1 },
    { role: "examiner", text: "Why does a plant cell not burst?", start: 11_000, end: 13_000, q: 2 },
    { role: "student", text: "I don't know.", start: 14_000, end: 15_000, q: 2 },
  ];
  const h1 = hesitationOf(turns, 1);
  assert.equal(h1.waitMs, 4500);
  assert.equal(h1.fillers, 2);
  assert.equal(h1.restarts, 1, "\"it is it is\"");
  assert.equal(h1.dontKnow, false);
  assert.equal(hesitationOf(turns, 2).dontKnow, true);
  assert.equal(hesitationOf(turns, 3).waitMs, null, "a question never reached");
  const t = transcriptForMarking(Q, turns);
  assert.match(t, /QUESTION 1 \(3 marks\)/);
  assert.match(t, /waited 4\.5 s/);
  assert.match(t, /Student: Um, it is it is/);
});

test("marking: verdicts and marks kept in range, missing questions = not answered, totals add up", () => {
  const m = cleanMarking({ questions: [{ n: 1, verdict: "partial", marks: 9, answer: "water moves", feedback: "Missed the membrane.", hesitation: "some" }], summary: "OK.", integrity: "" }, Q)!;
  assert.equal(m.questions[0].marks, 3, "capped at the question's marks");
  assert.equal(m.questions[1].verdict, "not-answered");
  assert.equal(m.questions[1].marks, 0);
  assert.equal(m.score, 3);
  assert.equal(m.outOf, 5);
  assert.equal(cleanMarking({ questions: [{ n: 1, verdict: "correct" }] }, Q)!.questions[0].marks, 3, "correct with no marks given = full marks");
});

test("codes: 6 letters, no look-alike characters", () => {
  for (let i = 0; i < 50; i++) assert.match(newCode(), VIVA_CODE);
  assert.equal(VIVA_CODE.test("ABCDE1"), false, "1 is left out (looks like I)");
});
