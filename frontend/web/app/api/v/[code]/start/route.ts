import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getAttempt, saveAttempt, vivaByCode } from "@/lib/teach/viva";
import { examinerInstruction } from "@/lib/teach/vivaRules";

/**
 * POST /api/v/[code]/start — the student begins: their attempt is opened (one per student; one that never got an
 * answer can be begun again, e.g. after the camera or connection failed) and the examiner's instruction for Gemini Live
 * is handed over. The answers' points are in it only when the teacher lets Aria explain answers.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { code } = await params;
  const v = await vivaByCode(code.toUpperCase());
  if (!v) return NextResponse.json({ error: "This viva link is not available." }, { status: 404 });
  if (!v.questions.length) return NextResponse.json({ error: "This viva has no questions yet." }, { status: 409 });
  const before = await getAttempt(v.id, me.id);
  const own = v.teacherId === me.id;
  if (before && !own && (before.ended || before.turns.some((t) => t.role === "student"))) return NextResponse.json({ error: "You have already sat this viva. Your teacher can let you take it again." }, { status: 409 });
  const studentName = me.displayName || me.name || me.email.split("@")[0];
  await saveAttempt({ vivaId: v.id, studentId: me.id, studentName, email: me.email, startedAt: new Date().toISOString(), status: "in-progress", turns: [], events: [] });
  return NextResponse.json({
    instruction: examinerInstruction({ title: v.title, teacherName: v.teacherName, studentName, questions: v.questions, settings: v.settings }),
    voice: v.settings.voice, questions: v.questions.length, minutes: v.settings.minutes, warnings: v.settings.warnings, title: v.title,
  });
}
