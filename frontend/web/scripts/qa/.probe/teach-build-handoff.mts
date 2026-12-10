// Free: does /teach/build keep the teacher's planned lesson, or bounce back to /teach (owner 2026-12-10: "Make a lesson"
// landed on the home page)? A planned lesson is handed over as the planning chat does; every API call except sign-in is
// blocked, so nothing is built or paid for. Reads the address 1.5 s and 4 s later.
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext();
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
const blocked: string[] = [];
await p.route("**/api/**", (route) => {
  const url = route.request().url();
  if (/\/api\/auth\/me|\/api\/voices/.test(url)) return route.continue();
  blocked.push(url.replace(/^.*\/api/, "/api"));
  return route.abort();
});
const planned = { slots: { mode: "lesson", topic: "Photosynthesis", level: "Year 7", goal: "understand", practice: "some", teacher: "kai", known: { allNew: true, parts: [] } }, transcript: "", ready: true };
await p.addInitScript(`try{sessionStorage.setItem("aria.teach.build", JSON.stringify({ result: ${JSON.stringify(planned)}, voice: "kai", at: Date.now() }))}catch(e){}`);
await p.goto("http://localhost:3000/teach/build", { timeout: 180_000 });
for (const at of [1500, 4000]) {
  await p.waitForTimeout(at === 1500 ? 1500 : 2500);
  console.log(`${at / 1000} s: ${new URL(p.url()).pathname}`);
}
console.log(`blocked (not sent): ${[...new Set(blocked)].slice(0, 6).join(", ") || "none"}`);
await b.close();
