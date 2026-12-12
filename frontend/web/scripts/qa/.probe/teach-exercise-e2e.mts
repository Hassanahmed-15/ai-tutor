// Teacher mode phase 2 end to end — FREE: the exercise is seeded on disk (3 questions) and marked by the teacher, so no
// AI runs. Teacher = the QA account's finished lesson; a temporary student is made and deleted; every record cleaned.
// Steps: studio Exercise tab (form) → seeded sheet shows with answers → marking "I'll mark it myself" → Generate link →
// student: lesson intro shows the exercise → answers (MCQ + typed) → hands in → teacher Class tab: "To mark" →
// opens their work, marks, comments, releases → student sees their marks.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
import { chromium, type Page } from "playwright";
const OUT = join(homedir(), "aria-qa-images", process.env.PHONE === "1" ? "2026-12-09-teacher-exercise-phone" : "2026-12-09-teacher-exercise");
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
await db.container("users").items.upsert({ id: STUDENT, email: "qa.student@example.com", username: STUDENT, passwordHash: "", createdAt: now, onboardedAt: now, profile: { displayName: "QA Student", age: 15, accessibility: "none", reducedMotion: false, captions: false, slowerPace: false, simplerLanguage: false, notes: null, learner: { completedAt: now, preferences: { completedAt: now } } } });

const lectures = (await api(tT, "/api/lectures")).body;
const list = (lectures?.lectures ?? lectures?.items ?? lectures) as Array<{ id: string; topic: string }>;
const lessonId = list.find((l) => l.topic.startsWith("Hash tables without"))?.id;
if (!lessonId) throw new Error("QA lesson not found");
const hadProfile = Boolean((await api(tT, "/api/teach/profile")).body?.profile);
const hadLesson = (await api(tT, `/api/teach/lessons/${lessonId}`)).status === 200;
if (!hadProfile) await api(tT, "/api/teach/profile", { method: "POST", body: JSON.stringify({ displayName: "Mr Hassan (test)" }) });
await api(tT, "/api/teach/lessons", { method: "POST", body: JSON.stringify({ sessionId: lessonId }) });

// The seeded sheet (what Aria would have written), on this machine's exam store.
const examId = randomBytes(16).toString("hex");
const examDir = join(process.cwd(), ".canvas-cache", "practice", "exam");
mkdirSync(examDir, { recursive: true });
const q = (n: number, rest: object) => ({ id: `q${n}`, n, difficulty: "medium", subtopic: "Hashing", ...rest });
writeFileSync(join(examDir, `${examId}.json`), JSON.stringify({ id: examId, userId: TEACHER, plan: { topic: "Hash tables without linked lists", level: "As taught in the lesson", subtopics: [], count: 3, mix: { easy: 0, medium: 3, hard: 0 }, styles: ["mcq", "short"], minutes: null }, createdAt: now, costUsd: 0, minutes: null, questions: [
  q(1, { style: "mcq", marks: 1, stem: "With linear probing, a key whose slot is taken goes to…", options: { A: "a linked list", B: "the next free slot", C: "slot 0", D: "a new table" }, parts: [], answerOn: "screen", scheme: { id: "q1", answer: "B", points: [{ label: "", text: "B", marks: 1 }], working: [], commonErrors: [] } }),
  q(2, { style: "short", marks: 2, stem: "What is $89 \\bmod 10$, and which slot does key 89 go to?", parts: [{ label: "", marks: 2, text: "" }], answerOn: "screen", scheme: { id: "q2", points: [{ label: "", text: "9", marks: 1 }, { label: "", text: "slot 9", marks: 1 }], working: ["89 = 8×10 + 9"], commonErrors: [] } }),
  q(3, { style: "short", marks: 3, stem: "Explain why clustering slows down searching.", parts: [{ label: "", marks: 3, text: "" }], answerOn: "screen", scheme: { id: "q3", points: [{ label: "", text: "runs of full slots form", marks: 1 }, { label: "", text: "a search probes along the run", marks: 1 }, { label: "", text: "longer runs mean more probes", marks: 1 }], working: [], commonErrors: [] } }),
] }));
const lessonsC = db.container("teach-lessons");
const { resource: lessonDoc } = await lessonsC.item(lessonId, TEACHER).read();
await lessonsC.items.upsert({ ...lessonDoc, exercise: { status: "ready", settings: { source: "lesson", count: 3, difficulty: "balanced", styles: ["mcq", "short"], marking: "ai" }, examId, changes: [], updatedAt: now } });

