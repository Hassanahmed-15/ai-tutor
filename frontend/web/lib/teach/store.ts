import "server-only";
import { teachContainer } from "@/lib/db/cosmos";
import { getFile, getJson, putFile, putJson } from "@/lib/capture/store";
import { applyProgress, type PublishedLesson, type Share, type ShareView, type TeacherProfile, type TeachLesson } from "./types";
import type { Submission } from "./exerciseRules";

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

export async function saveTeacherProfile(teacherId: string, fields: { displayName?: string; school?: string; subject?: string; voice?: TeacherProfile["voice"] | null; lessonVoice?: string }): Promise<TeacherProfile> {
  const c = await teachContainer("teach-lessons");
  const now = new Date().toISOString();
  const before = await teacherProfile(teacherId);
  const voice = fields.voice === null ? undefined : fields.voice ?? before?.voice;
  const lessonVoice = fields.lessonVoice ?? before?.lessonVoice;
  const doc: TeacherProfile = {
    id: "profile", teacherId, kind: "profile", displayName: fields.displayName || before?.displayName || "Teacher",
    ...((fields.school ?? before?.school) ? { school: fields.school ?? before?.school } : {}),
    ...((fields.subject ?? before?.subject) ? { subject: fields.subject ?? before?.subject } : {}),
    ...(voice ? { voice } : {}),
    ...(lessonVoice && !(lessonVoice === "own" && !voice) ? { lessonVoice } : {}),
    createdAt: before?.createdAt ?? now, updatedAt: now,
  };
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

/* ── Phase 2: submissions and their photos ─────────────────────────────────────────────────────────────── */

export async function getSubmission(shareId: string, studentId: string): Promise<Submission | null> {
  const s = await read<Submission>("teach-shares", `sub-${studentId}`, shareId);
  return s && s.kind === "submission" ? strip(s) : null;
}

export async function saveSubmission(sub: Submission): Promise<Submission> {
  const c = await teachContainer("teach-shares");
  await c.items.upsert(sub);
  return sub;
}

export async function listSubmissions(shareId: string): Promise<Submission[]> {
  const c = await teachContainer("teach-shares");
  const { resources } = await c.items.query<Submission>({ query: "SELECT * FROM c WHERE c.shareId = @s AND c.kind = 'submission' ORDER BY c.submittedAt DESC", parameters: [{ name: "@s", value: shareId }] }, { partitionKey: shareId }).fetchAll();
  return resources.map(strip);
}

const photoName = (shareId: string, studentId: string, n: number) => `shared/${shareId}/answers/${studentId.replace(/[^A-Za-z0-9_-]/g, "_")}/${n}.jpg`;

/** A student's photos of their working, kept for the teacher (data URLs in, blob names out). */
export async function keepPhotos(shareId: string, studentId: string, dataUrls: string[]): Promise<string[]> {
  const names: string[] = [];
  for (const [i, url] of dataUrls.slice(0, 10).entries()) {
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(url);
    if (!m) continue;
    const name = photoName(shareId, studentId, i + 1);
    await putFile(name, Buffer.from(m[2], "base64"), `image/${m[1]}`);
    names.push(name);
  }
  return names;
}

export const getPhoto = (name: string) => getFile(name);

function strip<T extends object>(doc: T): T {
  const out = { ...doc } as Record<string, unknown>;
  for (const k of ["_rid", "_self", "_etag", "_attachments", "_ts"]) delete out[k];
  return out as T;
}
