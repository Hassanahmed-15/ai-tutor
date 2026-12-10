import "server-only";

import type OpenAI from "openai";
import { costFor } from "../modelPricing";
import { drawIllustration, illustrationImageModel, locateParts, prepareStoredIllustration, textRedrawModel, trustedParts, verifyParts } from "../illustratedBoard";
import { loadSharedCanvasImage, loadSharedDiagramRecord, saveSharedCanvasImage, saveSharedDiagramRecord } from "./store";
import { TEXTBOOK_STYLE_VERSION, textbookDiagramKey, textbookPrompt } from "./textbookPrompt";
import { groundParts, openrouterConfigured } from "../openrouter";
import { boxesThatAgree, pictureTemplatesOn } from "./pictureMotion";

export { TEXTBOOK_STYLE_VERSION, textbookDiagramKey, textbookPrompt };

/**
 * TEXTBOOK DIAGRAMS GENERATED IN REAL TIME, CHECKED, AND REMEMBERED.
 *
 * Hand-built diagrams reach only the topics someone thought of (about 12% of 163,399 lessons had an
 * exact one, scan 2026-10-17). Any board about a real thing — an organ, an apparatus, a landform —
 * gets its diagram here instead:
 *
 *   1. remembered: a diagram of the same subject and parts that passed its checks before is served
 *      at once, with its label points (no model call);
 *   2. drawn by the image model in strict textbook style, the parts it must show and the subject's
 *      conventions named, no text;
 *   3. checked by a vision model acting as a textbook editor — accurate, conventional, every part
 *      visible, no text — and redrawn once with that editor's corrections if it fails;
 *   4. its parts located on the picture and those points checked again (lib/illustratedBoard.ts) —
 *      a picture the locator finds text in fails like one the editor rejects (text could contradict
 *      our labels), and when the second look cannot run only the parts located surely are labelled;
 *   5. stored with a verified record, so the next student gets it instantly.
 *
 * A diagram that cannot pass is not shown: the caller falls back to a plain board that is correct.
 */

const CHECK_MODEL = process.env.ILLUSTRATION_LOCATE_MODEL ?? "gpt-5.6-luna";

/** `box`: the part's region, for the picture's motion (lib/canvas/pictureMotion.ts); only when it agrees with the point. */
export type DiagramPart = { name: string; x: number; y: number; box?: { x: number; y: number; w: number; h: number } };
export type DiagramRecord = {
  key: string;
  subject: string;
  parts: DiagramPart[];
  check: { accurate: boolean; problems: string[] };
  model: string;
  style: string;
  createdAt: string;
};