const browser = await chromium.launch({ channel: "chrome" });
const errors: string[] = [];
// PHONE=1: the whole flow on a phone-sized screen (teacher and student both), screenshots in their own folder.
const PHONE = process.env.PHONE === "1";
async function page(tok: string, w = PHONE ? 390 : 1366, h = PHONE ? 844 : 860): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(`try{localStorage.setItem("aria.guide.seen","1");localStorage.setItem("aria.theme","dark")}catch(e){}`);
  return p;
}
let shareId = "";
try {
  const t = await page(tT);
  await t.goto(`${BASE}/teach/lesson/${lessonId}`, { timeout: 180_000 });
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.getByRole("tab", { name: "Exercise" }).click();
  await t.locator("[data-studio-exercise]").waitFor({ timeout: 30_000 });
  const qCount = await t.locator("[data-exercise-question]").count();
  check(qCount === 3, `Exercise tab shows the sheet (${qCount} questions)`);
  await t.locator('[data-exercise-question="q2"]').getByRole("button", { name: /show the answer/ }).click();
  await t.screenshot({ path: join(OUT, "01-exercise-tab.png") });
  // Marked by the teacher (no AI): set it in the tab.
  await Promise.all([t.waitForResponse((r) => r.url().includes("/exercise") && r.request().method() === "PATCH"), t.getByLabel("Who marks it").selectOption("teacher")]);
  check((await api(tT, `/api/teach/lessons/${lessonId}/exercise`)).body?.exercise?.settings?.marking === "teacher", "marking set to 'I'll mark it myself'");
  // The create form, as a teacher with no exercise would see it ("Start again").
  await t.getByRole("button", { name: "Start again" }).click();
  await t.locator("[data-exercise-form]").waitFor();
  await t.getByRole("radio", { name: /My questions, exactly/ }).click();
  await t.screenshot({ path: join(OUT, "02-exercise-form.png") });
  check(await t.locator("[data-exercise-create]").isDisabled(), "'Use my questions' waits for the teacher's file");
  await t.getByRole("button", { name: "Cancel" }).click();
  // Publish
  await t.locator("[data-studio-publish]").click();
  await t.locator("[data-studio-link]").waitFor({ timeout: 60_000 });
  shareId = (await t.locator("[data-studio-link]").innerText()).split("/l/")[1] ?? "";
  const share = (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.share;
  check(Boolean(share?.exercise?.examId) && share.exercise.examId !== examId && share.exercise.marking === "teacher", "link carries a frozen copy of the exercise, teacher-marked");

  // Student
  const s = await page(tS);
  await s.goto(`${BASE}/l/${shareId}`, { timeout: 180_000 });
  await s.locator("[data-shared-exercise-open]").waitFor({ timeout: 120_000 });
  await s.screenshot({ path: join(OUT, "03-student-intro.png") });
  const pub = (await api(tS, `/api/l/${shareId}`)).body;
  check(pub?.exercise?.questions?.length === 3 && !JSON.stringify(pub.exercise).includes("scheme") && !JSON.stringify(pub.exercise).includes("commonErrors"), "the student gets the questions without answers or mark schemes");
  await s.locator("[data-shared-exercise-open]").click();
  // The questions read aloud in the teacher's voice (one clip).
  const [tts] = await Promise.all([s.waitForResponse((r) => r.url().includes("/api/tts"), { timeout: 60_000 }), s.locator('[data-read-q="q1"]').click()]);
  check(tts.status() === 200 && /audio/.test(tts.headers()["content-type"] ?? ""), `Listen: question 1 read aloud (${tts.status()} ${tts.headers()["content-type"]})`);
  await s.locator('[data-read-q="q1"]').click();
  await s.getByRole("button", { name: /Option B/ }).click();
  const boxes = s.locator("textarea");
  await boxes.nth(0).fill("89 mod 10 is 9, so it goes in slot 9");
  await boxes.nth(1).fill("Full slots join into long runs, so a search has to check many slots one after another.");
  await s.screenshot({ path: join(OUT, "04-student-answers.png") });
  await s.getByRole("button", { name: /Submit for marking|Submit anyway/ }).click();
  await s.locator('[data-shared-lesson="handed-in"]').waitFor({ timeout: 30_000 });
  await s.screenshot({ path: join(OUT, "05-student-handed-in.png") });
  check((await s.locator("main").innerText()).includes("will mark it"), "student told the teacher will mark it");
  check((await api(tS, `/api/l/${shareId}/submit`, { method: "POST", body: JSON.stringify({ answers: {} }) })).status === 409, "handing in twice is refused");

  // Teacher marks
  await t.reload();
  await t.locator("[data-lesson-studio]").waitFor({ timeout: 60_000 });
  await t.getByRole("tab", { name: /Class/ }).click();
  await t.locator(`[data-class-row="${STUDENT}"]`).waitFor({ timeout: 30_000 });
  await t.screenshot({ path: join(OUT, "06-class-leaderboard.png") });
  check((await t.locator("[data-studio-students]").innerText()).includes("To mark"), "class tab shows the work waiting to be marked");
  await t.locator(`[data-class-row="${STUDENT}"]`).click();
  await t.locator("[data-class-review]").waitFor({ timeout: 30_000 });
  const marks = t.locator('[data-class-review] input[type="number"]');
  await marks.nth(0).fill("1");
  await marks.nth(1).fill("2");
  await marks.nth(2).fill("2");
  await t.locator('[data-review-question="q3"] input[placeholder^="Comment"]').fill("Good — also say that longer runs mean more probes.");
  await t.screenshot({ path: join(OUT, "07-teacher-marking.png") });
  await t.locator("[data-review-release]").click();
  await t.getByText(/Released/).waitFor({ timeout: 15_000 });
  check(true, "teacher released the marks");

  // Student sees them
  await s.reload();
  await s.locator("[data-shared-exercise-open]").waitFor({ timeout: 60_000 });
  check((await s.locator("[data-shared-exercise-open]").innerText()).includes("Marked"), "student sees 'Marked'");
  await s.locator("[data-shared-exercise-open]").click();
  await s.waitForTimeout(2500);
  await s.screenshot({ path: join(OUT, "08-student-results.png"), fullPage: true });
  const res = (await api(tS, `/api/l/${shareId}/submission`)).body;
  check(res?.result?.total === 5 && res.result.max === 6 && JSON.stringify(res.result).includes("also say that longer runs"), `student's result: ${res?.result?.total}/${res?.result?.max} (${res?.result?.percent}%) with the teacher's comment`);
  const lb = (await api(tT, `/api/teach/lessons/${lessonId}/submissions`)).body?.rows?.[0];
  check(lb?.name === "QA Student" && lb.score === 83.3 && lb.rank === 1, `leaderboard: #${lb?.rank} ${lb?.name} ${lb?.score}%`);
} finally {
  if (!hadLesson) await lessonsC.item(lessonId, TEACHER).delete().catch(() => undefined);
  if (!hadProfile) await lessonsC.item("profile", TEACHER).delete().catch(() => undefined);
  if (shareId) {
    const sharesC = db.container("teach-shares");
    const { resources } = await sharesC.items.query({ query: "SELECT c.id FROM c WHERE c.shareId = @s", parameters: [{ name: "@s", value: shareId }] }, { partitionKey: shareId }).fetchAll();
    for (const r of resources) await sharesC.item(r.id, shareId).delete().catch(() => undefined);
  }
  rmSync(join(examDir, `${examId}.json`), { force: true });
  await db.container("users").item(STUDENT, STUDENT).delete().catch(() => undefined);
  console.log("cleaned up: lesson, link, views, submission, seeded exam, temporary student");
  await browser.close();
}
console.log(errors.length ? `PAGE ERRORS: ${[...new Set(errors)].join(" / ").slice(0, 600)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT}`);
