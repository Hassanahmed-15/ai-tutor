import "server-only";
import type OpenAI from "openai";
import { loadCanvasImage, saveCanvasImage } from "@/lib/canvas/store";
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
  /** `n` names the page for good (its picture, its board's id); its place is its index. `made`: drawn in the studio chat. */
  pages: Array<{ n: number; aspect: number; image: string; text: string; lines: SlideLine[]; made?: "added" | "changed" }>;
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

const SYSTEM = (fidelity: SlidesDoc["fidelity"]) => `You are a teacher giving a LECTURE from your own slides, out loud, in your own voice. This is one slide of that lecture: you see it as an image, with its printed lines and their places (x, y, w, h as fractions of the slide), and what the slides before and after it are about.
Reply with JSON only: {"title": "the slide's own title or a short name for it", "sentences": ["…"], "regions": [{"s": 0, "name": "what this part is", "lines": [2, 3]}]}
- "sentences": 4–8 spoken sentences that TEACH this slide as part of one flowing lecture (owner: "explain it like a lecture, in a flow — don't just read the slides"):
  - The first slide opens the lecture: say what it is about and what the students will get from it. Every later slide begins by linking from what you just taught ("So that's what we offer — now let's see exactly what's included."), never with "This slide…" or "Slide 3…".
  - EXPLAIN, don't read: say each point in your own plain words, then what it means or why it matters, and join the points with "so", "because", "that means", "in other words". A list on the slide is grouped and explained, not read item by item. Keep the slide's terms and numbers exactly, but never read a line word for word.
  - Talk to the class ("you", "we", "let's"), now and then with a short question you answer yourself. Spoken sentences: mostly under 20 words, some very short; vary how you link slides (not "So…" every time).
  - Mention a picture only when it shows something worth teaching, and say what it shows; never "the visual reinforces…".
  - Unless this is the last slide, end on a point that leads into the next one; the last slide closes the lecture by drawing its main points together.
- ${fidelity === "strict" ? "Say ONLY what is on the slides: no examples, facts, numbers or stories that are not on them. Your explaining and linking words are yours (what a point means, why it matters, how it connects); every fact is the slide's." : "Teach from the slide first; you may add ONE short everyday example or a plainer explanation where it really helps, never a fact that contradicts the slide."}
- "regions": for EVERY sentence about a part of the slide, that part, in the slide's reading order. Name the EXACT printed lines the sentence talks about ("lines": the line numbers, only those lines — not the whole block when the sentence is about one bullet); the student sees exactly those lines highlighted as you say it. Only a picture, chart or diagram (no printed lines) is given by its box ("box": [x, y, w, h] as fractions). "s" is the 0-based sentence it goes with. The slide is revealed part by part as you speak, so together the regions should cover the whole slide (its title, every point, every picture). A linking sentence may have no region. Never point at a part the sentence is not about.
- A slide with nothing to teach (a title slide, "Questions?", a blank page): one to three sentences that open or close the lecture, and no regions.
- No markdown.`;

/** How a slide after the first links in from the one before (by slide number, so neighbours differ). */
const LINKS = [
  "a question the students would now ask, answered by this slide",
  "one short sentence recalling the last point, then where we go now",
  "a plain \"Next, …\" or \"Now, …\" that names what this slide is about",
  "why this slide matters after the last one",
];

