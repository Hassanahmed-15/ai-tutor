import test from "node:test";
import { buildStudentCard } from "../studentCard";
import type { LearnerBasics } from "../db/cosmos";
import { profileLevel } from "../planner/worksheet";
import assert from "node:assert/strict";
import { EXAMPLE_MARK, MAX_TOOL_ROUNDS, plannerSystemPrompt, runPlannerTurn, sanitizeTurnRequest, type AgentMessage, type Complete, type CompleteResult, type TopicPartsFn } from "../planner/agent";
import { toExamPlan, toSourceScope } from "../planner/worksheet";
import type { StudentCard } from "../studentCard";
import type { Attachment, PlannerSlots, PlannerTurnRequest, PlannerTurnResponse } from "../planner/types";

/*
 * CHAT PLANNER AGENT (docs/chat-planner.md): one turn, with the model MOCKED — every model reply below is scripted,
 * so no paid call is made. Checks that code keeps the plan, refuses `ready` while must-haves are missing, fills what
 * is known silently, reads a practice example once, and never stalls when the model fails.
 */

let n = 0;
const call = (name: string, args: unknown) => ({ id: `c${++n}`, name, arguments: JSON.stringify(args) });
const says = (...toolCalls: ReturnType<typeof call>[]): CompleteResult => ({ content: null, toolCalls, costUsd: 0.001 });

function scripted(steps: CompleteResult[]) {
  const seen: AgentMessage[][] = [];
  const complete: Complete = async (messages) => {
    seen.push(messages.map((m) => ({ ...m })));
    const step = steps[seen.length - 1];
    if (!step) throw new Error("the script ran out");
    return step;
  };
  return { complete, seen };
}
const noModel: Complete = async () => {
  throw new Error("no model call expected");
};

const PARTS = [
  { id: "part-1", label: "Part A", about: "the first idea", check: null },
  { id: "part-2", label: "Part B", about: "the second idea", check: null },
  { id: "part-3", label: "Part C", about: "the third idea", check: null },
  { id: "part-4", label: "Part D", about: "the fourth idea", check: null },
];

const turn = (slots: PlannerSlots, message: PlannerTurnRequest["message"], extra: Partial<PlannerTurnRequest> = {}): PlannerTurnRequest => ({ slots, attachments: [], history: [], message, ...extra });
const systemOf = (messages: AgentMessage[]) => (messages[0].role === "system" ? messages[0].content : "");
const lastTool = (messages: AgentMessage[]) => [...messages].reverse().find((m) => m.role === "tool") as { content: string } | undefined;
const options = (r: PlannerTurnResponse) => (r.ui?.kind === "options" ? r.ui.options : []);

