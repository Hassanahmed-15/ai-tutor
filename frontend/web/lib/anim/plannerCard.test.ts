/**
 * THE OLD CARD'S QUESTIONS IN THE CHAT (lib/planner/card.ts; owner 2026-11-29 "ask exactly the way it used to"):
 * the queue, the answers, and a whole turn with the card's writers MOCKED (no model, no money).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { answerCard, answersOpenItem, cardTeachingChoices, cardUi, cleanCard, lessonCard, practiceCard, withTeaching } from "../planner/card";
import { runPlannerTurn, type CardSources, type Complete } from "../planner/agent";
import { ALL_NEW, NOT_SURE, type IntakePart } from "../intake";
import type { PlannerSlots, PlannerTurnRequest } from "../planner/types";

const PARTS: IntakePart[] = [
  { id: "a", label: "Light and chlorophyll", about: "how leaves trap light", check: { question: "What colour is chlorophyll?", options: ["Green", "Red", "Blue"], answer: 0 } },
  { id: "b", label: "Limiting factors", check: { question: "Which is a limiting factor?", options: ["Light intensity", "Soil colour"], answer: 0 } },
  { id: "c", label: "Leaf structure", check: null },
];
const TEACH = [{ id: "depth", kind: "depth" as const, header: "Depth", question: "How deep should we go on photosynthesis?", options: [{ label: "Quick overview", value: "concise" }, { label: "Full detail", value: "deep" }] }];

const card = () => withTeaching(lessonCard({ topic: "Photosynthesis", meaning: { question: "Which photosynthesis?", options: ["In plants", "Artificial"] }, parts: PARTS, goal: { question: "What is this for?", options: ["My exam", "Curiosity"] } }), TEACH, ["aria", "zara", "kai"], null);

test("the card's order: which one → what you know → goal → how to teach (practice always) → teacher", () => {
  assert.deepEqual(card().pending.map((i) => i.id), ["meaning", "parts", "goal", "teach-depth", "teach-practice", "teach-teacher"]);
  const kai = card().pending.at(-1)!.options.find((o) => o.value === "kai")!;
  assert.doesNotMatch(kai.description ?? "", /strict/i);
});

test("ticked parts get a check each, right after the parts question; the card grades them", () => {
  let slots: PlannerSlots = { mode: "lesson", topic: "Photosynthesis", card: { ...card(), pending: card().pending.slice(1) } };
  const ui = cardUi(slots.card!, slots)!;
  assert.equal(ui.ui.kind === "options" && ui.ui.about, "known");
  let a = answerCard(slots, { text: "Light and chlorophyll, Limiting factors", choice: ["Light and chlorophyll", "Limiting factors"] });
  slots = a.slots;
  assert.deepEqual(slots.card!.pending.slice(0, 2).map((i) => i.kind), ["check", "check"]);
  assert.match(a.say ?? "", /2 quick checks/);
  a = answerCard(slots, { text: "Green", choice: ["Green"] });
  slots = a.slots;
  assert.equal(a.say, "That's right.");
  a = answerCard(slots, { text: NOT_SURE, choice: [NOT_SURE] });
  slots = a.slots;
  assert.deepEqual(slots.known!.parts.map((p) => [p.label, p.status]), [["Light and chlorophyll", "known"], ["Limiting factors", "shaky"], ["Leaf structure", "new"]]);
  assert.equal(slots.card!.pending[0].kind, "goal");
});

test("'all new' asks no checks; a wrong check says the answer", () => {
  let slots: PlannerSlots = { mode: "lesson", topic: "P", card: { ...card(), pending: card().pending.slice(1) } };
  const none = answerCard(slots, { text: ALL_NEW, choice: [ALL_NEW] });
  assert.equal(none.slots.known?.allNew, true);
  assert.equal(none.slots.card!.pending[0].kind, "goal");
  slots = answerCard(slots, { text: "Light and chlorophyll", choice: ["Light and chlorophyll"] }).slots;
  const wrong = answerCard(slots, { text: "Red", choice: ["Red"] });
  assert.match(wrong.say ?? "", /Not quite: it's “Green”/);
});

test("teaching answers become the card's TeachingChoices; practice and teacher fill the plan", () => {
  let slots: PlannerSlots = { mode: "lesson", topic: "P", card: { ...card(), pending: card().pending.filter((i) => i.kind === "teaching") } };
  slots = answerCard(slots, { text: "Full detail", choice: ["deep"] }).slots;
  slots = answerCard(slots, { text: "Lots", choice: ["lots"] }).slots;
  slots = answerCard(slots, { text: "Kai", choice: ["kai"] }).slots;
  assert.equal(slots.practice, "lots");
  assert.equal(slots.teacher, "kai");
  const choices = cardTeachingChoices(slots.card)!;
  assert.deepEqual(choices.map((c) => [c.kind, c.answer]), [["depth", "Full detail"], ["practice", "Lots"], ["other", "Kai"]]);
});

test("a question or a change is not an answer; a pick with no Other box takes only its options", () => {
  const c = card();
  assert.equal(answersOpenItem(c, { text: "what does artificial mean?" }), false);
  assert.equal(answersOpenItem(c, { text: "Change topic: the heart" }), false);
  assert.equal(answersOpenItem(c, { text: "the one in plants" }), true);
  const teacherOnly = { ...c, pending: c.pending.slice(-1) };
  assert.equal(answersOpenItem(teacherOnly, { text: "I'd like someone patient" }), false);
  assert.equal(answersOpenItem(teacherOnly, { text: "Zara" }), true);
});

test("practice: the material step, then the six steps, always; time chips are built when asked", () => {
  const opts = { subtopics: ["Factorising", "Formula"], levels: ["Cambridge IGCSE"], suggestion: { count: 8, mix: { easy: 3, medium: 3, hard: 2 }, styles: ["short" as const], minutes: 40 } };
  const full = practiceCard("Quadratics", opts, { mode: "practice", topic: "Quadratics" }, "Undergraduate");
  assert.deepEqual(full.pending.map((i) => i.kind), ["material", "level", "topics", "count", "difficulty", "styles", "time"]);
  assert.equal(full.pending.find((i) => i.kind === "level")!.options[0].description, "From your profile");
  const told = practiceCard("Quadratics", opts, { mode: "practice", topic: "Quadratics", count: 8, level: "IGCSE" }, "Undergraduate");
  assert.deepEqual(told.pending.map((i) => i.kind), ["material", "level", "topics", "count", "difficulty", "styles", "time"], "nothing skipped: as the practice screen asked");
  // A file already attached is the material: the step is not asked.
  const withFile = practiceCard("Quadratics", opts, { mode: "practice", topic: "Quadratics", source: { attachmentId: "p1", scope: { kind: "whole" } } }, "Undergraduate");
  assert.equal(withFile.pending[0].kind, "level");
  let slots: PlannerSlots = { mode: "practice", topic: "Quadratics", count: 10, card: { ...full, pending: full.pending.slice(-1) } };
  const t = cardUi(slots.card!, slots)!;
  assert.match(t.ui.kind === "options" ? t.ui.options[1].label : "", /\(50 min\)/);
  slots = answerCard(slots, { text: "Timed", choice: ["50"] }).slots;
  assert.equal(slots.minutes, 50);
});

test("the card survives the round trip through the browser", () => {
  const c = card();
  assert.deepEqual(cleanCard(JSON.parse(JSON.stringify(c)))?.pending.map((i) => i.id), c.pending.map((i) => i.id));
  assert.equal(cleanCard("nonsense"), undefined);
});

/* ── a whole turn, writers mocked ─────────────────────────────────────────────────────────────────────── */

