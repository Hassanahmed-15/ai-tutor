import "server-only";
import type { VoiceMood } from "@/lib/teachers";
import { teachContainer } from "@/lib/db/cosmos";
import { getFile, getJson, putFile, putJson } from "@/lib/capture/store";
import { applyProgress, type PublishedLesson, type Share, type ShareView, type TeacherProfile, type TeachLesson } from "./types";
import type { Submission } from "./exerciseRules";
import { capped, type AskedInLesson, type CheckInLesson, type ClassHead, type ClassMember, type ReportToken, type School, type SchoolLesson, type SchoolTeacher, type TeachClass } from "./classRules";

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

export async function saveTeacherProfile(teacherId: string, fields: { displayName?: string; school?: string; subject?: string; voice?: TeacherProfile["voice"] | null; lessonVoice?: string; voiceMood?: VoiceMood; /** null: left their school. */ schoolCode?: string | null }): Promise<TeacherProfile> {
  const c = await teachContainer("teach-lessons");
  const now = new Date().toISOString();
  const before = await teacherProfile(teacherId);
  const voice = fields.voice === null ? undefined : fields.voice ?? before?.voice;
  const lessonVoice = fields.lessonVoice ?? before?.lessonVoice;
  const voiceMood = fields.voiceMood ?? before?.voiceMood;
  const doc: TeacherProfile = {
    id: "profile", teacherId, kind: "profile", displayName: fields.displayName || before?.displayName || "Teacher",
    ...((fields.school ?? before?.school) ? { school: fields.school ?? before?.school } : {}),
    ...((fields.subject ?? before?.subject) ? { subject: fields.subject ?? before?.subject } : {}),
    ...(fields.schoolCode === null ? {} : (fields.schoolCode ?? before?.schoolCode) ? { schoolCode: fields.schoolCode ?? before?.schoolCode } : {}),
    ...(voice ? { voice } : {}),
    ...(lessonVoice && !(lessonVoice === "own" && !voice) ? { lessonVoice } : {}),
    ...(voiceMood && voiceMood !== "normal" ? { voiceMood } : {}),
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

/** A lesson's card pictures (lib/teach/covers.ts), set on their own: not an edit, so "Edited …" and the order stay. */
export async function setLessonCovers(teacherId: string, id: string, covers: string[], coversAt: string): Promise<void> {
  const c = await teachContainer("teach-lessons");
  await c.item(id, teacherId).patch([{ op: "set", path: "/covers", value: covers }, { op: "set", path: "/coversAt", value: coversAt }]);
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
export const recordProgress = (shareId: string, studentId: string, report: { index?: number; total?: number; completed?: boolean }) =>
  updateView(shareId, studentId, (v) => applyProgress(v, report, new Date().toISOString()));

/** A question the student asked Aria while watching (the newest 40 kept). */
export const recordAsked = (shareId: string, studentId: string, asked: AskedInLesson) =>
  updateView(shareId, studentId, (v) => ({ ...v, asked: capped([...(v.asked ?? []).filter((a) => !(a.index === asked.index && a.question === asked.question)), asked], 40) }));

/** A check inside the lesson the student answered (the newest 60 kept). */
export const recordCheck = (shareId: string, studentId: string, check: CheckInLesson) =>
  updateView(shareId, studentId, (v) => ({ ...v, checks: capped([...(v.checks ?? []), check], 60) }));

/** A student's view changed by `fn`, safely when two changes race (read, change, replace if unchanged; 3 tries). */
async function updateView(shareId: string, studentId: string, fn: (v: ShareView) => ShareView): Promise<ShareView | null> {
  const c = await teachContainer("teach-shares");
  for (let attempt = 0; attempt < 3; attempt++) {
    let current: (ShareView & { _etag?: string }) | null = null;
    try { current = (await c.item(`view-${studentId}`, shareId).read<ShareView & { _etag?: string }>()).resource ?? null; } catch (e) { if (!notFound(e)) throw e; }
    if (!current) return null;
    const next = fn(strip(current));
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

/* ── Classes (lib/teach/classRules.ts) ──────────────────────────────────────────────────────────────────────
 * The teacher's copy is in their partition (teach-lessons, class-<code>); the copy students reach by the code, and
 * the members, are in the code's partition of teach-shares ("class:<code>"). Saving the class writes both. */

const classSpace = (code: string) => `class:${code}`;
const schoolSpace = (code: string) => `school:${code}`;
const reportSpace = (token: string) => `report:${token}`;

async function readIn<T extends object>(space: string, id: string): Promise<T | null> {
  return read<T>("teach-shares", id, space);
}

async function listIn<T extends object>(space: string, kind: string): Promise<T[]> {
  const c = await teachContainer("teach-shares");
  const { resources } = await c.items.query<T>({ query: "SELECT * FROM c WHERE c.shareId = @s AND c.kind = @k", parameters: [{ name: "@s", value: space }, { name: "@k", value: kind }] }, { partitionKey: space }).fetchAll();
  return resources.map(strip);
}

export async function listClasses(teacherId: string): Promise<TeachClass[]> {
  const c = await teachContainer("teach-lessons");
  const { resources } = await c.items.query<TeachClass>({ query: "SELECT * FROM c WHERE c.teacherId = @t AND c.kind = 'class' ORDER BY c.updatedAt DESC", parameters: [{ name: "@t", value: teacherId }] }, { partitionKey: teacherId }).fetchAll();
  return resources.map(strip);
}

export const getClass = async (teacherId: string, code: string) => {
  const k = await read<TeachClass>("teach-lessons", `class-${code}`, teacherId);
  return k && k.kind === "class" ? strip(k) : null;
};

/** A class saved: the teacher's copy, and the copy students reach by its code. */
export async function saveClass(cls: TeachClass, teacherName: string): Promise<TeachClass> {
  const now = new Date().toISOString();
  const doc = { ...cls, updatedAt: now };
  await (await teachContainer("teach-lessons")).items.upsert(doc);
  const head: ClassHead = { id: "class", shareId: classSpace(cls.code), kind: "classhead", code: cls.code, teacherId: cls.teacherId, teacherName, name: cls.name, ...(cls.subject ? { subject: cls.subject } : {}), assignments: cls.assignments, ...(cls.archived ? { archived: true } : {}), updatedAt: now };
  await (await teachContainer("teach-shares")).items.upsert(head);
  return doc;
}

/** Is this code free for a new class (no class has it yet)? */
export const classCodeFree = async (code: string) => !(await readIn<ClassHead>(classSpace(code), "class"));

export const classHead = async (code: string) => {
  const h = await readIn<ClassHead>(classSpace(code), "class");
  return h && h.kind === "classhead" ? h : null;
};

export const listMembers = (code: string) => listIn<ClassMember>(classSpace(code), "member");

export const getMember = async (code: string, studentId: string) => {
  const m = await readIn<ClassMember>(classSpace(code), `member-${studentId}`);
  return m && m.kind === "member" ? m : null;
};

export async function joinClass(code: string, student: { id: string; name: string; email: string }): Promise<ClassMember> {
  const before = await getMember(code, student.id);
  if (before) return before;
  const doc: ClassMember = { id: `member-${student.id}`, shareId: classSpace(code), kind: "member", code, studentId: student.id, name: student.name, email: student.email, joinedAt: new Date().toISOString() };
  await (await teachContainer("teach-shares")).items.upsert(doc);
  return doc;
}

export async function removeMember(code: string, studentId: string): Promise<void> {
  try { await (await teachContainer("teach-shares")).item(`member-${studentId}`, classSpace(code)).delete(); } catch (e) { if (!notFound(e)) throw e; }
}

/** The classes a student is in (across every class's partition; a student is in a handful at most). */
export async function studentClasses(studentId: string): Promise<ClassMember[]> {
  const c = await teachContainer("teach-shares");
  const { resources } = await c.items.query<ClassMember>({ query: "SELECT * FROM c WHERE c.kind = 'member' AND c.studentId = @s", parameters: [{ name: "@s", value: studentId }] }).fetchAll();
  return resources.map(strip);
}

/** A class deleted: the teacher's copy, its code copy and its members (the lessons and their links stay). */
export async function deleteClass(teacherId: string, code: string): Promise<void> {
  const shares = await teachContainer("teach-shares");
  for (const m of await listMembers(code)) await removeMember(code, m.studentId);
  try { await shares.item("class", classSpace(code)).delete(); } catch (e) { if (!notFound(e)) throw e; }
  try { await (await teachContainer("teach-lessons")).item(`class-${code}`, teacherId).delete(); } catch (e) { if (!notFound(e)) throw e; }
}

/* ── Parent reports ─────────────────────────────────────────────────────────────────────────────────────── */

export const getReport = async (token: string) => {
  const r = await readIn<ReportToken>(reportSpace(token), "report");
  return r && r.kind === "report" ? r : null;
};

export async function saveReport(r: Omit<ReportToken, "id" | "shareId" | "kind">): Promise<ReportToken> {
  const doc: ReportToken = { ...r, id: "report", shareId: reportSpace(r.token), kind: "report" };
  await (await teachContainer("teach-shares")).items.upsert(doc);
  return doc;
}

/* ── Schools ────────────────────────────────────────────────────────────────────────────────────────────── */

export const getSchool = async (code: string) => {
  const s = await readIn<School>(schoolSpace(code), "school");
  return s && s.kind === "school" ? s : null;
};

export async function createSchool(code: string, name: string, teacherId: string): Promise<School> {
  const doc: School = { id: "school", shareId: schoolSpace(code), kind: "school", code, name, createdBy: teacherId, createdAt: new Date().toISOString() };
  await (await teachContainer("teach-shares")).items.upsert(doc);
  return doc;
}

export async function addSchoolTeacher(code: string, t: { teacherId: string; name: string; subject?: string }): Promise<void> {
  const doc: SchoolTeacher = { id: `teacher-${t.teacherId}`, shareId: schoolSpace(code), kind: "schoolteacher", code, teacherId: t.teacherId, name: t.name, ...(t.subject ? { subject: t.subject } : {}), joinedAt: new Date().toISOString() };
  await (await teachContainer("teach-shares")).items.upsert(doc);
}

export async function removeSchoolTeacher(code: string, teacherId: string): Promise<void> {
  try { await (await teachContainer("teach-shares")).item(`teacher-${teacherId}`, schoolSpace(code)).delete(); } catch (e) { if (!notFound(e)) throw e; }
}

export const listSchoolTeachers = (code: string) => listIn<SchoolTeacher>(schoolSpace(code), "schoolteacher");
export const listSchoolLessons = async (code: string) => (await listIn<SchoolLesson>(schoolSpace(code), "schoollesson")).sort((a, b) => b.addedAt.localeCompare(a.addedAt));

export async function addSchoolLesson(code: string, l: Omit<SchoolLesson, "id" | "shareId" | "kind" | "code" | "addedAt">): Promise<SchoolLesson> {
  const doc: SchoolLesson = { ...l, id: `lesson-${l.lessonShareId}`, shareId: schoolSpace(code), kind: "schoollesson", code, addedAt: new Date().toISOString() };
  await (await teachContainer("teach-shares")).items.upsert(doc);
  return doc;
}

export async function removeSchoolLesson(code: string, lessonShareId: string): Promise<void> {
  try { await (await teachContainer("teach-shares")).item(`lesson-${lessonShareId}`, schoolSpace(code)).delete(); } catch (e) { if (!notFound(e)) throw e; }
}

/** A share saved without writing its boards again (a copy that reuses the colleague's frozen lesson). */
export async function saveShareDoc(share: Share): Promise<Share> {
  const doc = { ...share, updatedAt: new Date().toISOString() };
  await (await teachContainer("teach-shares")).items.upsert(doc);
  return doc;
}
