import { TEMPLATES, isTemplateId, nameAt, type TemplateId } from "../anim/visualTemplates";
import { splitNarrationSentences } from "../narrationText";
import type { CanvasBoardSpec, CanvasPlanBeat, IllustrationStage, PictureMotion, PicturePart } from "./types";

/**
 * PICTURE TEMPLATES ON THE LESSON CANVAS (owner, 2026-12-09: "dynamic templates and then AI reasoning which
 * template should be used on which situation"; "everything should stay in sync with what the teacher is saying").
 *
 * The picture agent (lib/canvas/pictureAgent.ts) chooses each picture board's template while it chooses the
 * pictures. When the picture is drawn and its parts located, this file turns the board into its moments: each
 * sentence's parts, in the order and at the place in the sentence where Aria says them
 * (lib/anim/visualTemplates.ts plays them). Pure, so it is unit-tested (lib/anim/pictureMotion.test.ts).
 */

/** On unless PICTURE_TEMPLATES=off (then pictures are put up still, as before). */
export function pictureTemplatesOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.PICTURE_TEMPLATES !== "off";
}

/**
 * A typed lecture's own textbook picture, the only kind that moves: course pictures (labels printed in them),
 * maths pictures on the board, the student's own PDF figure and found images are shown as they are.
 */
export function isPlainTextbookPicture(spec: Pick<CanvasBoardSpec, "stage"> & { course?: unknown; lab?: unknown }): spec is CanvasBoardSpec & { stage: IllustrationStage } {
  const stage = spec.stage;
  if (stage.kind !== "illustration") return false;
  return !stage.coursePicture && !stage.onBoard && !stage.fromDocument && !stage.credit && !stage.labelsInPicture?.length && !spec.course && !spec.lab && Boolean(stage.src);
}

/** A board that plays its template. */
export function hasPictureMotion(spec: CanvasBoardSpec): boolean {
  return isPlainTextbookPicture(spec) && Boolean(spec.stage.kind === "illustration" && spec.stage.motion);
}

/** The template when the agent chose none (agent off, or a picture the word lists made): what the board says. */
export function ruleTemplate(parts: Array<Pick<PicturePart, "name" | "s">>, sentences: string[]): TemplateId {
  const named = new Set(parts.filter((p) => p.s >= 0 && p.s < sentences.length).map((p) => p.name.toLowerCase()));
  const text = sentences.join(" ").toLowerCase();
  if (named.size >= 3 && /\b(flows?|travels?|through|into|passes|moves?|carried|route|then|next|from .+ to)\b/.test(text)) return "path";
  if (named.size >= 3 && /\b(parts?|made of|consists?|contains?|components?|structures?)\b/.test(text)) return "build";
  if (named.size >= 2) return "tour";
  if (named.size === 1) return "spotlight";
  return "drift";
}

/**
 * The board's moments. A part is the board's subject from the place in its sentence where it is named
 * (`at`); a sentence that names several moves to each in turn. Labels follow the board's own label choice
 * (lib/canvas/labelPolicy.ts): naming parts is the point only on some boards.
 */
export function pictureMotionFor(stage: IllustrationStage, script: string, template: TemplateId, why?: string): PictureMotion | undefined {
  const sentences = splitNarrationSentences(script);
  if (!sentences.length) return undefined;
  const located = stage.parts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const labelled = new Set(stage.labels);
  const keyframes: PictureMotion["keyframes"] = [];
  for (let i = 0; i < sentences.length; i++) {
    // Every located part this sentence names: the part's own sentence, and any other sentence that says its WHOLE
    // name again (by a word alone "left atrium" would be found in "right atrium", and the camera go to the wrong one).
    const lower = sentences[i].toLowerCase();
    const here = located
      .map((p) => ({ p, at: nameAt(sentences[i], p.name) }))
      // Never a part this sentence does not say: a part the board reveals early ("s": 0) waits for its name.
      .filter(({ p, at }) => at >= 0 && (p.s === i || lower.includes(p.name.toLowerCase())))
      .map(({ p, at }) => ({ p, at: Math.max(0, at) }))
      .sort((a, b) => a.at - b.at);
    for (const { p, at } of here) keyframes.push({ sentence: i, target: p.name, label: labelled.has(p.id), at: Math.round(at * 1000) / 1000 });
  }
  return { template, ...(why ? { why: why.slice(0, 160) } : {}), keyframes, words: sentences.map((s) => s.split(/\s+/).filter(Boolean).length) };
}

/**
 * Keeps a part's box only when it is about the same part the locator found: the located point (checked twice,
 * lib/canvas/textbookDiagram.ts) must lie inside the box, give or take a little. A box elsewhere would zoom the
 * camera onto the wrong part, so it is dropped and the part keeps only its point.
 */
export function boxesThatAgree<T extends { name: string; x: number; y: number }>(parts: T[], boxes: Array<{ name: string; box: { x: number; y: number; w: number; h: number } }>): Array<T & { box?: { x: number; y: number; w: number; h: number } }> {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return parts.map((part) => {
    const found = boxes.find((b) => key(b.name) === key(part.name));
    if (!found) return part;
    const { x, y, w, h } = found.box;
    const mx = Math.max(0.02, w * 0.1);
    const my = Math.max(0.02, h * 0.1);
    const inside = part.x >= x - mx && part.x <= x + w + mx && part.y >= y - my && part.y <= y + h + my;
    return inside ? { ...part, box: { x: round(x), y: round(y), w: round(w), h: round(h) } } : part;
  });
}

/** A part's region for the player: its box, or a modest square round its point when it has no box. */
export function partRegion(part: Pick<PicturePart, "x" | "y" | "box">): { x: number; y: number; w: number; h: number } | null {
  if (part.box) return part.box;
  if (!Number.isFinite(part.x) || !Number.isFinite(part.y)) return null;
  const w = 0.16;
  const h = 0.22;
  return { x: Math.min(1 - w, Math.max(0, part.x! - w / 2)), y: Math.min(1 - h, Math.max(0, part.y! - h / 2)), w, h };
}

/**
 * VARIETY ACROSS A LECTURE (research: decks that repeat one layout read as templated — enforced in code, not asked
 * of the model): a picture board does not repeat the template of the picture board before it; it takes the agent's
 * second choice, else the next template that fits as well.
 */
export function varyTemplates(beats: CanvasPlanBeat[]): CanvasPlanBeat[] {
  let previous: TemplateId | undefined;
  return beats.map((beat) => {
    if (beat.stage !== "illustration" || !beat.pictureTemplate) return beat;
    let template = beat.pictureTemplate;
    if (template === previous) {
      const alt = beat.pictureTemplateAlt && beat.pictureTemplateAlt !== previous ? beat.pictureTemplateAlt : undefined;
      const swap: Partial<Record<TemplateId, TemplateId>> = { tour: "spotlight", spotlight: "tour", build: "spotlight", path: "tour", "detail-first": "tour", compare: "spotlight", drift: "detail-first" };
      template = alt ?? swap[template] ?? template;
    }
    previous = template;
    return template === beat.pictureTemplate ? beat : { ...beat, pictureTemplate: template };
  });
}

/** The agent's template answer made safe. */
export function templateFrom(value: unknown): TemplateId | undefined {
  return isTemplateId(value) ? value : undefined;
}

/** The template menu the picture agent reads. */
export const TEMPLATE_MENU = TEMPLATES.map((t) => `- "${t.id}": ${t.look} USE WHEN ${t.useWhen} AVOID WHEN ${t.avoidWhen}`).join("\n");

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