const extractOnly = (fields: Record<string, unknown>): Complete => async () => ({ content: null, toolCalls: [{ id: "x1", name: "set_plan", arguments: JSON.stringify(fields) }], costUsd: 0.0004 });
const noModel: Complete = async () => { throw new Error("no model call expected"); };
const sources = (calls: string[]): CardSources => ({
  async lesson() { calls.push("lesson"); return { sources: { topic: "?", meaning: null, parts: PARTS, goal: null, brief: { goal: "exam", curriculum: "Cambridge IGCSE" } }, costUsd: 0.003 }; },
  async reparts() { calls.push("reparts"); return { parts: PARTS, costUsd: 0.002 }; },
  async teaching() { calls.push("teaching"); return { questions: TEACH, costUsd: 0.004 }; },
  async intent() { calls.push("intent"); return { brief: { goal: "exam" }, costUsd: 0.001 }; },
  async practice() { calls.push("practice"); return { options: { subtopics: ["Factorising"], levels: ["IGCSE"], suggestion: { count: 8, mix: { easy: 3, medium: 3, hard: 2 }, styles: ["short"], minutes: 40 } }, costUsd: 0.002 }; },
});
const turn = (slots: PlannerSlots, message: PlannerTurnRequest["message"], history: PlannerTurnRequest["history"] = []): PlannerTurnRequest => ({ slots, attachments: [], history, message });

