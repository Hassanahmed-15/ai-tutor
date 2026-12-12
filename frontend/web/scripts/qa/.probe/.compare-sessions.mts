// Free: a teacher's lesson (New lesson) and a recent student lesson from a typed topic, their build settings side by side.
import { progressiveSession, progressiveInput } from "@/lib/progressiveLectureStore";
import { listLessons } from "@/lib/teach/store";
import { progressiveLectureSessions } from "@/lib/db/cosmos";

const T = "c82ec597-f14f-4849-a512-6549f14d5919";
const teacherIds = new Set((await listLessons(T)).map((l) => l.id));
const { resources } = await progressiveLectureSessions().items.query(
  { query: "SELECT TOP 60 c.id, c.topic, c.sourceType, c.createdAt FROM c WHERE c.userId = @u AND c.status = 'complete' ORDER BY c.createdAt DESC", parameters: [{ name: "@u", value: T }] },
  { partitionKey: T },
).fetchAll();
const student = (resources as Array<{ id: string; sourceType: string }>).find((r) => !teacherIds.has(r.id) && r.sourceType === "prompt");
const ids: Record<string, string | undefined> = { teacher: process.argv[2] ?? "1317fb29-8174-4edf-a586-370e158477c9", student: student?.id };
for (const [who, id] of Object.entries(ids)) {
  if (!id) { console.log(who, "none found"); continue; }
  const s = (await progressiveSession(T, id)) as unknown as Record<string, any>;
  const inp = (await progressiveInput(s as never)) as unknown as Record<string, any>;
  const c = (s.plan as Array<{ canvas?: Record<string, any> }>).map((p) => p.canvas ?? {});
  console.log(`${who}: "${s.topic}" (${String(s.createdAt).slice(0, 10)}) engine=${s.boardEngine} source=${s.sourceType} mode=${s.mode} boards=${s.plan.length} cost=$${Number(s.costUsd ?? 0).toFixed(2)}`);
  console.log(`  course=${c.filter((x) => x.course).length}/${c.length} written=${c.filter((x) => x.written).length} subject=${[...new Set(c.map((x) => x.subject).filter(Boolean))].join(",")} stages=${[...new Set(c.map((x) => x.stage))].join(",")}`);
  console.log(`  input keys: ${Object.keys(inp).filter((k) => inp[k] != null && inp[k] !== "").sort().join(",")}`);
}
