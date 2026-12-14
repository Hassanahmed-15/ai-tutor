import "server-only";
import type OpenAI from "openai";
import { toFile } from "openai";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { loadCanvasImage, saveCanvasImage } from "@/lib/canvas/store";
import { plainPng } from "@/lib/canvas/boardImages";
import { costFor, priceFor } from "@/lib/modelPricing";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { getLesson, saveLesson } from "./store";
import { contextFor, deckLines, ensureChanges, mapDeck, narrateSlide, saveSlidesDoc, slideBoard, slideImageName, slidesDoc, type SlidesDoc } from "./slides";
import { cleanChatPlan, cropToAspect, deckForChat, hiddenAfterInsert, hiddenAfterMove, moved, templateSlide, type SlideChatPlan, type SlideNarration } from "./slidesRules";

/**
 * THE SLIDES CHAT (owner 2026-12-10: "whatever the teacher types on the right — change the script, don't explain this
 * on this slide, add a slide with these things in exactly the same template — the chat should do it"). One luna call
 * reads the whole deck and the teacher's words and answers with a short reply and a few operations
 * (lib/teach/slidesRules.ts SlideOp): explain slides again (with what to add or leave out), add a slide, change what a
 * slide shows, take slides out, put them back, move one. They run in order on one copy of the lesson, then every board
 * is made again in order (its narration is cached; only new words are spoken anew) and the lesson saved once.
 *
 * A new or changed slide is DRAWN by gpt-image-2 from one of the teacher's own slides (its template: background,
 * colours, fonts, layout), checked by luna against it and against the words asked for, and drawn once more with the
 * faults named if it fails. Cost: < 1¢ for the plan and each re-explained slide; about 5–8¢ for each slide drawn.
 */

const IMAGE_MODEL = process.env.TEACH_SLIDE_IMAGE_MODEL ?? "gpt-image-2";
const IMAGE_QUALITY = (process.env.TEACH_SLIDE_IMAGE_QUALITY ?? "medium") as "low" | "medium" | "high";

const PLAN_SYSTEM = (fidelity: SlidesDoc["fidelity"]) => `You run the lesson studio for a teacher's narrated slide deck: each slide is the teacher's own slide (a picture), and Aria explains it out loud as a lecture. The teacher types what they want changed; you turn it into operations.
Reply with JSON only: {"reply": "one or two short sentences to the teacher saying what you are doing (or answering their question)", "ops": [...]}.
Operations (slide numbers are the positions shown to the teacher, 1-based):
- {"op": "explain", "slides": [3], "instruction": "what to change in Aria's explanation, in your words, complete: e.g. leave out the chart; explain bullet 2 with an everyday example; make it simpler; keep it to the first two points"} — Aria's words for those slides are written again. Use this for any change to what is SAID.
- {"op": "add", "after": 2, "title": "the new slide's title", "points": ["each printed point, short"], "picture": "optional: what a picture on it should show", "explain": "what Aria should teach on it, with anything the teacher said to include"} — a NEW slide in the deck's own template, placed after slide 2 (0 = first). Every new slide has points (2–5 usually, each under 12 words; one only when the teacher gave just one) — never a title alone. The points come from the teacher's words and from what the deck itself says about that topic (find it on the other slides and condense it in the deck's own terms).${fidelity === "strict" ? "" : " Where the deck says little about it, you may add a short accurate point Aria would teach."}
  · Several slides asked for ("two or three slides", "one slide for each topic in the recap") = one "add" per slide, each with "after" the same anchor in the order they should appear (they are placed one after another). "Each topic in X": read slide X's own list and make one slide per item. "Two or three": choose what the content needs.
- {"op": "change", "slide": 3, "change": "exactly what to change on the slide picture itself: e.g. fix the spelling of 'recieve' in the title; add the point 'Free hosting for a year' to the list"} — use only when the teacher wants the SLIDE itself to look different.
- {"op": "remove", "slides": [4]} — take slides out of the lesson (they can be put back). {"op": "restore", "slides": [4]}.
- {"op": "move", "slide": 5, "to": 2}.
Rules: do exactly what the teacher asked — nothing more; if they say "this slide" it is the slide they have open (given below). Several changes in one message become several operations. ${fidelity === "strict" ? "The lesson is STRICTLY from the teacher's slides: new content may come only from the teacher's own words in this chat or from the deck — never invent facts." : "Aria may add a short example or a plainer explanation where the teacher asks."} A question that changes nothing gets a reply and no operations. Never more than 5 new slides at once.
ASK WHEN UNSURE (owner 2026-12-12: "if it feels vague, ask what exactly I want"): when you cannot tell which slide, how many slides, or what should go on them — and the deck does not answer it — reply with ONE short, specific question (offer the likely options, e.g. "Should I add one slide for each of the 4 recap topics — Graphs, BFS, DFS and Trees — with what the deck says about each?") and no operations. Never add an empty or title-only slide to fill the gap. When the deck only names a topic and the teacher gave no points, your question offers both ways: they tell you the points, or you write short accurate points yourself. If the teacher answers that you should write them (or asks you to from the start), write 2–4 short, accurate, standard points for each slide — the teacher's say-so is the permission.`;