test("a typed lesson's first turn asks the card's first question with the card's chips", async () => {
  const calls: string[] = [];
  const r = await runPlannerTurn(turn({ mode: "lesson" }, { text: "photosynthesis for my igcse exam" }), { complete: extractOnly({ topic: "Photosynthesis", exam: "IGCSE", goal: "exam" }), cardSources: sources(calls) }, { teachers: ["aria", "zara", "kai"] });
  assert.deepEqual(calls.sort(), ["lesson", "teaching"]);
  assert.equal(r.reply, "Which parts have you met before?");
  assert.equal(r.ui?.kind === "options" && r.ui.about, "known");
  assert.equal(r.slots.card?.pending.length, 4, "parts, depth, practice, teacher (no meaning, no goal: the request said it)");
  // The next turn: a tapped chip answers it with NO model call.
  const r2 = await runPlannerTurn(turn(r.slots, { text: "Limiting factors", choice: ["Limiting factors"], about: "known", offered: PARTS.map((p) => p.label) }, [{ role: "student", text: "photosynthesis for my igcse exam" }, { role: "aria", text: r.reply }]), { complete: noModel, cardSources: sources([]) }, { teachers: ["aria", "zara", "kai"] });
  assert.equal(r2.reply, "Nice. One quick check on that. Which is a limiting factor?");
});

test("the card done and nothing missing: the plan is ready without the model", async () => {
  const c = withTeaching(lessonCard({ topic: "P", parts: PARTS }), [], ["aria", "zara", "kai"], null);
  const slots: PlannerSlots = { mode: "lesson", topic: "P", request: "p", level: "IGCSE", goal: "exam", known: { allNew: true, parts: [] }, practice: "some", card: { ...c, pending: c.pending.slice(-1) } };
  const r = await runPlannerTurn(turn(slots, { text: "Zara", choice: ["zara"], about: "other" }, [{ role: "aria", text: "Who would you like to learn with?" }]), { complete: noModel, cardSources: sources([]) }, { teachers: ["aria", "zara", "kai"] });
  assert.equal(r.ui?.kind, "ready");
  assert.equal(r.slots.teacher, "zara");
});

test("without the card's writers (old servers, other tests) the agent plans alone", async () => {
  const r = await runPlannerTurn(turn({ mode: "lesson", topic: "T", level: "A Level", goal: "understand", known: { allNew: true, parts: [] } }, { text: "hi" }), { complete: noModel });
  assert.match(r.reply, /Who would you like to learn with/);
});

