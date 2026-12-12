import test from "node:test";
import assert from "node:assert/strict";
import { capFor, coverage, displayNumber, eligible, enforceTemplateRules, finalizeTemplate, findPhrase, momentTime, parseSpokenNumber, withoutBoardTemplate } from "../canvas/boardTemplates";
import type { BoardTemplateChoice, CanvasBoardSpec, CanvasPlanBeat, IllustrationStage } from "../canvas/types";

/* Board templates (owner, 2026-12-10): chosen by an agent, checked against the narration, timed to the words. */

const beat = (id: string, stage: string, extra: Partial<CanvasPlanBeat> = {}) => ({ id, stage, title: id, script: "", ...extra }) as unknown as CanvasPlanBeat;
const flowSpec = (): Pick<CanvasBoardSpec, "stage" | "notes" | "heading"> => ({
  heading: "The water cycle",
  notes: [],
  stage: { kind: "flow", arrangement: "cycle", nodes: [{ id: "sea", label: "Sea", s: 1 }, { id: "clouds", label: "Clouds", s: 2 }, { id: "land", label: "Land", s: 3 }], arrows: [{ id: "a1", from: "sea", to: "clouds", s: 2, label: "evaporation" }] },
} as never);

test("which boards may take which template", () => {
  assert.equal(eligible("drawn", beat("1", "flow")), true);
  assert.equal(eligible("drawn", beat("1", "equation")), false);
  assert.equal(eligible("opener", beat("1", "illustration")), true);
  assert.equal(eligible("opener", beat("1", "flow")), false);
  assert.equal(eligible("opener", beat("1", "illustration", { mathsPicture: true })), false);
  assert.equal(eligible("key-idea", beat("1", "flow")), true);
  assert.equal(eligible("key-idea", beat("1", "code")), false, "a code board's code is the lesson");
  assert.equal(eligible("timeline", beat("1", "illustration")), false, "a picture is not thrown away for a timeline");
  assert.equal(eligible("quote", beat("1", "flow", { course: true } as never)), false, "course lessons keep their own rules");
});

test("limits per lecture, never twice in a row, openers only where a part begins", () => {
  const beats = ["illustration", "flow", "flow", "compare", "illustration", "flow", "illustration", "flow"].map((s, i) => beat(`b${i}`, s));
  const choose = new Map<string, BoardTemplateChoice>([
    ["b0", { kind: "opener", subtitle: "x" }],
    ["b1", { kind: "drawn" }],
    ["b2", { kind: "drawn" }],
    ["b3", { kind: "key-idea", lines: ["a"], marks: [] }],
    ["b4", { kind: "opener", subtitle: "y" }],
    ["b5", { kind: "key-idea", lines: ["b"], marks: [] }],
    ["b6", { kind: "opener", subtitle: "z" }],
    ["b7", { kind: "key-idea", lines: ["c"], marks: [] }],
  ]);
  const { beats: out, dropped } = enforceTemplateRules(beats, choose);
  assert.deepEqual(out.map((b) => b.boardTemplate?.kind ?? "-"), ["opener", "drawn", "drawn", "key-idea", "opener", "key-idea", "-", "-"]);
  assert.ok(dropped.some((d) => d.startsWith("#b6 opener")), "a third opener is over the limit");
  assert.ok(dropped.some((d) => d.startsWith("#b7 key-idea")), "two key ideas in eight boards is the limit");
  assert.equal(capFor("key-idea", 12), 3);
  // Same template twice in a row is refused (the drawn pen excepted).
  const two = enforceTemplateRules([beat("a", "flow"), beat("b", "compare")], new Map([["a", { kind: "key-idea", lines: ["x"], marks: [] }], ["b", { kind: "key-idea", lines: ["y"], marks: [] }]] as Array<[string, BoardTemplateChoice]>));
  assert.deepEqual(two.beats.map((b) => b.boardTemplate?.kind ?? "-"), ["key-idea", "-"]);
});

test("numbers as Aria says them", () => {
  assert.equal(parseSpokenNumber("one hundred thousand"), 100000);
  assert.equal(parseSpokenNumber("100,000"), 100000);
  assert.equal(parseSpokenNumber("1.5 million"), 1500000);
  assert.equal(parseSpokenNumber("seventy-two"), 72);
  assert.equal(parseSpokenNumber("about 45%"), 45);
  assert.equal(parseSpokenNumber("several"), null);
  assert.equal(displayNumber("100,000", 100000), "100,000");
  assert.equal(displayNumber("one hundred thousand", 100000), "100,000");
  assert.equal(displayNumber("1.5 million", 1.5e6), "1.5 million");
  assert.equal(displayNumber("45%", 45), "45%");
  assert.equal(displayNumber("1914", 1914), "1914", "a year is not grouped");
});

