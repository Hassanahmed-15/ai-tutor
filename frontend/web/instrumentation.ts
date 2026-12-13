/**
 * A STOPPING SERVER FINISHES ITS WORK FIRST. With NEXT_MANUAL_SIG_HANDLE=true (set in the web image, Dockerfile) Next.js
 * leaves SIGTERM to us: the server keeps answering while the work it started (lib/server/inflight.ts: PDFs being read,
 * slides being explained, studio changes) finishes, then exits. Azure gives a stopping replica its termination grace
 * period (300 s on aria-tutor) before killing it; we leave a margin under that.
 */
const WAIT_MAX_MS = 280_000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.NEXT_MANUAL_SIG_HANDLE) return;
  const { workInFlight } = await import("./lib/server/inflight");
  let stopping = false;
  const stop = (signal: "SIGTERM" | "SIGINT") => {
    if (stopping) return;
    stopping = true;
    const started = Date.now();
    const first = workInFlight();
    console.log(`[shutdown] ${signal}: ${first.length ? `finishing ${first.length} job(s) first — ${first.join(", ")}` : "nothing running"}`);
    const tick = () => {
      const left = workInFlight();
      if (!left.length || Date.now() - started > WAIT_MAX_MS) {
        if (left.length) console.warn(`[shutdown] gave up waiting after ${Math.round((Date.now() - started) / 1000)}s — ${left.join(", ")}`);
        else if (first.length) console.log(`[shutdown] all work finished in ${Math.round((Date.now() - started) / 1000)}s`);
        process.exit(signal === "SIGINT" ? 130 : 143);
      }
      setTimeout(tick, 1000);
    };
    tick();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}