test("typed lesson: infers goal and level, asks what they know with real parts, then teacher and practice, then ready", async () => {
  const topicCalls: string[] = [];
  const topicParts: TopicPartsFn = async (topic) => {
    topicCalls.push(topic);
    return { parts: PARTS, costUsd: 0.002 };
  };
  const request = "teach me photosynthesis for my IGCSE exam";

  // Turn 1: the request already says the goal and the level, so the model sets them and asks only what they know.
  const s1 = scripted([
    says(call("set_plan", { topic: "Photosynthesis", goal: "exam", level: "Cambridge IGCSE" }), call("topic_parts", { topic: "Photosynthesis" })),
    says(call("ask_student", { reply: "Lovely, an IGCSE lesson. Which of these have you met?", question: "What you know", multi: true, options: [...PARTS.map((p) => ({ label: p.label, description: p.about })), { label: "None of these, it's all new to me" }] })),
  ]);
  const r1 = await runPlannerTurn(turn({ mode: "lesson" }, { text: request }), { complete: s1.complete, topicParts });
  assert.equal(r1.slots.request, request, "the first message is kept as the request");
  assert.equal(r1.slots.goal, "exam");
  assert.equal(r1.slots.level, "Cambridge IGCSE");
  assert.deepEqual(topicCalls, ["Photosynthesis"]);
  assert.equal(r1.ui?.kind, "options");
  assert.ok(r1.ui?.kind === "options" && r1.ui.multi);
  assert.deepEqual(options(r1).slice(0, 4).map((o) => o.label), ["Part A", "Part B", "Part C", "Part D"]);
  assert.deepEqual(r1.missing, ["known", "teacher", "practice"]);
  assert.match(systemOf(s1.seen[1]), /"goal":"exam"/, "the second round sees the plan set in the first");
  assert.match(lastTool(s1.seen[1])!.content, /Part A/, "the parts reach the model");
  assert.ok(Math.abs(r1.costUsd - 0.004) < 1e-9, "model and parts costs add up");

  // Turn 2: two parts tapped → known; then the teacher.
  const history = [{ role: "student" as const, text: request }, { role: "aria" as const, text: r1.reply }];
  const s2 = scripted([
    says(
      call("set_plan", { known: { allNew: false, parts: [{ label: "Part A", status: "known" }, { label: "Part B", status: "known" }, { label: "Part C", status: "new" }, { label: "Part D", status: "new" }] } }),
      call("ask_student", { reply: "Great base. Who would you like to learn with?", question: "Teacher", allowOther: false, options: [{ label: "Aria", value: "aria" }, { label: "Zara", value: "zara" }, { label: "Kai", value: "kai" }] }),
    ),
  ]);
  const r2 = await runPlannerTurn(turn(r1.slots, { text: "", choice: ["Part A", "Part B"] }, { history }), { complete: s2.complete, topicParts });
  assert.deepEqual(r2.missing, ["teacher", "practice"]);
  assert.equal(r2.ui?.kind === "options" && r2.ui.allowOther, false);
  assert.match(s2.seen[0].at(-1)!.role === "user" ? (s2.seen[0].at(-1) as { content: string }).content : "", /\[tapped: Part A \| Part B\]/);

  // Turn 3: the teacher; then practice.
  const s3 = scripted([says(call("set_plan", { teacher: "zara" }), call("ask_student", { reply: "Zara it is! How many quick questions along the way?", question: "Practice", options: [{ label: "None", value: "none" }, { label: "A few", value: "some" }, { label: "Lots", value: "lots" }] }))]);
  const r3 = await runPlannerTurn(turn(r2.slots, { text: "", choice: ["Zara"] }), { complete: s3.complete, topicParts });
  assert.deepEqual(r3.missing, ["practice"]);

  // Turn 4: practice; ready is accepted now.
  const s4 = scripted([says(call("set_plan", { practice: "some" }), call("ready", { summary: "Perfect, I'll build your IGCSE lesson now." }))]);
  const r4 = await runPlannerTurn(turn(r3.slots, { text: "", choice: ["A few"] }), { complete: s4.complete, topicParts });
  assert.deepEqual(r4.missing, []);
  assert.equal(r4.ui?.kind, "ready");
  assert.equal(r4.reply, "Perfect, I'll build your IGCSE lesson now.");
  assert.ok(r4.ui?.kind === "ready" && /Photosynthesis · Cambridge IGCSE · for an exam · knows Part A and Part B · with Zara · a few quick checks/.test(r4.ui.summary));
});

test("ready is refused while must-haves are missing, and the model is told what", async () => {
  const s = scripted([
    says(call("set_plan", { topic: "T", goal: "understand", level: "Undergraduate" }), call("ready", { summary: "Building now!" })),
    says(call("ask_student", { reply: "Is this all new to you?", question: "What you know", options: [{ label: "All new" }, { label: "Some" }] })),
  ]);
  const r = await runPlannerTurn(turn({ mode: "lesson" }, { text: "explain T" }), { complete: s.complete });
  assert.equal(s.seen.length, 2, "the refusal sends the model round again");
  const refusal = JSON.parse(lastTool(s.seen[1])!.content);
  assert.equal(refusal.refused, true);
  assert.deepEqual(refusal.missing, ["known", "teacher", "practice"]);
  assert.equal(r.ui?.kind, "options");
  assert.notEqual(r.ui?.kind, "ready");
});