test("phrases are found where they are said; coverage measures what is in the narration", () => {
  const s = ["Water moves in a cycle.", "The sun heats the sea, and water evaporates."];
  const at = findPhrase(s, "evaporates")!;
  assert.equal(at.s, 1);
  assert.ok(at.at > 0.6);
  assert.equal(findPhrase(s, "glacier"), null);
  assert.ok(coverage("sun heats the sea", s.join(" ")) === 1);
  assert.ok(coverage("glaciers melt quickly", s.join(" ")) < 0.5);
});

test("drawn: each element appears where its name is said; an arrow not before both its ends", () => {
  const script = "Water moves round in a cycle. The sun heats the sea. High up, the vapour forms clouds by evaporation. Rain falls on the land.";
  const marks = [
    { type: "node", id: "sea", s: 1, label: "Sea" },
    { type: "node", id: "clouds", s: 2, label: "Clouds" },
    { type: "arrow", id: "a1", s: 2, label: "evaporation" },
    { type: "node", id: "land", s: 3, label: "Land" },
    { type: "note", id: "n1", s: 1, lines: ["Sun heats the sea"] },
    { type: "note", id: "n2", s: 2, lines: ["Clouds form"] },
    { type: "note", id: "n3", s: 2, lines: ["Evaporation lifts water"] },
  ];
  const r = finalizeTemplate({ choice: { kind: "drawn" }, script, spec: flowSpec(), marks });
  assert.ok("template" in r && r.template.kind === "drawn");
  const d = (r as { template: { drawAt: Record<string, number> } }).template.drawAt;
  assert.ok(d.sea > 0.5, "the sea is drawn at 'sea', near the end of its sentence");
  assert.ok(d.clouds > 0.3);
  assert.ok(d.a1 >= d.clouds, "the arrow waits for the clouds");
  assert.equal(d.n1, undefined, "a sentence's first note is written as the sentence starts (her voice waits for it)");
  assert.equal(d.n2, undefined);
  assert.ok(d.n3 > 0.5, "a second note on the same sentence waits for its own words, not all at once");
  // Every sentence starts with something written (her voice waits for it to begin), and nothing waits past 70% of
  // its sentence: the IELTS lecture held her voice 3 to 5 s on 30 of 98 sentences (2026-12-10).
  assert.equal(d.land, undefined, "the land is the only mark on its sentence: it is up as the sentence starts");
  assert.ok(Object.values(d).every((v) => v <= 0.7), "the pen has the last 30% of the sentence to finish");
  const no = finalizeTemplate({ choice: { kind: "drawn" }, script, spec: { ...flowSpec(), stage: { kind: "equation" } as never } });
  assert.ok("reason" in no);
});

test("timeline: only dates Aria says; needs three; in the order said", () => {
  const script = "The war lasted four years. It began in 1914. In 1916 the Battle of the Somme was fought. In 1917 the United States joined. The Armistice came in November 1918.";
  const r = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "1918", label: "Armistice" }, { date: "1914", label: "War begins" }, { date: "1916", label: "Battle of the Somme" }, { date: "1917", label: "United States joins" }, { date: "1920", label: "League of Nations" }] }, script, spec: flowSpec() });
  assert.ok("template" in r && r.template.kind === "timeline");
  const ev = (r as { template: { events: Array<{ date: string; s: number }> } }).template.events;
  assert.deepEqual(ev.map((e) => e.date), ["1914", "1916", "1917", "1918"], "1920 is not said; the rest in spoken order");
  const short = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "1914", label: "War begins" }, { date: "1999", label: "x" }] }, script, spec: flowSpec() });
  assert.ok("reason" in short);
});