/** One slide's words (and, for a change the teacher asked for, the slide's words written again). */
export async function narrateSlide(page: SlidesDoc["pages"][number], ctx: { title: string; n: number; total: number; prevTitle?: string; /** The printed text of the slides either side (the lecture's flow in and out of this one). */ prevText?: string; nextText?: string; /** A slide the teacher had made in the studio chat: what they want taught on it. */ teacherMade?: string; fidelity: SlidesDoc["fidelity"]; imageDataUrl: string; instruction?: string; current?: SlideNarration | null }): Promise<{ narration: SlideNarration; costUsd: number }> {
  const model = plannerModel();
  const text = [
    `Lecture: "${ctx.title}". This is slide ${ctx.n} of ${ctx.total}${ctx.n === 1 ? " (the lecture opens here)" : ctx.n === ctx.total ? " (the last slide: close the lecture)" : ""}.`,
    ...(ctx.n > 1 ? [`The slide before${ctx.prevTitle ? `, "${ctx.prevTitle}",` : ""} said: ${(ctx.prevText ?? "").replace(/\s+/g, " ").slice(0, 500) || "(a picture)"}`] : []),
    // Slides are written four at a time and cannot see how their neighbours open: each gets its own kind of link in,
    // so the lecture does not start every slide with the same words ("Building on…" three times in five).
    ...(ctx.n > 1 && ctx.n < ctx.total ? [`Open this slide with ${LINKS[(ctx.n - 2) % LINKS.length]}.`] : []),
    ...(ctx.n < ctx.total ? [`The next slide says: ${(ctx.nextText ?? "").replace(/\s+/g, " ").slice(0, 300) || "(a picture)"}`] : []),
    `Printed lines:\n${linesForModel(page.lines) || "(no printed text: read the image)"}`,
    ...(ctx.teacherMade ? [`The teacher added this slide to the lecture and wants it to teach:\n${ctx.teacherMade}\nWhat the teacher says here counts as the teacher's own material.`] : []),
    ...(ctx.instruction ? [`Your current words for this slide: ${JSON.stringify(ctx.current ?? null)}`, `The teacher asked you to change them: "${ctx.instruction}". Change only what they asked; keep the rest. The teacher's request comes first: what they ask you to add or leave out is allowed even when the lesson is strictly from the slides.`] : []),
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
  const beat = slideBeat({ lessonId: doc.id, n: page.n, position: i + 1, total: doc.pages.length, imageUrl: `/api/canvas-lecture/image/${page.image}`, narration, pageText: page.text, aspect: page.aspect, lines: page.lines });
  await withVoice(doc.voice ?? null, () => prepareNarration(boardSpokenSentences(beat), { concurrency: 3, deadlineMs: 60_000, board: boardVoiceOf(beat) })).catch(() => []);
  return beat;
}

/**
 * Every slide's words, four at a time; each board saved as soon as it is ready. ONE copy of the lesson is kept here and
 * every save writes it, one save at a time: four workers each saving the whole file from the copy they had read lost
 * each other's slides (2026-12-10: a 29-slide lesson kept 19, a 5-slide one lost slide 1).
 */
export async function makeSlides(doc: SlidesDoc, images: string[], only?: number[]): Promise<SlidesDoc> {
  const current: SlidesDoc = { ...doc, beats: [...doc.beats], narrations: [...doc.narrations], status: "making" };
  let saving: Promise<void> = Promise.resolve();
  const persist = () => { saving = saving.then(() => saveSlidesDoc(current)).catch((e) => console.warn(`[teach-slides] ${doc.id} save failed:`, e)); return saving; };
  await persist();
  const todo = (only ?? doc.pages.map((_, i) => i)).filter((i) => i >= 0 && i < doc.pages.length);
  let next = 0;
  const worker = async () => {
    for (let k = next++; k < todo.length; k = next++) {
      const i = todo[k];
      let narration: SlideNarration;
      try {
        const made = await narrateSlide(doc.pages[i], { title: doc.title, n: i + 1, total: doc.pages.length, prevTitle: current.narrations[i - 1]?.title, prevText: doc.pages[i - 1]?.text, nextText: doc.pages[i + 1]?.text, fidelity: doc.fidelity, imageDataUrl: images[i] });
        narration = made.narration;
        current.costUsd += made.costUsd;
      } catch (e) {
        console.warn(`[teach-slides] ${doc.id} slide ${i + 1} failed:`, e);
        // A slide whose words failed still teaches: it is shown with one plain line, and can be changed in the studio.
        narration = { title: doc.pages[i].lines[0]?.t?.slice(0, 80) || `Slide ${i + 1}`, sentences: [`Let's look at slide ${i + 1}.`], regions: [] };
      }
      current.narrations[i] = narration;
      current.beats[i] = await slideBoard(doc, i, narration).catch((e) => { console.warn(`[teach-slides] ${doc.id} slide ${i + 1} board failed:`, e); return null; });
      await persist();
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
  current.status = current.beats.every(Boolean) ? "ready" : "failed";
  await persist();
  return current;
}

/** The slides still missing (a failed or lost slide) made again, from the pictures kept in the teacher's store. */
export async function remakeMissing(teacherId: string, doc: SlidesDoc): Promise<SlidesDoc> {
  const missing = doc.beats.map((b, i) => (b ? -1 : i)).filter((i) => i >= 0);
  if (!missing.length) return doc;
  const images: string[] = [];
  for (const [i, pg] of doc.pages.entries()) {
    if (!missing.includes(i)) { images.push(""); continue; }
    const jpeg = await loadCanvasImage(teacherId, pg.image);
    images.push(jpeg ? `data:image/jpeg;base64,${jpeg.toString("base64")}` : "");
  }
  return makeSlides(doc, images, missing.filter((i) => images[i]));
}

/** The lesson's words as the exercise writer reads them (lib/teach/exercise.ts lessonText takes a plan like this). */
export function slidesAsPlan(doc: SlidesDoc): { topic: string; plan: Array<{ title: string; objective: string; canvas?: { script: string } }>; sourceFidelity: SlidesDoc["fidelity"] } {
  return {
    topic: doc.title,
    sourceFidelity: doc.fidelity,
    plan: doc.pages.map((p, i) => ({ title: doc.narrations[i]?.title ?? `Slide ${p.n}`, objective: p.text.slice(0, 600), canvas: { script: `${p.text.slice(0, 900)}\n${doc.narrations[i]?.sentences.join(" ") ?? ""}` } })),
  };
}

/** Every slide's board made again from the words already written (no model call): a change to how boards are drawn. */
export async function rebuildBoards(doc: SlidesDoc): Promise<SlidesDoc> {
  const beats = await Promise.all(doc.pages.map((_, i) => (doc.narrations[i] ? slideBoard(doc, i, doc.narrations[i]!) : Promise.resolve(doc.beats[i]))));
  const next = { ...doc, beats };
  await saveSlidesDoc(next);
  return next;
}
