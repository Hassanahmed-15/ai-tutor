// Free: a narrated-slides lesson played in the studio (headless, nothing comes out of the speakers), every narration
// clip's start/end logged, and each silence between clips printed with where it falls (inside a slide or between
// slides). Owner 2026-12-10: "it pauses too much, it should flow like a lecture". Usage: <lessonId> [seconds]
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const id = process.argv[2];
const secs = Number(process.argv[3] ?? 90);
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject("c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
await p.addInitScript(`(() => {
  window.__clips = [];
  const board = () => (document.body && document.body.innerText.match(/\\b(\\d+)\\s*\\/\\s*(\\d+)\\b/) || ["?"])[0];
  const seen = new WeakSet();
  const watch = (a) => {
    if (seen.has(a)) return; seen.add(a);
    for (const ev of ["playing", "ended", "pause"]) a.addEventListener(ev, () => window.__clips.push({ ev, t: performance.now(), src: String(a.currentSrc || a.src).slice(-40), board: board() }));
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { watch(this); return play.call(this); };
})()`);
await p.addInitScript(`try{localStorage.setItem("aria.syncDebug","1")}catch(e){}`);
await p.goto(`http://localhost:3000/teach/lesson/${id}`, { timeout: 180_000 });
await p.locator("[data-studio-preview]").click({ timeout: 120_000 });
await p.waitForTimeout(secs * 1000);
console.log("sync:", JSON.stringify(await p.evaluate(() => (window as unknown as { __textVoiceSync?: unknown[] }).__textVoiceSync ?? []).then((r) => (r as Array<Record<string, unknown>>).slice(0, 8).map((x) => ({ s: x.sentence, cue: x.cueAt, text: x.textStart, audio: x.audioStart, v: x.verdict })))));
console.log("data-s pieces:", await p.evaluate(() => [...document.querySelectorAll("[data-s]")].slice(0, 20).map((e) => `${e.tagName}.${e.getAttribute("class") ?? ""}[s=${e.getAttribute("data-s")}] kids=${e.childElementCount}`).join(" ; ")));
const clips = await p.evaluate(() => (window as unknown as { __clips: Array<{ ev: string; t: number; src: string; board: string }> }).__clips);
await b.close();
const t0 = clips.find((c) => c.ev === "playing")?.t ?? 0;
let lastEnd: { t: number; board: string } | null = null;
let talk = 0, silence = 0;
let startAt = 0;
for (const c of clips) {
  if (c.ev === "playing") {
    if (lastEnd) {
      const gap = c.t - lastEnd.t;
      silence += gap;
      const where = lastEnd.board === c.board ? `inside slide ${c.board}` : `slide ${lastEnd.board} → ${c.board}`;
      console.log(`${((c.t - t0) / 1000).toFixed(1).padStart(6)} s  silence ${(gap / 1000).toFixed(2)} s  (${where})`);
    }
    startAt = c.t;
    lastEnd = null;
  } else if (c.ev === "ended" || c.ev === "pause") {
    if (!lastEnd) { talk += c.t - startAt; lastEnd = { t: c.t, board: c.board }; }
  }
}
console.log(`clips ${clips.filter((c) => c.ev === "playing").length} · speaking ${(talk / 1000).toFixed(1)} s · silent ${(silence / 1000).toFixed(1)} s (${Math.round((100 * silence) / Math.max(1, talk + silence))}%)`);
