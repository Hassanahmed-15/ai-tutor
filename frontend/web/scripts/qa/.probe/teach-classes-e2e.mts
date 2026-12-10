// Teacher mode: classes, insights, parents and schools (owner 2026-12-10, "do 1, 2, 5"), end to end on the real app.
// Near free: one small Aria reading of the insights (< 1¢) and maybe one planner turn when the re-teach brief opens.
// Uses ONLY the QA lesson ("Hash tables without linked lists"); the teacher's lesson record and profile are restored as
// they were; a temporary student and a temporary second teacher are made and deleted; every class, school, report,
// link, view and copy this test makes is deleted.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
import { chromium, type Page } from "playwright";
const OUT = join(homedir(), "aria-qa-images", "2026-12-10-teacher-classes");
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:3000";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const mint = (sub: string, email: string) => new SignJWT({ email }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuedAt().setExpirationTime("2h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const STUDENT = "qa-student-classes-e2e";
const TEACHER2 = "qa-teacher2-classes-e2e";
const tT = await mint(TEACHER, "teacher@example.com");
const tS = await mint(STUDENT, "qa.student2@example.com");
const t2 = await mint(TEACHER2, "qa.teacher2@example.com");
const api = async (tok: string, path: string, init: RequestInit = {}) => { const r = await fetch(BASE + path, { ...init, headers: { cookie: `aria_access=${tok}`, "content-type": "application/json" } }); const text = await r.text(); let body: unknown = text; try { body = JSON.parse(text); } catch { /* csv */ } return { status: r.status, body: body as any }; };
const db = new CosmosClient(env.COSMOS_CONNECTION_STRING).database(env.COSMOS_DATABASE || "aria-shared");
const lessonsC = db.container("teach-lessons"), sharesC = db.container("teach-shares");
const fail: string[] = [];
const check = (ok: unknown, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };
const now = new Date().toISOString();
const user = (id: string, email: string, name: string, role?: string) => ({ id, email, username: id, passwordHash: "", createdAt: now, onboardedAt: now, profile: { displayName: name, ...(role ? { role } : {}), age: 15, accessibility: "none", reducedMotion: false, captions: false, slowerPace: false, simplerLanguage: false, notes: null, learner: { completedAt: now, preferences: { completedAt: now } } } });
await db.container("users").items.upsert(user(STUDENT, "qa.student2@example.com", "Sara QA"));
await db.container("users").items.upsert(user(TEACHER2, "qa.teacher2@example.com", "Mr Bilal QA", "teacher"));

// The QA lesson, and everything about the teacher as it was (restored at the end).
const lectures = (await api(tT, "/api/lectures")).body;
const list = (lectures?.lectures ?? lectures?.items ?? lectures) as Array<{ id: string; topic: string; status: string }>;
let lessonId = "";
for (const l of list.filter((x) => x.topic.startsWith("Hash tables without") && x.status?.startsWith("ready"))) {
  const snap = (await api(tT, `/api/progressive-lectures/${l.id}`)).body;
  if (snap?.complete && snap.beats?.length >= 4) { lessonId = l.id; console.log(`lesson: "${l.topic}" (${snap.beats.length} boards)`); break; }
}
if (!lessonId) throw new Error("no finished QA lesson");
const readDoc = async (id: string, pk: string) => { try { return (await lessonsC.item(id, pk).read()).resource ?? null; } catch { return null; } };
const profileBefore = await readDoc("profile", TEACHER);
const lessonBefore = await readDoc(lessonId, TEACHER);
if (!profileBefore) await api(tT, "/api/teach/profile", { method: "POST", body: JSON.stringify({ displayName: "Ms QA", subject: "Computer Science" }) });
if (!lessonBefore) await api(tT, "/api/teach/lessons", { method: "POST", body: JSON.stringify({ sessionId: lessonId }) });
const shareBefore = (lessonBefore as { shareId?: string } | null)?.shareId ?? null;
await api(t2, "/api/teach/profile", { method: "POST", body: JSON.stringify({ displayName: "Mr Bilal QA", subject: "Computer Science" }) });

