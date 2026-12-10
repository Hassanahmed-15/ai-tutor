import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type OpenAI from "openai";
import { createOpenAI } from "@/lib/openaiClient";
import { costFor } from "@/lib/modelPricing";
import { TEMPLATES, TEMPLATE_IDS, isTemplateId, type BoardKeyframe, type GroundedPart, type TemplateId } from "@/lib/anim/visualTemplates";
import type { LabImageModel } from "./models";
import { groundParts, openrouterImage, sniffImageType } from "@/lib/openrouter";

/**
 * THE VISUAL-TEMPLATES LAB, server half (app/visual-templates-lab). Three steps, each a separate request so the
 * page shows them as they land:
 *   plan     — one luna call: which template suits the board, what the picture shows, which part each sentence is about;
 *   generate — one picture from one OpenRouter image model, then Gemini Flash-Lite boxes the parts in it;
 *   (play)   — the browser plays the template on the picture (lib/anim/visualTemplates.ts), at no cost.
 * Every run is kept on disk (.lab-cache/visual-templates, gitignored), so reopening one costs nothing.
 */

const PLAN_MODEL = process.env.VISUAL_TEMPLATES_PLAN_MODEL ?? "gpt-5.6-luna";
const ROOT = path.join(process.cwd(), ".lab-cache", "visual-templates");

/* ── plan ─────────────────────────────────────────────────────────────────────────────────────── */

export type BoardPlan = {
  template: TemplateId;
  why: string;
  alternates: TemplateId[];
  style: "textbook" | "scene";
  subject: string;
  parts: string[];
  keyframes: BoardKeyframe[];
};

const PLAN_PROMPT = `You direct ONE picture board of a narrated lecture. The board shows one picture drawn by an image model (no
text in it); while the teacher speaks, the board animates that picture: the camera moves, parts are lit, labels pop in.
Choose the TEMPLATE that teaches this board best, and plan the picture and the motion.

TEMPLATES:
${TEMPLATES.map((t) => `- "${t.id}" (${t.name}): ${t.look} USE WHEN ${t.useWhen} AVOID WHEN ${t.avoidWhen}`).join("\n")}

Weigh them: what should the student's eye be doing on each sentence? Pick the template whose motion follows the
narration; a template that points at parts needs those parts to be clearly visible, separate things in the picture.
If you were told the templates of the boards just before, do not repeat the previous board's template unless no other
fits.

Reply as JSON:
{"template": one id, "why": "one sentence", "alternates": [ids that would also work],
 "style": "textbook" (a clean textbook illustration: anatomy, cells, machines, landforms, apparatus) or "scene" (a
   detailed realistic scene: history, places, events, everyday life),
 "subject": "2-3 sentences for the illustrator: the view, every part to show and WHERE it sits in the frame (left,
   centre, upper right…), conventional colours; parts that will be pointed at must be large, distinct and not
   overlapping. Never ask for text, labels, numbers or arrows.",
 "parts": ["3-6 things in the picture the motion will point at, named as the narration names them (1-3 words)"],
 "keyframes": [{"sentence": 0-based index, "target": a name from parts, or null for the whole picture,
   "label": true when the student should read the part's name now (naming it is the point), false otherwise}]
   — exactly one per sentence, in order}
For "compare", the first two different targets are the two things contrasted. For "detail-first", sentence 0's target
is the hook detail. For "path", targets follow the route in order.`;

