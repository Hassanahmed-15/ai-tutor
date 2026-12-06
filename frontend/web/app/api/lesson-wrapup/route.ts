import { NextResponse } from "next/server";
import type OpenAI from "openai";
import { lessonCaller } from "@/lib/auth";
import { costFor } from "@/lib/modelPricing";
import { withSpendScope } from "@/lib/spend/scope";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { cleanWrapUpReply, sanitizeWrapUpRequest, wrapUpSystemPrompt } from "@/lib/wrapup/wrapup";

/**
 * POST /api/lesson-wrapup — one turn of the after-the-lecture chat (lib/wrapup/wrapup.ts). The student's words and
 * the lecture's digest go to the planner's model (luna) once; it answers in the chat, or says a new lesson or one
 * of the end screen's actions fits. About 3k tokens in and 300 out: well under a cent a turn. Signed in like the
 * lecture it follows.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TURN_MS = 40_000;

export async function POST(req: Request) {
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "OPENAI_API_KEY not set." }, { status: 503 });
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const body = sanitizeWrapUpRequest(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "message is required" }, { status: 400 });

  const model = plannerModel();
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: wrapUpSystemPrompt(body.topic, body.parts, body.teacher || "Aria") },
    ...body.history.map((h): OpenAI.Chat.ChatCompletionMessageParam => (h.role === "aria" ? { role: "assistant", content: h.text } : { role: "user", content: h.text })),
    { role: "user", content: body.message },
  ];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TURN_MS);
  try {
    const res = await withSpendScope({ tag: req.headers.get("x-aria-spend")?.slice(0, 80) ?? null, kind: "questions", userId: caller.userId }, () =>
      plannerClient().chat.completions.create(
        {
          model,
          messages,
          response_format: { type: "json_object" },
          max_completion_tokens: 1200,
          reasoning_effort: "low",
        } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
        { signal: ctl.signal, maxRetries: 1 },
      ),
    );
    const reply = cleanWrapUpReply(res.choices[0]?.message?.content ?? "", body.parts.length);
    if (!reply) return NextResponse.json({ error: "I couldn't answer that just now. Please try again." }, { status: 502 });
    return NextResponse.json({ ...reply, costUsd: costFor(model, res.usage) });
  } catch (e) {
    const timedOut = ctl.signal.aborted;
    console.warn("[lesson-wrapup] turn failed:", timedOut ? "timeout" : e);
    return NextResponse.json({ error: timedOut ? "That took too long. Please try again." : "I couldn't answer that just now. Please try again." }, { status: timedOut ? 504 : 502 });
  } finally {
    clearTimeout(timer);
  }
}
