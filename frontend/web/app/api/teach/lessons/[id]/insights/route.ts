import { NextResponse } from "next/server";
import type OpenAI from "openai";
import { caller } from "@/lib/teach/server";
import { getLesson, getShare, listSubmissions, listViews, publishedLesson, saveLesson } from "@/lib/teach/store";
import { isSessionId, type Share, type TeachLesson } from "@/lib/teach/types";
import { biggestDrop, boardFunnel, cleanInsightsAi, insightsStamp, reteachBrief } from "@/lib/teach/classRules";
import { finalResults } from "@/lib/teach/exerciseRules";
import { loadExam } from "@/lib/practice/store";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { costFor } from "@/lib/modelPricing";
import { withSpendScope } from "@/lib/spend/scope";

/**
 * GET /api/teach/lessons/[id]/insights — what the class found hard on this lesson (owner 2026-12-10): how many reached
 * each board (and where most stopped), what they asked Aria and on which board, the checks in the lesson they got
 * wrong, the exercise questions most missed, and Aria's last reading of it all. POST — Aria reads it again (one small
 * model call, run only when the teacher asks and only when something is new). Both give a re-teach brief.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Numbers = Awaited<ReturnType<typeof numbers>>;

async function numbers(lesson: TeachLesson, share: Share) {
  const [views, subs, published, exam] = await Promise.all([listViews(share.shareId), listSubmissions(share.shareId).catch(() => []), publishedLesson(share).catch(() => null), share.exercise ? loadExam(share.exercise.examId).catch(() => null) : Promise.resolve(null)]);
  const titles = ((published?.beats ?? []) as Array<{ title?: string }>).map((b, i) => (typeof b?.title === "string" && b.title) || `Board ${i + 1}`);
  const total = Math.max(share.boardCount, titles.length);
  const funnel = boardFunnel(views, total);
  const asked = views.flatMap((v) => (v.asked ?? []).map((a) => ({ name: v.name, index: a.index, question: a.question, at: a.at }))).sort((a, b) => b.at.localeCompare(a.at));
  const checks = Array.from({ length: total }, () => ({ right: 0, wrong: 0, wrongQuestions: [] as string[] }));
  for (const v of views) for (const c of v.checks ?? []) {
    const k = checks[c.index];
    if (!k) continue;
    if (c.correct) k.right += 1; else { k.wrong += 1; if (c.question && !k.wrongQuestions.includes(c.question)) k.wrongQuestions.push(c.question); }
  }
  // The exercise: each question's average mark across the work marked so far (Aria's or the teacher's).
  const marked = subs.filter((s) => s.ai || (s.teacher && Object.keys(s.teacher).length));
  const exercise = (exam?.questions ?? []).map((q) => {
    let got = 0, max = 0;
    for (const s of marked) { const r = finalResults(s, exam!.questions).find((x) => x.id === q.id); if (r) { got += r.awarded; max += r.max; } }
    return { id: q.id, n: q.n, stem: q.stem.slice(0, 220), percent: max ? Math.round((got / max) * 100) : null, answered: marked.length };
  });
  return {
    students: views.length,
    completed: views.filter((v) => v.completed).length,
    boards: titles.map((t, i) => ({ index: i, title: t, reached: funnel[i] ?? 0, asked: asked.filter((a) => a.index === i).length, right: checks[i]?.right ?? 0, wrong: checks[i]?.wrong ?? 0, wrongQuestions: checks[i]?.wrongQuestions.slice(0, 3) ?? [] })),
    drop: biggestDrop(funnel),
    asked: asked.slice(0, 120),
    exercise,
    submissions: marked.length,
    stamp: insightsStamp(asked.length, views.reduce((t, v) => t + (v.checks?.length ?? 0), 0), marked.length, views.length),
    title: lesson.title,
  };
}

/** The points a re-teach lesson covers: Aria's when she has read it, else the hardest boards and questions. */
function reteachPoints(n: Numbers, lesson: TeachLesson): string[] {
  if (lesson.insights?.reteach.length) return lesson.insights.reteach;
  const fromChecks = n.boards.filter((b) => b.wrong > b.right && b.wrong > 0).map((b) => b.title);
  const fromAsked = [...new Set(n.asked.map((a) => n.boards[a.index]?.title).filter(Boolean))] as string[];
  const fromExercise = n.exercise.filter((q) => q.percent !== null && q.percent < 50).map((q) => q.stem.slice(0, 90));
  return [...new Set([...fromChecks, ...fromAsked, ...fromExercise])].slice(0, 5);
}

