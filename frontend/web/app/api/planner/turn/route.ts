import { NextResponse } from "next/server";
import { currentUser, lessonCaller } from "@/lib/auth";
import { studentCardFor } from "@/lib/learnerBasicsStore";
import { buildStudentCard, type StudentCard } from "@/lib/studentCard";
import { mergeLearnerBasics } from "@/lib/learnerBasics";
import { voiceCatalog } from "@/lib/voices";
import { withSpendScope } from "@/lib/spend/scope";
import { runPlannerTurn, sanitizeTurnRequest } from "@/lib/planner/agent";
import { getAttachment, plannerDeps } from "@/lib/planner/server";
import { cardSourcesFor } from "@/lib/planner/cardSources";
import { openAiRephrase } from "@/lib/planner/summaryModel";
import { TEACHER_KEYS } from "@/lib/planner/worksheet";
import type { Attachment, TeacherKey } from "@/lib/planner/types";

/**
 * POST /api/planner/turn — one turn of the chat planner (docs/chat-planner.md). Behind CHAT_PLANNER=on (404
 * otherwise; the old planning cards stay the fallback). Signed in like the lecture it plans. Bounded at 30 s.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The first turn of a card writes its questions (clarify, parts, intent, teaching in parallel), as the old card did.
const TURN_MS = 50_000;
const PROFILE_WAIT_MS = 2_000;

/** The student card: the stored profile, else (slow read, or none) the learnerBasics the page sent. */
async function cardFor(topic: string, learner: unknown): Promise<StudentCard | null> {
  const signedIn = await currentUser().catch(() => null);
  if (!signedIn) return null;
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_WAIT_MS));
  const stored = await Promise.race([studentCardFor(signedIn.userId, topic).catch(() => null), timeout]);
  if (stored || !learner || typeof learner !== "object") return stored;
  try {
    return buildStudentCard(mergeLearnerBasics(learner, null, null), topic);
  } catch {
    return null;
  }
}

/** The stored copy of each attachment the page names, kept only when it is the caller's; its purpose may be the page's. */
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

  const started = Date.now();
  const raw: unknown = await req.json().catch(() => undefined);
  if (raw === undefined) return NextResponse.json({ error: "The request body must be JSON." }, { status: 400 });
  const body = sanitizeTurnRequest(raw);
  if (!body.message.text && !body.message.choice?.length && !body.message.attachmentId && !body.message.startNow) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }
  // Attachments are THIS student's files as the server stored them (QA 2026-11-30: a made-up id, documentId and
  // excerpt from the page became the plan's source). Only an id the page sends counts, and only its own upload.
  body.attachments = await ownAttachments(body.attachments, caller.userId);
  const card = await cardFor(`${body.slots.topic ?? ""} ${body.slots.request ?? body.message.text}`.trim().slice(0, 300), body.learner);
  const offered = voiceCatalog().map((v) => v.key).filter((k): k is TeacherKey => (TEACHER_KEYS as string[]).includes(k));
  const teachers: TeacherKey[] = offered.length ? offered : ["aria"];

  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), TURN_MS); });
  try {
    const work = withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? null, kind: "planning", userId: caller.userId }, () =>
      runPlannerTurn(body, {
        ...plannerDeps(caller.userId, card),
        // The old card's question writers, called on this server with the student's own sign-in (lib/planner/cardSources.ts).
        // In production they are reached at the server's own address first (lib/planner/selfCall.ts); this origin is the fallback.
        cardSources: cardSourcesFor({ origin: new URL(req.url).origin, cookie: req.headers.get("cookie"), spendTag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? null, card, learner: body.learner }),
        // The ready card's line in clear words: one small call on the student's own phrases (lib/planner/summaryWording.ts).
        rephrase: openAiRephrase(),
      }, {
        learnerCard: card,
        rememberedTeacher: body.rememberedTeacher ?? null,
        teachers,
        deadline: started + TURN_MS - 2_000,
      }),
    );
    const out = await Promise.race([work, limit]);
    if (out === "timeout") return NextResponse.json({ error: "Aria took too long to reply. Please try again." }, { status: 504 });
    return NextResponse.json(out);
  } catch (err) {
    // The details go to the log, not the student (QA 2026-11-30: raw server text was shown in the chat).
    console.warn("[planner] turn failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
    return NextResponse.json({ error: "Aria couldn't answer just now. Please try again." }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
