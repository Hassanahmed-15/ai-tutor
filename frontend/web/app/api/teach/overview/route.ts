import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { listClasses, listLessons, listSubmissions, listViews } from "@/lib/teach/store";
import { classNumbers } from "@/lib/teach/classData";
import { dueLabel } from "@/lib/teach/classRules";

/**
 * GET /api/teach/overview — what needs the teacher today (the home screen): work to mark, questions students asked Aria
 * this week, and each class's assignments due in the next 7 days or overdue, with how many have done them.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const now = Date.now();
  const week = 7 * 86_400_000;
  const [lessons, classes] = await Promise.all([listLessons(me.id), listClasses(me.id)]);
  const shared = lessons.filter((l) => l.shareId);
  const perLesson = await Promise.all(shared.map(async (l) => {
    const [views, subs] = await Promise.all([listViews(l.shareId!).catch(() => []), listSubmissions(l.shareId!).catch(() => [])]);
    const questions = views.reduce((t, v) => t + (v.asked ?? []).filter((a) => now - Date.parse(a.at) <= week).length, 0);
    return { id: l.id, title: l.title, toMark: subs.filter((s) => s.status === "to-mark" || s.status === "to-review").length, questions };
  }));
  const due: Array<{ code: string; className: string; title: string; lessonId: string; label: string; late: boolean; done: number; total: number }> = [];
  for (const c of classes.filter((k) => !k.archived)) {
    const soon = c.assignments.filter((a) => a.dueAt && Date.parse(a.dueAt) - now <= week && now - Date.parse(a.dueAt) <= 2 * week);
    if (!soon.length) continue;
    const n = await classNumbers(c.code, soon, now).catch(() => null);
    soon.forEach((a, i) => due.push({ code: c.code, className: c.name, title: a.title, lessonId: a.lessonId, label: dueLabel(a.dueAt, now), late: Date.parse(a.dueAt!) < now, done: n?.summaries[i]?.done ?? 0, total: n?.summaries[i]?.total ?? 0 }));
  }
  due.sort((a, b) => Number(b.late) - Number(a.late) || a.label.localeCompare(b.label));
  return NextResponse.json({
    toMark: perLesson.reduce((t, l) => t + l.toMark, 0),
    toMarkLessons: perLesson.filter((l) => l.toMark).map((l) => ({ id: l.id, title: l.title, count: l.toMark })),
    questions: perLesson.reduce((t, l) => t + l.questions, 0),
    questionLessons: perLesson.filter((l) => l.questions).sort((a, b) => b.questions - a.questions).slice(0, 4).map((l) => ({ id: l.id, title: l.title, count: l.questions })),
    due: due.slice(0, 8),
    classes: classes.filter((k) => !k.archived).length,
  });
}
