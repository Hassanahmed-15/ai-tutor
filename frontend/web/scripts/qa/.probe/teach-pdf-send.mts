// Repro (owner 2026-12-10): on the teacher home, add a PDF and press send without choosing "Narrate my slides" or
// "Make a lesson" → the planning chat opened EMPTY. Watches what the chat shows over 60 s and the upload requests.
// One planner turn may run once the file is read (< 1¢).
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-10-teacher-app");
mkdirSync(OUT, { recursive: true });
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject("c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1366, height: 860 } });
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
const reqs: string[] = [];
p.on("response", (r) => { if (/\/api\/planner\//.test(r.url())) reqs.push(`${r.request().method()} ${r.url().replace(/^.*\/api/, "/api")} ${r.status()}`); });
const errs: string[] = [];
p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" || /planner/i.test(m.text())) errs.push(m.text().slice(0, 200)); });
await p.goto("http://localhost:3000/teach", { timeout: 180_000 });
await p.locator("[data-teach-composer]").waitFor({ timeout: 120_000 });
await p.locator("[data-teach-file-input]").setInputFiles(resolve(process.argv[2] ?? "../../tmp/pdfs/pythagoras-notes.pdf"));
await p.locator("[data-teach-send]").click();
for (const t of (process.env.LONG ? [2, 10, 30, 60, 120, 180] : [2, 10, 30, 60])) {
  await p.waitForTimeout(t === 2 ? 2000 : (t - (process.env.LONG ? [2, 10, 30, 60, 120, 180] : [2, 10, 30, 60])[(process.env.LONG ? [2, 10, 30, 60, 120, 180] : [2, 10, 30, 60]).indexOf(t) - 1]) * 1000);
  const text = (await p.locator('[aria-label="Planning chat"]').innerText().catch(() => "(no chat)")).replace(/\s+/g, " ").slice(0, 240);
  console.log(`${t} s: ${text || "(EMPTY)"}`);
  await p.screenshot({ path: join(OUT, `pdf-send-${t}s.png`) });
}
console.log("requests:", reqs.join(" | ") || "none");
console.log("errors:", errs.join(" | ").slice(0, 600) || "none");
await b.close();