/** The textbook editor's verdict on a drawn picture. */
export async function checkTextbookPicture(openai: OpenAI, jpeg: Buffer, subject: string, parts: string[]): Promise<{ accurate: boolean; missing: string[]; problems: string[]; textInImage: boolean; costUsd: number }> {
  const res = await openai.chat.completions.create({
    model: CHECK_MODEL,
    response_format: { type: "json_object" },
    max_completion_tokens: 2500,
    reasoning_effort: "low",
    messages: [{
      role: "user",
      content: [
        { type: "text", text: `You are a strict school-textbook editor checking ONE generated diagram before a student sees it. It should show: ${subject}. It must show these parts: ${parts.join("; ") || "(none listed)"}.
First, for each listed part, say to yourself where it is and what it touches; compare that with the standard textbook arrangement (which layer it belongs to and what lies on each side of it, which way each arrow or flow points). Reject it ("accurate": false) for anything a teacher would correct: a part in the wrong layer or position (cilia beneath the epithelium instead of on its surface), an arrow pointing the wrong way, wrong anatomy or structure, parts missing or merged, wrong connections, reversed colour conventions, impossible proportions, a part at an impossible depth, distance or scale (an earthquake's focus drawn in the Earth's core — it lies in the crust or upper mantle), or any letters, numbers or labels in the picture. Also reject anything drawn that does not belong in this subject and would mislead a student (organs, bones or blood vessels drawn on a person in a physics or everyday scene). Do not reject it for being simple, for style details, or for harmless parts that were not listed. JUDGE THE LISTED PARTS, NOT A STORY: the subject line only says what is drawn — never reject because an arrangement, sequence, hierarchy, interaction or process it mentions is not shown; reject only a listed part that is missing, wrong or in the wrong place. DRAWING STYLE IS NOT A FAULT: a flat-coloured, simplified, illustrated or "cartoon-like" look is exactly the house style — judge only whether the science is right and each listed part is visible. Do not ask for a process to be shown happening (binding, moving, reacting) unless it is a listed part.
The picture is UNLABELLED ON PURPOSE: the app adds its own labels, leader lines and explanations afterwards. Never reject it, and never list a problem, because parts are not named, labelled, "identified", "indicated" or "distinguished" in words, because there are no arrows or lines linking parts to their functions, or because something is not "explicitly shown" in text — judge only whether each listed part is drawn correctly, in the right place, and visible enough to point at.
Return JSON {"accurate": boolean, "missing": [listed parts that are not clearly visible], "problems": [each problem in a few words, saying what to change], "textInImage": boolean}.` },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}` } },
      ],
    }],
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  const raw = JSON.parse(res.choices[0]?.message?.content ?? "{}") as { accurate?: boolean; missing?: unknown[]; problems?: unknown[]; textInImage?: boolean };
  const list = (v: unknown[] | undefined) => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 160)).filter(Boolean).slice(0, 8) : []);
  // Only an explicit "accurate": true passes: an answer that leaves the verdict out has not vouched
  // for the picture.
  return { accurate: raw.accurate === true, missing: list(raw.missing), problems: list(raw.problems), textInImage: raw.textInImage === true, costUsd: costFor(CHECK_MODEL, res.usage) };
}

/**
 * Textbook-editor check for a VECTOR diagram. Text and numbers ARE allowed and must be spelled
 * as the narration spells them. Off unless DIAGRAM_VISION=on — a failed check is a repair hint,
 * never a hard rejection of the board.
 */
export async function checkVectorDiagram(openai: OpenAI, png: Buffer, subject: string, parts: string[], narration: string): Promise<{ accurate: boolean; missing: string[]; problems: string[]; misspellings: string[]; costUsd: number }> {
  const res = await openai.chat.completions.create({
    model: CHECK_MODEL,
    response_format: { type: "json_object" },
    max_completion_tokens: 2500,
    reasoning_effort: "low",
    messages: [{
      role: "user",
      content: [
        { type: "text", text: `You are a school-textbook editor checking ONE labelled VECTOR diagram. Text and numbers ARE allowed and must be spelled correctly. It should show: ${subject}.
Parts it claims to label: ${parts.join("; ") || "(none listed)"}.
Narration (the only source of numbers and names): ${narration.slice(0, 1200)}
Judge accuracy against the subject's usual textbook conventions (e.g. warm ocean currents red, cold blue; oxygenated blood red).
Reject only for wrong facts, wrong geography, wrong counts, reversed colour conventions, or misspelled labels. Do not reject it for being simple, sparse, or schematic.
Return JSON {"accurate": boolean, "missing": [listed parts not clearly visible], "problems": [what to change, in a few words], "misspellings": [wrongly spelled labels]}.` },
        { type: "image_url", image_url: { url: `data:image/png;base64,${png.toString("base64")}` } },
      ],
    }],
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  const raw = JSON.parse(res.choices[0]?.message?.content ?? "{}") as { accurate?: boolean; missing?: unknown[]; problems?: unknown[]; misspellings?: unknown[] };
  const list = (v: unknown[] | undefined) => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 160)).filter(Boolean).slice(0, 8) : []);
  return { accurate: raw.accurate !== false, missing: list(raw.missing), problems: list(raw.problems), misspellings: list(raw.misspellings), costUsd: costFor(CHECK_MODEL, res.usage) };
}

export type TextbookDiagram = {
  key: string;
  display: Buffer;
  paper: string;
  parts: DiagramPart[];
  cached: boolean;
  costUsd: number;
  log: string;
};

type Budget = { left: () => number };

/**
 * The pipeline. `share` stores and reuses the verified diagram across students (only for subjects
 * that hold no student data — never a student's own document). Throws when no diagram passes.
 */
export async function textbookDiagram(openai: OpenAI, subject: string, parts: string[], options: { share: boolean; budget: Budget; save: (name: string, display: Buffer) => Promise<void> }): Promise<TextbookDiagram> {
  const key = textbookDiagramKey(subject, parts);
  let costUsd = 0;

  // 1. Remembered and verified: served at once.
  if (options.share) {
    const [record, image] = await Promise.all([loadSharedDiagramRecord<DiagramRecord>(key), loadSharedCanvasImage(key)]);
    if (record?.check.accurate && image && record.parts.length) {
      const stored = await prepareStoredIllustration(image);
      // A diagram remembered before its parts had boxes gets them now (one cheap call) and keeps them.
      const boxed = record.parts.some((p) => p.box) ? { parts: record.parts, costUsd: 0, note: "" } : await withBoxes(stored.display, record.parts, options.budget);
      if (boxed.costUsd) await saveSharedDiagramRecord(key, { ...record, parts: boxed.parts }).catch(() => undefined);
      return { key, display: stored.display, paper: stored.paper, parts: boxed.parts, cached: true, costUsd: stored.costUsd + boxed.costUsd, log: `verified diagram reused${boxed.note}` };
    }
  }

  // 2–4. Drawn, checked, located — and drawn again with the corrections when it fails. A picture the
  // editor passes is located at once: the locator finding text in it fails it too (one redraw).
  type Attempt = { picture: Awaited<ReturnType<typeof drawIllustration>>; verdict: Awaited<ReturnType<typeof checkTextbookPicture>>; located?: Awaited<ReturnType<typeof locateParts>> };
  const faultsOf = (v: Attempt["verdict"]) => (v.accurate ? 0 : 3) + v.missing.length + (v.textInImage ? 2 : 0);
  const passes = (v: Attempt["verdict"]) => v.accurate && !v.textInImage && v.missing.length <= Math.floor(parts.length / 4);
  let corrections: string[] = [];
  let best: Attempt | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1 && options.budget.left() < 100_000) break;
    // A first picture with words in it is redrawn by gpt-image-2 (owner, 2026-12-09); any other fault by the same model.
    const model = attempt > 1 && best?.verdict.textInImage ? textRedrawModel() : illustrationImageModel();
    const picture = await drawIllustration(openai, textbookPrompt(subject, parts, corrections), model);
    costUsd += picture.costUsd;
    let verdict = await checkTextbookPicture(openai, picture.jpeg, subject, parts);
    costUsd += verdict.costUsd;
    let located: Attempt["located"];
    if (passes(verdict)) {
      located = await locateParts(openai, picture.jpeg, subject, parts);
      costUsd += located.costUsd;
      if (located.textInImage) verdict = { ...verdict, textInImage: true, problems: [...verdict.problems, "letters or numbers drawn in the picture"] };
    }
    if (!passes(verdict)) void keepRejected(key, attempt, picture.display, verdict);
    if (faultsOf(verdict) < (best ? faultsOf(best.verdict) : Infinity)) best = { picture, verdict, located };
    if (passes(verdict)) break;
    corrections = [...verdict.problems, ...verdict.missing.map((m) => `show the ${m} clearly`), ...(verdict.textInImage ? ["remove every letter, number and label"] : [])];
  }
  if (!best || !best.verdict.accurate || best.verdict.textInImage) {
    throw new Error(`no diagram passed the textbook check: ${best ? [...best.verdict.problems, ...(best.verdict.textInImage ? ["text in image"] : [])].join("; ") || "inaccurate" : "not drawn"}`);
  }

  // Every part located (already, when the editor passed it), and the points checked once more.
  const located = best.located ?? await locateParts(openai, best.picture.jpeg, subject, parts);
  if (!best.located) costUsd += located.costUsd;
  if (located.textInImage) throw new Error("no diagram passed the textbook check: text in image");
  const second = options.budget.left() > 40_000 ? await verifyParts(openai, best.picture.jpeg, subject, located.parts).catch(() => null) : null;
  costUsd += second?.costUsd ?? 0;
  const verified = Boolean(second?.verified);
  // Found = placed on the picture and not rejected by the second look (the 60% rule). Of those, only
  // the parts someone vouches for are labelled: confirmed or moved by the second look, or — when it
  // could not run — located surely. An unfound or unvouched part is not returned, so never labelled.
  const found = verified ? second!.parts : located.parts;
  if (found.length < Math.max(2, Math.ceil(parts.length * 0.6))) throw new Error(`only ${found.length} of ${parts.length} parts could be found on the diagram`);
  const pointed: DiagramPart[] = trustedParts(located.parts, second).map((p) => ({ name: p.name, x: p.x, y: p.y }));
  const boxed = await withBoxes(best.picture.display, pointed, options.budget);
  costUsd += boxed.costUsd;
  const placed = boxed.parts;
  const dropped = found.length - placed.length;

  // 5. Stored, with its verified record when it may be shared. An unverified one is shown but not
  // remembered: the next student's request gets a full check rather than this one's fewer labels.
  await options.save(key, best.picture.display);
  if (options.share) {
    await saveSharedCanvasImage(key, best.picture.display).catch(() => undefined);
    if (verified) {
      const record: DiagramRecord = { key, subject, parts: placed, check: { accurate: true, problems: best.verdict.problems }, model: best.picture.model, style: TEXTBOOK_STYLE_VERSION, createdAt: new Date().toISOString() };
      await saveSharedDiagramRecord(key, record).catch(() => undefined);
    }
  }
  const notes = [
    `${placed.length}/${parts.length} parts located`,
    verified ? (second!.corrected.length ? `corrected ${second!.corrected.join(", ")}` : "") : `not verified${dropped ? `, ${dropped} unsure part${dropped === 1 ? "" : "s"} left unlabelled` : ""}`,
    verified && second!.rejected.length ? `dropped ${second!.rejected.join(", ")}` : "",
    boxed.note.replace(/^, /, ""),
  ].filter(Boolean);
  return { key, display: best.picture.display, paper: best.picture.paper, parts: placed, cached: false, costUsd, log: `generated by ${best.picture.model}, checked${corrections.length ? " after one correction" : ""}, ${notes.join(", ")}` };
}

/**
 * Boxes round the located parts, for the picture's motion (owner, 2026-12-09): Gemini Flash-Lite through OpenRouter,
 * ~$0.001. A box is kept only when the twice-checked point lies in it (boxesThatAgree), so the camera never zooms
 * onto the wrong part; without a box a part keeps its point. Never fails the picture.
 */
async function withBoxes(display: Buffer, parts: DiagramPart[], budget: Budget): Promise<{ parts: DiagramPart[]; costUsd: number; note: string }> {
  // Measured ~6 s: worth it whenever a little time is left (the trench boards of a 4-board lecture had too little for
  // the first threshold of 30 s and moved on points alone, 2026-12-09).
  const left = budget.left();
  if (!pictureTemplatesOn() || !openrouterConfigured() || !parts.length) return { parts, costUsd: 0, note: "" };
  if (left < 14_000) return { parts, costUsd: 0, note: ", no time to box parts" };
  try {
    let grounded = await groundParts(display, "image/jpeg", parts.map((p) => p.name), Math.min(25_000, left - 6_000));
    let cost = grounded.costUsd ?? 0;
    // Nothing readable came back: asked once more while there is time (a second answer is usually well formed).
    if (!grounded.parts.length && budget.left() > 14_000) {
      grounded = await groundParts(display, "image/jpeg", parts.map((p) => p.name), Math.min(20_000, budget.left() - 6_000));
      cost += grounded.costUsd ?? 0;
    }
    const agreed = boxesThatAgree(parts, grounded.parts);
    const n = agreed.filter((p) => p.box).length;
    return { parts: agreed, costUsd: cost, note: `, ${n}/${parts.length} boxed${grounded.parts.length > n ? ` (${grounded.parts.length - n} box(es) disagreed with the point)` : ""}` };
  } catch (error) {
    return { parts, costUsd: 0, note: `, boxes failed (${(error as Error).message.slice(0, 60)})` };
  }
}

/** Development only: a picture the checks rejected is kept with its verdict (.lab-cache/rejected-pictures), to see why. */
async function keepRejected(key: string, attempt: number, display: Buffer, verdict: unknown): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  try {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const dir = path.join(process.cwd(), ".lab-cache", "rejected-pictures");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${key}-${attempt}.jpg`), display);
    await writeFile(path.join(dir, `${key}-${attempt}.json`), JSON.stringify(verdict, null, 1));
  } catch {
    // Never fails the lecture.
  }
}
