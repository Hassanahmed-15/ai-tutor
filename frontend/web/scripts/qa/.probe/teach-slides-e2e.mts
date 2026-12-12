// PAID (~$0.05 for a 2-page PDF): "Your slides, narrated" end to end in the real app. Teacher (the QA account): Narrate
// my slides → a PDF → the slides rendered in the browser → Make the lesson → the studio fills in → a slide changed by
// chat → Generate link → a temporary student watches; the slide pictures come through the link. The lesson is KEPT
// for the owner to look at; the temporary student is deleted.  PDF env overrides the file.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
import { chromium, type Page } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-10-slides-narrated");
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:3000";
const PDF = resolve(process.env.PDF ?? "../../tmp/pdfs/pythagoras-notes.pdf");
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const mint = (sub: string, email: string) => new SignJWT({ email }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuedAt().setExpirationTime("3h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const STUDENT = "qa-student-teach-e2e";
const tT = await mint(TEACHER, "teacher@example.com");
const tS = await mint(STUDENT, "qa.student@example.com");
const api = async (tok: string, path: string, init: RequestInit = {}) => { const r = await fetch(BASE + path, { ...init, headers: { cookie: `aria_access=${tok}`, "content-type": "application/json" } }); return { status: r.status, body: await r.json().catch(() => null) }; };
const db = new CosmosClient(env.COSMOS_CONNECTION_STRING).database(env.COSMOS_DATABASE || "aria-shared");
const fail: string[] = [];
const check = (ok: boolean, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };
const t0 = Date.now();
const secs = () => `${Math.round((Date.now() - t0) / 1000)} s`;
const now = new Date().toISOString();
await db.container("users").items.upsert({ id: STUDENT, email: "qa.student@example.com", username: STUDENT, passwordHash: "", createdAt: now, onboardedAt: now, profile: { displayName: "QA Student", age: 15, accessibility: "none", reducedMotion: false, captions: false, slowerPace: false, simplerLanguage: false, notes: null, learner: { completedAt: now, preferences: { completedAt: now } } } });
const prof = (await api(tT, "/api/teach/profile")).body;
if (!prof?.profile) await api(tT, "/api/teach/profile", { method: "POST", body: JSON.stringify({ displayName: prof?.suggestedName || "Hassan" }) });
const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
async function page(tok: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await p.addInitScript(`try{localStorage.setItem("aria.guide.seen","1");localStorage.setItem("aria.theme","dark")}catch(e){}`);
  return p;
}
type SlideBeat = { title: string; script: string; draw: { ops: Array<{ spec: { stage: { slide?: unknown; src: string; parts: unknown[] } } }> } };
try {
  const t = await page(tT);
  await t.goto(`${BASE}/teach`, { timeout: 180_000 });
  await t.locator("[data-teach-slides]").click({ timeout: 120_000 });
  await t.locator("[data-slides-file]").setInputFiles(PDF);
  await t.locator("[data-slides-make]").waitFor({ timeout: 120_000 });
  await t.screenshot({ path: join(OUT, "01-dialog.png") });
  check(true, `PDF read in the browser at ${secs()}`);
  await t.locator("[data-slides-make]").click();
  await t.waitForURL(/\/teach\/lesson\//, { timeout: 120_000 });
  const lessonId = decodeURIComponent(t.url().split("/teach/lesson/")[1]);
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  for (let i = 0; i < 180; i++) {
    const s = (await api(tT, `/api/teach/lessons/${lessonId}/slides`)).body;
    if (s?.complete) { console.log(`  slides narrated: ${s.beats.length}, $${Number(s.costUsd).toFixed(4)} at ${secs()}`); break; }
    await t.waitForTimeout(4000);
  }
  await t.waitForFunction(() => /Ready/.test(document.querySelector("[data-studio-status]")?.textContent ?? ""), null, { timeout: 240_000 });
  const snap = (await api(tT, `/api/teach/lessons/${lessonId}/slides`)).body as { beats: SlideBeat[] };
  for (const b of snap.beats) console.log(`  slide "${b.title}": ${b.draw.ops[0].spec.stage.parts.length} regions — ${b.script.slice(0, 220)}`);
  check(snap.beats.length >= 1 && snap.beats.every((b) => b.script.length > 30 && Boolean(b.draw.ops[0].spec.stage.slide) && b.draw.ops[0].spec.stage.src.startsWith("/api/canvas-lecture/image/slide-")), "every slide is its own picture, with Aria's words");
  await t.locator("[data-studio-preview]").click();
  await t.waitForTimeout(14_000);
  await t.screenshot({ path: join(OUT, "02-studio-slide1.png") });
  // A change by chat
  await t.locator('[data-studio-board="0"] button').first().click();
  await t.waitForTimeout(1500);
  // Since 2026-12-10 a narrated-slides lesson has the studio chat (the open slide is slide 1).
  await t.locator("[data-slides-chat-input]").fill("Say slide 1 more simply, for a 12-year-old.");
  await t.locator("[data-slides-chat-send]").click();
  for (let i = 0; i < 40; i++) {
    const e = (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.lesson?.edits?.at(-1);
    if (e && e.status !== "running") { check(e.status === "done", `slide 1 re-explained: ${e.status}${e.error ? ` (${e.error})` : ""} at ${secs()}`); break; }
    await t.waitForTimeout(4000);
  }
  const after = ((await api(tT, `/api/teach/lessons/${lessonId}/slides`)).body as { beats: SlideBeat[] }).beats[0];
  console.log(`  slide 1 now: ${after.script.slice(0, 260)}`);
  // Link + student
  await t.reload();
  await t.locator("[data-studio-publish]").click({ timeout: 60_000 });
  await t.locator("[data-studio-link]").waitFor({ timeout: 60_000 });
  const shareId = (await t.locator("[data-studio-link]").innerText()).split("/l/")[1];
  check(Boolean(shareId), `link: ${BASE}/l/${shareId}`);
  const s = await page(tS);
  const imgs: Array<{ url: string; status: number }> = [];
  s.on("response", (r) => { if (r.url().includes("/image/")) imgs.push({ url: r.url(), status: r.status() }); });
  await s.goto(`${BASE}/l/${shareId}`, { timeout: 180_000 });
  await s.locator("[data-shared-start]").click({ timeout: 120_000 });
  await s.waitForTimeout(16_000);
  await s.screenshot({ path: join(OUT, "03-student-slide.png") });
  check(imgs.length > 0 && imgs.every((i) => i.status === 200), `the student sees the slides through the link (${imgs.length} pictures, ${imgs.filter((i) => i.status !== 200).length} failed)`);
} finally {
  await db.container("users").item(STUDENT, STUDENT).delete().catch(() => undefined);
  await browser.close();
}
console.log(errors.length ? `PAGE ERRORS: ${[...new Set(errors)].join(" / ").slice(0, 800)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT} · total ${secs()}`);
