import "server-only";
import { teachContainer } from "@/lib/db/cosmos";
import { getJson, putJson } from "@/lib/capture/store";
import { applyProgress, type PublishedLesson, type Share, type ShareView, type TeacherProfile, type TeachLesson } from "./types";

/**
 * Teacher mode's storage (lib/teach/types.ts). Lessons and the teacher's profile are read in the teacher's own
 * partition; a link and its views in the link's partition. The published boards are a blob (shared/<id>/lesson.json).
 */

const notFound = (e: unknown) => (e as { code?: number }).code === 404;

async function read<T extends object>(which: "teach-lessons" | "teach-shares", id: string, pk: string): Promise<T | null> {
  const c = await teachContainer(which);
  try {
    const { resource } = await c.item(id, pk).read<T & { id: string }>();
    return resource ?? null;
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

export const teacherProfile = (teacherId: string) => read<TeacherProfile>("teach-lessons", "profile", teacherId);

export async function saveTeacherProfile(teacherId: string, fields: { displayName: string; school?: string; subject?: string }): Promise<TeacherProfile> {
  const c = await teachContainer("teach-lessons");
  const now = new Date().toISOString();
  const before = await teacherProfile(teacherId);
  const doc: TeacherProfile = { id: "profile", teacherId, kind: "profile", displayName: fields.displayName, ...(fields.school ? { school: fields.school } : {}), ...(fields.subject ? { subject: fields.subject } : {}), createdAt: before?.createdAt ?? now, updatedAt: now };
  await c.items.upsert(doc);
  return doc;
}

export async function listLessons(teacherId: string): Promise<TeachLesson[]> {
  const c = await teachContainer("teach-lessons");
  const { resources } = await c.items.query<TeachLesson>({ query: "SELECT * FROM c WHERE c.teacherId = @t AND c.kind = 'lesson' ORDER BY c.updatedAt DESC", parameters: [{ name: "@t", value: teacherId }] }, { partitionKey: teacherId }).fetchAll();
  return resources.map(strip);
}

export const getLesson = async (teacherId: string, id: string) => {
  const l = await read<TeachLesson>("teach-lessons", id, teacherId);
  return l && l.kind === "lesson" ? strip(l) : null;
};

export async function saveLesson(lesson: TeachLesson): Promise<TeachLesson> {
  const c = await teachContainer("teach-lessons");
  const doc = { ...lesson, updatedAt: new Date().toISOString() };
  await c.items.upsert(doc);
  return doc;
}

export const getShare = async (shareId: string) => {
  const s = await read<Share>("teach-shares", "share", shareId);
  return s && s.kind === "share" ? strip(s) : null;
};

export async function saveShare(share: Share, lesson: PublishedLesson): Promise<Share> {
  await putJson(share.blobName, lesson);
  const c = await teachContainer("teach-shares");
  const doc = { ...share, updatedAt: new Date().toISOString() };
  await c.items.upsert(doc);
  return doc;
}

export const publishedLesson = (share: Share) => getJson<PublishedLesson>(share.blobName);

export async function listViews(shareId: string): Promise<ShareView[]> {
  const c = await teachContainer("teach-shares");
  const { resources } = await c.items.query<ShareView>({ query: "SELECT * FROM c WHERE c.shareId = @s AND c.kind = 'view' ORDER BY c.lastAt DESC", parameters: [{ name: "@s", value: shareId }] }, { partitionKey: shareId }).fetchAll();
  return resources.map(strip);
}

/** A student opened the link: their view made, or its open count and time moved on. */
export async function recordOpen(shareId: string, student: { id: string; name: string; email: string }, total: number): Promise<ShareView> {
  const c = await teachContainer("teach-shares");
  const now = new Date().toISOString();
  const id = `view-${student.id}`;
  const before = await read<ShareView>("teach-shares", id, shareId);
  const doc: ShareView = before
    // An open within 15 s of the last (a reload, a page that loads twice) is the same visit.
    ? { ...strip(before), name: student.name || before.name, email: student.email || before.email, opens: Date.now() - Date.parse(before.lastAt) < 15_000 ? before.opens : before.opens + 1, total: total || before.total, lastAt: now }
    : { id, shareId, kind: "view", studentId: student.id, name: student.name, email: student.email, openedAt: now, lastAt: now, opens: 1, seen: [], total, completed: false };
  await c.items.upsert(doc);
  return doc;
}

/** A board reached (or the end): added to the student's view, retried once if two reports race. */
export async function recordProgress(shareId: string, studentId: string, report: { index?: number; total?: number; completed?: boolean }): Promise<ShareView | null> {
  const c = await teachContainer("teach-shares");
  for (let attempt = 0; attempt < 3; attempt++) {
    let current: (ShareView & { _etag?: string }) | null = null;
    try { current = (await c.item(`view-${studentId}`, shareId).read<ShareView & { _etag?: string }>()).resource ?? null; } catch (e) { if (!notFound(e)) throw e; }
    if (!current) return null;
    const next = applyProgress(strip(current), report, new Date().toISOString());
    try {
      await c.item(next.id, shareId).replace(next, current._etag ? { accessCondition: { type: "IfMatch", condition: current._etag } } : undefined);
      return next;
    } catch (e) {
      if ((e as { code?: number }).code === 412) continue;
      throw e;
    }
  }
  return null;
}

function strip<T extends object>(doc: T): T {
  const out = { ...doc } as Record<string, unknown>;
  for (const k of ["_rid", "_self", "_etag", "_attachments", "_ts"]) delete out[k];
  return out as T;
}