test("a reference file: once strict/reference and the part are settled, the card's questions start (strict asks none)", async () => {
  const att = { id: "f1", kind: "pdf" as const, name: "notes.pdf", title: "Cells", sections: ["Membrane", "Nucleus"], purpose: "teach-from" as const };
  const scripted: Complete = async () => ({ content: null, toolCalls: [
    { id: "s", name: "set_plan", arguments: JSON.stringify({ topic: "Cells", source: { attachmentId: "f1", fidelity: "reference", scope: { kind: "whole" } } }) },
    { id: "a", name: "ask_student", arguments: JSON.stringify({ reply: "Anything else?", question: "Else", about: "other", options: [{ label: "x" }, { label: "y" }] }) },
  ], costUsd: 0.0004 });
  const calls: string[] = [];
  const r = await runPlannerTurn({ slots: { mode: "lesson", request: "teach me from my notes", source: { attachmentId: "f1" } }, attachments: [att], history: [{ role: "aria", text: "How should I use it?" }], message: { text: "Use it as a reference, the whole thing" } }, { complete: scripted, cardSources: sources(calls) }, { teachers: ["aria", "zara", "kai"] });
  assert.equal(r.reply, "Which parts have you met before?");
  assert.ok(calls.includes("lesson") && !calls.includes("teaching"), "a whole reference file: no teaching questions, as startIntake");
  const strict: Complete = async () => ({ content: null, toolCalls: [
    { id: "s", name: "set_plan", arguments: JSON.stringify({ topic: "Cells", source: { attachmentId: "f1", fidelity: "strict", scope: { kind: "whole" } } }) },
    { id: "a", name: "ask_student", arguments: JSON.stringify({ reply: "Who would you like to learn with?", question: "Teacher", about: "teacher", options: [{ label: "Aria", value: "aria" }, { label: "Kai", value: "kai" }] }) },
  ], costUsd: 0.0004 });
  const r2 = await runPlannerTurn({ slots: { mode: "lesson", request: "teach me from my notes", source: { attachmentId: "f1" } }, attachments: [att], history: [{ role: "aria", text: "How should I use it?" }], message: { text: "Strictly" } }, { complete: strict, cardSources: sources([]) }, { teachers: ["aria", "zara", "kai"] });
  assert.equal(r2.slots.card, undefined);
  assert.match(r2.reply, /Who would you like/);
});

/* ── QA round 4 (2026-11-29) ─────────────────────────────────────────────────────────────────────────────── */
import { guardInferred, levelFromFiles } from "../planner/worksheet";
import { mentionsAFile } from "../planner/agent";
import { markSaid } from "../planner/card";
import { curriculumInText } from "../lessonIntent";

test("guessed must-haves are dropped unless their words speak of them", () => {
  const g = guardInferred({ source: { attachmentId: "f", fidelity: "reference" }, practice: "some", teacher: "kai", topic: "T" }, "what does figure 3 show");
  assert.deepEqual(g, { source: { attachmentId: "f" }, topic: "T" });
  const kept = guardInferred({ source: { attachmentId: "f", fidelity: "strict" }, practice: "none", teacher: "zara" }, "strictly from the pages, no checks, with Zara");
  assert.equal((kept.source as { fidelity?: string }).fidelity, "strict");
  assert.equal(kept.practice, "none");
  assert.equal(kept.teacher, "zara");
});

test("a file's own level beats the profile's", () => {
  assert.equal(levelFromFiles([{ id: "a", kind: "pdf", name: "notes.pdf", title: "IGCSE Biology: enzymes" }], curriculumInText), "Cambridge IGCSE");
  assert.equal(levelFromFiles([{ id: "a", kind: "pdf", name: "notes.pdf", title: "Enzymes" }], curriculumInText), undefined);
});

test("words about a file they have not added", () => {
  assert.ok(mentionsAFile("give me questions like this"));
  assert.ok(mentionsAFile("teach me strictly from my notes"));
  assert.ok(!mentionsAFile("teach me about photosynthesis"));
});

