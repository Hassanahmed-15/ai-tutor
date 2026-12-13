/**
 * WORK STILL RUNNING AFTER ITS ANSWER WAS SENT (a PDF being read, a deck's slides being explained, a studio change), kept
 * so a server told to stop finishes it first (instrumentation.ts). Azure stops a web replica when traffic falls (a scale
 * from 2 to 1 at 14:55:58 on 2026-12-13, mid-upload: "Aria could not read that file (504)"); Next.js used to exit at once.
 */
type Store = { next: number; running: Map<number, { label: string; since: number }> };

const KEY = Symbol.for("aria.inflight");
const g = globalThis as unknown as Record<symbol, Store | undefined>;
const store: Store = g[KEY] ?? { next: 1, running: new Map() };
g[KEY] = store;

/** Keeps `work` on the list until it settles; returns it unchanged. */
export function trackWork<T>(label: string, work: Promise<T>): Promise<T> {
  const id = store.next++;
  store.running.set(id, { label: label.slice(0, 80), since: Date.now() });
  const done = () => { store.running.delete(id); };
  work.then(done, done);
  return work;
}

/** What is still running: "label (12s)" each. */
export function workInFlight(): string[] {
  const now = Date.now();
  return [...store.running.values()].map((w) => `${w.label} (${Math.round((now - w.since) / 1000)}s)`);
}
