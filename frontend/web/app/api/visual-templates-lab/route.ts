import { NextResponse } from "next/server";
import { canvasLabOpen } from "../canvas-lecture/access";
import { splitSentences } from "@/lib/anim/visualTemplates";
import { labModel } from "@/lib/visualTemplates/models";
import { createRun, generateForRun, imageFile, lectureChecks, listRuns, loadRun, planBoard, regroundImage, updateRunPrompt } from "@/lib/visualTemplates/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The visual-templates lab's API (a development tool, like the canvas lab: off in production unless CANVAS_LAB=1).
 *   GET                      → recent runs
 *   GET ?run=id              → one run with its pictures
 *   GET ?run=id&file=x.png   → a stored picture
 *   POST {action:"plan", title, narration}        → a new run (one luna call, ~$0.002)
 *   POST {action:"generate", runId, model}        → one model's picture + its parts' boxes (~$0.01–0.21)
 *   POST {action:"prompt", runId, prompt}         → edit the picture prompt before generating (free)
 *   POST {action:"reground", runId, model}        → box the parts again on a stored picture (~$0.001)
 *   POST {action:"check", runId, model}           → the lecture's textbook editor + locator on it (~$0.003)
 */
export async function GET(request: Request) {
  if (!canvasLabOpen()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const url = new URL(request.url);
  const runId = url.searchParams.get("run");
  const file = url.searchParams.get("file");
  if (runId && file) {
    const img = await imageFile(runId, file);
    if (!img) return NextResponse.json({ error: "No such picture." }, { status: 404 });
    return new NextResponse(new Uint8Array(img.bytes), { headers: { "Content-Type": img.type, "Cache-Control": "private, max-age=31536000, immutable" } });
  }
  if (runId) {
    const run = await loadRun(runId);
    return run ? NextResponse.json(run) : NextResponse.json({ error: "No such run." }, { status: 404 });
  }
  return NextResponse.json({ runs: await listRuns() });
}

export async function POST(request: Request) {
  if (!canvasLabOpen()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  try {
    switch (body.action) {
      case "plan": {
        const title = str(body.title, 160);
        const sentences = splitSentences(str(body.narration, 3000)).slice(0, 12);
        if (!title || sentences.length < 2) return NextResponse.json({ error: "Give the board a title and at least two sentences of narration." }, { status: 400 });
        const earlierTemplates = Array.isArray(body.earlierTemplates) ? body.earlierTemplates.filter((t): t is string => typeof t === "string").slice(0, 3) : [];
        const { plan, costUsd } = await planBoard({ title, sentences, earlierTemplates });
        return NextResponse.json(await createRun(title, sentences, plan, costUsd));
      }
      case "prompt": {
        await updateRunPrompt(str(body.runId, 40), str(body.prompt, 3000));
        return NextResponse.json(await loadRun(str(body.runId, 40)));
      }
      case "generate":
      case "reground": {
        const run = await loadRun(str(body.runId, 40));
        const model = labModel(str(body.model, 60));
        if (!run || !model) return NextResponse.json({ error: "Unknown run or model." }, { status: 400 });
        const image = body.action === "generate" ? await generateForRun(run, model) : await regroundImage(run, model.key);
        return image ? NextResponse.json(image) : NextResponse.json({ error: "No stored picture for that model." }, { status: 404 });
      }
      case "check": {
        const run = await loadRun(str(body.runId, 40));
        if (!run) return NextResponse.json({ error: "Unknown run." }, { status: 400 });
        const checks = await lectureChecks(run, str(body.model, 60));
        return checks ? NextResponse.json(checks) : NextResponse.json({ error: "No stored picture for that model." }, { status: 404 });
      }
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message.slice(0, 400) }, { status: 500 });
  }
}
