import { NextResponse } from "next/server";
import { lessonCaller } from "@/lib/auth";
import { needsCoverageCheck } from "@/lib/practice/coverage";
import { materialCovers } from "@/lib/practice/coverageCheck";
import { normalizePlan, practiceExamOn } from "@/lib/practice/rules";
import { practiceSpend } from "@/lib/practice/spend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * DOES THE STUDENT'S FILE COVER THE TOPIC? (lib/practice/coverage.ts) Asked before a test is written from a file. Any
 * failure answers "covers", so the check can never stop a test being written.
 */
export async function POST(req: Request) {
  if (!practiceExamOn()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Sign in to practise." }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { plan?: unknown };
  const checked = normalizePlan(b.plan);
  if ("error" in checked) return NextResponse.json({ covers: true });
  const { plan } = checked;
  if (!plan.source || !needsCoverageCheck(plan.topic, plan.source)) return NextResponse.json({ covers: true });
  try {
    const r = await practiceSpend(caller.userId, () => materialCovers(plan.topic, plan.subtopics, plan.source!));
    console.log(`[practice-exam] coverage of "${plan.topic.slice(0, 60)}" in "${plan.source.title.slice(0, 60)}": ${r.covers ? "covered" : "NOT covered"} (${r.how}${r.materialTopic ? `, file is about "${r.materialTopic}"` : ""}), $${r.costUsd.toFixed(4)}`);
    return NextResponse.json({ covers: r.covers, materialTopic: r.materialTopic || plan.source.title });
  } catch (error) {
    console.warn("[practice-exam] coverage check failed:", (error as Error).message);
    return NextResponse.json({ covers: true });
  }
}
