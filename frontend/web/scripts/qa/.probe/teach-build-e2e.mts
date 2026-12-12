// PAID (~$0.5–1.5): a teacher makes a NEW lesson end to end in the real app — planning chat → outline → build → the
// Lesson Studio opens and fills in → one board changed by chat (redrawn) → Generate link → a student watches it, with
// its pictures served from the link. The lesson, its studio record and its link are KEPT for the owner to look at; the
// temporary student account is deleted.  TOPIC env overrides the topic.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
import { chromium, type Page } from "playwright";
const OUT = join(homedir(), "aria-qa-images", process.env.FILE ? "2026-12-10-teacher-pdf" : "2026-12-10-teacher-build");
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:3000";
const TOPIC = process.env.TOPIC ?? "How the human heart pumps blood around the body";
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
if (!prof?.profile) await api(tT, "/api/teach/profile", { method: "POST", body: JSON.stringify({ displayName: prof?.suggestedName || "Hassan", subject: "Biology" }) });

const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
async function page(tok: string, w = 1366, h = 860): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${e.message}`.slice(0, 200)));
  await p.addInitScript(`try{localStorage.setItem("aria.guide.seen","1");localStorage.setItem("aria.theme","dark");localStorage.setItem("aria.chatPlanner","on")}catch(e){}`);
  return p;
}
try {
  const t = await page(tT);
  // LESSON=<id>: resume after the build (an already-made lesson): the chat edit, the link and a student only.
  let lessonId = process.env.LESSON ?? "";
  if (!lessonId) {
  // 1. Planning chat
  await t.goto(`${BASE}/teach`, { timeout: 180_000 });
  await t.locator("[data-teach-composer]").waitFor({ timeout: 120_000 });
  // FILE: the teacher adds their PDF in the planning chat (it then asks: strictly from the pages, or Aria adds).
  // The teacher app's composer: a PDF ("Make a lesson from it") or a topic, then the planning chat opens beside it.
  if (process.env.FILE) {
    await t.locator("[data-teach-file-input]").setInputFiles(process.env.FILE);
    await t.locator("#teach-box").fill("Teach my class from this, strictly from my pages.");
    await t.locator("[data-teach-file-lesson]").click();
  } else {
    await t.locator("#teach-box").fill(TOPIC);
    await t.locator("[data-teach-send]").click();
  }
  await t.locator("#planner-box").waitFor({ timeout: 60_000 });
  const idle = () => t.waitForFunction(() => !document.querySelector('[role="status"][aria-label$="is thinking"]'), null, { timeout: 120_000 });
  let answered = 0;
  for (let turn = 0; turn < 10; turn++) {
    if (!t.url().includes("/teach")) break; // the plan is ready: the page went on to build it
    await idle().catch(() => undefined);
    if (!t.url().includes("/teach")) break;
    await t.waitForTimeout(1500);
    const ready = t.getByRole("region", { name: "Your plan" });
    if (await ready.count()) { await t.screenshot({ path: join(OUT, "01-plan-ready.png") }); await ready.getByRole("button", { name: /Start/ }).first().click(); break; }
    const group = t.locator('[aria-label="Planning chat"] [role="group"]').last();
    if (answered < 3 && (await group.count())) {
      const q = await group.getAttribute("aria-label");
      const opts = group.locator("button:not([data-planner-other])");
      if (await opts.count()) {
        await opts.first().click();
        const cont = group.getByRole("button", { name: /^Continue/ });
        if (await cont.count()) await cont.click();
        console.log(`  planning: answered "${q}"`);
        answered++;
        continue;
      }
    }
    // Enough questions: Start now.
    await t.locator('button:has-text("Start now")').last().click({ timeout: 10_000 }).catch(() => undefined);
    await t.waitForTimeout(4000);
  }
  check(true, `planning chat done (${answered} questions answered) at ${secs()}`);
  // 2. Outline → Start
  // Since 2026-12-10 a teacher build runs on /teach/build (it used to borrow the student home, "/").
  await t.waitForURL((u) => u.pathname === "/teach/build" || u.pathname === "/", { timeout: 60_000 });
  const start = t.getByRole("button", { name: /^Start$/ });
  for (let i = 0; i < 90; i++) {
    if (t.url().includes("/teach/lesson/")) break;
    if (await start.count() && await start.first().isEnabled().catch(() => false)) { await t.screenshot({ path: join(OUT, "02-outline.png") }); await start.first().click(); console.log(`  outline approved at ${secs()}`); break; }
    const skip = t.getByRole("button", { name: /^(Skip|Not now|I'm not sure)/ });
    if (await skip.count()) await skip.first().click().catch(() => undefined);
    await t.waitForTimeout(3000);
  }
  await t.waitForURL(/\/teach\/lesson\//, { timeout: 300_000 });
  lessonId = decodeURIComponent(t.url().split("/teach/lesson/")[1]);
  check(true, `the Lesson Studio opened while it builds (${lessonId}) at ${secs()}`);
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.waitForTimeout(20_000);
  await t.screenshot({ path: join(OUT, "03-studio-building.png") });
  console.log(`  studio status: ${await t.locator("[data-studio-status]").innerText()}`);
  // 3. Wait until it is made
  for (let i = 0; i < 120; i++) {
    const s = (await api(tT, `/api/progressive-lectures/${lessonId}`)).body;
    if (s?.complete || s?.error) { console.log(`  built: ${s.beats?.length} boards, complete=${s.complete}${s.error ? `, error=${s.error}` : ""}, $${Number(s.costUsd ?? 0).toFixed(3)} at ${secs()}`); break; }
    await t.waitForTimeout(10_000);
  }
  } else await t.goto(`${BASE}/teach/lesson/${encodeURIComponent(lessonId)}`, { timeout: 180_000 });
  await t.reload();
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.waitForFunction(() => /Ready/.test(document.querySelector("[data-studio-status]")?.textContent ?? ""), null, { timeout: 120_000 });
  const boards = await t.locator("[data-studio-board]").count();
  check(boards >= 2, `studio: ${await t.locator("[data-studio-status]").innerText()}`);
  await t.screenshot({ path: join(OUT, "04-studio-ready.png") });
  if (process.env.EDIT === "0") { console.log("  (no board edit this run)"); }
  else {
  // 4. Change board 2 by chat
  const before = (await api(tT, `/api/progressive-lectures/${lessonId}`)).body?.beats?.[1];
  await t.locator('[data-studio-board="1"] button').first().click();
  await t.waitForTimeout(2000);
  // Since 2026-12-10 the studio's chat (the open board is board 2).
  await t.locator("[data-slides-chat-input]").fill("On board 2, add one short real-life example a student would know, at the end.");
  await t.locator("[data-slides-chat-send]").click();
  for (let i = 0; i < 100; i++) {
    const e = (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.lesson?.edits?.at(-1);
    if (e && e.status !== "running") { console.log(`  edit ${e.status}${e.error ? ` (${e.error})` : ""} at ${secs()}`); break; }
    await t.waitForTimeout(6000);
  }
  const after = (await api(tT, `/api/progressive-lectures/${lessonId}`)).body?.beats?.[1];
  const said = (b: { script?: string } | undefined) => (b?.script ?? "").replace(/\s+/g, " ");
  check(Boolean(after) && said(after) !== said(before), "board 2 was rewritten and redrawn");
  console.log(`  board 2 before: …${said(before).slice(-160)}\n  board 2 after:  …${said(after).slice(-220)}`);
  await t.waitForTimeout(8000);
  await t.screenshot({ path: join(OUT, "05-board2-changed.png") });
  }
  // 5. Link + a student
  await t.locator("[data-studio-publish]").click();
  await t.locator("[data-studio-link]").waitFor({ timeout: 60_000 });
  const shareId = (await t.locator("[data-studio-link]").innerText()).split("/l/")[1];
  check(Boolean(shareId), `link: ${BASE}/l/${shareId}`);
  const s = await page(tS);
  const imgs: Array<{ url: string; status: number }> = [];
  s.on("response", (r) => { if (r.url().includes("/image/")) imgs.push({ url: r.url(), status: r.status() }); });
  await s.goto(`${BASE}/l/${shareId}`, { timeout: 180_000 });
  await s.locator("[data-shared-start]").click({ timeout: 120_000 });
  await s.waitForTimeout(15_000);
  await s.screenshot({ path: join(OUT, "06-student-board1.png") });
  // The player's Next button (the arrow key does not move the board).
  for (let k = 0; k < 3; k++) { await s.getByRole("button", { name: /Next concept|Next/ }).first().click({ timeout: 20_000 }).catch(() => undefined); await s.waitForTimeout(6000); }
  await s.screenshot({ path: join(OUT, "07-student-later.png") });
  const pictured = JSON.stringify((await api(tS, `/api/l/${shareId}`)).body?.beats ?? []).includes(`/api/l/${shareId}/image/`);
  check(!pictured || (imgs.length > 0 && imgs.every((i) => i.status === 200)), `pictures for the student: ${pictured ? `${imgs.length} loaded, ${imgs.filter((i) => i.status !== 200).length} failed` : "this lesson has none"}`);
  const v = (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.views?.[0];
  check(v?.name === "QA Student" && v.boardsSeen >= 2, `teacher sees the student: ${v?.boardsSeen} of ${v?.total} boards (${v?.percent}%)`);
} finally {
  await db.container("users").item(STUDENT, STUDENT).delete().catch(() => undefined);
  await browser.close();
}
console.log(errors.length ? `PAGE ERRORS: ${[...new Set(errors)].join(" / ").slice(0, 800)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT} · total ${secs()}`);
