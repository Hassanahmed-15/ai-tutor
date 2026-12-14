import { NextResponse } from "next/server";
import { caller, markTeacher } from "@/lib/teach/server";
import { saveTeacherProfile, teacherProfile } from "@/lib/teach/store";
import { MOODS, type VoiceMood } from "@/lib/teachers";

/** GET/POST /api/teach/profile — the teacher's name as students see it (and school, subject). No profile = not set up yet. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  // Only a name they gave is offered (a username like "sarah_99" is not what a class calls its teacher).
  return NextResponse.json({ profile: await teacherProfile(me.id), suggestedName: me.displayName });
}

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const displayName = str(body?.displayName, 60);
  const before = await teacherProfile(me.id);
  if (!displayName && !before) return NextResponse.json({ error: "Please give the name your students know you by." }, { status: 400 });
  // The voice their lessons speak in: their own (once cloned) or one of Aria's teachers.
  const lessonVoice = str(body?.lessonVoice, 12);
  const voiceOk = !lessonVoice || lessonVoice === "own" || /^[a-z]{2,12}$/.test(lessonVoice);
  if (!voiceOk || (lessonVoice === "own" && !before?.voice)) return NextResponse.json({ error: "Clone your voice first." }, { status: 400 });
  // The mood their lessons are said in (excited, funny, calm or normal): changes the words and the voice.
  const voiceMood = MOODS.some((m) => m.key === body?.voiceMood) ? (body!.voiceMood as VoiceMood) : undefined;
  // Setting up Teacher mode makes it a teacher's account: from now on they sign in to the teacher app.
  if (!before) await markTeacher(me.id);
  return NextResponse.json({ profile: await saveTeacherProfile(me.id, { ...(displayName ? { displayName } : {}), ...(body && "school" in body ? { school: str(body.school, 100) } : {}), ...(body && "subject" in body ? { subject: str(body.subject, 60) } : {}), ...(lessonVoice ? { lessonVoice } : {}), ...(voiceMood ? { voiceMood } : {}) }) });
}
