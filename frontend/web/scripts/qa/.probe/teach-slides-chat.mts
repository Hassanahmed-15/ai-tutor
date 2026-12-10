// The narrated-slides studio chat, end to end on a THROWAWAY COPY of a kept slides lesson (the original is never
// touched; the copy is deleted at the end). Default run ≈ 2¢: "take out slide 2 and on slide 1 don't say X" (one plan
// call, one slide re-explained, its new sentences spoken). ADD=1 also asks for a new slide in the deck's design
// (gpt-image-2, ≈ 5–15¢). Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/qa/.probe/teach-slides-chat.mts <sourceLessonId> "<word to leave out>"
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import { chromium } from "playwright";
import { getJson, putJson } from "@/lib/capture/store";
import { getLesson, saveLesson } from "@/lib/teach/store";
import { teachContainer } from "@/lib/db/cosmos";
import type { SlidesDoc } from "@/lib/teach/slides";

const OUT = join(homedir(), "aria-qa-images", "2026-12-10-slides-chat");
mkdirSync(OUT, { recursive: true });
const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const [source, word = "hypotenuse"] = process.argv.slice(2);
const fail: string[] = [];
const check = (ok: unknown, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };

// The copy: the slides doc and the lesson record under a new id (the slide pictures are shared, read only).
const src = await getJson<SlidesDoc>(`teach/slides/${source}.json`);
const srcLesson = await getLesson(TEACHER, source);
if (!src || !srcLesson) throw new Error("no such slides lesson");
const id = `sl-${randomBytes(12).toString("hex")}`;
const now = new Date().toISOString();
await putJson(`teach/slides/${id}.json`, { ...src, id, title: `${src.title} (chat test)` });
await saveLesson({ ...srcLesson, id, sessionId: id, title: `${srcLesson.title} (chat test)`, hidden: [], edits: [], shareId: undefined, publishedAt: undefined, createdAt: now, updatedAt: now });
console.log(`copy ${id} of ${source} (${src.pages.length} slides)`);

const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(TEACHER).setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(process.env.AUTH_SECRET!));
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "aria_access", value: tok, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();
const errors: string[] = [];
p.on("pageerror", (e) => errors.push(e.message));
await p.addInitScript(`try{localStorage.setItem("aria.theme","dark")}catch(e){}`);
const ask = async (text: string, shot: string, waitS = 240) => {
  await p.locator("[data-slides-chat-input]").fill(text);
  await p.locator("[data-slides-chat-send]").click();
  await p.locator('[data-chat-turn="running"]').waitFor({ timeout: 30_000 });
  await p.locator('[data-chat-turn="running"]').waitFor({ state: "detached", timeout: waitS * 1000 });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: join(OUT, `${shot}.png`) });
  await p.waitForTimeout(7000);
  const board = await p.evaluate(() => ({ reveal: document.querySelectorAll("[data-slide-reveal]").length, images: [...document.querySelectorAll("[data-slide-reveal] image")].map((i) => (i as SVGImageElement).getBBox().width).join(",") }));
  console.log(`  board 9.5 s after the reply: ${board.reveal} slide layers, image widths ${board.images || "none"}`);
  await p.screenshot({ path: join(OUT, `${shot}-later.png`) });
  return (await p.locator("[data-chat-turn]").last().innerText()).replace(/\s+/g, " ");
};
try {
  await p.goto(`http://localhost:3000/teach/lesson/${id}`, { timeout: 180_000 });
  await p.locator("[data-slides-chat]").waitFor({ timeout: 120_000 });
  await p.screenshot({ path: join(OUT, "01-chat-empty.png") });

  const t1 = Date.now();
  const r1 = await ask(`Take out slide 2, and on slide 1 don't use the word "${word}".`, "02-after-remove-explain");
  console.log(`  reply (${Math.round((Date.now() - t1) / 1000)} s): ${r1.slice(0, 300)}`);
  const lesson1 = await getLesson(TEACHER, id);
  const doc1 = await getJson<SlidesDoc>(`teach/slides/${id}.json`);
  check(lesson1?.hidden.includes(1), "slide 2 taken out");
  const said = doc1?.narrations[0]?.sentences.join(" ") ?? "";
  check(said && !new RegExp(word, "i").test(said), `slide 1 explained again without "${word}"`);
  console.log(`  slide 1 now: ${said.slice(0, 240)}`);

  if (process.env.ADD === "1") {
    const t2 = Date.now();
    const r2 = await ask("Add a slide after slide 1 titled \"Key facts\" with the points: a² + b² = c²; it only works in right-angled triangles; c is always the longest side. Same design as my slides.", "03-after-add", 420);
    console.log(`  reply (${Math.round((Date.now() - t2) / 1000)} s): ${r2.slice(0, 300)}`);
    const doc2 = await getJson<SlidesDoc>(`teach/slides/${id}.json`);
    check(doc2?.pages.length === src.pages.length + 1 && doc2.pages[1]?.made === "added", `a new slide 2 in the deck (${doc2?.pages.length} slides)`);
    check(Boolean(doc2?.beats[1]), "the new slide is explained and on its board");
    console.log(`  new slide says: ${doc2?.narrations[1]?.sentences.join(" ").slice(0, 240)}; cost so far $${doc2?.costUsd.toFixed(3)}`);
    await p.locator("[data-studio-all-boards]").click().catch(() => undefined);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: join(OUT, "04-grid-with-new-slide.png") });
    // The new slide's own picture, full size, to look at.
    const img = doc2?.pages[1]?.image;
    if (img) await p.goto(`http://localhost:3000/api/canvas-lecture/image/${img}`).then(() => p.screenshot({ path: join(OUT, "05-new-slide.png") }));
  }
} finally {
  // The copy deleted (its record and doc); the original was never written.
  await (await teachContainer("teach-lessons")).item(id, TEACHER).delete().catch(() => undefined);
  await putJson(`teach/slides/${id}.json`, { deleted: true }).catch(() => undefined);
  await b.close();
}
console.log(errors.length ? `PAGE ERRORS: ${errors.join(" / ").slice(0, 400)}` : "no page errors");
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
console.log(`shots: ${OUT}`);