test("every step is still asked (owner: exactly as before); what their words said is marked on its chip", () => {
  const opts = { subtopics: ["A", "B"], levels: [], suggestion: { count: 8, mix: { easy: 3, medium: 3, hard: 2 }, styles: ["short" as const], minutes: null } };
  const said: PlannerSlots = { mode: "practice", topic: "T", level: "IGCSE", count: 5, difficulty: "easy", styles: ["mcq"] };
  const c = practiceCard("T", opts, said);
  assert.deepEqual(c.pending.map((i) => i.kind), ["material", "level", "topics", "count", "difficulty", "styles", "time"]);
  const count = c.pending.find((i) => i.kind === "count")!;
  assert.deepEqual(markSaid(count, count.options, said).filter((o) => /As you said/.test(o.description ?? "")).map((o) => o.label), ["5 questions"].filter(() => count.options.some((o) => o.value === "5")));
  const styles = c.pending.find((i) => i.kind === "styles")!;
  assert.deepEqual(markSaid(styles, styles.options, said).filter((o) => /As you said/.test(o.description ?? "")).map((o) => o.value), ["mcq"]);
});

test("the upload card first; Start now refuses no subject; a practice file placed by their words", async () => {
  const up = await runPlannerTurn(turn({ mode: "practice" }, { text: "give me questions like this" }), { complete: noModel, cardSources: sources([]) });
  assert.equal(up.ui?.kind, "upload");
  assert.equal(up.ui?.kind === "upload" && up.ui.purpose, "example-questions");
  const none = await runPlannerTurn(turn({ mode: "lesson", request: "asdfgh kkk" }, { text: "", startNow: true }), { complete: noModel });
  assert.notEqual(none.ui?.kind, "ready");
  const att = { id: "p1", kind: "photos" as const, name: "sheet.jpg", purpose: "teach-from" as const };
  const like = await runPlannerTurn({ slots: { mode: "practice", topic: "Quadratics" }, attachments: [att], history: [], message: { text: "8 questions like this", attachmentId: "p1" } }, { complete: extractOnly({ count: 8 }) });
  assert.equal(like.slots.exampleAttachmentId, "p1");
  assert.equal(like.slots.source, undefined);
  const notes = await runPlannerTurn({ slots: { mode: "practice", topic: "Enzymes" }, attachments: [att], history: [], message: { text: "test me on these notes", attachmentId: "p1" } }, { complete: extractOnly({}) });
  assert.equal(notes.slots.source?.attachmentId, "p1");
  assert.equal(notes.slots.source?.fidelity, undefined);
});

test("with a PDF attached, an upload card offers only the phone's QR (owner 2026-11-30: no second PDF)", async () => {
  const pdf = { id: "f1", kind: "pdf" as const, name: "notes.pdf", purpose: "teach-from" as const };
  const offer: Complete = async () => ({ content: null, toolCalls: [{ id: "o", name: "offer_upload", arguments: JSON.stringify({ reply: "Add the other pages too?", prompt: "More pages", accept: ["file", "phone"], purpose: "teach-from" }) }], costUsd: 0 });
  const withPdf = await runPlannerTurn({ slots: { mode: "lesson", request: "x", source: { attachmentId: "f1", fidelity: "strict", scope: { kind: "whole" } } }, attachments: [pdf], history: [{ role: "aria", text: "?" }], message: { text: "I have more pages" } }, { complete: offer });
  assert.deepEqual(withPdf.ui?.kind === "upload" && withPdf.ui.accept, ["phone"]);
  const photos = { ...pdf, kind: "photos" as const };
  const withPhotos = await runPlannerTurn({ slots: { mode: "lesson", request: "x", source: { attachmentId: "f1", fidelity: "strict", scope: { kind: "whole" } } }, attachments: [photos], history: [{ role: "aria", text: "?" }], message: { text: "I have more pages" } }, { complete: offer });
  assert.deepEqual(withPhotos.ui?.kind === "upload" && withPhotos.ui.accept, ["file", "phone"]);
});

/* ── QA 2026-11-30 (BUG-01, 05, 07, 17, 18; BUG-02 16 the page's reply guard) ─────────────────────────────────── */
import { wantsToStart } from "../planner/agent";
import { cleanPlannerResponse, cleanUi } from "../../components/planner/response";

