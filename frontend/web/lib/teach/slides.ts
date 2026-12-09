import "server-only";
import type OpenAI from "openai";
import { saveCanvasImage } from "@/lib/canvas/store";
import { getJson, putJson } from "@/lib/capture/store";
import { costFor } from "@/lib/modelPricing";
import { prepareNarration } from "@/lib/narrationAudio";
import { boardSpokenSentences, boardVoiceOf } from "@/lib/narrationText";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { withVoice } from "@/lib/voices";
import type { Beat } from "@/lib/lessonContent";
import { cleanNarration, linesForModel, slideBeat, type SlideLine, type SlideNarration } from "./slidesRules";

/**
 * "YOUR SLIDES, NARRATED" (lib/teach/slidesRules.ts): the teacher's slides kept as images, and Aria's words for each —
 * one luna vision call per slide (the slide's image and its printed lines with their places), four at a time, each
 * board's narration made in the lesson's voice before it is marked ready. Kept as one JSON per lesson
 * (teach/slides/<id>.json); the Lesson Studio, the link and the class report read its boards.
 */

export type SlidesDoc = {
  id: string;
  teacherId: string;
  title: string;
  /** "strict": only what is on the slides; "reference": Aria may add an example or a plainer explanation. */
  fidelity: "strict" | "reference";
  voice?: string;
  status: "making" | "ready" | "failed";
  pages: Array<{ n: number; aspect: number; image: string; text: string; lines: SlideLine[] }>;
  /** One per page, in order; null while that slide's words are being written. */
  beats: Array<Beat | null>;
  narrations: Array<SlideNarration | null>;
  costUsd: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

const docName = (id: string) => `teach/slides/${id}.json`;
export const slidesDoc = (id: string) => getJson<SlidesDoc>(docName(id));
export const saveSlidesDoc = (doc: SlidesDoc) => putJson(docName(doc.id), { ...doc, updatedAt: new Date().toISOString() });

/** The slide's picture name in the teacher's picture store (served as /api/canvas-lecture/image/<name>). */
export const slideImageName = (id: string, n: number) => `slide-${id}-${n}`;

export async function keepSlideImage(teacherId: string, id: string, n: number, dataUrl: string): Promise<string> {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error("A slide image must be a JPEG.");
  const name = slideImageName(id, n);
  await saveCanvasImage(teacherId, name, Buffer.from(m[1], "base64"));
  return name;
}

const SYSTEM = (fidelity: SlidesDoc["fidelity"]) => `You are a teacher explaining ONE of your own slides to your class, out loud, in your own voice. You see the slide as an image, and its printed lines with their places (x, y, w, h as fractions of the slide).
Reply with JSON only: {"title": "the slide's own title or a short name for it", "sentences": ["…"], "regions": [{"s": 0, "name": "what this part is", "lines": [2, 3]}]}
- "sentences": 3–7 short spoken sentences that TEACH what this slide shows, in the slide's own order: read out its key point in plain words, then explain it so a student understands it. Simple words; keep the slide's terms and numbers exactly.
- ${fidelity === "strict" ? "Say ONLY what is on the slide: no examples, facts, numbers or stories that are not on it. Your connecting words are yours; the content is the slide's." : "Teach from the slide first; you may add ONE short everyday example or a plainer explanation where it really helps, never a fact that contradicts the slide."}
- "regions": for most sentences, the part of the slide it is about — by its printed line numbers ("lines"), or for a picture, chart or diagram by its box ("box": [x, y, w, h] as fractions). "s" is the 0-based sentence it goes with. Never point at a part the sentence is not about.
- A slide with nothing to teach (a title slide, "Questions?", a blank page): one or two sentences that introduce or close the lesson, and no regions.
- Never say "this slide says" more than once; no markdown.`;

/** One slide's words (and, for a change the teacher asked for, the slide's words written again). */
export async function narrateSlide(page: SlidesDoc["pages"][number], ctx: { title: string; n: number; total: number; prevTitle?: string; fidelity: SlidesDoc["fidelity"]; imageDataUrl: string; instruction?: string; current?: SlideNarration | null }): Promise<{ narration: SlideNarration; costUsd: number }> {
  const model = plannerModel();
  const text = [
    `Lesson: "${ctx.title}". This is slide ${ctx.n} of ${ctx.total}.${ctx.prevTitle ? ` The slide before was "${ctx.prevTitle}".` : ""}`,
    `Printed lines:\n${linesForModel(page.lines) || "(no printed text: read the image)"}`,
    ...(ctx.instruction ? [`Your current words for this slide: ${JSON.stringify(ctx.current ?? null)}`, `The teacher asked you to change them: "${ctx.instruction}". Change only what they asked; keep the rest.`] : []),
  ].join("\n\n");
  const res = await plannerClient().chat.completions.create({
    model,
    messages: [
      { role: "system", content: SYSTEM(ctx.fidelity) },
      { role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: ctx.imageDataUrl, detail: "high" } }] },
    ],
    response_format: { type: "json_object" },
    max_completion_tokens: 2500,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const narration = cleanNarration(raw, page.lines, page.lines[0]?.t?.slice(0, 80) || `Slide ${ctx.n}`);
  if (!narration) throw new Error(`Slide ${ctx.n}'s words could not be written.`);
  return { narration, costUsd: costFor(model, res.usage) };
}

