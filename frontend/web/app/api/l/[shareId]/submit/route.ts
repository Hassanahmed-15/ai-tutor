import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getShare, getSubmission, keepPhotos, saveSubmission } from "@/lib/teach/store";
import { isShareId } from "@/lib/teach/types";
import { statusAfterAi, type Submission } from "@/lib/teach/exerciseRules";
import { getDocumentImages } from "@/lib/pageImageStore";
import { gradeExam } from "@/lib/practice/grade";
import { answersOf } from "@/lib/practice/rules";
import { loadExam } from "@/lib/practice/store";
import { withSpendScope } from "@/lib/spend/scope";
import { trackWork } from "@/lib/server/inflight";

/**
 * POST /api/l/[shareId]/submit {answers, documentId?, images?} — a student hands in a shared lesson's exercise (once).
 * Photos of their working (phone pages by documentId, or computer photos as data URLs) are kept for the teacher.
 * Marked by Aria (lib/practice/grade.ts gradeExam) unless the teacher marks it; Aria's marking runs after the answer
 * (202), the student's page asks GET /api/l/[shareId]/submission. Spend is the teacher's (their exercise).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_PAGES = 10;
const MAX_IMAGE_CHARS = 8_000_000;

export async function POST(req: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { shareId } = await params;
  const share = isShareId(shareId) ? await getShare(shareId) : null;
  if (!share?.exercise || share.closed) return NextResponse.json({ error: "This exercise is not available." }, { status: 404 });
  if (me.id === share.teacherId) return NextResponse.json({ error: "This is your own exercise: your students hand it in." }, { status: 400 });
  const before = await getSubmission(shareId, me.id);
  if (before && before.status !== "failed") return NextResponse.json({ error: "You have already handed this in." }, { status: 409 });
  const exam = await loadExam(share.exercise.examId);
  if (!exam) return NextResponse.json({ error: "This exercise could not be loaded." }, { status: 502 });

  const b = (await req.json().catch(() => ({}))) as { answers?: unknown; documentId?: unknown; images?: unknown };
  const documentId = typeof b.documentId === "string" && b.documentId ? b.documentId : null;
  const stored = documentId ? getDocumentImages(documentId) : null;
  if (documentId && !stored) return NextResponse.json({ error: "Your scanned pages have expired. Please scan them again." }, { status: 410 });
  const uploaded = Array.isArray(b.images) ? b.images.filter((u): u is string => typeof u === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(u) && u.length <= MAX_IMAGE_CHARS) : [];
  const pages = [...(stored?.pages ?? []).slice().sort((x, y) => x.pageNumber - y.pageNumber).map((p) => p.dataUrl), ...uploaded].slice(0, MAX_PAGES);
  const answers = answersOf(b.answers);
  const photos = await keepPhotos(shareId, me.id, pages);
  const marking = share.exercise.marking;
  const sub: Submission = {
    id: `sub-${me.id}`, shareId, kind: "submission", studentId: me.id, name: me.name, email: me.email, answers, photos,
    submittedAt: new Date().toISOString(), status: marking === "teacher" ? "to-mark" : "marking",
  };
  await saveSubmission(sub);
  // Aria marks it (also when the teacher reviews, so they start from her marks); a teacher-marked one waits for them.
  if (marking !== "teacher") {
    void trackWork("mark submission", withSpendScope({ tag: `teach-${shareId}`, kind: "questions", userId: share.teacherId }, async () => {
      try {
        // splitParts: a one-box question marked in pieces is added up (lib/practice/grade.ts; teacher exercises only).
        const ai = await gradeExam(exam, answers, pages, { splitParts: true });
        await saveSubmission({ ...sub, ai, status: statusAfterAi(marking), ...(marking === "ai" ? { releasedAt: new Date().toISOString() } : {}) });
        console.log(`[teach-exercise] ${shareId} ${me.id.slice(0, 8)} marked ${ai.total}/${ai.max}, $${ai.costUsd.toFixed(4)}`);
      } catch (e) {
        console.warn(`[teach-exercise] ${shareId} marking failed:`, e);
        // The teacher can still mark it by hand.
        await saveSubmission({ ...sub, status: "to-mark" }).catch(() => undefined);
      }
    }));
  }
  return NextResponse.json({ status: sub.status }, { status: 202 });
}
