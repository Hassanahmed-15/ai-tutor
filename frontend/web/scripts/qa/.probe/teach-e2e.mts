// Teacher mode phase 1, end to end on the real app — FREE except narration a student hears (already made in the
// teacher's voice, so near $0). A temporary student account is made and deleted; every teach record made is deleted.
// Teacher = the QA account (an existing finished lesson). Steps: /teach set-up → lesson in the list → studio (ready,
// boards) → take a board out → Generate link → student opens link → starts → moves on 2 boards → pictures load →
// teacher's Students tab shows them with %.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
import { chromium, type Page } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-09-teacher-mode");
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:3000";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const mint = (sub: string, email: string) => new SignJWT({ email }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuedAt().setExpirationTime("2h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const STUDENT = "qa-student-teach-e2e";
const tT = await mint(TEACHER, "teacher@example.com");
const tS = await mint(STUDENT, "qa.student@example.com");
const api = async (tok: string, path: string, init: RequestInit = {}) => { const r = await fetch(BASE + path, { ...init, headers: { cookie: `aria_access=${tok}`, "content-type": "application/json" } }); return { status: r.status, body: await r.json().catch(() => null) }; };
const db = new CosmosClient(env.COSMOS_CONNECTION_STRING).database(env.COSMOS_DATABASE || "aria-shared");
const fail: string[] = [];
const check = (ok: boolean, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };
const now = new Date().toISOString();

// The temporary student (deleted at the end).
await db.container("users").items.upsert({ id: STUDENT, email: "qa.student@example.com", username: STUDENT, passwordHash: "", createdAt: now, onboardedAt: now,
  profile: { displayName: "QA Student", age: 15, accessibility: "none", reducedMotion: false, captions: false, slowerPace: false, simplerLanguage: false, notes: null, learner: { completedAt: now, preferences: { completedAt: now } } } });

// A finished lesson of the teacher's.
const lectures = (await api(tT, "/api/lectures")).body;
const list = (lectures?.lectures ?? lectures?.items ?? lectures) as Array<{ id: string; topic: string; status: string; beatCount: number }>;
let lessonId = "";
// ONLY the QA lesson: a test must never touch a lesson kept for the owner (2026-12-10: a cleanup deleted one).
for (const l of list.filter((x) => x.topic.startsWith("Hash tables without") && x.status?.startsWith("ready"))) {
  const snap = (await api(tT, `/api/progressive-lectures/${l.id}`)).body;
  if (snap?.complete && snap.beats?.length >= 4) { lessonId = l.id; console.log(`lesson: "${l.topic}" (${snap.beats.length} boards)`); break; }
}
if (!lessonId) throw new Error("no finished progressive lesson");
const hadProfile = Boolean((await api(tT, "/api/teach/profile")).body?.profile);
const hadLesson = (await api(tT, `/api/teach/lessons/${lessonId}`)).status === 200;