/** The slide's board, its narration made in the lesson's voice before it is shown. */
export async function slideBoard(doc: SlidesDoc, i: number, narration: SlideNarration): Promise<Beat> {
  const page = doc.pages[i];
  const beat = slideBeat({ lessonId: doc.id, n: page.n, total: doc.pages.length, imageUrl: `/api/canvas-lecture/image/${page.image}`, narration, pageText: page.text, aspect: page.aspect });
  await withVoice(doc.voice ?? null, () => prepareNarration(boardSpokenSentences(beat), { concurrency: 3, deadlineMs: 60_000, board: boardVoiceOf(beat) })).catch(() => []);
  return beat;
}

/** Every slide's words, four at a time; each board saved as soon as it is ready. */
export async function makeSlides(doc: SlidesDoc, images: string[]): Promise<SlidesDoc> {
  let current = doc;
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < doc.pages.length; i = next++) {
      try {
        const { narration, costUsd } = await narrateSlide(doc.pages[i], { title: doc.title, n: i + 1, total: doc.pages.length, prevTitle: current.narrations[i - 1]?.title, fidelity: doc.fidelity, imageDataUrl: images[i] });
        const beat = await slideBoard(doc, i, narration);
        const latest = (await slidesDoc(doc.id)) ?? current;
        current = { ...latest, beats: latest.beats.map((b, j) => (j === i ? beat : b)), narrations: latest.narrations.map((x, j) => (j === i ? narration : x)), costUsd: latest.costUsd + costUsd };
        await saveSlidesDoc(current);
      } catch (e) {
        console.warn(`[teach-slides] ${doc.id} slide ${i + 1} failed:`, e);
        const latest = (await slidesDoc(doc.id)) ?? current;
        // A slide whose words failed still teaches: it is shown with one plain line, and can be changed in the studio.
        const fallback: SlideNarration = { title: doc.pages[i].lines[0]?.t?.slice(0, 80) || `Slide ${i + 1}`, sentences: [`Let's look at slide ${i + 1}.`], regions: [] };
        const beat = await slideBoard(doc, i, fallback).catch(() => null);
        current = { ...latest, beats: latest.beats.map((b, j) => (j === i ? beat : b)), narrations: latest.narrations.map((x, j) => (j === i ? fallback : x)) };
        await saveSlidesDoc(current);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, doc.pages.length) }, worker));
  const final = (await slidesDoc(doc.id)) ?? current;
  const done = { ...final, status: final.beats.every(Boolean) ? ("ready" as const) : ("failed" as const) };
  await saveSlidesDoc(done);
  return done;
}

/** The lesson's words as the exercise writer reads them (lib/teach/exercise.ts lessonText takes a plan like this). */
export function slidesAsPlan(doc: SlidesDoc): { topic: string; plan: Array<{ title: string; objective: string; canvas?: { script: string } }>; sourceFidelity: SlidesDoc["fidelity"] } {
  return {
    topic: doc.title,
    sourceFidelity: doc.fidelity,
    plan: doc.pages.map((p, i) => ({ title: doc.narrations[i]?.title ?? `Slide ${p.n}`, objective: p.text.slice(0, 600), canvas: { script: `${p.text.slice(0, 900)}\n${doc.narrations[i]?.sentences.join(" ") ?? ""}` } })),
  };
}
