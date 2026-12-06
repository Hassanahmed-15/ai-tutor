import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, chatGroup, cleanItem, cleanPatch, isChatId, listItemOf, newChatId, stoppedAtOf, type ChatDoc } from "../chats/types";
import { afterItems, lectureItem, planningItems } from "../chats/client";

/* Saved chats (owner, 2026-12-06): what is kept, each item once, in order; where a lecture stopped. */

const doc = (): ChatDoc => ({ id: "chat-1234567", userId: "u", title: "Hash tables", topic: "Hash tables", items: [], createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" });

test("ids: minted ids pass, odd ones do not", () => {
  assert.ok(isChatId(newChatId()));
  for (const bad of ["", "a b", "../x", "x".repeat(81), 5]) assert.ok(!isChatId(bad), String(bad));
});

test("items are checked: unknown roles, empty text and bad events dropped; text bounded", () => {
  assert.equal(cleanItem({ id: "m-123456", kind: "message", role: "system", text: "hi" }), null);
  assert.equal(cleanItem({ id: "m-123456", kind: "message", role: "aria", text: "  " }), null);
  assert.equal(cleanItem({ id: "m-123456", kind: "lecture", event: "exploded" }), null);
  const m = cleanItem({ id: "m-123456", kind: "message", role: "aria", text: "x".repeat(9000), stage: "planning", options: ["A", 3, "B"] });
  assert.ok(m && m.kind === "message" && m.text.length === 4000 && m.stage === "planning");
  assert.deepEqual(m && m.kind === "message" ? m.options : null, ["A", "B"]);
  const l = cleanItem({ id: "l-123456", kind: "lecture", event: "stopped", topic: "T", part: 3, of: 9, lectureId: "sess-abcdef" });
  assert.deepEqual(l && { ...l, at: "" }, { id: "l-123456", kind: "lecture", event: "stopped", at: "", topic: "T", lectureId: "sess-abcdef", part: 3, of: 9 });
});

test("a patch appends each item once, in order, and keeps the digest and lecture", () => {
  const a = cleanPatch({ items: [{ id: "m-aaaaaa", role: "aria", text: "Hi" }, { id: "m-bbbbbb", role: "student", text: "Yo" }], lectureId: "sess-abcdef", parts: [{ title: "P1", index: 0, claims: ["c"] }] });
  let d = applyPatch(doc(), a, "2026-12-02T00:00:00.000Z");
  d = applyPatch(d, cleanPatch({ items: [{ id: "m-bbbbbb", role: "student", text: "dup" }, { id: "m-cccccc", role: "aria", text: "Bye" }] }), "2026-12-03T00:00:00.000Z");
  assert.deepEqual(d.items.map((i) => i.id), ["m-aaaaaa", "m-bbbbbb", "m-cccccc"]);
  assert.equal(d.lectureId, "sess-abcdef");
  assert.equal(d.parts?.[0].title, "P1");
  assert.equal(d.updatedAt, "2026-12-03T00:00:00.000Z");
  assert.equal(applyPatch(d, {}, "2027-01-01T00:00:00.000Z").updatedAt, d.updatedAt, "nothing new: not moved up the list");
  assert.equal(listItemOf(d).preview, "Bye");
});

test("where a lecture stopped is read from its last card", () => {
  const items = [lectureItem("started", "T", "sess-abcdef"), lectureItem("stopped", "T", "sess-abcdef", { part: 4, of: 12 })];
  assert.deepEqual(stoppedAtOf(items), { part: 4, of: 12 });
  assert.equal(stoppedAtOf([...items, lectureItem("finished", "T", "sess-abcdef")]), null);
});

test("the page's chats become items: planning keeps her question and chips, the after-chat its words", () => {
  const p = planningItems([{ id: "a-1", role: "aria", text: "", ui: { kind: "options", question: "What's your level?", options: [{ label: "GCSE" }, { label: "A Level" }] } }, { id: "s-1", role: "student", text: "GCSE" }]);
  assert.deepEqual(p.map((i) => (i.kind === "message" ? [i.role, i.text, i.stage, i.options ?? null] : null)), [["aria", "What's your level?", "planning", ["GCSE", "A Level"]], ["student", "GCSE", "planning", null]]);
  assert.ok(p.every((i) => cleanItem(i)), "every item passes the server's check");
  const w = afterItems([{ id: "a-x", role: "aria", text: "Did it make sense?", ui: { options: [{ label: "Yes" }] } }, { id: "s-y", role: "student", text: "" }]);
  assert.equal(w.length, 1);
  assert.ok(cleanItem(w[0]));
});

test("list groups", () => {
  const now = new Date("2026-12-06T12:00:00");
  assert.equal(chatGroup("2026-12-06T08:00:00", now), "Today");
  assert.equal(chatGroup("2026-12-05T23:00:00", now), "Yesterday");
  assert.equal(chatGroup("2026-12-02T08:00:00", now), "Previous 7 days");
  assert.equal(chatGroup("2026-11-01T08:00:00", now), "Earlier");
});
