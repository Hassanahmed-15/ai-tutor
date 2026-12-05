/**
 * THE PLANNER CALLING ITS OWN SERVER (lib/planner/cardSources.ts → /api/plan-lesson), made dependable.
 *
 * It used the request's origin, which on the live site is the public address behind Azure Front Door: the server went
 * out to the internet and back in, and `fetch failed` dropped a card source now and then (7 in 3 days, 2026-12), the
 * intent brief with the student's emphasis among them. Now:
 *   - in production the server's own address comes first: http://127.0.0.1:$PORT (the image sets PORT=3000 and
 *     HOSTNAME=0.0.0.0, so Next's standalone server listens there; its HEALTHCHECK uses the same address).
 *     PLANNER_INTERNAL_ORIGIN overrides it. In development the request's origin is used, as before;
 *   - the server's own address refused (a network error): the public origin at once;
 *   - a network error, a 5xx or a timeout is tried ONCE more after RETRY_PAUSE_MS; a 4xx never is;
 *   - every attempt has ATTEMPT_MS and the whole call BUDGET_MS, so a retry never doubles the worst case;
 *   - each failure is logged with the call, the attempt, the target and the error.
 *
 * Pure apart from the injected fetch (tests fake it): no "server-only".
 */

export type SelfTarget = { name: "internal" | "public"; origin: string };

/** One attempt's limit, as the single call had before. */
export const ATTEMPT_MS = 25_000;
/** The whole call, retry included. */
export const BUDGET_MS = 35_000;
export const RETRY_PAUSE_MS = 400;
/** A retry with less time than this left is not started. */
const MIN_RETRY_MS = 2_000;

type Env = Record<string, string | undefined>;

const trimOrigin = (s: string) => s.trim().replace(/\/+$/, "");

/** Where this server reaches itself, in order: its own address (production, or the override), then the public origin. */
export function selfTargets(publicOrigin: string, env: Env = process.env): SelfTarget[] {
  const pub = trimOrigin(publicOrigin);
  const override = trimOrigin(env.PLANNER_INTERNAL_ORIGIN ?? "");
  const port = /^\d+$/.test((env.PORT ?? "").trim()) ? env.PORT!.trim() : "3000";
  const internal = override || (env.NODE_ENV === "production" ? `http://127.0.0.1:${port}` : "");
  return internal && internal !== pub ? [{ name: "internal", origin: internal }, { name: "public", origin: pub }] : [{ name: "public", origin: pub }];
}

/** "fetch failed" says nothing: undici puts the reason (ECONNREFUSED, ECONNRESET, …) in `cause`. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err).slice(0, 200);
  const cause = (err as Error & { cause?: unknown }).cause;
  const why = cause instanceof Error ? `${(cause as Error & { code?: string }).code ?? ""} ${cause.message}`.trim() : typeof cause === "string" ? cause : "";
  return `${err.message}${why ? ` (${why})` : ""}`.slice(0, 300);
}

export type SelfPostOptions = {
  /** For the log: e.g. "plan-lesson intent". */
  label: string;
  path: string;
  targets: SelfTarget[];
  body: unknown;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  attemptMs?: number;
  budgetMs?: number;
  retryPauseMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

/** POST JSON to this server; the reply's JSON when it answered 2xx, else null (every failure logged). */
export async function postToSelf(opts: SelfPostOptions): Promise<Record<string, unknown> | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = opts.log ?? ((line: string) => console.warn(line));
  const pause = opts.retryPauseMs ?? RETRY_PAUSE_MS;
  const deadline = now() + (opts.budgetMs ?? BUDGET_MS);
  const targets = opts.targets;
  let t = 0;
  let retried = false;
  let attempt = 0;
  while (t < targets.length) {
    attempt++;
    const target = targets[t];
    const ms = Math.max(1, Math.min(opts.attemptMs ?? ATTEMPT_MS, deadline - now()));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    let kind: "network" | "timeout" | "server" | "client" = "network";
    let message = "";
    try {
      const res = await fetchImpl(`${target.origin}${opts.path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
        body: JSON.stringify(opts.body),
        signal: controller.signal,
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (attempt > 1) log(`[planner] ${opts.label} answered on attempt ${attempt} (${target.name})`);
        return data && typeof data === "object" && !Array.isArray(data) ? data : null;
      }
      await res.body?.cancel().catch(() => undefined);
      kind = res.status >= 500 ? "server" : "client";
      message = `HTTP ${res.status}`;
    } catch (err) {
      kind = controller.signal.aborted ? "timeout" : "network";
      message = kind === "timeout" ? `no answer in ${ms} ms` : describe(err);
    } finally {
      clearTimeout(timer);
    }
    log(`[planner] ${opts.label} failed: attempt ${attempt}, ${target.name} ${target.origin}: ${message}`);
    if (kind === "client") return null;
    // The server's own address refused: the public origin straight away (that is not the retry).
    if (kind === "network" && target.name === "internal" && t + 1 < targets.length) {
      t++;
      continue;
    }
    if (retried || deadline - now() < pause + MIN_RETRY_MS) break;
    retried = true;
    await sleep(pause);
  }
  log(`[planner] ${opts.label} gave up after ${attempt} attempt${attempt === 1 ? "" : "s"}`);
  return null;
}
