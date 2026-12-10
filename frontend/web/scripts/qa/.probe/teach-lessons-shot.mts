// Free: the teacher's Lessons page (and Home) screenshotted in dark and light, to look at the lesson cards.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-10-teacher-classes");
mkdirSync(OUT, { recursive: true });
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome" });
for (const theme of ["dark", "light"]) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  await p.addInitScript(`try{localStorage.setItem("aria.theme","${theme}")}catch(e){}`);
  await p.goto("http://localhost:3000/teach/lessons", { timeout: 180_000 });
  await p.locator("[data-lessons-grid]").waitFor({ timeout: 120_000 });
  if (process.env.QUERY) await p.locator("[data-lessons-search]").fill(process.env.QUERY);
  if (process.env.TAB) await p.getByRole("tab", { name: process.env.TAB }).click();
  await p.waitForTimeout(3500);
  await p.screenshot({ path: join(OUT, `lessons-covers-${theme}.png`), fullPage: false });
  await ctx.close();
}
await b.close();
console.log(`shots: ${OUT}/lessons-covers-*.png`);