test("BUG-01: what their words said is the FIRST chip, so tapping through keeps 8 / hard / IGCSE", () => {
  const opts = { subtopics: ["Factorising"], levels: ["Cambridge IGCSE Mathematics (0580)"], suggestion: { count: 5, mix: { easy: 3, medium: 1, hard: 1 }, styles: ["short" as const], minutes: 20 } };
  let slots: PlannerSlots = { mode: "practice", topic: "Quadratic equations", level: "IGCSE", count: 8, difficulty: "hard", styles: ["mcq"], minutes: null };
  slots = { ...slots, card: practiceCard("Quadratic equations", opts, slots) };
  const firstChip = () => {
    const ui = cardUi(slots.card!, slots)!.ui;
    assert.equal(ui.kind, "options");
    return ui.kind === "options" ? ui.options[0] : { label: "" };
  };
  for (let i = 0; i < 6; i++) {
    const o = firstChip();
    slots = answerCard(slots, { text: o.label, choice: [o.value ?? o.label] }).slots;
  }
  assert.equal(slots.level, "IGCSE");
  assert.equal(slots.count, 8);
  assert.equal(slots.difficulty, "hard");
  assert.deepEqual(slots.styles, ["mcq"]);
  assert.equal(slots.minutes, null);
});

test("BUG-01: a count they said that no chip offers is offered first", () => {
  const c = practiceCard("T", { subtopics: [], levels: [], suggestion: null } as never, { mode: "practice" });
  const count = c.pending.find((i) => i.kind === "count")!;
  const out = markSaid(count, count.options, { mode: "practice", count: 12 });
  assert.equal(out[0].label, "12 questions");
  assert.match(out[0].description ?? "", /As you said/);
});

test("BUG-01: a lesson's Kai and 'lots of checks' come first on their questions", () => {
  const c = card();
  const slots: PlannerSlots = { mode: "lesson", topic: "Photosynthesis", teacher: "kai", practice: "lots", card: { ...c, pending: c.pending.filter((i) => i.kind === "teaching").slice(1) } };
  const practice = cardUi(slots.card!, slots)!.ui;
  assert.equal(practice.kind === "options" && practice.about, "practice", "BUG-17: tagged with what it settles");
  assert.match(practice.kind === "options" ? practice.options[0].label : "", /lots/i);
  const teacher = cardUi({ ...slots.card!, pending: slots.card!.pending.slice(1) }, slots)!.ui;
  assert.equal(teacher.kind === "options" && teacher.about, "teacher");
  assert.equal(teacher.kind === "options" ? teacher.options[0].value : "", "kai");
});

test("BUG-18: a remembered teacher is not marked 'As you said'", () => {
  const c = card();
  const slots: PlannerSlots = { mode: "lesson", topic: "P", teacher: "zara", card: { ...c, pending: c.pending.slice(-1) } };
  const ui = cardUi(slots.card!, slots, { remembered: "zara" })!.ui;
  assert.ok(ui.kind === "options" && !ui.options.some((o) => /As you said/.test(o.description ?? "")));
});

test("BUG-05: a part their words placed ('base cases confuse me') is not a chip and stays shaky", () => {
  const parts: IntakePart[] = [
    { id: "a", label: "Recursive calls", check: null },
    { id: "b", label: "Base cases", check: null },
    { id: "c", label: "The call stack", check: null },
  ];
  const c = lessonCard({ topic: "Recursion", parts });
  let slots: PlannerSlots = { mode: "lesson", topic: "Recursion", known: { allNew: false, parts: [{ label: "base case", status: "shaky" }] }, card: c };
  const ui = cardUi(slots.card!, slots)!.ui;
  assert.ok(ui.kind === "options" && !ui.options.some((o) => /base case/i.test(o.label)));
  slots = answerCard(slots, { text: "Recursive calls", choice: ["Recursive calls"] }).slots;
  assert.deepEqual(slots.known!.parts.find((p) => /base/i.test(p.label))?.status, "shaky");
  assert.equal(slots.known!.parts.find((p) => p.label === "Recursive calls")?.status, "known");
});

