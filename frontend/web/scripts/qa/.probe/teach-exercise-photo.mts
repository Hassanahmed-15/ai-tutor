// Teacher mode, the phone flow with the REAL AI (~5¢): a PHOTO of the teacher's question sheet → "make questions like
// mine" → published → a student hands in a PHOTO of their written answers → Aria reads the photo and marks it.
// Everything made is deleted at the end (lesson record if new, link, views, submission, temporary student, exams).
import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { CosmosClient } from "@azure/cosmos";
import { SignJWT } from "jose";
const BASE = "http://localhost:3000";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const mint = (sub: string, email: string) => new SignJWT({ email }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuedAt().setExpirationTime("2h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const STUDENT = "qa-student-teach-photo";
const tT = await mint(TEACHER, "teacher@example.com");
const tS = await mint(STUDENT, "qa.student3@example.com");
const api = async (tok: string, path: string, init: RequestInit = {}) => { const r = await fetch(BASE + path, { ...init, headers: { cookie: `aria_access=${tok}`, ...(init.body instanceof FormData ? {} : { "content-type": "application/json" }) } }); return { status: r.status, body: await r.json().catch(() => null) }; };
const db = new CosmosClient(env.COSMOS_CONNECTION_STRING).database(env.COSMOS_DATABASE || "aria-shared");
const fail: string[] = [];
const check = (ok: unknown, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const examDir = join(process.cwd(), ".canvas-cache", "practice", "exam");
const now = new Date().toISOString();

/** A page of text drawn like a photo of paper (slightly warm paper, a little tilt) — what a phone photo gives. */
function paperPhoto(lines: string[], hand = false): Buffer {
  const W = 1100, H = 160 + lines.length * 62;
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  g.fillStyle = "#efe9dc"; g.fillRect(0, 0, W, H);
  g.translate(W / 2, H / 2); g.rotate(-0.012); g.translate(-W / 2, -H / 2);
  g.fillStyle = hand ? "#1f2f6b" : "#1a1a1a";
  g.font = hand ? "italic 34px sans-serif" : "32px serif";
  lines.forEach((l, i) => g.fillText(l, 70, 100 + i * 62));
  return c.toBuffer("image/png");
}

await db.container("users").items.upsert({ id: STUDENT, email: "qa.student3@example.com", username: STUDENT, passwordHash: "", createdAt: now, onboardedAt: now, profile: { displayName: "QA Photo Student", age: 15, accessibility: "none", reducedMotion: false, captions: false, slowerPace: false, simplerLanguage: false, notes: null, learner: { completedAt: now, preferences: { completedAt: now } } } });
const list = ((b) => b?.lectures ?? b?.items ?? b)((await api(tT, "/api/lectures")).body) as Array<{ id: string; topic: string }>;
const lessonId = list.find((l) => l.topic.startsWith("Hash tables without"))!.id;
const hadLesson = (await api(tT, `/api/teach/lessons/${lessonId}`)).status === 200;
const lessonBefore = hadLesson ? (await api(tT, `/api/teach/lessons/${lessonId}`)).body?.lesson : null;
await api(tT, "/api/teach/lessons", { method: "POST", body: JSON.stringify({ sessionId: lessonId }) });
const ex = `/api/teach/lessons/${lessonId}/exercise`;
async function waitReady(label: string, maxS = 240) {
  const t0 = Date.now();
  for (;;) {
    await sleep(4000);
    const d = (await api(tT, ex)).body;
    const st = d?.exercise?.status;
    if (st === "ready" || st === "failed") { console.log(`  ${label}: ${st} in ${Math.round((Date.now() - t0) / 1000)} s${d.exercise.error ? ` (${d.exercise.error})` : ""}`); return d; }
    if (Date.now() - t0 > maxS * 1000) { console.log(`  ${label}: still ${st} after ${maxS} s`); return d; }
  }
}
let shareId = "";
try {
  // 1. A photo of the teacher's sheet → "questions like mine"
  const sheet = paperPhoto(["Class 10 Computer Science - Hashing worksheet", "", "1. A hash table has 7 slots and uses h(k) = k mod 7.", "   In which slot does the key 23 go?  [1]", "", "2. Keys 15 and 22 are inserted, in that order, using linear", "   probing with h(k) = k mod 7. Give the slot of each key.  [2]", "", "3. Which of these is NOT a collision-handling method?", "   A) linear probing  B) quadratic probing  C) binary search  [1]"]);
  const form = new FormData();
  form.append("file", new Blob([sheet], { type: "image/png" }), "worksheet-photo.png");
  form.append("purpose", "example-questions");
  const att = await api(tT, "/api/planner/attach", { method: "POST", body: form });
  check(att.status === 200 && att.body?.id, `1. photo of the teacher's sheet read (${att.status}${att.body?.error ? `: ${att.body.error}` : ""})`);
  check((await api(tT, ex, { method: "POST", body: JSON.stringify({ settings: { source: "like", count: 3, difficulty: "balanced", styles: ["mcq", "short"], marking: "ai" }, attachmentId: att.body?.id }) })).status === 202, "   'questions like mine': started");
  const d = await waitReady("written like the sheet");
  const qs = (d.questions ?? []) as Array<{ id: string; n: number; style: string; marks: number; stem: string; options?: Record<string, string>; scheme: { answer?: string; points: Array<{ text: string }> } }>;
  for (const q of qs) console.log(`    Q${q.n} [${q.style}, ${q.marks}] ${q.stem.replace(/\s+/g, " ").slice(0, 120)}  → ${q.scheme.answer ?? q.scheme.points.map((p) => p.text).join("; ").slice(0, 90)}`);
  check(d.exercise?.status === "ready" && qs.length >= 3, `   ${qs.length} questions written`);
  const all = qs.map((q) => `${q.stem} ${Object.values(q.options ?? {}).join(" ")}`).join(" | ");
  check(/hash|slot|prob|collision/i.test(all), "   about the same topic as the teacher's sheet");
  const copied = qs.filter((q) => /\b23\b/.test(q.stem) && /mod\s*7|bmod 7/.test(q.stem) || /15 and 22/.test(q.stem));
  check(copied.length === 0, `   none is the teacher's own question (${copied.length} copied)`);

  // 2. The same photo, "use my questions exactly" (so the right answers are known), published
  check((await api(tT, ex, { method: "POST", body: JSON.stringify({ settings: { source: "exact", marking: "ai" }, attachmentId: att.body?.id }) })).status === 202, "2. 'use my questions exactly' from the photo: started");
  const d2 = await waitReady("read exactly");
  const exact = (d2.questions ?? []) as typeof qs;
  for (const q of exact) console.log(`    Q${q.n} [${q.style}, ${q.marks}] ${q.stem.replace(/\s+/g, " ").slice(0, 110)}  → ${q.scheme.answer ?? q.scheme.points.map((p) => p.text).join("; ").slice(0, 80)}`);
  check(exact.length === 3, `   the 3 questions read from the photo (${exact.length})`);
  const pub = await api(tT, `/api/teach/lessons/${lessonId}/publish`, { method: "POST" });
  shareId = pub.body?.share?.shareId ?? "";
  check(Boolean(shareId) && pub.body.share.exercise?.marking === "ai", "   published (Aria marks)");

  // 3. The student taps the multiple choice and hands in a photo of their written answers
  await api(tS, `/api/l/${shareId}`);
  const sq = (await api(tS, `/api/l/${shareId}`)).body.exercise.questions as Array<{ id: string; style: string; stem: string }>;
  const answers: Record<string, { choice?: string; text?: string }> = {};
  // The multiple choice: tapped (four choices) or its letter typed (a teacher's three-choice question).
  for (const q of sq) if (q.style === "mcq") answers[q.id] = { choice: "C" }; else if (/Write the letter/.test(q.stem)) answers[q.id] = { text: "C" };
  console.log(`    the student sees Q3 as: ${sq[2]?.style} — ${sq[2]?.stem.replace(/\s+/g, " ").slice(0, 140)}`);
  const photo = paperPhoto(["My answers", "", "1)  23 mod 7 = 2  ->  slot 2", "", "2)  15 mod 7 = 1, so 15 goes in slot 1.", "    22 mod 7 = 1 too, slot 1 is taken,", "    so linear probing puts 22 in slot 2."], true);
  const sub = await api(tS, `/api/l/${shareId}/submit`, { method: "POST", body: JSON.stringify({ answers, images: [`data:image/png;base64,${photo.toString("base64")}`] }) });
  check(sub.status === 202, `3. student tapped the MCQ and handed in a photo of their working (${sub.status}${sub.body?.error ? `: ${sub.body.error}` : ""})`);
  let res: { submission?: { status: string }; result?: { total: number; max: number; percent: number; results: Array<{ id: string; awarded: number; max: number; studentAnswer?: string; feedback: string }> } } = {};
  for (let i = 0; i < 40; i++) { await sleep(4000); res = (await api(tS, `/api/l/${shareId}/submission`)).body; if (res?.submission?.status === "released") break; }
  check(res?.submission?.status === "released" && res.result, `   Aria read the photo and marked it: ${res?.result?.total}/${res?.result?.max} (${res?.result?.percent}%)`);
  for (const r of res?.result?.results ?? []) console.log(`    ${r.id}: ${r.awarded}/${r.max} — read "${(r.studentAnswer ?? "").replace(/\s+/g, " ").slice(0, 70)}" — ${r.feedback.slice(0, 100)}`);
  check(res?.result?.total === res?.result?.max, "   all right answers (two on the photo, one tapped) got full marks");
  if (process.env.DEBUG) {
    const det = (await api(tT, `/api/teach/lessons/${lessonId}/submissions/${STUDENT}`)).body;
    for (const q of det?.questions ?? []) console.log(`  STORED ${q.id} style=${q.style} parts=${JSON.stringify(q.parts)} points=${JSON.stringify(q.scheme?.points)}`);
    console.log(`  AI ${JSON.stringify(det?.submission?.ai?.results?.map((r: { id: string; awarded: number; max: number; points?: unknown }) => r)).slice(0, 1500)}`);
  }
  const photos = (await api(tT, `/api/teach/lessons/${lessonId}/submissions/${STUDENT}`)).body?.submission?.photos ?? [];
  check(photos.length === 1, `   the teacher can see the photo (${photos.length})`);
} finally {
  const lessonsC = db.container("teach-lessons");
  if (lessonBefore) await lessonsC.items.upsert(lessonBefore).catch(() => undefined); else await lessonsC.item(lessonId, TEACHER).delete().catch(() => undefined);
  if (shareId && shareId !== lessonBefore?.shareId) {
    const sharesC = db.container("teach-shares");
    const { resources } = await sharesC.items.query({ query: "SELECT c.id FROM c WHERE c.shareId = @s", parameters: [{ name: "@s", value: shareId }] }, { partitionKey: shareId }).fetchAll();
    for (const r of resources) await sharesC.item(r.id, shareId).delete().catch(() => undefined);
  } else if (shareId) {
    for (const id of [`view-${STUDENT}`, `sub-${STUDENT}`]) await db.container("teach-shares").item(id, shareId).delete().catch(() => undefined);
  }
  for (const f of readdirSync(examDir)) { const p = join(examDir, f); if (statSync(p).mtimeMs >= started - 1000) { try { const j = JSON.parse(readFileSync(p, "utf8")); if (j.userId === TEACHER && j.plan?.topic?.startsWith("Hash tables without")) rmSync(p); } catch { /* not an exam */ } } }
  await db.container("users").item(STUDENT, STUDENT).delete().catch(() => undefined);
  console.log("cleaned up: link, views, submission, exams made, temporary student; the lesson record restored");
}
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