const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
async function page(tok: string | null, w = 1440, h = 900, theme = "dark"): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  if (tok) await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(`try{localStorage.setItem("aria.guide.seen","1");localStorage.setItem("aria.theme","${theme}")}catch(e){}`);
  return p;
}
const shot = (p: Page, name: string, full = false) => p.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
let code = "", schoolCode = "", shareId = "", reportToken = "", copyShare = "";
try {
  // 1. Home
  const t = await page(tT);
  await t.goto(`${BASE}/teach`, { timeout: 180_000 });
  await t.locator("[data-teach-composer]").waitFor({ timeout: 120_000 });
  await t.waitForTimeout(2500);
  await shot(t, "01-home");
  check(await t.locator("[data-teach-nav]").count() === 4, "sidebar: Home · Lessons · Classes · School");

  // 2. A new class from the Classes page
  await t.locator('[data-teach-nav="classes"]').click();
  await t.locator("[data-classes-new]").click();
  await t.locator("[data-new-class-name]").fill("QA Class 9 B");
  await t.locator("[data-new-class-go]").click();
  await t.locator("[data-class-code]").waitFor({ timeout: 60_000 });
  code = (await t.locator("[data-class-code]").innerText()).trim();
  check(/^[A-HJ-NP-Z2-9]{6}$/.test(code), `class made with code ${code}`);
  await shot(t, "02-class-empty");

  // 3. Assign the QA lesson, due tomorrow
  await t.locator("[data-class-assign]").click();
  await t.locator(`[data-assign-lesson="${lessonId}"]`).click();
  await t.getByRole("button", { name: "Tomorrow" }).click();
  await t.locator("[data-assign-go]").click();
  await t.locator("[data-class-assignment]").first().waitFor({ timeout: 120_000 });
  shareId = (await t.locator("[data-class-assignment]").first().getAttribute("data-class-assignment")) ?? "";
  check(shareId.length === 10, `assigned (link ${shareId}${shareBefore ? ", already shared" : ", shared on the way"})`);
  check((await t.locator("[data-class-assignment]").first().innerText()).includes("Due tomorrow"), "due date shows: Due tomorrow");
  await shot(t, "03-class-assigned");

  // 4. The student joins with the link, sees the lesson, starts it
  const s = await page(tS, 1280, 860);
  await s.goto(`${BASE}/c/${code}`, { timeout: 180_000 });
  await s.locator("[data-class-join]").waitFor({ timeout: 120_000 });
  await shot(s, "04-student-join");
  await s.locator("[data-class-join-go]").click();
  await s.locator("[data-class-item]").first().waitFor({ timeout: 60_000 });
  await shot(s, "05-student-class");
  await s.locator("[data-class-item-go]").first().click();
  await s.locator("[data-shared-start]").click({ timeout: 120_000 });
  await s.waitForTimeout(9000);
  // Board 2 and 3 (the Next button), then what they ask Aria and a check (the player's own ask flow is voice; the
  // reports it sends are posted here the same way).
  for (let i = 0; i < 2; i++) { await s.getByRole("button", { name: /next/i }).first().click().catch(() => undefined); await s.waitForTimeout(3500); }
  const asked = await api(tS, `/api/l/${shareId}/asked`, { method: "POST", body: JSON.stringify({ index: 1, question: "Why can't two keys share one slot?" }) });
  await api(tS, `/api/l/${shareId}/asked`, { method: "POST", body: JSON.stringify({ index: 2, question: "What happens when the table is full?" }) });
  await api(tS, `/api/l/${shareId}/asked`, { method: "POST", body: JSON.stringify({ index: 2, correct: false, question: "Where does key 17 go?" }) });
  check(asked.body?.ok === true, "a question asked during the lesson is recorded");
  const back = await api(tS, `/api/c/${code}`);
  check(back.body?.assignments?.[0]?.mark?.opened === true, `student's class page knows they started (${back.body?.assignments?.[0]?.mark?.watched}% watched)`);

  // 5. Teacher: students tab, parent report (opened with no sign-in), marks book, export
  await t.reload();
  await t.locator('[data-class-tab="students"]').click();
  await t.locator(`[data-class-student="${STUDENT}"]`).waitFor({ timeout: 60_000 });
  check(true, "the student shows in the class");
  await t.locator(`[data-class-student="${STUDENT}"] [data-student-report]`).click();
  const reportUrl = (await t.locator("[data-report-url]").innerText({ timeout: 30_000 })).trim();
  reportToken = reportUrl.split("/r/")[1] ?? "";
  await shot(t, "06-parent-report-dialog");
  const parent = await page(null, 420, 900, "light");
  await parent.goto(reportUrl, { timeout: 120_000 });
  await parent.locator("[data-parent-report]").waitFor({ timeout: 60_000 });
  check((await parent.locator("[data-parent-report]").innerText()).includes("Sara QA"), "parent report opens without sign-in and names the student");
  await shot(parent, "07-parent-report-phone", true);
  await t.keyboard.press("Escape");
  await t.locator('[data-class-tab="marks"]').click();
  await t.locator("[data-class-marks]").waitFor({ timeout: 30_000 });
  await shot(t, "08-marks");
  const csv = await api(tT, `/api/teach/classes/${code}/export`);
  check(typeof csv.body === "string" && csv.body.includes("Sara QA") && csv.body.includes("watched %"), "CSV export has the student and the columns");
  const ov = (await api(tT, "/api/teach/overview")).body;
  check(ov?.due?.some((d: { code: string }) => d.code === code), "home 'Needs you' lists the assignment due tomorrow");
  check(ov?.questions >= 2, `home counts the questions asked this week (${ov?.questions})`);

  // 6. Insights in the studio, Aria's reading (< 1¢), the re-teach brief
  await t.goto(`${BASE}/teach/lesson/${lessonId}?tab=insights`, { timeout: 180_000 });
  await t.locator("[data-studio-insights]").waitFor({ timeout: 120_000 });
  check((await t.locator("[data-insights-asked]").innerText()).includes("share one slot"), "insights list what the student asked");
  check(await t.locator("[data-insights-funnel] li").count() >= 4, "insights show every board's reach");
  await t.locator("[data-insights-read]").click();
  await t.locator("[data-insights-ai] p.leading-relaxed").waitFor({ timeout: 120_000 });
  check(true, "Aria's reading came back");
  await shot(t, "09-insights");
  await t.locator("[data-insights-reteach]").click();
  await t.waitForURL(`${BASE}/teach`, { timeout: 60_000 });
  await t.waitForTimeout(4000);
  const planner = await t.locator('[aria-label="Planning chat"]').innerText().catch(() => "");
  check(/re-teach/i.test(planner), "re-teach opens the planning chat with the brief");
  await shot(t, "10-reteach-plan");

  // 7. School: the teacher makes one and shares the QA lesson; a colleague joins and uses it
  await t.goto(`${BASE}/teach/school`, { timeout: 180_000 });
  await t.locator("[data-school-setup]").waitFor({ timeout: 60_000 });
  await t.getByRole("tab", { name: "Make a school" }).click();
  await t.locator("[data-school-input]").fill("QA Grammar School");
  await t.locator("[data-school-go]").click();
  await t.locator("[data-school-code]").waitFor({ timeout: 60_000 });
  schoolCode = (await t.locator("[data-school-code]").innerText()).trim();
  await t.locator("[data-school-add]").click();
  await t.locator(`[data-school-add-lesson="${lessonId}"]`).click();
  await t.locator(`[data-school-lesson="${shareId}"]`).waitFor({ timeout: 60_000 });
  check(true, `school ${schoolCode} made; the lesson is in its library`);
  await shot(t, "11-school");
  const join2 = await api(t2, "/api/teach/school", { method: "POST", body: JSON.stringify({ join: schoolCode }) });
  check(join2.status === 200, "a colleague joins with the code");
  const c2 = await page(t2);
  await c2.goto(`${BASE}/teach/school`, { timeout: 180_000 });
  await c2.locator(`[data-school-lesson="${shareId}"] [data-school-copy]`).click({ timeout: 120_000 });
  await c2.getByText("is now in your lessons").waitFor({ timeout: 60_000 });
  const mine2 = (await api(t2, "/api/teach/lessons")).body?.lessons ?? [];
  const copy = mine2.find((l: { copiedFrom?: unknown }) => l.copiedFrom);
  copyShare = copy?.shareId ?? "";
  check(copy && copy.shareId !== shareId, "the colleague has their own copy with their own link");
  await c2.goto(`${BASE}/teach/lesson/${copy.id}`, { timeout: 180_000 });
  await c2.locator("[data-studio-copy-note]").waitFor({ timeout: 60_000 });
  check(await c2.locator("[data-build-card='ready']").count() >= 4, "the copy's boards show in their studio");
  await shot(c2, "12-colleague-copy");

  // 8. Lessons page, light mode home, phone widths
  await t.goto(`${BASE}/teach/lessons`, { timeout: 180_000 });
  await t.locator("[data-lessons-grid]").waitFor({ timeout: 60_000 });
  await t.waitForTimeout(1500);
  await shot(t, "13-lessons");
  const light = await page(tT, 1440, 900, "light");
  await light.goto(`${BASE}/teach`, { timeout: 180_000 });
  await light.locator("[data-needs-you]").waitFor({ timeout: 120_000 });
  await light.waitForTimeout(2000);
  await shot(light, "14-home-light", true);
  const ph = await page(tT, 390, 844);
  for (const [path, name] of [[`/teach/classes/${code}`, "15-phone-class"], ["/teach", "16-phone-home"]] as const) {
    await ph.goto(BASE + path, { timeout: 180_000 });
    await ph.waitForTimeout(5000);
    await shot(ph, name, true);
    const o = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    check(o.sw <= o.iw + 1, `phone ${path}: no sideways scroll (${o.sw}/${o.iw})`);
  }
} finally {
  // Every record this test made, deleted; the teacher's lesson and profile put back as they were.
  const dropPartition = async (pk: string) => {
    const { resources } = await sharesC.items.query({ query: "SELECT c.id FROM c WHERE c.shareId = @s", parameters: [{ name: "@s", value: pk }] }, { partitionKey: pk }).fetchAll();
    for (const r of resources) await sharesC.item(r.id, pk).delete().catch(() => undefined);
  };
  if (code) { await dropPartition(`class:${code}`); await lessonsC.item(`class-${code}`, TEACHER).delete().catch(() => undefined); }
  if (schoolCode) await dropPartition(`school:${schoolCode}`);
  if (reportToken) await dropPartition(`report:${reportToken}`);
  if (shareId) {
    if (shareBefore === shareId) {
      for (const id of [`view-${STUDENT}`, `sub-${STUDENT}`]) await sharesC.item(id, shareId).delete().catch(() => undefined);
    } else await dropPartition(shareId);
  }
  if (copyShare) await dropPartition(copyShare);
  const { resources: t2docs } = await lessonsC.items.query({ query: "SELECT c.id FROM c WHERE c.teacherId = @t", parameters: [{ name: "@t", value: TEACHER2 }] }, { partitionKey: TEACHER2 }).fetchAll();
  for (const d of t2docs) await lessonsC.item(d.id, TEACHER2).delete().catch(() => undefined);
  if (lessonBefore) await lessonsC.items.upsert(lessonBefore); else await lessonsC.item(lessonId, TEACHER).delete().catch(() => undefined);
  if (profileBefore) await lessonsC.items.upsert(profileBefore); else await lessonsC.item("profile", TEACHER).delete().catch(() => undefined);
  for (const id of [STUDENT, TEACHER2]) await db.container("users").item(id, id).delete().catch(() => undefined);
  console.log("cleaned up: class, school, report, link views, the colleague's copy, temporary accounts; lesson and profile restored");
  await browser.close();
}
console.log(errors.length ? `PAGE ERRORS: ${[...new Set(errors)].join(" / ").slice(0, 600)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT}`);