/** The teacher's words turned into a reply and operations (one luna call). */
export async function planSlideChat(doc: SlidesDoc, hidden: number[], instruction: string, open: number, history: Array<{ instruction: string; reply?: string }>): Promise<{ plan: SlideChatPlan; costUsd: number }> {
  const model = plannerModel();
  const text = [
    `Deck "${doc.title}", ${doc.pages.length} slides:`,
    deckForChat(doc.pages, doc.narrations, hidden),
    history.length ? `Earlier in this chat:\n${history.slice(-4).map((h) => `Teacher: ${h.instruction}${h.reply ? `\nYou: ${h.reply}` : ""}`).join("\n")}` : "",
    `The teacher has slide ${open + 1} open.`,
    `The teacher says: "${instruction}"`,
  ].filter(Boolean).join("\n\n");
  const res = await plannerClient().chat.completions.create({
    model,
    messages: [{ role: "system", content: PLAN_SYSTEM(doc.fidelity) }, { role: "user", content: text.slice(0, 30_000) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 2000,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let raw: unknown = null;
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { raw = null; }
  const plan = cleanChatPlan(raw, doc.pages.length);
  if (!plan) throw new Error("Aria could not work out that change. Try saying it another way.");
  return { plan, costUsd: costFor(model, res.usage) };
}

const SLIDE_CHECK = `Image 1 is a slide from a teacher's deck; image 2 is a new slide that must belong to the same deck. Return JSON {"ok": boolean, "problems": string[]}.
"ok" is true only when image 2 uses the same template as image 1 (the same background, colours, fonts and title style, the same kind of layout and decorations), shows the requested words spelled exactly with no other words added, nothing is garbled, cut off at an edge or overlapping, and it reads as a clean, finished slide. "problems": each fault in a few words, for a redraw to fix.`;

/** A slide drawn by the image model from a template slide: a new one ("add"), or the same one changed ("change"). */
export async function drawSlide(teacherId: string, doc: SlidesDoc, job: { kind: "add"; template: number; title: string; points: string[]; picture?: string } | { kind: "change"; index: number; change: string }): Promise<{ jpeg: Buffer; aspect: number; costUsd: number }> {
  const refIndex = job.kind === "add" ? job.template : job.index;
  const ref = doc.pages[refIndex];
  const refJpeg = ref ? await loadCanvasImage(teacherId, ref.image) : null;
  if (!ref || !refJpeg) throw new Error("The slide to copy the look from could not be found.");
  const aspect = ref.aspect > 0.3 && ref.aspect < 4 ? ref.aspect : 16 / 9;
  const size = aspect >= 1.15 ? "1536x1024" : aspect <= 0.87 ? "1024x1536" : "1024x1024";
  const [W, H] = size.split("x").map(Number);
  const band = cropToAspect(W, H, aspect);
  const keepIn = band.y > 0 ? `The slide is shown cut to its middle ${Math.round(band.h / H * 100)}% from top to bottom: keep every word and picture inside that band, the very top and bottom only plain background continuing the design.` : band.x > 0 ? `The slide is shown cut to its middle ${Math.round(band.w / W * 100)}% from side to side: keep everything inside that band.` : "";
  const ask = job.kind === "add"
    ? [
      "Image 1 is a slide from a teacher's own deck. Make ONE NEW slide for the same deck in EXACTLY the same template: the same background, colours, fonts and font sizes, title position and style, decorations, logo or footer, and the same kind of layout.",
      "Replace all of its words with these, and print no other words:",
      `Title: ${job.title}`,
      ...(job.points.length ? ["Points:", ...job.points.map((p) => `- ${p}`)] : []),
      job.picture ? `Where the layout has a picture, show: ${job.picture} (in the same style, with no words in it).` : "Where the layout has a picture, use a simple picture in the same style that fits the title, with no words in it — or leave the layout without one.",
      "Every word spelled exactly as given. Clean, finished, like the rest of the deck.",
      keepIn,
    ]
    : [
      "Image 1 is a slide from a teacher's own deck. Make the same slide with ONLY this change:",
      job.change,
      "Everything else stays exactly as it is: the same layout, words, pictures, colours and fonts.",
      keepIn,
    ];
  const wanted = job.kind === "add" ? [job.title, ...job.points].join(" | ") : `the slide with this change: ${job.change}`;
  const client = plannerClient();
  const price = priceFor(IMAGE_MODEL);
  let costUsd = 0;
  let problems: string[] = [];
  let last: Buffer | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = [...ask, problems.length ? `Fix these faults of the last try: ${problems.join("; ")}` : ""].filter(Boolean).join("\n");
    const img = await client.images.edit({ model: IMAGE_MODEL, image: await toFile(refJpeg, "slide.jpg", { type: "image/jpeg" }), prompt, size, quality: IMAGE_QUALITY } as never) as OpenAI.Images.ImagesResponse;
    const usage = img.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    costUsd += ((usage?.input_tokens ?? 0) * price.input + (usage?.output_tokens ?? 0) * price.output) / 1_000_000;
    const b64 = img.data?.[0]?.b64_json;
    if (!b64) throw new Error("The slide could not be drawn.");
    const jpeg = await cropJpeg(Buffer.from(b64, "base64"), aspect);
    last = jpeg;
    const check = await client.chat.completions.create({
      model: plannerModel(),
      response_format: { type: "json_object" },
      max_completion_tokens: 1200,
      reasoning_effort: "low",
      messages: [
        { role: "system", content: SLIDE_CHECK },
        { role: "user", content: [
          { type: "text", text: `Requested: ${wanted}` },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${refJpeg.toString("base64")}`, detail: "high" } },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}`, detail: "high" } },
        ] },
      ],
    } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
    costUsd += costFor(plannerModel(), check.usage);
    let verdict: { ok?: unknown; problems?: unknown } = {};
    try { verdict = JSON.parse(check.choices[0]?.message?.content ?? "{}"); } catch { verdict = {}; }
    if (verdict.ok === true) break;
    problems = (Array.isArray(verdict.problems) ? verdict.problems : []).map((p) => String(p).slice(0, 160)).slice(0, 5);
    if (!problems.length) break;
    console.warn(`[teach-slides] ${doc.id} drawn slide try ${attempt} faults:`, problems.join("; "));
  }
  return { jpeg: last!, aspect, costUsd };
}

/** The model's picture cut to the deck's shape and saved as a JPEG (as every slide is kept). */
async function cropJpeg(bytes: Buffer, aspect: number): Promise<Buffer> {
  // The image model's PNG carries chunks the canvas library cannot read ("Invalid SVG image"): the plain image first.
  const img = await loadImage(plainPng(bytes));
  const c = cropToAspect(img.width, img.height, aspect);
  const canvas = createCanvas(c.w, c.h);
  canvas.getContext("2d").drawImage(img, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  return canvas.encode("jpeg", 88);
}

/**
 * The teacher's message carried out: planned, each operation run in order on one copy of the lesson, every board made
 * again, the lesson saved once. Returns what to tell the teacher.
 */
export async function runSlideChat(teacherId: string, lessonId: string, instruction: string, open: number, history: Array<{ instruction: string; reply?: string }>): Promise<{ reply: string; focus: number | null }> {
  const doc0 = await slidesDoc(lessonId);
  const lesson0 = await getLesson(teacherId, lessonId);
  if (!doc0 || !lesson0) throw new Error("This lesson could not be found.");
  if (doc0.status === "making") throw new Error("Your slides are still being explained. Try again when they are done.");
  const doc: SlidesDoc = { ...doc0, pages: [...doc0.pages], beats: [...doc0.beats], narrations: [...doc0.narrations] };
  let hidden = [...lesson0.hidden];
  const { plan, costUsd } = await planSlideChat(doc, hidden, instruction, Math.max(0, Math.min(open, doc.pages.length - 1)), history);
  doc.costUsd += costUsd;
  if (!plan.ops.length) return { reply: plan.reply, focus: null };

  // Each operation names slides by where they were when the teacher spoke: kept by the page's own number from now on.
  const idOf = (pos: number) => doc0.pages[pos - 1]?.n;
  const indexOf = (n: number | undefined) => doc.pages.findIndex((p) => p.n === n);
  const nextN = () => Math.max(0, ...doc.pages.map((p) => p.n)) + 1;
  const done: string[] = [];
  const lastAdded = new Map<number, number>();
  let prevAdd: { after: number; n: number } | null = null;
  let focus: number | null = null;
  // The deck's map is read again once slides were added or moved (its slide numbers changed).
  let mapStale = false;
  const explain = async (i: number, extra: { instruction?: string; teacherMade?: string }) => {
    if (mapStale) {
      const mapped = await mapDeck(doc);
      doc.deckMap = mapped.map;
      doc.costUsd += mapped.costUsd;
      mapStale = false;
    }
    await ensureChanges(doc);
    const page = doc.pages[i];
    const prevSaid = doc.narrations[i - 1]?.sentences.slice(-2).join(" ");
    const place = contextFor(doc, i);
    const prevJpeg = place.buildsOn && i > 0 ? await loadCanvasImage(teacherId, doc.pages[i - 1].image).catch(() => null) : null;
    const jpeg = await loadCanvasImage(teacherId, page.image);
    if (!jpeg) throw new Error(`Slide ${i + 1}'s picture could not be found.`);
    const made = await narrateSlide({ ...page, lines: deckLines(doc, i) }, {
      voice: doc.voice ?? null,
      title: doc.title, n: i + 1, total: doc.pages.length, prevTitle: doc.narrations[i - 1]?.title, prevText: doc.pages[i - 1]?.text, nextText: doc.pages[i + 1]?.text,
      deck: place.text, ...(prevSaid ? { prevSaid } : {}), ...(prevJpeg ? { prevImageDataUrl: `data:image/jpeg;base64,${prevJpeg.toString("base64")}` } : {}),
      fidelity: doc.fidelity, imageDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
      ...(extra.instruction ? { instruction: extra.instruction, current: doc.narrations[i] } : {}),
      ...(extra.teacherMade ? { teacherMade: extra.teacherMade } : {}),
    });
    doc.narrations[i] = made.narration;
    doc.costUsd += made.costUsd;
  };

  for (const op of plan.ops) {
    try {
      if (op.op === "explain") {
        for (const pos of op.slides) {
          const i = indexOf(idOf(pos));
          if (i < 0) continue;
          await explain(i, { instruction: op.instruction });
          focus ??= i;
        }
        done.push(`explained slide${op.slides.length === 1 ? "" : "s"} ${op.slides.join(", ")} again`);
      } else if (op.op === "add") {
        // Several new slides after the same one go one after another (each after the last one added), not each straight
        // after the anchor (that put them in reverse order).
        // The model also counts its own new slides ("after 2", "after 3", "after 4" for three in a row — the Recap
        // deck, 2026-12-12, put them at 3, 5 and 7 among the teacher's slides): an add one past the last add follows it.
        const chained = lastAdded.get(op.after) ?? (prevAdd && op.after === prevAdd.after + 1 ? prevAdd.n : undefined);
        const afterIdx = chained !== undefined ? indexOf(chained) : op.after === 0 ? -1 : indexOf(idOf(op.after));
        const at = afterIdx + 1;
        const template = templateSlide(doc.pages, at);
        const drawn = await drawSlide(teacherId, doc, { kind: "add", template, title: op.title, points: op.points, ...(op.picture ? { picture: op.picture } : {}) });
        doc.costUsd += drawn.costUsd;
        const n = nextN();
        const image = slideImageName(doc.id, n);
        await saveCanvasImage(teacherId, image, drawn.jpeg);
        doc.pages.splice(at, 0, { n, aspect: drawn.aspect, image, text: [op.title, ...op.points].join("\n"), lines: [], made: "added" });
        lastAdded.set(op.after, n);
        prevAdd = { after: op.after, n };
        doc.beats.splice(at, 0, null);
        doc.narrations.splice(at, 0, null);
        hidden = hiddenAfterInsert(hidden, at);
        mapStale = true;
        doc.pages = doc.pages.map((p) => ({ ...p, change: undefined }));
        await explain(at, { teacherMade: [op.explain, `Title: ${op.title}`, op.points.length ? `Points: ${op.points.join("; ")}` : ""].filter(Boolean).join("\n") });
        focus ??= at;
        done.push(`added “${op.title}” as slide ${at + 1}`);
      } else if (op.op === "change") {
        const i = indexOf(idOf(op.slide));
        if (i < 0) continue;
        const drawn = await drawSlide(teacherId, doc, { kind: "change", index: i, change: op.change });
        doc.costUsd += drawn.costUsd;
        // A new picture name: the old one is cached by every browser that saw it.
        const n = nextN();
        const image = slideImageName(doc.id, n);
        await saveCanvasImage(teacherId, image, drawn.jpeg);
        doc.pages[i] = { ...doc.pages[i], n, image, lines: [], text: `${doc.pages[i].text}\n(changed: ${op.change})`, made: "changed" };
        doc.pages = doc.pages.map((p, k) => (k === i || k === i + 1 ? { ...p, change: undefined } : p));
        await explain(i, { instruction: `The slide was just changed: ${op.change}. Explain the slide as it is now.` });
        focus ??= i;
        done.push(`changed slide ${i + 1}`);
      } else if (op.op === "remove" || op.op === "restore") {
        for (const pos of op.slides) {
          const i = indexOf(idOf(pos));
          if (i < 0) continue;
          hidden = op.op === "remove" ? [...new Set([...hidden, i])] : hidden.filter((h) => h !== i);
        }
        done.push(`${op.op === "remove" ? "took out" : "put back"} slide${op.slides.length === 1 ? "" : "s"} ${op.slides.join(", ")}`);
      } else if (op.op === "move") {
        const from = indexOf(idOf(op.slide));
        const to = Math.max(0, Math.min(doc.pages.length - 1, op.to - 1));
        if (from < 0 || from === to) continue;
        doc.pages = moved(doc.pages, from, to);
        doc.beats = moved(doc.beats, from, to);
        doc.narrations = moved(doc.narrations, from, to);
        hidden = hiddenAfterMove(hidden, from, to);
        mapStale = true;
        doc.pages = doc.pages.map((p) => ({ ...p, change: undefined }));
        focus ??= to;
        done.push(`moved slide ${op.slide} to ${op.to}`);
      }
    } catch (e) {
      done.push(`could not ${op.op === "add" ? `add “${op.title}”` : op.op} (${e instanceof Error ? e.message.slice(0, 120) : "failed"})`);
      console.warn(`[teach-slides] ${lessonId} chat op ${op.op} failed:`, e);
    }
  }

  await ensureChanges(doc);
  // Every board again, in order: places and neighbours changed; unchanged narration is already spoken (cached).
  for (let i = 0; i < doc.pages.length; i++) {
    const narration = doc.narrations[i] as SlideNarration | null;
    doc.beats[i] = narration ? await slideBoard(doc, i, narration).catch(() => doc.beats[i]) : doc.beats[i];
  }
  await saveSlidesDoc({ ...doc, status: doc.beats.every(Boolean) ? "ready" : "failed" });
  const latest = (await getLesson(teacherId, lessonId)) ?? lesson0;
  await saveLesson({ ...latest, hidden, slides: { ...(latest.slides ?? { fidelity: doc.fidelity, count: 0 }), count: doc.pages.length }, ...(latest.shareId ? { changedSincePublish: true } : {}) });
  return { reply: `${plan.reply}${done.length ? ` (${done.join("; ")}.)` : ""}`, focus };
}