async function load(id: string) {
  const me = await caller();
  if (!me) return { error: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) } as const;
  const lesson = isSessionId(id) ? await getLesson(me.id, id) : null;
  if (!lesson) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  const share = lesson.shareId ? await getShare(lesson.shareId) : null;
  return { me, lesson, share } as const;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await load((await params).id);
  if ("error" in got) return got.error;
  if (!got.share) return NextResponse.json({ shared: false });
  const n = await numbers(got.lesson, got.share);
  const ai = got.lesson.insights ?? null;
  return NextResponse.json({ shared: true, ...n, ai, aiFresh: Boolean(ai && ai.stamp === n.stamp), reteach: reteachBrief(got.lesson.title, reteachPoints(n, got.lesson)) });
}

const SYSTEM = `You help a teacher see what their class found hard in a lesson they assigned. You get: the lesson's boards (numbered) with how many students reached each, the questions students asked the AI tutor (with the board), the checks inside the lesson students got wrong, and the exercise questions with the class's average mark.
Reply with JSON only: {"summary": "2-3 plain sentences for the teacher: what went well, what most found hard, and where they stopped", "groups": [{"theme": "a short name for one thing students were confused about", "count": 3, "boards": [2], "examples": ["a real question a student asked"]}], "reteach": ["one point to teach again, in the teacher's words"]}
- groups: join questions that are about the same thing; most asked first; at most 6. Only themes the data shows.
- reteach: at most 5 points, most needed first, each a concrete idea from this lesson (not "revise the lesson").
- If there is too little data, say so in the summary and leave groups and reteach empty. Never invent numbers or students.`;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const got = await load(id);
  if ("error" in got) return got.error;
  if (!got.share) return NextResponse.json({ error: "Share the lesson first: insights come from your students." }, { status: 409 });
  const n = await numbers(got.lesson, got.share);
  if (got.lesson.insights?.stamp === n.stamp) return NextResponse.json({ ai: got.lesson.insights, aiFresh: true, reteach: reteachBrief(got.lesson.title, reteachPoints(n, got.lesson)) });
  if (!n.students) return NextResponse.json({ error: "No student has opened it yet." }, { status: 409 });
  const text = [
    `Lesson: "${n.title}". ${n.students} students opened it, ${n.completed} watched it all.`,
    `Boards:\n${n.boards.map((b) => `${b.index + 1}. ${b.title} - reached by ${b.reached}${b.wrong || b.right ? `; checks right ${b.right}, wrong ${b.wrong}${b.wrongQuestions.length ? ` (${b.wrongQuestions.join(" | ")})` : ""}` : ""}`).join("\n")}`,
    `Questions students asked Aria (board: question):\n${n.asked.slice(0, 80).map((a) => `${a.index + 1}: ${a.question}`).join("\n") || "(none)"}`,
    `Exercise (${n.submissions} marked):\n${n.exercise.map((q) => `Q${q.n} (${q.percent === null ? "not marked" : `${q.percent}%`}): ${q.stem}`).join("\n") || "(no exercise)"}`,
  ].join("\n\n");
  const model = plannerModel();
  const res = await withSpendScope({ tag: `teach-${id}`, kind: "generation", userId: got.me.id }, () => plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text.slice(0, 24_000) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 1500,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming));
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const ai = cleanInsightsAi(raw, n.stamp, n.boards.length);
  if (!ai) return NextResponse.json({ error: "Aria could not read it this time. Try again." }, { status: 502 });
  const saved = await saveLesson({ ...got.lesson, insights: ai });
  return NextResponse.json({ ai, aiFresh: true, reteach: reteachBrief(saved.title, reteachPoints(n, saved)), costUsd: costFor(model, res.usage) });
}