test("BUG-01 (FUN-07): typed 'just start please, a few checks' starts the plan, with some checks", async () => {
  assert.ok(wantsToStart("just start please, a few checks"));
  assert.ok(wantsToStart("let's go"));
  assert.ok(!wantsToStart("let's start with the basics"));
  assert.ok(!wantsToStart("start from the definition"));
  const c = card();
  const slots: PlannerSlots = { mode: "lesson", topic: "Photosynthesis", request: "photosynthesis", level: "IGCSE", goal: "exam", card: { ...c, pending: c.pending.filter((i) => i.kind === "teaching") } };
  const r = await runPlannerTurn(turn(slots, { text: "just start please, a few checks" }, [{ role: "aria", text: "How deep?" }]), { complete: extractOnly({ practice: "some" }), cardSources: sources([]) }, { teachers: ["aria", "zara", "kai"] });
  assert.equal(r.ui?.kind, "ready");
  assert.equal(r.slots.practice, "some");
});

test("BUG-02/16: malformed replies are made safe or refused, never drawn as they are", () => {
  const prev: PlannerSlots = { mode: "lesson", topic: "T" };
  assert.equal(cleanUi({ kind: "options", options: "nope" }), undefined);
  assert.deepEqual(cleanUi({ kind: "options", options: [null, { value: "a" }, { label: "Real" }] }), { kind: "options", question: "", options: [{ label: "Real" }], allowOther: true });
  assert.deepEqual(cleanUi({ kind: "ready" }), { kind: "ready", summary: "Your plan is ready." });
  assert.deepEqual(cleanUi({ kind: "upload" }), { kind: "upload", prompt: "Add your pages", accept: ["file", "phone"], purpose: "teach-from" });
  const many = cleanUi({ kind: "options", options: Array.from({ length: 17 }, (_, i) => ({ label: `o${i}` })) });
  assert.equal(many?.kind === "options" && many.options.length, 12);
  assert.throws(() => cleanPlannerResponse({}, "lesson", prev));
  assert.throws(() => cleanPlannerResponse({ reply: 42 }, "lesson", prev));
  assert.deepEqual(cleanPlannerResponse({ reply: "Hi", slots: null }, "lesson", prev).slots, prev);
  const known = cleanPlannerResponse({ reply: "Hi", slots: { mode: "lesson", known: { parts: "oops" } } }, "lesson", prev).slots;
  assert.ok(!known.known || Array.isArray(known.known.parts));
});

test("practice: the material step opens the upload card, and the added pages are the test's material (owner, 2026-11-30)", async () => {
  const opts = { subtopics: ["Factorising"], levels: ["Cambridge IGCSE"], suggestion: { count: 8, mix: { easy: 3, medium: 3, hard: 2 }, styles: ["short" as const], minutes: 40 } };
  const card = practiceCard("Quadratics", opts, { mode: "practice", topic: "Quadratics" });
  const slots: PlannerSlots = { mode: "practice", topic: "Quadratics", card };
  // "Scan pages with my phone": the phone upload card, no model call.
  const scan = await runPlannerTurn({ slots, attachments: [], history: [], message: { text: "Scan pages with my phone", choice: ["phone"] } }, { complete: noModel, cardSources: sources([]) });
  assert.equal(scan.ui?.kind, "upload");
  assert.deepEqual(scan.ui?.kind === "upload" && scan.ui.accept, ["phone"]);
  // The pages arrive: they are the source, and the next card question (the level) follows — no model call.
  const att = { id: "p1", kind: "photos" as const, name: "pages.jpg", purpose: "teach-from" as const };
  const added = await runPlannerTurn({ slots: scan.slots, attachments: [att], history: [], message: { text: "", attachmentId: "p1" } }, { complete: noModel, cardSources: sources([]) });
  assert.equal(added.slots.source?.attachmentId, "p1");
  assert.equal(added.slots.card?.pending[0]?.kind, "level");
  // "No, just the topic": straight on to the level.
  const none = answerCard(slots, { text: "No, just the topic", choice: ["none"] });
  assert.equal(none.upload, undefined);
  assert.equal(none.slots.card?.pending[0]?.kind, "level");
});
