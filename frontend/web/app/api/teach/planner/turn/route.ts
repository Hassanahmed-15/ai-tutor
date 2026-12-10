import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { voiceCatalog } from "@/lib/voices";
import { withSpendScope } from "@/lib/spend/scope";
import { runPlannerTurn, sanitizeTurnRequest } from "@/lib/planner/agent";
import { getAttachment, plannerDeps } from "@/lib/planner/server";
import { openAiRephrase } from "@/lib/planner/summaryModel";
import { TEACHER_KEYS } from "@/lib/planner/worksheet";
import { teacherProfile } from "@/lib/teach/store";
import type { Attachment, TeacherKey } from "@/lib/planner/types";

/**
 * POST /api/teach/planner/turn — one turn of the planning chat in TEACHER MODE (owner 2026-12-10: "the teachers'
 * chatbot must know a teacher is making the lesson, for their class, and ask a teacher's questions — and the student
 * code must not change"). The same agent as the student app's /api/planner/turn (lib/planner/agent.ts), told the
 * audience is a teacher (TEACHER_PLANNER_PERSONA): it asks about the class, the lesson's aim and what the class has
 * covered, never what the teacher knows. No student profile and no student-card question writers are used; the lesson
 * voice is the teacher's own choice, already set. The student route is not touched.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TURN_MS = 50_000;

async function ownAttachments(sent: Attachment[], userId: string): Promise<Attachment[]> {
  const found = await Promise.all(sent.map(async (a) => {
    const kept = await getAttachment(a.id, userId).catch(() => null);
    if (!kept) return null;
    return { ...kept.attachment, ...(a.purpose && !kept.attachment.purpose ? { purpose: a.purpose } : {}) };
  }));
  return found.filter((a): a is Attachment => Boolean(a));
}

export async function POST(req: Request) {
  if (process.env.CHAT_PLANNER !== "on") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "OPENAI_API_KEY not set." }, { status: 503 });
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(caller.userId).catch(() => null);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 403 });

  const started = Date.now();
  const raw: unknown = await req.json().catch(() => undefined);
  if (raw === undefined) return NextResponse.json({ error: "The request body must be JSON." }, { status: 400 });
  const body = sanitizeTurnRequest(raw);
  if (!body.message.text && !body.message.choice?.length && !body.message.attachmentId && !body.message.startNow) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }
  body.attachments = await ownAttachments(body.attachments, caller.userId);
  const offered = voiceCatalog().map((v) => v.key).filter((k): k is TeacherKey => (TEACHER_KEYS as string[]).includes(k));
  const teachers: TeacherKey[] = offered.length ? offered : ["aria"];
  // The lesson's voice is the teacher's choice (their own voice or one of Aria's; the build uses it): never asked.
  const voice = (TEACHER_KEYS as string[]).includes(profile.lessonVoice ?? "") ? (profile.lessonVoice as TeacherKey) : teachers[0];
  if (!body.slots.teacher) body.slots = { ...body.slots, teacher: voice };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), TURN_MS); });
  try {
    const work = withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? null, kind: "planning", userId: caller.userId }, () =>
      runPlannerTurn(body, { ...plannerDeps(caller.userId, null), rephrase: openAiRephrase() }, {
        learnerCard: null,
        rememberedTeacher: voice,
        teachers,
        deadline: started + TURN_MS - 2_000,
        audience: "teacher",
        teacherProfile: { displayName: profile.displayName, ...(profile.subject ? { subject: profile.subject } : {}) },
      }),
    );
    const out = await Promise.race([work, limit]);
    if (out === "timeout") return NextResponse.json({ error: "Aria took too long to reply. Please try again." }, { status: 504 });
    return NextResponse.json(out);
  } catch (err) {
    console.warn("[teach-planner] turn failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
    return NextResponse.json({ error: "Aria couldn't answer just now. Please try again." }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
