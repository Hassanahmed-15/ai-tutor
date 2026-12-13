import test from "node:test";
import assert from "node:assert/strict";
import { trackWork, workInFlight } from "../server/inflight";

/*
 * A STOPPING SERVER FINISHES ITS WORK FIRST (instrumentation.ts): the list a shutdown waits on holds each background job
 * (a PDF being read, slides being explained) until it settles, whether it succeeds or fails.
 */
test("background work is listed until it settles, success or failure", async () => {
  let finish!: () => void;
  let fail!: (e: Error) => void;
  const a = trackWork("read upload 1234", new Promise<void>((r) => { finish = r; }));
  const b = trackWork("explain slides", new Promise<void>((_, j) => { fail = j; }));
  b.catch(() => undefined);
  assert.equal(workInFlight().length, 2);
  assert.match(workInFlight()[0], /^read upload 1234 \(\d+s\)$/);
  finish();
  await a;
  assert.deepEqual(workInFlight().map((w) => w.replace(/ \(\d+s\)$/, "")), ["explain slides"]);
  fail(new Error("model down"));
  await b.catch(() => undefined);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(workInFlight(), []);
});
