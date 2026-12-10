import "server-only";
import { randomBytes } from "node:crypto";
import { getShare, saveLesson, saveShare, teacherProfile } from "./store";
import { newShareId, publishedBeats, rewriteImageUrls, type Share, type TeachLesson } from "./types";
import { progressiveSession, progressiveSnapshot } from "@/lib/progressiveLectureStore";
import { loadExam, saveExam } from "@/lib/practice/store";
import { studentView } from "@/lib/practice/rules";
import { slidesDoc } from "./slides";

/** Why a lesson could not be published, with the HTTP status the route answers with. */
export class PublishError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/**
 * A lesson published (Generate link, Update the link, or assigned to a class before it had a link): its ready boards,
 * minus the hidden ones, frozen into a blob with the teacher's voice and name; its pictures served from the link
 * (/api/l/[shareId]/image/…); its exercise as a frozen copy. Only a finished lesson is published.
 */
export async function publishLesson(teacher: { id: string; name: string }, lesson: TeachLesson): Promise<{ lesson: TeachLesson; share: Share }> {
  const id = lesson.id;
  // A copy of a colleague's lesson already has its own link, with their boards frozen.
  if (lesson.copiedFrom) {
    const share = lesson.shareId ? await getShare(lesson.shareId) : null;
    if (!share) throw new PublishError("This copied lesson has lost its link.", 404);
    return { lesson, share };
  }
  // A lecture's boards come from its session; "Your slides, narrated" from its slides (lib/teach/slides.ts).
  const slides = lesson.slides ? await slidesDoc(id) : null;
  const [session, snap, profile] = await Promise.all([slides ? null : progressiveSession(teacher.id, id), slides ? null : progressiveSnapshot(teacher.id, id), teacherProfile(teacher.id)]);
  if (slides) {
    if (slides.status === "making" || slides.beats.some((b) => !b)) throw new PublishError(`Your slides are still being explained (${slides.beats.filter(Boolean).length} of ${slides.pages.length} ready). Publish when they are done.`, 409);
  } else {
    if (!session || !snap) throw new PublishError("Not found", 404);
    if (!snap.complete) throw new PublishError(`The lesson is still being made (${snap.beats.length} of ${snap.plannedBeatCount || "?"} boards ready). Publish it when it is finished.`, 409);
  }
  const allBeats = slides ? (slides.beats as NonNullable<(typeof slides.beats)[number]>[]) : snap!.beats;
  const voiceOf = slides ? slides.voice : session?.voice;
  if (lesson.edits.some((e) => e.status === "running")) throw new PublishError("A board is still being changed. Publish when it is done.", 409);
  if (lesson.exercise?.status === "writing" || lesson.exercise?.status === "changing") throw new PublishError("The exercise is still being written. Publish when it is done.", 409);
  const beats = publishedBeats(allBeats, lesson.hidden);
  if (!beats.length) throw new PublishError("Every board is hidden. Put at least one back.", 400);

  const before = lesson.shareId ? await getShare(lesson.shareId) : null;
  const shareId = before?.shareId ?? newShareId();
  const now = new Date().toISOString();
  const teacherName = profile?.displayName || teacher.name;
  const share: Share = {
    id: "share", shareId, kind: "share", teacherId: teacher.id, teacherName, title: lesson.title, sessionId: id,
    blobName: `shared/${shareId}/lesson.json`, ...(voiceOf ? { voice: voiceOf } : {}), boardCount: beats.length,
    createdAt: before?.createdAt ?? now, updatedAt: now,
  };
  const frozen = JSON.parse(rewriteImageUrls(JSON.stringify(beats), shareId)) as unknown[];
  // The exercise goes out as a frozen copy: the teacher's later changes reach students only with "Update the link".
  const source = lesson.exercise?.status === "ready" && lesson.exercise.examId ? await loadExam(lesson.exercise.examId) : null;
  let exercise: Parameters<typeof saveShare>[1]["exercise"];
  if (source?.questions.length) {
    const copy = { ...source, id: randomBytes(16).toString("hex"), createdAt: now };
    await saveExam(copy);
    share.exercise = { examId: copy.id, marking: lesson.exercise!.settings.marking, count: copy.questions.length };
    exercise = { questions: copy.questions.map(studentView), marking: share.exercise.marking, topic: lesson.title, level: source.plan.level };
  }
  await saveShare(share, { title: lesson.title, teacherName, ...(voiceOf ? { voice: voiceOf } : {}), beats: frozen, ...(exercise ? { exercise } : {}) });
  const saved = await saveLesson({ ...lesson, shareId, publishedAt: now, changedSincePublish: false });
  return { lesson: saved, share };
}