test("silently known: the remembered teacher and the profile's level are filled, and the prompt says so", async () => {
  const card = { level: "Grade 9", levelId: null, readingGrade: 9, band: "secondary", country: null, curricula: [], subjects: [], inSubject: null, topicSubject: null, subjectLevel: null, subjectCurricula: [], preferences: null, support: { simplerLanguage: false, slowerPace: false, accessibility: null }, moreExamples: 0 } as StudentCard;
  const s = scripted([says(call("ask_student", { reply: "What is this for?", question: "Goal", options: [{ label: "An exam", value: "exam" }, { label: "Understanding", value: "understand" }] }))]);
  const r = await runPlannerTurn(turn({ mode: "lesson" }, { text: "T please" }), { complete: s.complete }, { rememberedTeacher: "kai", learnerCard: card, teachers: ["aria", "zara", "kai"] });
  assert.equal(r.slots.teacher, "kai");
  assert.equal(r.slots.level, "Grade 9");
  assert.ok(!r.missing.includes("teacher"));
  assert.match(systemOf(s.seen[0]), /Last time they chose Kai/);
  assert.match(systemOf(s.seen[0]), /THE STUDENT'S PROFILE \(already known/);
  // A remembered teacher this server does not offer is not used.
  const s2 = scripted([says(call("ask_student", { reply: "Who with?", question: "Teacher", options: [{ label: "Aria" }, { label: "Zara" }] }))]);
  const r2 = await runPlannerTurn(turn({ mode: "lesson" }, { text: "T" }), { complete: s2.complete }, { rememberedTeacher: "kai", teachers: ["aria", "zara"] });
  assert.equal(r2.slots.teacher, undefined);
});

test("PDF as a reference: the file is the source, the agent asks strict vs reference and whole vs a question", async () => {
  const pdf: Attachment = { id: "a1", kind: "pdf", name: "chapter.pdf", title: "A chapter", sections: ["Section 1", "Section 2", "Section 3"], excerpt: "Section 1 text…", pageCount: 12 };
  const extra = { attachments: [pdf] };
  const s1 = scripted([
    says(
      call("set_plan", { topic: "A chapter", goal: "understand", level: "A Level" }),
      call("ask_student", { reply: "I can teach strictly from your 12 pages, or use them as a reference and explain more fully. Which helps more?", question: "How to use it", options: [{ label: "Strictly from the pages", value: "strict" }, { label: "As a reference", value: "reference" }] }),
    ),
  ]);
  const r1 = await runPlannerTurn(turn({ mode: "lesson" }, { text: "explain this", attachmentId: "a1" }, extra), { complete: s1.complete });
  assert.equal(r1.slots.source?.attachmentId, "a1", "the only teaching file is linked silently");
  assert.ok(r1.missing.includes("fidelity") && r1.missing.includes("scope"));
  assert.match(systemOf(s1.seen[0]), /sections: Section 1 \| Section 2 \| Section 3/);
  assert.match((s1.seen[0].at(-1) as { content: string }).content, /\[attached: pdf "chapter\.pdf" \(id "a1"\)\]/);

  const s2 = scripted([says(call("set_plan", { source: { fidelity: "reference" } }), call("ask_student", { reply: "The whole chapter, or one question from it?", question: "How much", options: [{ label: "The whole thing", value: "whole" }, { label: "One question", value: "question" }] }))]);
  const r2 = await runPlannerTurn(turn(r1.slots, { text: "", choice: ["As a reference"] }, extra), { complete: s2.complete });
  assert.equal(r2.slots.source?.fidelity, "reference");
  assert.ok(r2.missing.includes("scope") && !r2.missing.includes("fidelity"));

  const s3 = scripted([says(call("set_plan", { source: { scope: { kind: "question", text: "How does Section 2 follow from Section 1?" } } }), call("ask_student", { reply: "Have you met these ideas before?", question: "What you know", options: [{ label: "All new" }, { label: "Some of it" }] }))]);
  const r3 = await runPlannerTurn(turn(r2.slots, { text: "just how section 2 follows from section 1" }, extra), { complete: s3.complete });
  assert.deepEqual(r3.slots.source, { attachmentId: "a1", fidelity: "reference", scope: { kind: "question", text: "How does Section 2 follow from Section 1?" } });

  // "Start now": no model call; the rest is defaulted and the choices made are kept.
  const r4 = await runPlannerTurn(turn(r3.slots, { text: "", startNow: true }, extra), { complete: noModel }, { rememberedTeacher: null });
  assert.equal(r4.ui?.kind, "ready");
  assert.deepEqual(r4.missing, []);
  assert.equal(r4.slots.teacher, "aria");
  assert.deepEqual(toSourceScope(r4.slots), { breadth: { kind: "section", focus: "How does Section 2 follow from Section 1?" }, fidelity: "reference", documentLabels: [] });
});

test("practice with an example photo: count inferred, example read once, asks difficulty, ready → exam plan with source", async () => {
  const photo: Attachment = { id: "p1", kind: "photos", name: "questions.jpg", excerpt: "1. Question one [3]\n2. Question two [2]", documentId: "doc-9" };
  let reads = 0;
  const readExample = async (a: Attachment) => {
    reads++;
    assert.equal(a.id, "p1");
    return { excerpt: `${EXAMPLE_MARK} Short structured questions with marks.\nTHE QUESTIONS:\n1. Question one [3]\n2. Question two [2]`, costUsd: 0.003 };
  };
  const s1 = scripted([
    says(
      call("set_plan", { topic: "Topic Y", goal: "exam", level: "Cambridge IGCSE", count: 8, exampleAttachmentId: "p1" }),
      call("ask_student", { reply: "Eight questions like these, coming up. How hard should they be?", question: "Difficulty", options: [{ label: "Mostly easy", value: "easy" }, { label: "Balanced", value: "balanced" }, { label: "Exam-hard", value: "hard" }] }),
    ),
  ]);
  const r1 = await runPlannerTurn(turn({ mode: "practice" }, { text: "give me 8 questions like this", attachmentId: "p1" }, { attachments: [photo] }), { complete: s1.complete, readExample });
  assert.equal(r1.slots.count, 8);
  assert.equal(r1.slots.exampleAttachmentId, "p1");
  assert.deepEqual(r1.missing, ["difficulty"], "no known, no teacher for a practice test");
  assert.equal(reads, 1);
  assert.ok(r1.attachments?.[0].excerpt?.startsWith(EXAMPLE_MARK), "the read example goes back to the client");

  const s2 = scripted([says(call("set_plan", { difficulty: "hard" }), call("ready", { summary: "Eight exam-hard questions in the style of your photo!" }))]);
  const r2 = await runPlannerTurn(turn(r1.slots, { text: "", choice: ["Exam-hard"] }, { attachments: r1.attachments }), { complete: s2.complete, readExample });
  assert.equal(reads, 1, "the example is read only once");
  assert.equal(r2.ui?.kind, "ready");
  const plan = toExamPlan(r2.slots, r1.attachments!);
  assert.equal(plan.count, 8);
  assert.equal(plan.topic, "Topic Y");
  assert.equal(plan.mix.easy + plan.mix.medium + plan.mix.hard, 8);
  assert.ok(plan.source?.text.startsWith(`Write questions in the style of these examples:\n${EXAMPLE_MARK}`));
});

test("Start now makes no model call and returns ready with defaults", async () => {
  const r = await runPlannerTurn(turn({ mode: "practice", topic: "T" }, { text: "", startNow: true }), { complete: noModel });
  assert.equal(r.ui?.kind, "ready");
  assert.deepEqual(r.missing, []);
  assert.equal(r.slots.count, 6);
  assert.equal(r.costUsd, 0);
});

test("a failing model, or one that never ends its turn, still gets a code-written question", async () => {
  const failed = await runPlannerTurn(turn({ mode: "lesson", topic: "T", level: "Undergraduate", goal: "understand", known: { allNew: true, parts: [] } }, { text: "hi" }), { complete: noModel });
  assert.match(failed.reply, /Who would you like to learn with/);
  assert.equal(failed.ui?.kind, "options");

  const looping = scripted(Array.from({ length: MAX_TOOL_ROUNDS + 2 }, () => says(call("set_plan", { topic: "T" }))));
  const r = await runPlannerTurn(turn({ mode: "practice" }, { text: "practice T" }), { complete: looping.complete });
  assert.equal(looping.seen.length, MAX_TOOL_ROUNDS, "at most 4 rounds");
  assert.match(r.reply, /level or exam/);

  // Past the deadline no round starts at all.
  // The student's first words are never asked for again (QA 2026-11-29): they become the topic.
  const late = await runPlannerTurn(turn({ mode: "lesson" }, { text: "photosynthesis for my exam. thanks" }), { complete: noModel, now: () => 1_000_000 }, { deadline: 1_000_500 });
  assert.equal(late.slots.topic, "Photosynthesis for my exam");
  assert.doesNotMatch(late.reply, /What would you like to learn/);
  assert.match(late.reply, /level or exam/);
});

test("the level the student names wins over the profile's; the profile fills only a level never named", async () => {
  const card = buildStudentCard({ country: "PK", countrySource: "user", studyLevel: { id: "undergraduate", label: "Undergraduate" }, subjects: [{ id: "biology", label: "Biology" }], curricula: [], completedAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" } as LearnerBasics, "photosynthesis");
  const profile = profileLevel(card);
  assert.ok(profile, "the fixture profile has a level");
  const s = scripted([says(call("set_plan", { topic: "Photosynthesis", level: "Cambridge IGCSE", goal: "exam" }), call("ask_student", { reply: "Which parts do you know?", question: "Known", options: [{ label: "A" }, { label: "B" }] }))]);
  const named = await runPlannerTurn(turn({ mode: "lesson" }, { text: "photosynthesis for my igcse exam" }), { complete: s.complete }, { learnerCard: card });
  assert.equal(named.slots.level, "Cambridge IGCSE");
  const s2 = scripted([says(call("set_plan", { topic: "Photosynthesis", goal: "understand" }), call("ask_student", { reply: "Which parts do you know?", question: "Known", options: [{ label: "A" }, { label: "B" }] }))]);
  const unnamed = await runPlannerTurn(turn({ mode: "lesson" }, { text: "photosynthesis" }), { complete: s2.complete }, { learnerCard: card });
  assert.equal(unnamed.slots.level, profile);
  assert.ok(!unnamed.missing.includes("level"));
});

test("a plain-text answer ends the turn without chips", async () => {
  const s = scripted([{ content: "Reference means I use your pages and explain beyond them.", toolCalls: [], costUsd: 0.001 }]);
  const r = await runPlannerTurn(turn({ mode: "lesson" }, { text: "what does reference mean?" }), { complete: s.complete });
  assert.equal(r.reply, "Reference means I use your pages and explain beyond them.");
  assert.equal(r.ui, undefined);
});

test("the request is made safe: history capped at 24, unknown attachments and fields dropped", () => {
  const req = sanitizeTurnRequest({
    slots: { mode: "practice", count: 40, teacher: "bob" },
    attachments: [{ id: "a", kind: "pdf", name: "x.pdf", excerpt: "y".repeat(9000) }, { id: "b", kind: "video" }],
    history: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "aria" : "student", text: `t${i}` })),
    message: { text: "hello", choice: ["A", 3], startNow: "yes" },
    rememberedTeacher: "Zara",
  });
  assert.equal(req.slots.count, 15);
  assert.equal(req.slots.teacher, undefined);
  assert.equal(req.attachments.length, 1);
  assert.equal(req.attachments[0].excerpt?.length, 4000);
  assert.equal(req.history.length, 24);
  assert.deepEqual(req.message, { text: "hello", choice: ["A"] });
  assert.equal(req.rememberedTeacher, "zara");
});

