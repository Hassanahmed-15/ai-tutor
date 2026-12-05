import test from "node:test";
import assert from "node:assert/strict";
import { postToSelf, selfTargets, type SelfPostOptions, type SelfTarget } from "../planner/selfCall";

/*
 * THE PLANNER CALLING ITS OWN SERVER (lib/planner/selfCall.ts): the server's own address first in production, one retry
 * on a network error / 5xx / timeout, never on a 4xx, and the public origin when the own address refuses. fetch is
 * faked: nothing goes over the network.
 */

const PUBLIC = "https://tutor.example.com";
const INTERNAL = "http://127.0.0.1:3000";
const both: SelfTarget[] = [{ name: "internal", origin: INTERNAL }, { name: "public", origin: PUBLIC }];
const onlyPublic: SelfTarget[] = [{ name: "public", origin: PUBLIC }];

const networkError = () => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:3000"), { code: "ECONNREFUSED" }) });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fake fetch answering from a script, one step per call; records the urls and the bodies. */
function scripted(steps: Array<"network" | "hang" | number | Record<string, unknown>>) {
  const urls: string[] = [];
  const bodies: string[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    bodies.push(String(init?.body));
    const step = steps[urls.length - 1];
    if (step === undefined) throw new Error("the script ran out");
    if (step === "network") throw networkError();
    if (step === "hang") {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" })));
      });
    }
    if (typeof step === "number") return json(step, { error: `status ${step}` });
    return json(200, step);
  }) as typeof fetch;
  return { fetchImpl, urls, bodies };
}

function run(targets: SelfTarget[], s: ReturnType<typeof scripted>, extra: Partial<SelfPostOptions> = {}) {
  const lines: string[] = [];
  const pauses: number[] = [];
  const done = postToSelf({
    label: "plan-lesson intent",
    path: "/api/plan-lesson",
    targets,
    body: { mode: "intent" },
    headers: { cookie: "a=b" },
    fetchImpl: s.fetchImpl,
    sleep: async (ms) => { pauses.push(ms); },
    log: (l) => lines.push(l),
    ...extra,
  });
  return { done, lines, pauses };
}

test("selfTargets: own address first in production, the request origin in development, an override wins", () => {
  assert.deepEqual(selfTargets(PUBLIC, { NODE_ENV: "production", PORT: "3000" }), both);
  assert.deepEqual(selfTargets(PUBLIC, { NODE_ENV: "production" }), both, "port 3000 by default");
  assert.deepEqual(selfTargets(PUBLIC, { NODE_ENV: "production", PORT: "8080" })[0], { name: "internal", origin: "http://127.0.0.1:8080" });
  assert.deepEqual(selfTargets("http://localhost:3000", { NODE_ENV: "development" }), [{ name: "public", origin: "http://localhost:3000" }]);
  assert.deepEqual(selfTargets(PUBLIC, { NODE_ENV: "production", PLANNER_INTERNAL_ORIGIN: "http://10.0.0.4:3000/" })[0], { name: "internal", origin: "http://10.0.0.4:3000" });
  assert.deepEqual(selfTargets(INTERNAL, { NODE_ENV: "production" }), [{ name: "public", origin: INTERNAL }], "never the same address twice");
});

test("success on the first try: one call to the own address, nothing logged", async () => {
  const s = scripted([{ brief: { goal: "exam" } }]);
  const r = run(both, s);
  assert.deepEqual(await r.done, { brief: { goal: "exam" } });
  assert.deepEqual(s.urls, [`${INTERNAL}/api/plan-lesson`]);
  assert.equal(s.bodies[0], JSON.stringify({ mode: "intent" }));
  assert.deepEqual(r.lines, []);
});

test("a network error, then success: retried once after the pause", async () => {
  const s = scripted(["network", { ok: 1 }]);
  const r = run(onlyPublic, s);
  assert.deepEqual(await r.done, { ok: 1 });
  assert.deepEqual(s.urls, [`${PUBLIC}/api/plan-lesson`, `${PUBLIC}/api/plan-lesson`]);
  assert.deepEqual(r.pauses, [400]);
  assert.match(r.lines[0], /plan-lesson intent failed: attempt 1, public https:\/\/tutor\.example\.com: fetch failed \(ECONNREFUSED connect ECONNREFUSED/);
});

test("a 5xx, then success: retried once on the same address", async () => {
  const s = scripted([502, { ok: 2 }]);
  const r = run(both, s);
  assert.deepEqual(await r.done, { ok: 2 });
  assert.deepEqual(s.urls, [`${INTERNAL}/api/plan-lesson`, `${INTERNAL}/api/plan-lesson`]);
  assert.match(r.lines[0], /attempt 1, internal http:\/\/127\.0\.0\.1:3000: HTTP 502/);
});

test("a 4xx is never retried", async () => {
  const s = scripted([401, { ok: 3 }]);
  const r = run(both, s);
  assert.equal(await r.done, null);
  assert.equal(s.urls.length, 1);
  assert.deepEqual(r.pauses, []);
  assert.match(r.lines[0], /HTTP 401/);
});

test("the own address refuses: the public origin at once, and it still has its retry", async () => {
  const s = scripted(["network", { ok: 4 }]);
  const r = run(both, s);
  assert.deepEqual(await r.done, { ok: 4 });
  assert.deepEqual(s.urls, [`${INTERNAL}/api/plan-lesson`, `${PUBLIC}/api/plan-lesson`]);
  assert.deepEqual(r.pauses, [], "no pause before the fallback");

  const s2 = scripted(["network", "network", { ok: 5 }]);
  const r2 = run(both, s2);
  assert.deepEqual(await r2.done, { ok: 5 });
  assert.deepEqual(s2.urls, [`${INTERNAL}/api/plan-lesson`, `${PUBLIC}/api/plan-lesson`, `${PUBLIC}/api/plan-lesson`]);
});

test("two failures: gives up after one retry and logs it", async () => {
  const s = scripted([503, 503, { ok: 6 }]);
  const r = run(onlyPublic, s);
  assert.equal(await r.done, null);
  assert.equal(s.urls.length, 2);
  assert.match(r.lines.at(-1)!, /gave up after 2 attempts/);
});

test("a timeout is retried within the whole call's budget", async () => {
  const s = scripted(["hang", { ok: 7 }]);
  const r = run(onlyPublic, s, { attemptMs: 30, budgetMs: 5_000 });
  assert.deepEqual(await r.done, { ok: 7 });
  assert.match(r.lines[0], /no answer in 30 ms/);

  // No retry when too little of the budget is left for one.
  let clock = 0;
  const s2 = scripted(["hang", { ok: 8 }]);
  const r2 = run(onlyPublic, s2, { attemptMs: 30, budgetMs: 2_000, now: () => (clock += 1_000) });
  assert.equal(await r2.done, null);
  assert.equal(s2.urls.length, 1);
});
