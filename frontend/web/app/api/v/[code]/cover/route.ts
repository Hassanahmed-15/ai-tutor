import { NextResponse } from "next/server";
import { vivaByCode } from "@/lib/teach/viva";

/** GET /api/v/[code]/cover — what a viva link shows before signing in: its title, who set it, its length. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const v = await vivaByCode(code.toUpperCase());
  if (!v) return NextResponse.json({ error: "This viva link is not available." }, { status: 404 });
  return NextResponse.json({ title: v.title, teacherName: v.teacherName, questions: v.questions.length, minutes: v.settings.minutes });
}