const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
async function page(tok: string, w = 1366, h = 860): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(`try{localStorage.setItem("aria.guide.seen","1");localStorage.setItem("aria.theme","dark")}catch(e){}`);
  return p;
}
let shareId = "";
try {
  // 1. Teacher home + set-up
  const t = await page(tT);
  await t.goto(BASE + "/teach", { timeout: 180_000 });
  await t.waitForSelector("[data-teach-setup], [data-teach-composer]", { timeout: 120_000 });
  if (await t.locator("[data-teach-setup]").count()) {
    await t.screenshot({ path: join(OUT, "01-setup.png") });
    await t.locator("[data-teach-setup-input]").fill("Mr Hassan (test)");
    await t.keyboard.press("Enter");
    await t.getByRole("button", { name: "Skip" }).click();
    await t.locator("[data-teach-voice-no]").click();
  }
  await t.locator("[data-teach-composer]").waitFor({ timeout: 30_000 });
  check(true, "teacher set-up → Your lessons");
  check((await api(tT, "/api/teach/lessons", { method: "POST", body: JSON.stringify({ sessionId: lessonId }) })).status === 200, "lesson registered as the teacher's");
  await t.reload();
  await t.locator(`[data-teach-lesson="${lessonId}"]`).waitFor({ timeout: 60_000 });
  await t.screenshot({ path: join(OUT, "02-teacher-home.png") });
  check(true, "lesson listed on /teach");

  // 2. Studio
  await t.locator(`[data-teach-lesson="${lessonId}"]`).first().click();
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.waitForFunction(() => /Ready/.test(document.querySelector("[data-studio-status]")?.textContent ?? ""), null, { timeout: 120_000 });
  await t.waitForTimeout(2000);
  // Since 2026-12-10 the studio opens on the grid of its boards (BuildView), with no player until Preview is pressed.
  check((await t.locator("[data-build-view]").count()) === 1 && (await t.locator("[data-studio-preview]").count()) === 1, "studio opens on its boards with a Preview button (nothing talks until the teacher asks)");
  await t.screenshot({ path: join(OUT, "03-studio-cover.png") });
  await t.locator("[data-studio-preview]").click();
  await t.waitForTimeout(3000);
  await t.screenshot({ path: join(OUT, "03-studio.png") });
  const boards = await t.locator("[data-studio-board]").count();
  check(boards >= 4, `studio shows ${boards} boards, status "${await t.locator("[data-studio-status]").innerText()}"`);
  // 3. Take board 2 out
  await t.locator('[data-studio-board="1"]').hover();
  await Promise.all([t.waitForResponse((r) => r.url().includes("/hide") && r.status() === 200, { timeout: 30_000 }), t.getByRole("button", { name: "Take board 2 out" }).click()]);
  await t.waitForTimeout(500);
  check(((await api(tT, `/api/teach/lessons/${lessonId}`)).body?.lesson?.hidden ?? []).includes(1), "board 2 taken out");
  // 4. Generate link
  await t.locator("[data-studio-publish]").click();
  await t.locator("[data-studio-link]").waitFor({ timeout: 60_000 });
  const link = await t.locator("[data-studio-link]").innerText();
  shareId = link.split("/l/")[1] ?? "";
  await t.screenshot({ path: join(OUT, "04-link.png") });
  const lessonNow = (await api(tT, `/api/teach/lessons/${lessonId}`)).body;
  check(Boolean(shareId) && lessonNow?.share?.boardCount === boards - 1, `link made (${link}); ${lessonNow?.share?.boardCount} boards published of ${boards}`);

  // 5. Student opens it
  const s = await page(tS);
  const imgs: Array<{ url: string; status: number }> = [];
  s.on("response", (r) => { if (r.url().includes("/image/")) imgs.push({ url: r.url(), status: r.status() }); });
  await s.goto(`${BASE}/l/${shareId}`, { timeout: 180_000 });
  await s.locator("[data-shared-start]").waitFor({ timeout: 120_000 });
  await s.screenshot({ path: join(OUT, "05-student-intro.png") });
  check((await s.locator("main").innerText()).includes("Mr Hassan (test)") || (await s.locator("main").innerText()).includes("shared a lesson"), "student sees who shared it");
  await s.locator("[data-shared-start]").click();
  await s.waitForTimeout(8000);
  await s.screenshot({ path: join(OUT, "06-student-watching.png") });
  for (let k = 0; k < 2; k++) {
    const next = s.getByRole("button", { name: /Next concept/ }).first();
    if (await next.isEnabled().catch(() => false)) await next.click(); else await s.keyboard.press("ArrowRight");
    await s.waitForTimeout(4000);
  }
  await s.screenshot({ path: join(OUT, "07-student-board3.png") });
  check(imgs.every((i) => i.status === 200), `pictures load for the student (${imgs.length} requested, ${imgs.filter((i) => i.status !== 200).length} failed${imgs.length ? `; e.g. ${imgs[0].url.replace(BASE, "")}` : ""})`);

  // 6. The teacher sees them
  await t.waitForTimeout(1500);
  await t.reload();
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.getByRole("tab", { name: /Class/ }).click();
  await t.locator("[data-studio-students]").waitFor({ timeout: 30_000 });
  const row = await t.locator("[data-studio-students]").innerText();
  await t.screenshot({ path: join(OUT, "08-teacher-students.png") });
  check(row.includes("QA Student") && /\d+%/.test(row) && !/opened 2×/.test(row), `teacher sees the student: ${row.replace(/\s+/g, " ").slice(0, 160)}`);
  const v = (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.views?.[0];
  check(v && v.boardsSeen >= 2, `boards seen recorded: ${v?.boardsSeen} of ${v?.total} (${v?.percent}%)`);

  // 7. Phone width: the studio and the student link
  const ph = await page(tT, 390, 820);
  await ph.goto(`${BASE}/teach/lesson/${lessonId}`, { timeout: 180_000 });
  await ph.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await ph.waitForTimeout(3000);
  await ph.screenshot({ path: join(OUT, "09-phone-studio.png"), fullPage: true });
  const o = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check(o.sw <= o.iw + 1, `phone studio: no sideways scroll (${o.sw}/${o.iw})`);
} finally {
  // Clean up every record this test made.
  const lessonsC = db.container("teach-lessons"), sharesC = db.container("teach-shares");
  if (!hadLesson) await lessonsC.item(lessonId, TEACHER).delete().catch(() => undefined);
  if (!hadProfile) await lessonsC.item("profile", TEACHER).delete().catch(() => undefined);
  if (shareId) {
    const { resources } = await sharesC.items.query({ query: "SELECT c.id FROM c WHERE c.shareId = @s", parameters: [{ name: "@s", value: shareId }] }, { partitionKey: shareId }).fetchAll();
    for (const r of resources) await sharesC.item(r.id, shareId).delete().catch(() => undefined);
  }
  await db.container("users").item(STUDENT, STUDENT).delete().catch(() => undefined);
  console.log(`cleaned up: lesson, ${hadProfile ? "kept the existing teacher profile" : "teacher profile"}, link + views, the temporary student`);
  await browser.close();
}
console.log(errors.length ? `PAGE ERRORS: ${[...new Set(errors)].join(" / ").slice(0, 600)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT}`);
