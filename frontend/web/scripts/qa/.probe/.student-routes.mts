// Free: the owner's recent lessons — which build route each took (course-style "suprnotes" or plain "prompt"), and subject.
import { progressiveSession } from "@/lib/progressiveLectureStore";
import { listLessons } from "@/lib/teach/store";
import { progressiveLectureSessions } from "@/lib/db/cosmos";

const T = "c82ec597-f14f-4849-a512-6549f14d5919";
const teacherIds = new Set((await listLessons(T)).map((l) => l.id));
const { resources } = await progressiveLectureSessions().items.query(
  { query: "SELECT TOP 25 c.id, c.topic, c.sourceType, c.createdAt FROM c WHERE c.userId = @u AND c.status = 'complete' ORDER BY c.createdAt DESC", parameters: [{ name: "@u", value: T }] },
  { partitionKey: T },
).fetchAll();
for (const r of resources as Array<{ id: string; topic: string; sourceType: string; createdAt: string }>) {
  const s = (await progressiveSession(T, r.id)) as unknown as Record<string, any>;
  const c = ((s?.plan ?? []) as Array<{ canvas?: Record<string, any> }>).map((p) => p.canvas ?? {});
  const subject = [...new Set(c.map((x) => x.subject).filter(Boolean))].join(",") || "-";
  console.log(`${r.createdAt.slice(0, 16)} ${teacherIds.has(r.id) ? "TEACHER" : "student"} ${r.sourceType.padEnd(9)} course=${c.filter((x) => x.course).length}/${c.length} subject=${subject.padEnd(10)} ${r.topic.slice(0, 60)}`);
}