test("the system prompt holds the persona, the mode's rules, the plan and what is missing", () => {
  const p = plannerSystemPrompt({ mode: "practice", request: "r", topic: "T" }, [], ["count", "difficulty"], {});
  assert.match(p, /insightful teacher/);
  assert.match(p, /THIS IS A PRACTICE TEST/);
  assert.match(p, /Do NOT ask what they already know or which teacher/);
  assert.match(p, /- count: how many questions/);
  assert.doesNotMatch(p, /TEACHERS \(value = key\)/, "no teacher list for a practice test");
});

test("code saves tapped 'known' chips and ignores the model re-telling them (QA 2026-11-29)", async () => {
  const s = scripted([says(
    call("set_plan", { known: { allNew: false, parts: [{ label: "Recursive calls", status: "known" }, { label: "Termination", status: "known" }] } }),
    call("ask_student", { reply: "Who would you like to learn with?", question: "Teacher", about: "teacher", options: [{ label: "Aria", value: "aria" }, { label: "Kai", value: "kai" }] }),
  )]);
  const r = await runPlannerTurn(turn({ mode: "lesson", topic: "Recursion", level: "A Level", goal: "understand" }, { text: "Recursive calls, Call stack", choice: ["Recursive calls", "Call stack"], about: "known", offered: ["Recursive calls", "Base cases", "Call stack"] }), { complete: s.complete });
  assert.deepEqual(r.slots.known?.parts.filter((p) => p.status === "known").map((p) => p.label), ["Recursive calls", "Call stack"]);
  assert.ok(!r.slots.known?.parts.some((p) => p.label === "Termination"));
  assert.equal(r.ui?.kind === "options" ? r.ui.about : null, "teacher");
});

test("a tapped teacher chip is saved by code", async () => {
  const s = scripted([says(call("ask_student", { reply: "How many quick checks?", question: "Practice", about: "practice", options: [{ label: "None", value: "none" }, { label: "Lots", value: "lots" }] }))]);
  const r = await runPlannerTurn(turn({ mode: "lesson", topic: "T", level: "A Level", goal: "understand", known: { allNew: true, parts: [] } }, { text: "Kai", choice: ["kai"], about: "teacher", offered: ["aria", "zara", "kai"] }), { complete: s.complete });
  assert.equal(r.slots.teacher, "kai");
});