test("timeline: events are placed in time order and appear when said; words alone are not a date", () => {
  // The universe's narration (2026-12-10) said 380,000 years before it said 13.8 billion years ago.
  const script = "The universe is old. Its first light was released 380,000 years after it began. It began 13.8 billion years ago. The first stars formed hundreds of millions of years later. In 1965 that first light was discovered.";
  const r = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "13.8 billion years ago", label: "The universe began" }, { date: "380,000 years after", label: "First light released" }, { date: "hundreds of millions of", label: "First stars formed" }, { date: "1965", label: "First light discovered" }] }, script, spec: flowSpec() });
  assert.ok("template" in r && r.template.kind === "timeline");
  const ev = (r as { template: { events: Array<{ date: string; s: number }> } }).template.events;
  assert.deepEqual(ev.map((e) => e.date), ["13.8 billion years ago", "380,000 years", "1965"], "time order kept, the trailing 'after' trimmed, words-only dropped");
  assert.deepEqual(ev.map((e) => e.s), [2, 1, 4], "each still appears where it is said");
  // Real years are put in order even when listed out of order.
  const ww = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "1918", label: "Armistice" }, { date: "1914", label: "War begins" }, { date: "1916", label: "The Somme" }] }, script: "The war begins in 1914. The Somme was in 1916. The Armistice came in 1918.", spec: flowSpec() });
  assert.deepEqual((ww as { template: { events: Array<{ date: string }> } }).template.events.map((e) => e.date), ["1914", "1916", "1918"]);
  // A said range is one date, and a small number said as a word is a date (Gettysburg and the universe, 2026-12-10).
  const gb = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "1776", label: "Declaration of Independence issued" }, { date: "July 1 to July 3, 1863", label: "Battle of Gettysburg" }, { date: "November 19, 1863", label: "Lincoln spoke at Gettysburg" }] }, script: "On November 19, 1863, Lincoln spoke at Gettysburg. The Battle of Gettysburg was fought from July 1 to July 3, 1863. It points back to 1776, when the Declaration of Independence was issued.", spec: flowSpec() });
  assert.deepEqual((gb as { template: { events: Array<{ date: string }> } }).template.events.map((e) => e.date), ["1776", "July 1 to July 3, 1863", "November 19, 1863"]);
  const now = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "13.8 billion years ago", label: "The beginning" }, { date: "380,000 years after the", label: "Oldest light released" }, { date: "zero years ago", label: "The present" }] }, script, spec: flowSpec() });
  assert.ok(!("template" in now), "'zero years ago' is not said in this narration, so only two dates remain");
  const nowSaid = finalizeTemplate({ choice: { kind: "timeline", events: [{ date: "13.8 billion years ago", label: "The universe began" }, { date: "380,000 years after the", label: "First light released" }, { date: "zero years ago", label: "The present" }] }, script: `${script} The present is at zero years ago.`, spec: flowSpec() });
  assert.deepEqual((nowSaid as { template: { events: Array<{ date: string }> } }).template.events.map((e) => e.date), ["13.8 billion years ago", "380,000 years", "zero years ago"]);
});

test("big number: the number must be said; shown as said; counted from where it is said", () => {
  const script = "Your heart never takes a day off. It beats about one hundred thousand times every day. That is roughly seventy beats a minute.";
  const r = finalizeTemplate({ choice: { kind: "big-number", said: "one hundred thousand", label: "beats every day", working: "seventy beats a minute" }, script, spec: flowSpec() });
  assert.ok("template" in r && r.template.kind === "big-number");
  const t = (r as { template: { value: number; display: string; at: { s: number }; working?: string } }).template;
  assert.equal(t.value, 100000);
  assert.equal(t.display, "100,000");
  assert.equal(t.at.s, 1);
  assert.equal(t.working, "seventy beats a minute");
  assert.ok("reason" in finalizeTemplate({ choice: { kind: "big-number", said: "two million", label: "beats every day" }, script, spec: flowSpec() }), "a number Aria never says is refused");
});

test("quote: read out word for word, named; written from its first word to its last", () => {
  const script = "In a letter to Robert Hooke, Isaac Newton wrote a famous line. If I have seen further, it is by standing on the shoulders of giants. He meant new ideas build on old ones.";
  const r = finalizeTemplate({ choice: { kind: "quote", text: "If I have seen further, it is by standing on the shoulders of giants.", who: "Isaac Newton", source: "letter to Robert Hooke" }, script, spec: flowSpec() });
  assert.ok("template" in r && r.template.kind === "quote");
  const t = (r as { template: { from: { s: number; at: number }; to: { s: number; at: number }; source?: string } }).template;
  assert.equal(t.from.s, 1);
  assert.equal(t.from.at, 0);
  assert.ok(t.to.at > 0.95);
  assert.equal(t.source, "letter to Robert Hooke");
  assert.ok("reason" in finalizeTemplate({ choice: { kind: "quote", text: "Knowledge is power, said someone wise.", who: "Francis Bacon" }, script, spec: flowSpec() }), "a quote not read out is refused");
});