async function jsonCall(openai: OpenAI, system: string, user: string): Promise<{ json: unknown; costUsd: number }> {
  const res = await openai.chat.completions.create({
    model: PLAN_MODEL,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_object" },
    max_completion_tokens: 3000,
    reasoning_effort: "low",
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  return { json: JSON.parse(res.choices[0]?.message?.content ?? "{}"), costUsd: costFor(PLAN_MODEL, res.usage) };
}

export async function planBoard(input: { title: string; sentences: string[]; earlierTemplates?: string[] }): Promise<{ plan: BoardPlan; costUsd: number }> {
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const user = [
    `BOARD TITLE: ${input.title}`,
    `NARRATION (one sentence per line, 0-based):`,
    ...input.sentences.map((s, i) => `${i}: ${s}`),
    input.earlierTemplates?.length ? `TEMPLATES OF THE BOARDS JUST BEFORE: ${input.earlierTemplates.join(", ")}` : "",
  ].filter(Boolean).join("\n");
  const { json, costUsd } = await jsonCall(openai, PLAN_PROMPT, user);
  return { plan: normalisePlan(json, input.sentences.length), costUsd };
}

/** The agent's reply made safe: a known template, one keyframe per sentence, targets drawn from the parts. */
export function normalisePlan(raw: unknown, sentenceCount: number): BoardPlan {
  const r = (raw ?? {}) as Record<string, unknown>;
  const parts = (Array.isArray(r.parts) ? r.parts : []).filter((p): p is string => typeof p === "string" && p.trim().length > 0).map((p) => p.trim().slice(0, 40)).slice(0, 6);
  const kfs = Array.isArray(r.keyframes) ? (r.keyframes as Array<Record<string, unknown>>) : [];
  const keyframes: BoardKeyframe[] = Array.from({ length: sentenceCount }, (_, i) => {
    const k = kfs.find((x) => x?.sentence === i) ?? kfs[i];
    const target = typeof k?.target === "string" && k.target.trim() ? k.target.trim() : null;
    return { sentence: i, target, label: k?.label !== false };
  });
  for (const k of keyframes) if (k.target && !parts.some((p) => p.toLowerCase() === k.target!.toLowerCase())) parts.push(k.target);
  return {
    template: isTemplateId(r.template) ? r.template : "tour",
    why: typeof r.why === "string" ? r.why.slice(0, 300) : "",
    alternates: (Array.isArray(r.alternates) ? r.alternates : []).filter(isTemplateId).slice(0, 3),
    style: r.style === "scene" ? "scene" : "textbook",
    subject: typeof r.subject === "string" ? r.subject.slice(0, 900) : "",
    parts: parts.slice(0, 8),
    keyframes,
  };
}

/* ── the picture ──────────────────────────────────────────────────────────────────────────────── */

const NO_TEXT = "The image must contain NO text of any kind: no letters, words, numbers, labels, captions, arrows or signs.";

const STYLE: Record<BoardPlan["style"], string> = {
  textbook: "Clean, accurate textbook illustration: precise outlines, flat or softly shaded conventional colours, plain light background, each part clearly separated and easy to tell apart.",
  scene: "Detailed, realistic documentary-style scene, natural light, rich texture, a clear focal subject and readable depth from foreground to background.",
};

const COMPOSITION: Record<TemplateId, string> = {
  tour: "Every named part large, clearly visible and spread across the frame, none hidden behind another.",
  spotlight: "Every named part clearly visible and distinct, each with a little space around it.",
  build: "The whole subject in full view, every named part distinct and separated, with a clear outline each.",
  "detail-first": "One striking detail rendered with fine, sharp detail, set within the wider scene, so it still reads when seen close up.",
  path: "The named places arranged so the route between them reads clearly across the frame, in order.",
  compare: "The two subjects being contrasted side by side, one in the left half and one in the right half, at similar size.",
  drift: "A strong focal subject near the centre with depth around it.",
};

export function picturePrompt(plan: BoardPlan, template: TemplateId = plan.template): string {
  return [
    NO_TEXT,
    plan.subject,
    plan.parts.length ? `Things that must be clearly visible: ${plan.parts.join(", ")}.` : "",
    COMPOSITION[template],
    STYLE[plan.style],
    "Landscape 3:2 composition. Again: absolutely no text, labels or lettering anywhere.",
  ].filter(Boolean).join("\n");
}

export type GeneratedImage = { bytes: Buffer; mediaType: string; costUsd: number | null; ms: number };

export async function generateImage(model: LabImageModel, prompt: string): Promise<GeneratedImage> {
  return openrouterImage(model.model, prompt, model.params ?? {}, 240_000);
}

const sniffType = sniffImageType;

/** Width and height from a PNG, JPEG or WebP header (no image library needed). */
export function imageSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      const len = bytes.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
      i += 2 + len;
    }
    return null;
  }
  if (bytes.subarray(8, 12).toString() === "WEBP") {
    const kind = bytes.subarray(12, 16).toString();
    if (kind === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
    if (kind === "VP8L") { const b = bytes.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }; }
    if (kind === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

/* ── runs on disk ─────────────────────────────────────────────────────────────────────────────── */

export type LabImage = {
  key: string;
  model: string;
  label: string;
  file?: string;
  width?: number;
  height?: number;
  costUsd: number | null;
  groundCostUsd: number | null;
  ms: number;
  parts: GroundedPart[];
  missing: string[];
  error?: string;
  createdAt: string;
};

export type LabRun = {
  id: string;
  title: string;
  sentences: string[];
  plan: BoardPlan;
  prompt: string;
  planCostUsd: number;
  createdAt: string;
  images: LabImage[];
};

const safeId = (id: string) => /^[a-z0-9-]{6,40}$/.test(id);
const runDir = (id: string) => path.join(ROOT, id);

export async function createRun(title: string, sentences: string[], plan: BoardPlan, planCostUsd: number): Promise<LabRun> {
  const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}`;
  const run: LabRun = { id, title, sentences, plan, prompt: picturePrompt(plan), planCostUsd, createdAt: new Date().toISOString(), images: [] };
  await mkdir(path.join(runDir(id), "images"), { recursive: true });
  await writeFile(path.join(runDir(id), "run.json"), JSON.stringify({ ...run, images: undefined }, null, 1));
  return run;
}

export async function updateRunPrompt(id: string, prompt: string): Promise<void> {
  if (!safeId(id)) throw new Error("bad run id");
  const file = path.join(runDir(id), "run.json");
  const run = JSON.parse(await readFile(file, "utf8")) as LabRun;
  await writeFile(file, JSON.stringify({ ...run, prompt }, null, 1));
}

export async function loadRun(id: string): Promise<LabRun | null> {
  if (!safeId(id)) return null;
  try {
    const run = JSON.parse(await readFile(path.join(runDir(id), "run.json"), "utf8")) as LabRun;
    const names = (await readdir(path.join(runDir(id), "images")).catch(() => [] as string[])).filter((n) => n.endsWith(".json"));
    const images = await Promise.all(names.map(async (n) => JSON.parse(await readFile(path.join(runDir(id), "images", n), "utf8")) as LabImage));
    return { ...run, images: images.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
  } catch {
    return null;
  }
}

export async function listRuns(): Promise<Array<{ id: string; title: string; createdAt: string; template: string }>> {
  const ids = (await readdir(ROOT).catch(() => [] as string[])).filter(safeId);
  const runs = await Promise.all(ids.map(async (id) => {
    try {
      const run = JSON.parse(await readFile(path.join(runDir(id), "run.json"), "utf8")) as LabRun;
      return { id, title: run.title, createdAt: run.createdAt, template: run.plan.template };
    } catch {
      return null;
    }
  }));
  return runs.filter((r): r is NonNullable<typeof r> => r !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Generates one model's picture for a run, boxes its parts, and keeps both. Never throws: a failure is kept as an error. */
export async function generateForRun(run: LabRun, model: LabImageModel): Promise<LabImage> {
  const base = { key: model.key, model: model.model, label: model.label, createdAt: new Date().toISOString() };
  let image: LabImage;
  try {
    const pic = await generateImage(model, run.prompt);
    const ext = pic.mediaType.includes("jpeg") ? "jpg" : pic.mediaType.includes("webp") ? "webp" : "png";
    const file = `${model.key}.${ext}`;
    await writeFile(path.join(runDir(run.id), "images", file), pic.bytes);
    const size = imageSize(pic.bytes);
    let grounded: Awaited<ReturnType<typeof groundParts>> = { parts: [], missing: run.plan.parts, costUsd: null };
    let groundError: string | undefined;
    try {
      grounded = await groundParts(pic.bytes, pic.mediaType, run.plan.parts);
    } catch (error) {
      groundError = (error as Error).message;
    }
    image = { ...base, file, width: size?.width, height: size?.height, costUsd: pic.costUsd, groundCostUsd: grounded.costUsd, ms: pic.ms, parts: grounded.parts, missing: grounded.missing, ...(groundError ? { error: groundError } : {}) };
  } catch (error) {
    image = { ...base, costUsd: null, groundCostUsd: null, ms: 0, parts: [], missing: run.plan.parts, error: (error as Error).message.slice(0, 400) };
  }
  await writeFile(path.join(runDir(run.id), "images", `${model.key}.json`), JSON.stringify(image, null, 1));
  return image;
}

/** Re-boxes a stored picture (after the plan's parts were edited). */
export async function regroundImage(run: LabRun, key: string): Promise<LabImage | null> {
  const image = run.images.find((i) => i.key === key);
  if (!image?.file) return null;
  const bytes = await readFile(path.join(runDir(run.id), "images", image.file));
  const grounded = await groundParts(bytes, sniffType(bytes), run.plan.parts);
  const next: LabImage = { ...image, parts: grounded.parts, missing: grounded.missing, groundCostUsd: (image.groundCostUsd ?? 0) + (grounded.costUsd ?? 0), error: undefined };
  await writeFile(path.join(runDir(run.id), "images", `${key}.json`), JSON.stringify(next, null, 1));
  return next;
}

export async function imageFile(id: string, file: string): Promise<{ bytes: Buffer; type: string } | null> {
  if (!safeId(id) || !/^[a-z0-9.-]+\.(png|jpg|webp)$/.test(file)) return null;
  try {
    const bytes = await readFile(path.join(runDir(id), "images", file));
    return { bytes, type: sniffType(bytes) };
  } catch {
    return null;
  }
}

export { TEMPLATE_IDS };

/**
 * Would this picture pass a typed lecture's checks? The textbook editor and the part locator the lecture runs
 * (lib/canvas/textbookDiagram.ts) on the stored copy of a lab picture, so a model can be judged on what students
 * would really be shown. ~$0.003.
 */
export async function lectureChecks(run: LabRun, key: string): Promise<Record<string, unknown> | null> {
  const image = run.images.find((i) => i.key === key);
  if (!image?.file) return null;
  const { checkTextbookPicture } = await import("@/lib/canvas/textbookDiagram");
  const { locateParts, prepareStoredIllustration } = await import("@/lib/illustratedBoard");
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const bytes = await readFile(path.join(runDir(run.id), "images", image.file));
  const stored = await prepareStoredIllustration(bytes);
  const subject = run.plan.subject || run.title;
  const [verdict, located] = await Promise.all([
    checkTextbookPicture(openai, stored.jpeg, subject, run.plan.parts),
    locateParts(openai, stored.jpeg, subject, run.plan.parts),
  ]);
  return { editor: verdict, locator: { textInImage: located.textInImage, parts: located.parts }, costUsd: verdict.costUsd + located.costUsd };
}
