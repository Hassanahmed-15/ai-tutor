// The studio chat on a lesson Aria made (New lesson), end to end through the real route, on a THROWAWAY COPY of a
// kept lesson (its session and board docs copied under a new id, then deleted; the original is never written).
// ≈ 10–20¢: one plan call, a new board written by the lesson's own board writer (its picture too), then a move and a
// take-out (free). Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/qa/.probe/teach-lesson-chat.mts <lessonSessionId>
import { randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import { progressiveBeats, progressiveSession, upsertProgressiveBeat } from "@/lib/progressiveLectureStore";
import { progressiveLectureBeats, progressiveLectureSessions } from "@/lib/db/cosmos";
import { getLesson, saveLesson } from "@/lib/teach/store";
import { teachContainer } from "@/lib/db/cosmos";

const TEACHER = process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919";
const BASE = "http://localhost:3000";
const source = process.argv[2];
const fail: string[] = [];
const check = (ok: unknown, s: string) => { console.log(`${ok ? "✓" : "✗"} ${s}`); if (!ok) fail.push(s); };

const session = await progressiveSession(TEACHER, source);
const lesson = await getLesson(TEACHER, source);
if (!session || !lesson) throw new Error("no such lesson");
const id = `qa-chat-${randomBytes(8).toString("hex")}`;
const docs = await progressiveBeats(source);
await progressiveLectureSessions().items.create({ ...session, id, title: undefined, topic: `${session.topic} (chat test)`, lectureId: null, updatedAt: new Date().toISOString() } as never);
for (const d of docs) await upsertProgressiveBeat({ ...d, id: `${id}:${d.sequence}`, sessionId: id });
await saveLesson({ ...lesson, id, sessionId: id, title: `${lesson.title} (chat test)`, hidden: [], edits: [], shareId: undefined, publishedAt: undefined });
console.log(`copy ${id}: ${session.plan.length} boards`);

const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(TEACHER).setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(process.env.AUTH_SECRET!));
const api = async (path: string, init: RequestInit = {}) => { const r = await fetch(BASE + path, { ...init, headers: { cookie: `aria_access=${tok}`, "content-type": "application/json" } }); return { status: r.status, body: await r.json().catch(() => null) }; };
const say = async (instruction: string, open: number) => {
  const t0 = Date.now();
  const r = await api(`/api/teach/lessons/${id}/edit`, { method: "POST", body: JSON.stringify({ sequence: open, instruction }) });
  if (r.status !== 202) throw new Error(`edit ${r.status}: ${JSON.stringify(r.body)}`);
  for (let i = 0; i < 120; i++) {
    await new Promise((res) => setTimeout(res, 5000));
    const e = (await api(`/api/teach/lessons/${id}`)).body?.lesson?.edits?.at(-1);
    if (e && e.status !== "running") { console.log(`  ${Math.round((Date.now() - t0) / 1000)} s · ${e.status}: ${e.reply ?? e.error}`); return e; }
  }
  throw new Error("the chat never finished");
};
const titles = async () => ((await api(`/api/progressive-lectures/${id}`)).body?.beats ?? []).map((b: { title: string }) => b.title);
try {
  // CHANGE=1: only "change the picture on a board" (the board drawn again with the change), then stop.
  if (process.env.CHANGE === "1") {
    const snapBefore = (await api(`/api/progressive-lectures/${id}`)).body?.beats?.[3];
    const e = await say("Change the picture on board 4 so it is a clear labelled diagram showing water moving out of a plant cell placed in salt water.", 3);
    const snapAfter = (await api(`/api/progressive-lectures/${id}`)).body?.beats?.[3];
    const pic = (b: unknown) => JSON.stringify(b ?? {}).match(/"subject":"([^"]{0,160})/)?.[1] ?? "(none)";
    check(e.status === "done" && JSON.stringify(snapAfter) !== JSON.stringify(snapBefore), "board 4 was drawn again with the change");
    console.log(`  board 4 picture before: ${pic(snapBefore)}\n  board 4 picture after:  ${pic(snapAfter)}`);
    throw new Error("__done__");
  }
  const before = await titles();
  console.log(`  before: ${before.map((t: string, i: number) => `${i + 1}.${t.slice(0, 28)}`).join(" | ")}`);
  const e1 = await say("Add a board after board 2 with an everyday example that explains how the heart pumps blood, like a pump pushing water.", 1);
  const after1 = await titles();
  check(e1.status === "done" && after1.length === before.length + 1, `a new board 3 (${after1.length} boards, was ${before.length})`);
  console.log(`  new board 3: "${after1[2]}"; board 4 is now "${after1[3]}" (was board 3 "${before[2]}")`);
  check(after1[3] === before[2] && after1[1] === before[1], "the boards after it moved down one, in order");
  const e2 = await say("Move board 5 to be board 2, and take out the last board.", 0);
  const after2 = await titles();
  const lessonNow = (await api(`/api/teach/lessons/${id}`)).body?.lesson;
  check(e2.status === "done" && after2[1] === after1[4], `board 5 moved to 2 ("${after2[1]}")`);
  check(lessonNow?.hidden?.includes(after2.length - 1), `the last board taken out (hidden ${JSON.stringify(lessonNow?.hidden)})`);
} catch (e) {
  if (!(e instanceof Error && e.message === "__done__")) throw e;
} finally {
  const all = await progressiveBeats(id).catch(() => []);
  for (const d of all) await progressiveLectureBeats().item(d.id, id).delete().catch(() => undefined);
  await progressiveLectureSessions().item(id, TEACHER).delete().catch(() => undefined);
  await (await teachContainer("teach-lessons")).item(id, TEACHER).delete().catch(() => undefined);
  console.log("copy deleted");
}
console.log(fail.length ? `FAILED: ${fail.length}` : "ALL CHECKS PASSED");
