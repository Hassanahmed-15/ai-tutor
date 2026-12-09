import { test } from "node:test";
import assert from "node:assert/strict";
import { applyProgress, cleanInstruction, cleanRevision, isShareId, newShareId, percentWatched, publishedBeats, rewriteImageUrls, viewRow, type ShareView } from "../teach/types";

/* Teacher mode, phase 1 (owner 2026-12-09): links, progress, what is published, a board's revised words. */

const view = (over: Partial<ShareView> = {}): ShareView => ({ id: "view-s1", shareId: "abcdefghjk", kind: "view", studentId: "s1", name: "Ali", email: "ali@x.pk", openedAt: "t0", lastAt: "t0", opens: 1, seen: [], total: 10, completed: false, ...over });

test("link ids: 10 characters, no look-alikes, and checked", () => {
  for (let i = 0; i < 200; i++) {
    const id = newShareId();
    assert.ok(isShareId(id), id);
    assert.ok(!/[01lIO]/.test(id), id);
  }
  for (const bad of ["", "abc", "abcdefghij!", "../../etc/x", 5]) assert.ok(!isShareId(bad));
});

test("watched %: each board once, never over 100, finished = 100", () => {
  assert.equal(percentWatched([0, 1, 1, 2], 10), 30);
  assert.equal(percentWatched([0, 1, 2], 0), 0);
  assert.equal(percentWatched([], 10, true), 100);
  assert.equal(percentWatched([...Array(12).keys()], 10), 100);
});

test("progress: a board counted once, a bad index ignored, seeing every board finishes it", () => {
  let v = applyProgress(view(), { index: 3, total: 4 }, "t1");
  v = applyProgress(v, { index: 3 }, "t2");
  v = applyProgress(v, { index: 99 }, "t3");
  v = applyProgress(v, { index: -1 }, "t3");
  assert.deepEqual(v.seen, [3]);
  assert.equal(v.total, 4);
  assert.equal(v.lastAt, "t3");
  for (const i of [0, 1, 2]) v = applyProgress(v, { index: i }, "t4");
  assert.equal(v.completed, true);
  assert.equal(applyProgress(view(), { completed: true }, "t5").completed, true);
  assert.equal(viewRow(applyProgress(view({ total: 4 }), { index: 0 }, "t6")).percent, 25);
});

test("published: hidden boards left out in order; the teacher's pictures served from the link", () => {
  assert.deepEqual(publishedBeats(["a", "b", "c", "d"], [1, 3]), ["a", "c"]);
  assert.equal(rewriteImageUrls('{"src":"/api/canvas-lecture/image/x-b1","b":"/api/canvas-lecture/image/y"}', "abcdefghjk"), '{"src":"/api/l/abcdefghjk/image/x-b1","b":"/api/l/abcdefghjk/image/y"}');
});

test("an instruction is trimmed and bounded; a revised board keeps what it lacks and drops bad notes", () => {
  assert.equal(cleanInstruction("  make   it simpler \n"), "make it simpler");
  assert.equal(cleanInstruction(42), "");
  assert.equal(cleanInstruction("x".repeat(2000)).length, 800);
  const before = { title: "Collisions", script: "Two keys can land in one slot. That is a collision.", brief: "Two keys, one slot.", boardNotes: [{ s: 1, text: "collision" }] };
  assert.equal(cleanRevision({ script: "short" }, before), null, "a script too short to be a board");
  const r = cleanRevision({ script: "Two keys can land in one slot. That is a collision. Like two people given one locker.", boardNotes: [{ s: 2, text: "like one locker" }, { s: 9, text: "out of range is clamped" }, { text: "no index" }, "junk"] }, before);
  assert.ok(r);
  assert.equal(r!.title, "Collisions");
  assert.equal(r!.brief, before.brief);
  assert.deepEqual(r!.boardNotes, [{ s: 2, text: "like one locker" }, { s: 2, text: "out of range is clamped" }]);
});
