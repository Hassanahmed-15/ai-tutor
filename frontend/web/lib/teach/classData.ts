import "server-only";
import { loadExam } from "@/lib/practice/store";
import { finalResults, scoreOf } from "./exerciseRules";
import { getShare, listMembers, listSubmissions, listViews } from "./store";
import { percentWatched, type ShareView } from "./types";
import { assignmentSummary, marksBook, type Assignment, type AssignmentData, type BookRow, type ClassMember } from "./classRules";

/**
 * A class's numbers, read from its assignments' links (lib/teach/classRules.ts): for each assignment, who watched how
 * much and how they did on its exercise; then the marks book and each assignment's summary. Only the class's members
 * count — anyone else who had the link is not in this class's book.
 */
export type ClassNumbers = {
  members: ClassMember[];
  data: AssignmentData[];
  /** The raw views (for activity and insights), by assignment, members only. */
  views: ShareView[][];
  book: BookRow[];
  summaries: Array<ReturnType<typeof assignmentSummary> & { shareId: string }>;
};

export async function assignmentData(a: Assignment, only?: Set<string>): Promise<{ data: AssignmentData; views: ShareView[] }> {
  const share = await getShare(a.shareId).catch(() => null);
  if (!share) return { data: { assignment: a, views: [], subs: [], hasExercise: false }, views: [] };
  const [views, subs, exam] = await Promise.all([listViews(a.shareId).catch(() => []), share.exercise ? listSubmissions(a.shareId).catch(() => []) : Promise.resolve([]), share.exercise ? loadExam(share.exercise.examId).catch(() => null) : Promise.resolve(null)]);
  const mine = only ? views.filter((v) => only.has(v.studentId)) : views;
  return {
    views: mine,
    data: {
      assignment: a,
      hasExercise: Boolean(share.exercise),
      views: mine.map((v) => ({ studentId: v.studentId, percent: percentWatched(v.seen, v.total, v.completed), completed: v.completed })),
      subs: subs.filter((s) => !only || only.has(s.studentId)).map((s) => ({ studentId: s.studentId, status: s.status, percent: s.status === "released" ? scoreOf(finalResults(s, exam?.questions ?? [])).percent : null })),
    },
  };
}

export async function classNumbers(code: string, assignments: Assignment[], now = Date.now()): Promise<ClassNumbers> {
  const members = await listMembers(code);
  const ids = new Set(members.map((m) => m.studentId));
  const loaded = await Promise.all(assignments.map((a) => assignmentData(a, ids)));
  const data = loaded.map((l) => l.data);
  return {
    members,
    data,
    views: loaded.map((l) => l.views),
    book: marksBook(members, data, now),
    summaries: data.map((d) => ({ ...assignmentSummary(d, [...ids], now), shareId: d.assignment.shareId })),
  };
}
