import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { getAttempt, vivaByCode } from "@/lib/teach/viva";
import { endLabel } from "@/lib/teach/vivaRules";

/**
 * GET /api/v/[code] — a viva for the signed-in student: what it is, its rules (time, warnings) and whether they have
 * already sat it. Never the questions' points, never the questions before the viva starts.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in to open this viva." }, { status: 401 });
  const { code } = await params;
  const v = await vivaByCode(code.toUpperCase());
  if (!v) return NextResponse.json({ error: "This viva link is not available." }, { status: 404 });
  const a = await getAttempt(v.id, me.id);
  const sat = Boolean(a && (a.ended || a.turns.some((t) => t.role === "student")));
  return NextResponse.json({
    code: v.code, title: v.title, teacherName: v.teacherName, questions: v.questions.length,
    minutes: v.settings.minutes, warnings: v.settings.warnings, voice: v.settings.voice,
    own: v.teacherId === me.id, sat, satLabel: sat ? endLabel(a?.ended) : null,
  });
}
