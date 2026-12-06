import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actionOf, afterAnswerOptions, cleanWrapUpReply, lectureDigest, lectureParts, nextStepOptions, openingLine, partOf, partOptions,
  sanitizeWrapUpRequest, understoodOptions,
} from "../wrapup/wrapup";

/* After the lecture, a chat (owner, 2026-12-06): the scripted steps, the digest, and the model's reply checked. */

const beats = [
  { title: "What a hash table is", conceptId: "c1", keyClaims: ["A hash table stores keys in slots"], script: "A hash table is like lockers." },
  { title: "What a hash table is", conceptId: "c1", keyClaims: ["A hash function picks the slot"], script: "The hash function picks one." },
  { title: "Quick check", slideKind: "quiz", script: "Which slot?" },
  { title: "Open addressing", conceptId: "c2", keyClaims: ["A collision moves to the next free slot"], script: "When two keys collide we probe." },
];

test("the opening asks if it made sense, and says where a stopped lecture stopped", () => {
  assert.match(openingLine({ topic: "Hash tables" }), /finished Hash tables.*make sense\?/);
  assert.match(openingLine({ topic: "Hash tables", stoppedAt: { part: 2, of: 5 } }), /stopped at part 2 of 5/);
  assert.equal(understoodOptions().length, 3);
});

test("next steps are the old end screen's choices, only those the page can do", () => {
  const all = nextStepOptions({ can: { practice: true, deeper: true, replay: true, mindmap: true, summary: true, home: true } });
  assert.deepEqual(all.map((o) => o.label), ["Practice sheet", "Go deeper", "Replay", "Mind map", "One-slide summary", "I'm done for now"]);
  const course = nextStepOptions({ can: { next: true, home: true }, nextLabel: "Next: Lesson 2 of 4" });
  assert.equal(course[0].label, "Next: Lesson 2 of 4");
  for (const o of all) assert.ok(actionOf(o.value), o.value);
  assert.equal(actionOf("action:explode"), null);
});

test("parts: one per concept, quiz boards left out, each starting at its first board", () => {
  const parts = lectureParts(beats);
  assert.deepEqual(parts.map((p) => [p.title, p.index]), [["What a hash table is", 0], ["Open addressing", 3]]);
  assert.deepEqual(parts[0].claims, ["A hash table stores keys in slots", "A hash function picks the slot"]);
  assert.match(parts[0].said, /lockers.*picks one/);
  assert.equal(partOf(partOptions(parts)[1].value, parts)?.title, "Open addressing");
  const digest = lectureDigest(parts);
  assert.match(digest, /Part 2: Open addressing/);
  assert.ok(lectureDigest(Array.from({ length: 200 }, (_, i) => ({ title: `T${i}`, index: i, claims: ["x".repeat(200)], said: "y".repeat(400) }))).length <= 7000);
  assert.ok(afterAnswerOptions(parts[1], "Linear probing").some((o) => o.value === "replay:3"));
});

test("the model's reply is checked: known kinds kept, a bad part or action dropped, plain text becomes an answer", () => {
  assert.deepEqual(cleanWrapUpReply('{"kind":"answer","reply":"Because…","part":2}', 2), { kind: "answer", reply: "Because…", part: 2 });
  assert.deepEqual(cleanWrapUpReply({ kind: "answer", reply: "Hi", part: 9 }, 2), { kind: "answer", reply: "Hi" });
  assert.deepEqual(cleanWrapUpReply({ kind: "lesson", reply: "Let's plan it.", lessonTopic: "Tries" }, 2), { kind: "lesson", reply: "Let's plan it.", lessonTopic: "Tries" });
  assert.deepEqual(cleanWrapUpReply({ kind: "action", reply: "Sure.", action: "rm -rf" }, 2), { kind: "answer", reply: "Sure." });
  assert.deepEqual(cleanWrapUpReply("Just words", 2), { kind: "answer", reply: "Just words" });
  assert.equal(cleanWrapUpReply({ kind: "answer" }, 2), null);
});

test("the request is bounded and keeps only what the server reads", () => {
  assert.equal(sanitizeWrapUpRequest({ message: "  " }), null);
  const r = sanitizeWrapUpRequest({ message: "why?", topic: "T", parts: [{ title: "A", index: 2, claims: ["c", 5] }, { nope: 1 }], history: [{ role: "system", text: "x" }, { role: "student", text: "hi" }] });
  assert.deepEqual(r?.parts, [{ title: "A", index: 2, claims: ["c"], said: "" }]);
  assert.deepEqual(r?.history, [{ role: "student", text: "hi" }]);
});