test("key idea: the claim is the narration's; marks timed to their words", () => {
  const script = "Remember this one thing. The left ventricle has the thickest wall in the heart. It must push blood around the whole body.";
  const r = finalizeTemplate({ choice: { kind: "key-idea", lines: ["Left ventricle:", "thickest wall", "→ pumps blood to the whole body"], marks: [{ phrase: "thickest wall", style: "underline" }, { phrase: "whole body", style: "circle" }] }, script, spec: flowSpec() });
  assert.ok("template" in r && r.template.kind === "key-idea");
  const m = (r as { template: { marks: Array<{ line: number; s: number; style: string }> } }).template.marks;
  assert.deepEqual(m.map((x) => [x.line, x.s, x.style]), [[1, 1, "underline"], [2, 2, "circle"]]);
  assert.ok("reason" in finalizeTemplate({ choice: { kind: "key-idea", lines: ["Mitochondria make energy"], marks: [{ phrase: "energy", style: "underline" }] }, script, spec: flowSpec() }));
});

test("opener and callouts need their picture; callout cards take the notes said with each part", () => {
  const pic: IllustrationStage = { kind: "illustration", subject: "a trench", src: "/x", labels: [], parts: [], motion: { template: "spotlight", words: [8, 9, 9], keyframes: [{ sentence: 1, target: "Duckboards", label: true, at: 0.3 }, { sentence: 2, target: "Trench foot", label: true, at: 0.6 }] } };
  const spec = { heading: "Mud, disease and danger", notes: [{ id: "n1", text: "Duckboards: a dry path over mud", s: 1 }, { id: "n2", text: "Wet boots caused trench foot", s: 2 }], stage: pic };
  const script = "Life in the trenches was wet and cold. Soldiers walked on duckboards over the mud. Weeks in wet boots caused trench foot.";
  const c = finalizeTemplate({ choice: { kind: "callouts" }, script, spec });
  assert.ok("template" in c && c.template.kind === "callouts");
  const cards = (c as { template: { cards: Array<{ part: string; note?: string }> } }).template.cards;
  assert.deepEqual(cards.map((x) => [x.part, x.note]), [["Duckboards", "A dry path over mud"], ["Trench foot", "Wet boots caused trench foot"]]);
  // The real trench board (2026-12-09): a note is never repeated on a second card, nor its part's name on its own card.
  const trench = finalizeTemplate({
    choice: { kind: "callouts" },
    script: "Rain flooded the trench. Duckboards kept boots above standing water. Poison gas came in 1915.",
    spec: { heading: "Mud", notes: [{ id: "a", text: "Duckboards above water", s: 1 }, { id: "b", text: "Gas masks issued", s: 2 }], stage: { ...pic, motion: { template: "spotlight", words: [4, 6, 5], keyframes: [{ sentence: 1, target: "Duckboards", label: true, at: 0 }, { sentence: 1, target: "Standing water", label: true, at: 0.8 }, { sentence: 2, target: "Gas mask", label: true, at: 0.3 }] } } },
  });
  const tc = (trench as { template: { cards: Array<{ part: string; note?: string }> } }).template.cards;
  assert.deepEqual(tc.map((x) => [x.part, x.note ?? null]), [["Duckboards", "Above water"], ["Standing water", null], ["Gas mask", "Gas masks issued"]]);
  const o = finalizeTemplate({ choice: { kind: "opener", subtitle: "Wet, cold and dangerous" }, script, spec });
  assert.ok("template" in o && o.template.kind === "opener");
  assert.ok("reason" in finalizeTemplate({ choice: { kind: "opener", subtitle: "Life in the trenches" }, script, spec: { ...spec, stage: { ...pic, src: undefined } } }));
  assert.ok("reason" in finalizeTemplate({ choice: { kind: "drawn-on" }, script, spec }), "drawn-on needs the picture's ink");
});

test("a board's template is dropped for players that do not play templates; moments sit on the sentence clock", () => {
  const spec = { v: 1, heading: "h", notes: [], cues: [], stage: { kind: "flow" }, template: { kind: "drawn", drawAt: {}, words: [3] } } as unknown as CanvasBoardSpec;
  assert.equal(withoutBoardTemplate(spec).template, undefined);
  const timings = [{ start: 0, end: 2 }, { start: 2.4, end: 6.4 }];
  assert.equal(momentTime(timings, { s: 1, at: 0 }), 2.4);
  assert.ok(Math.abs(momentTime(timings, { s: 1, at: 0.5 }) - (4.4 - 0.2)) < 1e-9);
});

test("the picture guard reads what a picture is OF, not what it must not have, and names what refused it", async () => {
  const { pictureRequestProblem } = await import("../canvas/visualPolicy");
  assert.equal(pictureRequestProblem("A cutaway of the human heart, no text or labels", ["left ventricle", "aorta"]), null);
  assert.equal(pictureRequestProblem("An unlabelled cross-section of a leaf without any lettering", ["stoma"]), null);
  assert.match(pictureRequestProblem("An exam question card about the heart", []) ?? "", /^words, symbols or an exam card \("question"\)/);
});
