// Near-free: a narrated-slides lesson playing in the studio, shot over time, to see the slide come alive (parts wiped in
// on their sentences, the pen line under the part being taught, the whole slide at the end). Usage: <lessonId>
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SignJWT } from "jose";
import { chromium } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-10-slides-alive");
mkdirSync(OUT, { recursive: true });
const id = process.argv[2];
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject("c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const b = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
const errs: string[] = [];
p.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
await p.addInitScript(`try{localStorage.setItem("aria.theme","dark")}catch(e){}`);
await p.goto(`http://localhost:3000/teach/lesson/${id}`, { timeout: 180_000 });
await p.locator("[data-studio-preview]").click({ timeout: 120_000 });
// START=k: play from slide k (the studio's board list).
if (process.env.START) { await p.waitForTimeout(2000); await p.locator(`[data-studio-board="${Number(process.env.START) - 1}"] button`).first().click(); }
const t0 = Date.now();
for (const at of (process.argv[3] ? [2, 40] : process.env.START ? [1, 4, 9] : [2, 6, 11, 17, 24, 32])) {
  await p.waitForTimeout(Math.max(0, at * 1000 - (Date.now() - t0)));
  const info = await p.evaluate(() => [...document.querySelectorAll("[data-slide-reveal]")].map((g) => {
    const mask = g.querySelector("mask");
    const imgs = [...g.querySelectorAll("image")].map((i) => i.getAttribute("opacity") ?? (i.getAttribute("mask") ? "masked" : "1"));
    return `hl=${g.querySelectorAll("[data-slide-highlight] rect").length} ${g.getAttribute("data-slide-reveal")}:${mask ? mask.querySelectorAll("rect").length - 1 : 0}rects:${imgs.join("/")}`;
  }));
  const all = await p.evaluate(() => [...document.querySelectorAll("image, img")].filter((e) => /slide-/.test(e.getAttribute("href") ?? e.getAttribute("src") ?? "")).map((e) => `${e.tagName}${e.closest("[data-slide-reveal]") ? "@reveal" : "@OTHER:" + (e.parentElement?.getAttribute("class") ?? "") + "/" + (e.closest("[class]")?.getAttribute("class") ?? "").slice(0, 40)} op=${getComputedStyle(e).opacity}`));
  if (at === 2) console.log("  slide images:", all.join(" ; "));
  if (at === 2) console.log("  masks:", await p.evaluate(() => [...document.querySelectorAll("[data-slide-reveal] mask")].map((m) => `${m.id} dup=${document.querySelectorAll("#" + CSS.escape(m.id)).length} ` + [...m.querySelectorAll("rect")].map((r) => ["x", "y", "width", "height", "fill"].map((a) => r.getAttribute(a)).join(",")).join(" | ") + ` visible=${(m.closest("svg") as SVGElement)?.getBoundingClientRect().width} disp=${getComputedStyle(m.closest("svg")!.parentElement!).display}`).join("\n   ")));
  if (at === 2) console.log("  imgs:", await p.evaluate(() => [...document.querySelectorAll("[data-slide-reveal] image")].map((i) => ["x", "y", "width", "height", "mask"].map((a) => i.getAttribute(a)).join(",")).join(" ; ")));
  const sentence = await p.evaluate(() => (window as unknown as { __canvasDebug?: unknown }).__canvasDebug ?? null);
  console.log(`${at} s: ${info.join(" | ")}${sentence ? ` ${JSON.stringify(sentence).slice(0, 80)}` : ""}`);
  await p.screenshot({ path: join(OUT, `alive-${String(at).padStart(2, "0")}s.png`) });
}
console.log(errs.length ? `PAGE ERRORS: ${errs.join(" / ")}` : "no page errors");
await b.close();
