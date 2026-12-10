// Free: a narrated-slides lesson playing in the studio (headless, no sound out), sampled every 300 ms — which slide is
// up, what the 3D tutor is aimed at (window.__tutorFocus, dev only), and where she stands — to see how long after a
// new slide she gets to it (owner 2026-12-10: "on the next slides the tutor comes very late"). Usage: <lessonId> [secs]
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const id = process.argv[2];
const secs = Number(process.argv[3] ?? 60);
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
await p.addInitScript(`try{localStorage.setItem("aria.theme","dark");localStorage.setItem("aria.avatarShown","on")}catch(e){}`);
await p.goto(`http://localhost:3000/teach/lesson/${id}`, { timeout: 180_000 });
await p.locator("[data-studio-preview]").click({ timeout: 120_000 });
if (process.env.START) { await p.waitForTimeout(2000); await p.locator(`[data-studio-board="${Number(process.env.START) - 1}"] button`).first().click(); }
const t0 = Date.now();
let last = "";
while (Date.now() - t0 < secs * 1000) {
  const s = await p.evaluate(() => {
    const w = window as unknown as { __tutorFocus?: { x: number; y: number; w: number; h: number; from: string; key?: string } | null };
    const board = document.body.innerText.match(/\b(\d+)\s*\/\s*(\d+)\b/)?.[0] ?? "?";
    const fig = [...document.querySelectorAll("div")].find((d) => d.className.includes("h-[16rem]") || d.className.includes("h-[8.5rem]"));
    const r = fig?.getBoundingClientRect();
    const f = w.__tutorFocus;
    const sp = (window as unknown as { __tutorSpot?: { target: { x: number; y: number; w: number; h: number }; bounds: { x: number; y: number; w: number; h: number }; size: number; got: unknown } }).__tutorSpot;
    const spot = sp ? ` spot(size ${Math.round(sp.size)} bounds ${Math.round(sp.bounds.x)},${Math.round(sp.bounds.y)} ${Math.round(sp.bounds.w)}x${Math.round(sp.bounds.h)} → ${sp.got ? "ok" : "NONE"})` : "";
    return { spot, board, focus: f ? `${f.from}:${f.key ?? ""}@${Math.round(f.x)},${Math.round(f.y)} ${Math.round(f.w)}x${Math.round(f.h)}` : "none", at: r ? `${Math.round(r.x)},${Math.round(r.y)}` : "no tutor" };
  });
  const line = `${s.board} | focus ${s.focus} | tutor ${s.at}${s.spot}`;
  if (line !== last) console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${line}`);
  last = line;
  await p.waitForTimeout(300);
}
await b.close();
