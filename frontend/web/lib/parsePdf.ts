import "server-only";

/*
 * ONE THREAD PER TESSERACT. Tesseract (OpenMP) takes every core it sees; on the 2-vCPU production container two
 * photos read at once ran up to four Tesseracts (line boxes + the cropper's label pass for each) and the crop stage
 * took 154–158 s, against 3.2 s for a page cropped alone (production log, 2026-11-25). Every Python/Tesseract this
 * process starts inherits this. An explicit OMP_THREAD_LIMIT in the environment wins.
 */
process.env.OMP_THREAD_LIMIT ??= "1";
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { createCostMeter } from "@/lib/costMeter";
import { FORMULA_TRANSCRIPTION_PROMPT, pageHasGarbledFormulas, rebuildFormulaBlocks } from "@/lib/pdfFormulas";
import {
  applyGlobalSourceOrder,
  buildPdfLessonPlan,
  focusRegionsInsidePixelCrop,
  sanitizeDetectedFigures,
  runningFurniture,
  structurePdfPage,
  type PdfDetectedFigure,
  type PdfTextSpan,
  isBoilerplateText,
} from "@/lib/pdfLessonPipeline";
import { cropFigurePagesWithPython, renderPdfWithPython, VISION_DPI, type PythonCrop } from "@/lib/pdfPythonPipeline";
import { DOCUMENT_LIMITS, exceedsPageLimit, exceedsTextLimit, selectFewerPagesMessage, tooMuchTextMessage } from "@/lib/documentLimits";
import { pdfPageTexts, textLength } from "@/lib/pdfText";
import { figureScope } from "@/lib/figureDetectionScope";
import { putDocumentImages, type StoredPageImage, type StoredRegionImage } from "@/lib/pageImageStore";
import { figureRegionsFromCaptions, locateBlockLines, ocrPageLayout, type OcrPageLayout } from "@/lib/ocrLayout";
import { blockingTextRegions, withFigureLabels } from "@/lib/pdfFigureBox";
import {
  planTranscription, pixelRect, assembleTranscript, blocksFromTranscript, isUsableRegion, isTranscriptionRefusal,
  DIAGRAM_PAGE_PROMPT, TRANSCRIBE_PROMPT, type PageRegion, type TranscriptPart,
} from "@/lib/pdfOcr";
import type {
  SuprnotesAsset,
  SuprnotesContentBlock,
  SuprnotesLessonInput,
} from "@/lib/suprnotes";
import { createOpenAI } from "@/lib/openaiClient";


const MAX_BYTES = DOCUMENT_LIMITS.MAX_BYTES;
const MAX_PAGES = DOCUMENT_LIMITS.MAX_PAGES;
const MIN_PNG_BYTES = 1_000;
/**
 * Ceiling on the whole-document text carried for question answering.
 *
 * Larger than the per-question cap downstream because this is the raw material that cap selects
 * from; the consumers trim it to what they can afford to send.
 */
const FULL_TEXT_CHARS = 60_000;
const RENDER_SCALE = 2;
/**
 * How many pages are worked on at once.
 *
 * Raised from 3. This changes only how many of the same calls are in flight, never how many are
 * made, so it costs nothing and buys wall-clock: a nine-page document ran figure detection in three
 * sequential waves of three, and each wave is a full gpt-4o round trip.
 *
 * Env-overridable because the ceiling is really OpenAI's rate limit, which varies by account tier —
 * dial it back rather than editing code if a large upload starts seeing 429s.
 */
const PAGE_CONCURRENCY = Math.max(1, Math.min(12, Number(process.env.PDF_PAGE_CONCURRENCY ?? 6)));
const VISION_MODEL = process.env.OPENAI_PDF_VISION_MODEL ?? "gpt-5.6-luna";

type RenderedPage = {
  pageNumber: number;
  text: string;
  blocks: SuprnotesContentBlock[];
  png: Buffer | null;
  width: number;
  height: number;
  /** Small copy of the page, sized for a vision model. Null when it could not be produced. */
  visionImage: Buffer | null;
  visionMime: string;
  /**
   * Whether the page draws ANYTHING that could be a figure — a raster image or vector artwork.
   *
   * `null` means "not determined", which is treated as "yes" so an undetermined page is never
   * silently skipped. See `pageMightHaveFigures`.
   */
  hasGraphics: boolean | null;
};

type CropResult = {
  buffer: Buffer;
  width: number;
  height: number;
  cropBox: { x: number; y: number; width: number; height: number };
};

function clean(value: unknown, max = 500): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function titleFromText(text: string): string {
  const firstLine = text.split(/\n+/).map((line) => line.trim()).find(Boolean);
  return firstLine ? firstLine.slice(0, 120) : "";
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// "high" gives tighter, more accurate figure coordinates (the crop quality the user cares about);
// overridable to "low" via PDF_VISION_DETAIL to save tokens.
const VISION_DETAIL = process.env.PDF_VISION_DETAIL === "low" ? "low" : "high";

/** Compact list of the page's TEXT rectangles (normalized), so the model excludes body text and
 *  returns figure boxes that live in the gaps between text — not paragraphs mistaken for figures. */
type Box = { x: number; y: number; width: number; height: number };

/**
 * A scanned page's transcribed blocks, each with its box on the page where its lines were found —
 * and each figure caption with the box of the figure above it, so the board can show the book's
 * own drawing.
 */
async function placeTranscribedBlocks<B extends { text: string; pageNumber: number }>(
  blocks: B[],
  pageLayouts: Map<number, Promise<OcrPageLayout | null>>,
): Promise<Array<B & { bbox?: Box; figureRegion?: Box; lines?: Array<{ text: string; bbox: Box }> }>> {
  const placed: Array<B & { bbox?: Box; figureRegion?: Box; lines?: Array<{ text: string; bbox: Box }> }> = [...blocks];
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  for (const [pageNumber, pending] of pageLayouts) {
    const layout = await pending;
    if (!layout?.lines.length) continue;
    const indices = blocks.flatMap((block, index) => (block.pageNumber === pageNumber ? [index] : []));
    const found = locateBlockLines(indices.map((index) => blocks[index]), layout.lines);
    indices.forEach((index, at) => {
      const hit = found[at];
      // Each block keeps its own printed lines too: the strict PDF panel highlights the ones being read.
      if (hit) placed[index] = { ...blocks[index], bbox: hit.box, lines: hit.lines.map((line) => ({ text: line.tokens.join(" "), bbox: { x: round(line.x), y: round(line.y), width: round(line.width), height: round(line.height) } })) };
    });
    const figures = figureRegionsFromCaptions(indices.map((index) => placed[index]), layout);
    for (const [at, region] of figures) placed[indices[at]] = { ...placed[indices[at]], figureRegion: region };
    if (process.env.NODE_ENV !== "production") {
      const missing = indices.filter((index) => !placed[index].bbox).map((index) => placed[index].text.slice(0, 40));
      console.log(`[parse-pdf] layout page=${pageNumber} lines=${layout.lines.length} placed=${indices.length - missing.length}/${indices.length} figures=${figures.size}${missing.length ? ` unplaced=${JSON.stringify(missing)}` : ""}`);
    }
  }
  return placed;
}

function textRegionsHint(textRegions: Array<{ x: number; y: number; width: number; height: number }>): string {
  if (!textRegions.length) return "";
  const boxes = textRegions
    .slice(0, 40)
    .map((r) => `[${r.x.toFixed(3)},${r.y.toFixed(3)},${r.width.toFixed(3)},${r.height.toFixed(3)}]`)
    .join(" ");
  return `\n\nThe following normalized [x,y,width,height] rectangles are TEXT already extracted from this page — they are NOT figures. Do not return any figure box that merely covers one of these text rectangles; real figures sit in the space between them:\n${boxes}`;
}

// Genuine graphical artifacts worth cropping and showing the student.
const ARTIFACT_TYPES = new Set(["diagram", "chart", "graph", "table", "flowchart", "formula", "map", "illustration", "photo"]);
// Types whose value is graphical/structural, so a box that is almost entirely text is really a
// paragraph the detector mistook for a figure. Tables and formulas are inherently text, so they are
// exempt from this text-coverage rejection.
const PROSE_IF_TEXT_HEAVY = new Set(["diagram", "chart", "graph", "flowchart", "map", "illustration", "photo"]);

/** Fraction of `box` (page-normalized) covered by the union of extracted text rectangles. */
function textCoverageOfBox(
  box: { x: number; y: number; width: number; height: number },
  textRegions: Array<{ x: number; y: number; width: number; height: number }>,
): number {
  const area = box.width * box.height;
  if (area <= 0) return 0;
  let covered = 0;
  for (const region of textRegions) {
    const xOverlap = Math.max(0, Math.min(box.x + box.width, region.x + region.width) - Math.max(box.x, region.x));
    const yOverlap = Math.max(0, Math.min(box.y + box.height, region.y + region.height) - Math.max(box.y, region.y));
    covered += xOverlap * yOverlap;
  }
  return Math.min(1, covered / area);
}

/**
 * Deterministic guard against the failure the user reported: cropping whole pages / body text
 * instead of real artifacts. Keeps only recognized artifact types, drops near-whole-page grabs, and
 * drops graphical-type boxes that are almost entirely running text (a paragraph, not a figure).
 */
function keepArtifactFigures(
  figures: PdfDetectedFigure[],
  textRegions: Array<{ x: number; y: number; width: number; height: number }>,
): PdfDetectedFigure[] {
  return figures.filter((figure) => {
    if (!ARTIFACT_TYPES.has(figure.type)) return false;
    if (figure.width * figure.height >= 0.9) return false; // whole-page grab
    if (PROSE_IF_TEXT_HEAVY.has(figure.type) && textCoverageOfBox(figure, textRegions) > 0.7) return false;
    return true;
  });
}

/**
 * Second-opinion vision pass on the ACTUAL crop. Page-level detection can be fooled by a nearby
 * caption (e.g. a two-column prose block sitting under a "TABLE III" heading gets boxed as a table).
 * Here the model sees only the cropped pixels — no surrounding caption to mislead it — and decides
 * whether the crop is a real standalone graphical artifact or just running text. Returns the kept
 * flag plus a possibly-corrected type.
 */
/**
 * A copy of an image for a vision call: no side longer than `max`, as JPEG. A 400-DPI crop is megabytes,
 * which only costs upload time — the model scales it down to about this size itself. On any failure the
 * original is sent, as before.
 */
async function visionCopy(
  image: Buffer,
  canvasModule: { loadImage: (source: Buffer) => Promise<unknown>; createCanvas: (w: number, h: number) => unknown },
  max = 1280,
): Promise<{ buffer: Buffer; mime: string }> {
  try {
    const source = await canvasModule.loadImage(image) as { width: number; height: number };
    const scale = Math.min(1, max / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * scale));
    const h = Math.max(1, Math.round(source.height * scale));
    const canvas = canvasModule.createCanvas(w, h) as { getContext: (kind: "2d") => { fillStyle: string; fillRect: (x: number, y: number, w: number, h: number) => void; drawImage: (img: unknown, x: number, y: number, w: number, h: number) => void }; encode: (format: "jpeg", quality: number) => Promise<Buffer> };
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    return { buffer: await canvas.encode("jpeg", 85), mime: "image/jpeg" };
  } catch {
    return { buffer: image, mime: "image/png" };
  }
}

/**
 * A PHOTOGRAPHED PAGE IS OFTEN HANDWRITING (phone capture, owner 2026-11-25: "the OCR is not that much accurate"). The
 * owner's real photos were handwritten RL notes, read as "Cache Coding" (coarse coding), "DRN" (DQN) and "Taylor
 * method" (tile coding) — guesses that ignored what the page is about. Measured on a crop of those notes (17 checks):
 * this note 14/17 at low effort (14–15 at medium, which once took 127 s for a page in the E2E run — not worth it)
 * against 13–14/17 without it; "high"
 * effort spent its whole budget reasoning and returned nothing; strips at twice the resolution and a 10x model gained
 * nothing, so neither is used.
 */
const PHOTO_DETECT_GRACE_MS = 10_000;

const PHOTO_NOTE = [
  "This is a photo of a student's page, which may be HANDWRITTEN notes. Read it like a careful reader who knows the subject:",
  "- Work out the subject from the whole page first, then read each unclear word as the term of that subject it most likely is",
  "  (in biology notes \"mitosis\" not \"mitesis\"; in physics notes \"momentum\" not \"moment um\"). Never swap in a word that",
  "  does not fit the letters you can see; if a word stays unreadable, write [illegible].",
  "- Handwritten mathematics: write it in LaTeX, with every symbol (∇, Δ, α, fractions, subscripts) as written — a formula is",
  "  text to transcribe, not a drawing.",
  "- Keep the page's own lines in their order; arrows (→, ←) as written; bracketed groupings as they are.",
  "",
  "",
].join("\n");

async function verifyCropIsArtifact(
  client: OpenAI,
  crop: { buffer: Buffer; mime: string },
  claimedType: PdfDetectedFigure["type"],
): Promise<{ keep: boolean; type: PdfDetectedFigure["type"] }> {
  try {
    const completion = await client.chat.completions.create({
      model: VISION_MODEL,
      max_tokens: 200,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${crop.mime};base64,${crop.buffer.toString("base64")}`, detail: "high" } },
          {
            type: "text",
            text: `This is a single image cropped from a PDF. Judge ONLY the pixels shown, ignoring any assumption from a title.

Decide if it is a genuine standalone graphical artifact worth showing a student on its own:
- a real DATA TABLE with a visible grid of rows AND columns (not just paragraphs in two columns),
- a chart, graph, or plot with axes/bars/lines/points,
- a diagram, flowchart, labeled illustration, map, or a displayed mathematical equation/formula,
- a meaningful photo/figure.

REJECT it (keep=false) if the crop is actually just paragraphs, sentences, a numbered or bulleted list, a heading/title, references, or running text — even if it is arranged in columns and even if a caption calls it a "table". A numbered list of text items is NOT a table.

Return JSON only: { "keep": true|false, "type": "table|chart|graph|diagram|flowchart|illustration|formula|map|photo|other", "reason": "<=8 words" }`,
          },
        ],
      }],
    });
    const parsed = JSON.parse(completion.choices[0]?.message?.content ?? "{}") as { keep?: unknown; type?: unknown };
    const keep = parsed.keep === true;
    const type = typeof parsed.type === "string" && ARTIFACT_TYPES.has(parsed.type)
      ? (parsed.type as PdfDetectedFigure["type"])
      : claimedType;
    return { keep, type };
  } catch (error) {
    // On a verification failure, keep the crop (fail open) so a transient error never drops a real
    // figure — the page-level detector + deterministic filter already screened it once.
    console.error(`[pdf] crop verification failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return { keep: true, type: claimedType };
  }
}

/**
 * The page's displayed formulas, read from its image (lib/pdfFormulas.ts): asked only of a page whose
 * formulas did not survive text extraction. An empty list on any failure — the page then gets a
 * marker in their place, never a formula guessed from the jumble.
 */
async function transcribeFormulas(client: OpenAI, image: Buffer, mime: string): Promise<string[]> {
  try {
    const completion = await client.chat.completions.create({
      model: VISION_MODEL,
      max_tokens: 2_000,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${mime};base64,${image.toString("base64")}`, detail: "high" } },
          { type: "text", text: FORMULA_TRANSCRIPTION_PROMPT },
        ],
      }],
    } as never);
    const raw = JSON.parse((completion as { choices: Array<{ message: { content: string | null } }> }).choices[0]?.message?.content ?? "{}") as { formulas?: unknown };
    return (Array.isArray(raw.formulas) ? raw.formulas : []).filter((f): f is string => typeof f === "string" && f.trim().length > 0).map((f) => f.trim().slice(0, 400)).slice(0, 12);
  } catch {
    return [];
  }
}

async function detectFigures(
  client: OpenAI,
  dataUrl: string,
  textRegions: Array<{ x: number; y: number; width: number; height: number }> = [],
): Promise<PdfDetectedFigure[]> {
  try {
    const completion = await client.chat.completions.create({
      model: VISION_MODEL,
      max_tokens: 2_400,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: dataUrl, detail: VISION_DETAIL } },
          {
            type: "text",
            text: `Inspect this rendered PDF page and locate ONLY genuine graphical artifacts: a scientific diagram, chart, graph, plot, table with a visible row/column grid, flowchart, labeled illustration, displayed equation/formula, map, or photo/figure. Precision matters far more than recall — it is better to return nothing than to box ordinary text.

DO NOT box any of these, even when they sit inside a border, colored panel, or column: running prose/paragraphs, sentences, bullet lists, section headers, titles, author/affiliation lines, page numbers, captions on their own, references, or the whole page. A region that is mostly words in sentence form is NOT a figure. A table only counts if it has a real gridded structure of rows and columns.

Return JSON only:
{
  "figures": [{
    "type": "photo|diagram|chart|graph|table|flowchart|illustration|formula|map|other",
    "x": 0.0,
    "y": 0.0,
    "width": 0.0,
    "height": 0.0,
    "caption": "short source caption",
    "description": "precise description of what is visibly present",
    "instructionalPriority": "high|medium|low",
    "useInLesson": true,
    "annotationNeeded": true,
    "focusRegions": [{ "label": "visible part", "x": 0.0, "y": 0.0, "width": 0.0, "height": 0.0 }]
  }]
}

Rules:
- Figure x/y/width/height are fractions of the FULL PAGE.
- Focus-region coordinates are fractions INSIDE THAT FIGURE.
- Include the complete visual itself with all internal labels, arrows, legends, axes, and annotations. Include a caption only when it directly names the figure. Never include surrounding paragraphs, exercises, question boxes, section headers, or unrelated page text.
- Treat a multi-panel or multi-column visual that belongs together as ONE complete figure.
- Return separate boxes only for genuinely independent visuals.
- Exclude ordinary paragraphs, decorative rules, page headers, footers, logos, chapter banners, stylized heading graphics, and isolated bullet text.
- useInLesson is true only when the visual materially improves understanding of the source concept. Decorative photos, repeated icons, banners, and layout graphics must be false.
- instructionalPriority is high for an essential diagram/chart/photo discussed by the source, medium for useful supporting evidence, and low for incidental/decorative visuals.
- annotationNeeded is true only when pointing to specific visible regions improves the explanation. A visual does not need labels merely because it exists.
- Return an empty figures array when the page is only text — that is the correct and common answer for a prose page.
- Give 1-8 focus regions for visible parts worth pointing to while teaching; do not invent parts.${textRegionsHint(textRegions)}`,
          },
        ],
      }],
    });
    return sanitizeDetectedFigures(JSON.parse(completion.choices[0]?.message?.content ?? "{}"));
  } catch (error) {
    console.error(`[pdf] visual detection failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return [];
  }
}

function positionedSpans(items: unknown[], pageWidth: number, pageHeight: number): PdfTextSpan[] {
  const spans: PdfTextSpan[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object" || !("str" in raw) || !("transform" in raw)) continue;
    const item = raw as {
      str?: unknown;
      transform?: unknown;
      width?: unknown;
      height?: unknown;
      fontName?: unknown;
    };
    // Zero-width characters are not text; the space the item ended or began with is kept as a flag
    // (lib/pdfLessonPipeline.ts lineFromSpans), as on the Python path.
    const rawText = typeof item.str === "string" ? item.str.replace(/[​﻿⁠]/g, "") : "";
    const text = rawText.trim();
    const transform = Array.isArray(item.transform) ? item.transform.map(Number) : [];
    if (!text || transform.length < 6 || transform.some((value) => !Number.isFinite(value))) continue;
    const rawHeight = Number(item.height);
    const transformedHeight = Math.hypot(transform[2], transform[3]);
    const fontSize = Math.max(1, Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : transformedHeight);
    const x = clamp(transform[4], 0, pageWidth);
    const top = clamp(pageHeight - transform[5] - fontSize, 0, pageHeight);
    const width = Math.max(1, Number(item.width) || text.length * fontSize * 0.5);
    spans.push({
      text,
      x,
      top,
      width,
      height: Math.max(fontSize, Number(item.height) || fontSize),
      fontSize,
      fontName: typeof item.fontName === "string" ? item.fontName : undefined,
      spaceBefore: /^\s/.test(rawText),
      spaceAfter: /\s$/.test(rawText),
    });
  }
  return spans;
}

/**
 * Cut the student's dragged box out of a page image.
 *
 * Cropped from the VISION-sized copy, not the 400 DPI raster. The crop is going to a model that
 * rescales its input to a 768px short edge anyway, so cutting it from the big render would mean
 * carrying several megabytes to produce an image the model immediately shrinks. Cropping the small
 * copy lands at the right size with no downscale step and no second encode.
 *
 * Returns null rather than throwing: a selection that cannot be cropped costs the emphasis image,
 * and the full page carrying that selection is still attached.
 */
async function cropRegionForVision(
  visionImage: Buffer,
  rect: { x: number; y: number; width: number; height: number },
  loadImage: (source: Buffer) => Promise<{ width: number; height: number }>,
  createCanvas: (w: number, h: number) => {
    getContext: (kind: "2d") => { drawImage: (...args: unknown[]) => void };
    toBuffer: (mime: "image/jpeg", quality?: number) => Buffer;
  },
): Promise<Buffer | null> {
  try {
    const source = await loadImage(visionImage);
    const box = pixelRect(rect, source.width, source.height);
    if (box.width < 2 || box.height < 2) return null;
    const surface = createCanvas(box.width, box.height);
    surface
      .getContext("2d")
      .drawImage(source, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    /*
     * @napi-rs/canvas takes JPEG quality on a 0-100 scale. This passed 0.82 — read as quality ~1 —
     * so the exact area the student dragged reached the vision model as a blocky 3 KB smear (a
     * 400×400 test crop: 2.8 KB at "0.82", 15.9 KB at 82), and small print in it could not be read.
     */
    return surface.toBuffer("image/jpeg", 82);
  } catch (error) {
    console.error(`[parse-pdf] region crop failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return null;
  }
}

async function mapLimit<T, R>(
  values: T[],
  limit: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor++;
      results[index] = await mapper(values[index], index);
    }
  }));
  return results;
}

/**
 * Does this page draw anything a figure detector could possibly find?
 *
 * WHY THIS EXISTS. Figure detection costs one vision call PER PAGE, and it was running on every
 * page unconditionally — including pages that are nothing but a column of text, where the only
 * possible answer is "no figures here". On a real 7-page paper, 3 pages (43%) contain not one image
 * operator, so nearly half the vision spend and nearly half the wall-clock bought a guaranteed
 * empty result.
 *
 * pdf.js already knows: the operator list says exactly what the page paints. Asking it is one
 * already-parsed structure, against a gpt-4o round trip.
 *
 * FAILS OPEN, ALWAYS. Anything unexpected — a throw, an operator set this misses — returns null,
 * which callers treat as "might have figures" and detect normally. The cost of a false negative is
 * a lost figure on the board, so the only acceptable error here is doing unnecessary work.
 */
async function pageMightHaveFigures(
  page: { getOperatorList: () => Promise<{ fnArray: number[] }> },
  ops: typeof import("pdfjs-dist/legacy/build/pdf.mjs").OPS,
): Promise<boolean | null> {
  try {
    const operatorList = await page.getOperatorList();
    // Rasters, and the vector-drawing operators a chart or diagram is built from. Text-only pages
    // paint neither: their glyphs arrive as showText ops, which are deliberately absent here.
    const graphical = new Set<number>([
      // Rasters, in every form pdf.js reports them.
      ops.paintImageXObject,
      ops.paintImageXObjectRepeat,
      ops.paintInlineImageXObject,
      ops.paintInlineImageXObjectGroup,
      ops.paintImageMaskXObject,
      ops.paintImageMaskXObjectGroup,
      ops.paintImageMaskXObjectRepeat,
      ops.paintSolidColorImageMask,
      ops.paintXObject,
      // Vector artwork — a chart, a diagram, an arrow. Glyphs do NOT arrive as these.
      ops.fill,
      ops.eoFill,
      ops.stroke,
      ops.closeStroke,
      ops.fillStroke,
      ops.eoFillStroke,
      ops.closeFillStroke,
      ops.closeEOFillStroke,
      ops.shadingFill,
    ]);
    for (const fn of operatorList.fnArray) {
      if (graphical.has(fn)) return true;
    }
    return false;
  } catch {
    return null;
  }
}

async function renderPage(
  pdf: Awaited<ReturnType<typeof import("pdfjs-dist/legacy/build/pdf.mjs").getDocument>["promise"]>,
  pageNumber: number,
): Promise<RenderedPage> {
  const page = await pdf.getPage(pageNumber);
  const textViewport = page.getViewport({ scale: 1 });
  let text = "";
  let blocks: SuprnotesContentBlock[] = [];

  try {
    const textContent = await page.getTextContent();
    const spans = positionedSpans(textContent.items as unknown[], textViewport.width, textViewport.height);
    blocks = structurePdfPage(spans, pageNumber, textViewport.width, textViewport.height);
    text = spans.map((span) => span.text).join(" ").replace(/\s+/g, " ").trim();
  } catch {
    blocks = [];
    text = "";
  }

  let png: Buffer | null = null;
  let width = 0;
  let height = 0;
  try {
    // Capped by size as well as scale: an oversized page (a 3628 pt slide canvas) at scale 2 is a
    // 7,000 px image the vision model refuses. Same ceiling as the Python renderer.
    const viewport = page.getViewport({ scale: Math.min(RENDER_SCALE, 4400 / Math.max(textViewport.width, textViewport.height, 1)) });
    width = Math.ceil(viewport.width);
    height = Math.ceil(viewport.height);
    type CanvasFactory = {
      create: (w: number, h: number) => { canvas: unknown; context: unknown };
      destroy: (entry: { canvas: unknown; context: unknown }) => void;
    };
    const canvasFactory = (pdf as unknown as { canvasFactory: CanvasFactory }).canvasFactory;
    const entry = canvasFactory.create(width, height);
    try {
      await page.render({
        canvas: entry.canvas as unknown as HTMLCanvasElement,
        canvasContext: entry.context as CanvasRenderingContext2D,
        viewport,
      }).promise;
      const buffer = (entry.canvas as { toBuffer: (mime: "image/png") => Buffer }).toBuffer("image/png");
      if (buffer.length >= MIN_PNG_BYTES) png = buffer;
    } finally {
      canvasFactory.destroy(entry);
    }
  } catch {
    png = null;
  }

  /*
   * No vision-sized copy on this path.
   *
   * This is the fallback that runs when the Python renderer is unavailable, and it exists to keep
   * uploads working at all rather than to match the primary path feature for feature. Downscaling
   * here would mean a second canvas render per page for an image the lecture can do without —
   * grounding simply falls back to the extracted text, which is the pre-existing behaviour.
   */
  const hasGraphics = await pageMightHaveFigures(
    page as unknown as { getOperatorList: () => Promise<{ fnArray: number[] }> },
    (await import("pdfjs-dist/legacy/build/pdf.mjs")).OPS,
  );
  return { pageNumber, text, blocks, png, width, height, visionImage: null, visionMime: "image/jpeg", hasGraphics };
}

function expandedPixelBox(
  figure: PdfDetectedFigure,
  pageWidth: number,
  pageHeight: number,
): { x: number; y: number; width: number; height: number } {
  const marginX = Math.max(pageWidth * 0.025, figure.width * pageWidth * 0.04);
  const marginY = Math.max(pageHeight * 0.018, figure.height * pageHeight * 0.04);
  const left = clamp(figure.x * pageWidth - marginX, 0, pageWidth - 1);
  const top = clamp(figure.y * pageHeight - marginY, 0, pageHeight - 1);
  const right = clamp((figure.x + figure.width) * pageWidth + marginX, left + 1, pageWidth);
  const bottom = clamp((figure.y + figure.height) * pageHeight + marginY, top + 1, pageHeight);
  return {
    x: Math.floor(left),
    y: Math.floor(top),
    width: Math.ceil(right - left),
    height: Math.ceil(bottom - top),
  };
}

function sourceBlockIdsNearFigure(
  blocks: SuprnotesContentBlock[],
  figure: PdfDetectedFigure,
): string[] {
  const figureCenterX = figure.x + figure.width / 2;
  const figureCenterY = figure.y + figure.height / 2;
  const ranked = blocks
    .filter((block) => block.bbox)
    .map((block) => {
      const bbox = block.bbox!;
      const centerX = bbox.x + bbox.width / 2;
      const centerY = bbox.y + bbox.height / 2;
      const verticalDistance = Math.abs(centerY - figureCenterY);
      const horizontalDistance = Math.abs(centerX - figureCenterX);
      const immediatelyAbove = centerY <= figure.y && figure.y - centerY < 0.16;
      const score = verticalDistance * 1.7 + horizontalDistance * 0.35 - (immediatelyAbove ? 0.16 : 0);
      return { id: block.id, score };
    })
    .sort((a, b) => a.score - b.score);
  return ranked.slice(0, Math.min(4, ranked.length)).map((item) => item.id);
}

async function cropFigure(
  pageBuffer: Buffer,
  figure: PdfDetectedFigure,
  pageWidth: number,
  pageHeight: number,
  loadImage: (source: Buffer) => Promise<{ width: number; height: number }>,
  createCanvas: (width: number, height: number) => {
    getContext: (kind: "2d") => {
      drawImage: (...args: unknown[]) => void;
      getImageData: (x: number, y: number, width: number, height: number) => { data: Uint8ClampedArray };
    };
    toBuffer: (mime: "image/png") => Buffer;
  },
): Promise<CropResult | null> {
  try {
    const image = await loadImage(pageBuffer);
    let box = expandedPixelBox(figure, pageWidth || image.width, pageHeight || image.height);
    let initial = createCanvas(box.width, box.height);
    let context = initial.getContext("2d");

    // Vision boxes can land through a long label or arrow. Expand only the touched edges until
    // there is a clean page-colored boundary, then trim. This prevents half words and cut legends.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      initial = createCanvas(box.width, box.height);
      context = initial.getContext("2d");
      context.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
      const edgePixels = context.getImageData(0, 0, box.width, box.height).data;
      const band = Math.max(2, Math.round(Math.min(box.width, box.height) * 0.006));
      const edgeInkRatio = (edge: "left" | "right" | "top" | "bottom") => {
        let ink = 0;
        let sampled = 0;
        const xStart = edge === "right" ? box.width - band : 0;
        const xEnd = edge === "left" ? band : box.width;
        const yStart = edge === "bottom" ? box.height - band : 0;
        const yEnd = edge === "top" ? band : box.height;
        for (let y = yStart; y < yEnd; y += 1) {
          for (let x = xStart; x < xEnd; x += 1) {
            if ((edge === "left" || edge === "right") && y % 2 !== 0) continue;
            if ((edge === "top" || edge === "bottom") && x % 2 !== 0) continue;
            const offset = (y * box.width + x) * 4;
            sampled += 1;
            if (edgePixels[offset + 3] > 10 && (edgePixels[offset] < 242 || edgePixels[offset + 1] < 242 || edgePixels[offset + 2] < 242)) {
              ink += 1;
            }
          }
        }
        return sampled ? ink / sampled : 0;
      };
      const growLeft = edgeInkRatio("left") > 0.025 && box.x > 0;
      const growRight = edgeInkRatio("right") > 0.025 && box.x + box.width < pageWidth;
      const growTop = edgeInkRatio("top") > 0.025 && box.y > 0;
      const growBottom = edgeInkRatio("bottom") > 0.025 && box.y + box.height < pageHeight;
      if (!growLeft && !growRight && !growTop && !growBottom) break;
      const stepX = Math.max(20, Math.round(pageWidth * 0.035));
      const stepY = Math.max(20, Math.round(pageHeight * 0.025));
      const left = Math.max(0, box.x - (growLeft ? stepX : 0));
      const top = Math.max(0, box.y - (growTop ? stepY : 0));
      const right = Math.min(pageWidth, box.x + box.width + (growRight ? stepX : 0));
      const bottom = Math.min(pageHeight, box.y + box.height + (growBottom ? stepY : 0));
      box = { x: left, y: top, width: right - left, height: bottom - top };
    }

    // Trim only near-white outer rows/columns, then restore padding. This removes page whitespace
    // without risking internal labels, legends, arrowheads, or faint chart axes.
    const pixels = context.getImageData(0, 0, box.width, box.height).data;
    let minX = box.width;
    let minY = box.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < box.height; y += 1) {
      for (let x = 0; x < box.width; x += 1) {
        const offset = (y * box.width + x) * 4;
        if (pixels[offset + 3] > 10 && (pixels[offset] < 247 || pixels[offset + 1] < 247 || pixels[offset + 2] < 247)) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    }

    if (maxX < minX || maxY < minY) return null;
    const padding = Math.max(14, Math.round(Math.min(box.width, box.height) * 0.018));
    minX = Math.max(0, minX - padding);
    minY = Math.max(0, minY - padding);
    maxX = Math.min(box.width - 1, maxX + padding);
    maxY = Math.min(box.height - 1, maxY + padding);
    const finalWidth = maxX - minX + 1;
    const finalHeight = maxY - minY + 1;
    const finalCanvas = createCanvas(finalWidth, finalHeight);
    finalCanvas.getContext("2d").drawImage(
      initial,
      minX,
      minY,
      finalWidth,
      finalHeight,
      0,
      0,
      finalWidth,
      finalHeight,
    );
    const buffer = finalCanvas.toBuffer("image/png");
    if (buffer.length < MIN_PNG_BYTES) return null;
    return {
      buffer,
      width: finalWidth,
      height: finalHeight,
      cropBox: {
        x: (box.x + minX) / pageWidth,
        y: (box.y + minY) / pageHeight,
        width: finalWidth / pageWidth,
        height: finalHeight / pageHeight,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Report what actually went wrong, instead of blaming the file.
 *
 * WHY THIS EXISTS. Everything past the early validation in `parsePdfRequest` ran with no top-level
 * catch: a Python timeout, an OOM while holding twenty 400-DPI pages in the Node heap, a vision
 * call that exceeded the 300 s budget — each became an unhandled rejection, which Next turns into
 * a bare 500 with no JSON body. The client reads no `error` field and falls back to "Couldn't read
 * the PDF. Make sure it's a valid .pdf file."
 *
 * That message is wrong in the way that costs the most time: it is confidently about the file, so
 * the student re-exports a perfectly good PDF and tries again while the real cause — a timeout, or
 * memory — repeats. These are the "unexplained errors on long PDFs".
 *
 * The status codes matter as much as the text. A timeout is 504 and a memory failure is 507, so
 * they are distinguishable in logs and monitoring rather than all being 500.
 */
/** POST /api/parse-pdf: the parse with its error mapping (app/api/parse-pdf/route.ts). */
export async function handleParsePdf(req: NextRequest) {
  const startedAt = Date.now();
  try {
    const response = await parsePdfRequest(req);
    console.log(`[parse-pdf] completed in ${Date.now() - startedAt}ms status=${response.status}`);
    return response;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const ms = Date.now() - startedAt;
    console.error(`[parse-pdf] failed after ${ms}ms:`, error);

    if (/timed? ?out|ETIMEDOUT|ESRCH|SIGTERM|SIGKILL/i.test(detail)) {
      return NextResponse.json({
        error: "This PDF took too long to process. Try selecting fewer pages, or splitting it into a smaller file.",
        detail,
      }, { status: 504 });
    }
    if (/heap out of memory|ENOMEM|Array buffer allocation failed|maxBuffer/i.test(detail)) {
      return NextResponse.json({
        error: "This PDF was too large to process at full quality. Try selecting fewer pages.",
        detail,
      }, { status: 507 });
    }
    if (/ENOENT|spawn|python/i.test(detail)) {
      return NextResponse.json({
        error: "The document processor is unavailable on this server. The lecture can still be built from the text.",
        detail,
      }, { status: 503 });
    }
    return NextResponse.json({
      // The real message, not a guess about the file. `detail` is kept separate so the UI can show
      // a sentence while a bug report still carries the specifics.
      error: `Could not finish reading this PDF: ${detail}`,
      detail,
    }, { status: 500 });
  }
}

async function parsePdfRequest(req: NextRequest) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data with a 'file' field." }, { status: 400 });
  }
  return parsePdfForm(formData);
}

/**
 * The whole parse, from the form's fields (`file`, optional `pages`): what /api/parse-pdf answers. Also called
 * directly by the phone capture (lib/capture/read.ts), one photographed page at a time.
 */
export async function parsePdfForm(formData: FormData, options: {
  /** Render resolution for this file (a phone photo is rendered near its own size, not upscaled to 400 DPI). */
  renderDpi?: number;
  /** A photographed page (phone capture): transcribed as possibly handwritten (PHOTO_NOTE). */
  photo?: boolean;
  /** A teacher's upload (lib/documentLimits.ts TEACHER_DOCUMENT_LIMITS): more pages and text than a student's. */
  limits?: { MAX_PAGES: number; MAX_PDF_TEXT_CHARS: number };
  /**
   * TEACHER UPLOADS ONLY (owner 2026-12-10: a 58-page BFS deck made a one-board lesson). A page with (almost) no text
   * layer — a slide that is a drawing — is read by eye and its drawing DESCRIBED (DIAGRAM_PAGE_PROMPT), so it has
   * something to be taught from. Off for the student app: its PDFs are read exactly as before.
   */
  describeDiagramPages?: boolean;
} = {}): Promise<NextResponse> {
  const maxPages = options.limits?.MAX_PAGES ?? MAX_PAGES;
  const maxText = options.limits?.MAX_PDF_TEXT_CHARS ?? DOCUMENT_LIMITS.MAX_PDF_TEXT_CHARS;
  // Each stage's time, logged once the lesson plan is built.
  const stageTimes: string[] = [];
  let stageStart = Date.now();
  const stageMark = (name: string) => { stageTimes.push(`${name}=${((Date.now() - stageStart) / 1000).toFixed(1)}s`); stageStart = Date.now(); };

  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "No PDF uploaded." }, { status: 400 });
  }
  const fileObj = file as File;
  if (!fileObj.name.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json({ error: "Only .pdf files are supported." }, { status: 400 });
  }
  if (fileObj.size > MAX_BYTES) {
    return NextResponse.json({ error: "File too large. Maximum size is 20 MB." }, { status: 413 });
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const canvasModule = await import("@napi-rs/canvas");
  const openaiKey = process.env.OPENAI_API_KEY;
  const visionEnabled = process.env.PDF_VISION_ENABLED !== "0";
  // Every vision call this upload makes is priced from its own usage; see lib/costMeter.ts.
  const meter = createCostMeter();
  const client = openaiKey && visionEnabled ? meter.wrap(createOpenAI({ apiKey: openaiKey })) : null;

  let uploadedBytes: Uint8Array;
  let pythonBytes: Uint8Array;
  let pdf: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  try {
    const buffer = await fileObj.arrayBuffer();

    /**
     * Two INDEPENDENT copies, not two views of one buffer.
     *
     * `pdfjs.getDocument({ data })` takes ownership of the array it is given and detaches the
     * underlying ArrayBuffer once parsing begins. `new Uint8Array(uploadedBytes)` copies the
     * elements but, when both are built from the same ArrayBuffer, the detach still empties what
     * the Python pipeline later reads — so rendering silently receives zero bytes.
     *
     * Slicing the ArrayBuffer gives each consumer its own memory. A PDF here is at most 20 MB, so
     * the duplicate is cheap next to a parse that already costs tens of seconds.
     */
    uploadedBytes = new Uint8Array(buffer.slice(0));
    pythonBytes = new Uint8Array(buffer.slice(0));

    /**
     * `useWorkerFetch: false` + `isEvalSupported: false` keep pdfjs on the main thread.
     *
     * pdfjs spawns a worker by default and resolves it relative to its own module — a path that
     * exists in node_modules but NOT in Next's standalone bundle, which traces only the modules it
     * can see imported. In production that surfaced as:
     *
     *   Setting up fake worker failed: Cannot find module
     *   '/app/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'
     *
     * …on every upload, while working locally where the full node_modules is present.
     *
     * A worker buys nothing here regardless: this is a server route that already runs off the
     * request thread, and parsing is bounded by the vision calls that follow, not by pdfjs.
     */
    pdf = await pdfjs.getDocument({
      data: uploadedBytes,
      verbosity: 0,
      useWorkerFetch: false,
    }).promise;
  } catch (error) {
    // Report WHY. A bare catch here turned every distinct failure — an encrypted file, a truncated
    // upload, a detached buffer — into the same "make sure the file is valid", which is unhelpful
    // to the student and actively misleading during debugging, because the file usually IS valid.
    const detail = error instanceof Error ? error.message : "";
    console.error(`[parse-pdf] could not open document: ${detail || "unknown error"}`);
    const encrypted = /password|encrypt/i.test(detail);
    return NextResponse.json(
      {
        error: encrypted
          ? "This PDF is password-protected. Remove the password and upload it again."
          : `Could not read this PDF${detail ? `: ${detail}` : ". Make sure the file is valid."}`,
      },
      { status: 422 },
    );
  }

  if (pdf.numPages < 1) {
    return NextResponse.json({ error: "No pages found in the PDF." }, { status: 422 });
  }

  // Every page's text, whatever pages were chosen: measured against the 30,000-character limit
  // (also checked when the page picker opened — lib/documentLimits.ts), and kept for the chat below.
  const allPageTexts = await pdfPageTexts(pythonBytes).catch(() => [] as string[]);
  const textCharacters = textLength(allPageTexts);
  if (exceedsTextLimit(textCharacters, maxText)) {
    return NextResponse.json({ error: tooMuchTextMessage(textCharacters, maxText) }, { status: 413 });
  }

  let metadataTitle = "";
  try {
    const metadata = await pdf.getMetadata();
    metadataTitle = clean((metadata.info as { Title?: string } | undefined)?.Title, 120);
  } catch {
    metadataTitle = "";
  }

  // The third argument asks for the small per-page copy that the lecture model reads. One document
  // open produces both sizes, so this costs a JPEG encode per page and no extra parse.
  /**
   * Optional page scoping.
   *
   * `pages` is a comma-separated list of 1-based page numbers. When present, everything downstream
   * — text extraction, figure cropping, vision calls — sees only those pages, so a student asking
   * about the method section of a 40-page paper does not pay for the other 37 pages or get a
   * lesson diluted by them.
   *
   * Absent or empty means the whole document, which is the existing behaviour and stays the
   * default: every current caller is unaffected. Out-of-range and duplicate values are dropped
   * rather than rejected, because a stale selection should degrade to "use everything" rather
   * than fail an upload the student already waited for.
   */
  const requestedPages = String(formData.get("pages") ?? "")
    .split(",")
    .map((value) => Number.parseInt(value.trim(), 10))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= pdf.numPages);
  const scopedPages = [...new Set(requestedPages)].sort((a, b) => a - b);

  /*
   * THE LIMIT BINDS ON WHAT IS TAUGHT. A lesson carries up to MAX_PAGES pages; a longer file is
   * welcome as long as the student picks which of its pages to learn (the picker opens files up to
   * MAX_PREVIEW_PAGES). A 21-page lecture deck used to be refused before a page could be chosen.
   */
  if (scopedPages.length > maxPages || (scopedPages.length === 0 && exceedsPageLimit(pdf.numPages, maxPages))) {
    return NextResponse.json({ error: selectFewerPagesMessage(pdf.numPages, scopedPages.length, maxPages) }, { status: 413 });
  }

  // A long document is rasterised only where the student chose; a short one exactly as before.
  const pythonPages = await renderPdfWithPython(pythonBytes, options.renderDpi, VISION_DPI, exceedsPageLimit(pdf.numPages, maxPages) ? scopedPages : undefined);


  /**
   * Regions the student drew on the page thumbnails, in normalised (0-1) coordinates.
   *
   * Normalised because the selector draws on a thumbnail and the server crops a full-resolution
   * render; passing pixels would crop the wrong part of the page the first time either size changed.
   */
  let regions: PageRegion[] = [];
  try {
    const raw = formData.get("regions");
    if (typeof raw === "string" && raw.trim()) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        regions = parsed
          .filter((r): r is PageRegion => !!r && typeof r === "object" && typeof (r as PageRegion).page === "number")
          .map((r) => ({ page: r.page, rect: r.rect }));
      }
    }
  } catch {
    // A malformed regions field means "no region", not a failed upload: the student still gets the
    // whole-page transcription, which is the same thing they would have got by not drawing one.
  }

  const pageNumbers = scopedPages.length > 0
    ? scopedPages
    : Array.from({ length: pdf.numPages }, (_, index) => index + 1);

  // The selection check above guarantees this; kept as a cheap assertion of that invariant.
  if (pageNumbers.length > maxPages) {
    return NextResponse.json({ error: selectFewerPagesMessage(pdf.numPages, scopedPages.length, maxPages) }, { status: 413 });
  }
  /**
   * THE WHOLE DOCUMENT'S TEXT, KEPT BEFORE THE SCOPE FILTER THROWS IT AWAY.
   *
   * Python rasterises every page and hands back every page's text already extracted — PyMuPDF, no
   * model calls, already paid for. The filter below then discards everything outside the student's
   * selection, which is correct for the EXPENSIVE work (cropping and vision are what page selection
   * exists to bound) and wrong for text that cost nothing.
   *
   * The consequence of discarding it was that a student who selected page 4 could not ask the chat
   * or the voice tutor anything about page 7 — neither had ever seen it, and both answered from
   * general knowledge instead, just as fluently. This keeps the text so questions can range over
   * the whole document while the LECTURE stays scoped to what they chose.
   */
  const pythonText = (pythonPages ?? [])
    .map((page) => {
      const text = (page.text ?? "").replace(/\s+/g, " ").trim();
      return text ? `[page ${page.pageNumber}] ${text}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
  /*
   * A file longer than MAX_PAGES has only its chosen pages rendered by Python, and a failed render
   * leaves no text at all — then the whole file's text comes from pdf.js (read above), so the chat
   * still sees every page.
   */
  const everyPage = (pythonPages?.length ?? 0) >= pdf.numPages;
  const pdfjsText = allPageTexts
    .map((text, i) => {
      const flat = text.replace(/\s+/g, " ").trim();
      return flat ? `[page ${i + 1}] ${flat}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
  const fullDocumentText = (everyPage && pythonText ? pythonText : pdfjsText || pythonText).slice(0, FULL_TEXT_CHARS);

  /*
   * Which of the requested pages paint anything a figure detector could find.
   *
   * Computed from the pdf.js document that is already open, in parallel, before either render path
   * builds its pages — the Python renderer cannot report this, and both paths need it to skip the
   * per-page vision call on pages that are purely text. Never fatal: a page that cannot be read
   * lands as null and is detected normally.
   */
  const graphicsByPage = new Map<number, boolean | null>(
    await mapLimit(pageNumbers, PAGE_CONCURRENCY, async (pageNumber): Promise<[number, boolean | null]> => {
      try {
        const page = await pdf.getPage(pageNumber);
        return [pageNumber, await pageMightHaveFigures(page as never, pdfjs.OPS)];
      } catch {
        return [pageNumber, null];
      }
    }),
  );

  // The Python renderer always rasterises the whole document (one process is cheaper than one per
  // page), so the scope has to be applied to its OUTPUT. Filtering here rather than only in
  // `pageNumbers` matters: without it a scoped request would still run cropping and vision over
  // every page, which is exactly the cost the selection exists to avoid.
  // Page furniture (lib/pdfLessonPipeline.ts runningFurniture): the "Fact Sheet" / "Visit Dana.org" bands of every page.
  const furniture = pythonPages?.length === pdf.numPages ? runningFurniture(pythonPages) : undefined;
  if (furniture?.size) console.log(`[parse-pdf] running headers/footers left out: ${[...furniture].slice(0, 6).map((k) => JSON.stringify(k)).join(", ")}`);
  const renderedPages: RenderedPage[] = pythonPages?.length === pdf.numPages
    ? pythonPages
        .filter((page) => pageNumbers.includes(page.pageNumber))
        .map((page) => ({
          pageNumber: page.pageNumber,
          text: page.text,
          // Running headers and footers are found across EVERY page of the file, then left out of each.
          blocks: structurePdfPage(page.spans, page.pageNumber, page.pageWidth, page.pageHeight, furniture),
          png: page.png,
          width: page.width,
          height: page.height,
          visionImage: page.visionImage,
          visionMime: page.visionMime,
          /*
           * Asked of pdf.js even on the Python path, because the document is already open here and
           * the Python renderer does not report this. Undetermined (null) means "detect anyway".
           */
          hasGraphics: graphicsByPage.get(page.pageNumber) ?? null,
        }))
    : await mapLimit(pageNumbers, PAGE_CONCURRENCY, (pageNumber) => renderPage(pdf, pageNumber));
  /*
   * DETECTION FIRST, CROPPING SECOND.
   *
   * These were one pass, which meant the Python cropper was invoked inside the per-page loop — a
   * fresh interpreter per page, each paying ~1.4s to import cv2, fitz, numpy and pytesseract. On a
   * nine-page upload that was about twelve seconds of pure start-up.
   *
   * Splitting them lets every page's figures be cropped by ONE process. Detection still runs
   * concurrently per page, because those are independent network calls where concurrency is the
   * whole win.
   */
  const formulaPages: Array<{ page: number; formulas: string[] }> = [];
  stageMark("render");
  /*
   * TRANSCRIBING A PAGE (the vision call that reads it whole, or a drawn region of it). Defined here so a photo can
   * start it at once: a photo has no text layer, so it is read whole whatever the figures turn out to be, and waiting
   * for figure detection, cropping and the crop checks first added 15–45 s to every photo (2026-11-25).
   * `lineLayout(page)`: whether Tesseract's line boxes are wanted beside it (a page read by eye).
   */
  const pageLines = new Map<number, Promise<OcrPageLayout | null>>();
  // Filled once the text layer is known (below): pages read with DIAGRAM_PAGE_PROMPT.
  const diagramPageSet = new Set<number>();
  const transcribeTargets = async (plan: PageRegion[], lineLayout: (pageNumber: number) => boolean): Promise<TranscriptPart[]> =>
    client && plan.length > 0
      ? (await mapLimit(plan, PAGE_CONCURRENCY, async (target): Promise<TranscriptPart | null> => {
        const page = renderedPages.find((p) => p.pageNumber === target.page);
        if (!page) return null;

        // A page rendered without a PNG cannot be read; skip it rather than crop nothing.
        if (!page.png) return null;
        if (lineLayout(target.page) && !target.rect && !pageLines.has(target.page)) pageLines.set(target.page, ocrPageLayout(page.png));
        let png: Buffer = page.png;
        if (target.rect) {
          const box = pixelRect(target.rect, page.width, page.height);
          const source = await canvasModule.loadImage(page.png);
          const surface = canvasModule.createCanvas(box.width, box.height);
          surface.getContext("2d").drawImage(source, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
          png = surface.toBuffer("image/png");
        }
        // The model reads a copy no longer than 2048 px (JPEG): it scales a larger page down to that itself, and the
        // 400-DPI PNG was megabytes to upload per page — most of a scanned page's transcription time (2026-11-25).
        // A photo: 1280 px. The model reads a page at about 768 x 1024 whatever it is sent, and the upload from a
        // slow connection WAS the read time — a crop of the owner's notes took 73 s as a 1.4 MB PNG, 14 s as a
        // 1000 px JPEG, and read better (16/17 checks against 14/17).
        const forModel = await visionCopy(png, canvasModule, options.photo ? 1280 : 2048);

        try {
          /*
           * A REFUSAL IS NOT A TRANSCRIPT. The vision model sometimes answers a crop of code with
           * "I'm sorry, I can't transcribe text from this image." — measured on a boxed remove()
           * function — and that sentence became the selected area's "text": the lecture was then
           * planned without knowing what was boxed. One retry with a firmer instruction; a second
           * refusal is dropped, so the area is read from its image downstream instead of from a lie.
           */
          for (let attempt = 0; attempt < 2; attempt++) {
            const prompt = !target.rect && diagramPageSet.has(target.page) ? DIAGRAM_PAGE_PROMPT : `${options.photo ? PHOTO_NOTE : ""}${TRANSCRIBE_PROMPT}`;
            const completion = await client.chat.completions.create({
              model: VISION_MODEL,
              // A dense photographed page runs past 2000 tokens, and a cut-off transcript lost its last lines unseen.
              max_tokens: options.photo ? 3000 : 2000,
              messages: [{
                role: "user",
                content: [
                  { type: "text", text: attempt === 0 ? prompt : `${prompt}\n\nThis is a page of the student's own study material (text, code or figures). Transcribe it — code exactly as written. Never reply that you cannot.` },
                  { type: "image_url", image_url: { url: `data:${forModel.mime};base64,${forModel.buffer.toString("base64")}`, detail: "high" } },
                ],
              }],
            });
            const text = completion.choices[0]?.message?.content ?? "";
            if (completion.choices[0]?.finish_reason === "length") console.warn(`[parse-pdf] page ${target.page}: transcript cut off at the token limit`);
            if (!isTranscriptionRefusal(text)) return { page: target.page, rect: target.rect, text };
          }
          return null;
        } catch {
          // One unreadable page must not lose the others, or a transient failure on page 3 throws
          // away a transcription of the page the student actually asked about.
          return null;
        }
      })).filter((part): part is TranscriptPart => part !== null)
      : [];
  const earlyTranscription = options.photo
    ? transcribeTargets(planTranscription(renderedPages.map((page) => page.pageNumber), []), () => true)
    : null;
  const detectedPages = await mapLimit(renderedPages, PAGE_CONCURRENCY, async (page) => {
    const pageBlocks = [...page.blocks];
    let figures: PdfDetectedFigure[] = [];
    // Normalized rectangles of the page's extracted TEXT — handed to the vision detector (so it
    // excludes paragraphs) AND to the Python cropper (so a crop never grows across body text).
    // Only the page's PROSE: a figure's labels and its caption are part of the figure (lib/pdfFigureBox.ts) — handed
    // over as text, they stopped every crop short of the labels laid over a drawing (hearing fact sheet, 2026-11-25).
    const textRegions = blockingTextRegions(pageBlocks)
      .filter((bbox) => [bbox.x, bbox.y, bbox.width, bbox.height].every((v) => typeof v === "number"));

    /*
     * A page that paints no image and no vector artwork cannot contain a figure, so the vision call
     * on it can only ever return nothing. pdf.js already told us (see `pageMightHaveFigures`), and
     * skipping those pages is the single largest saving in this route: one gpt-4o round trip each,
     * 43% of the pages of a real paper measured here, for a guaranteed empty result.
     *
     * `hasGraphics === false` is the ONLY value that skips. null (undetermined) detects as before.
     */
    const scope = figureScope({
      hasGraphics: page.hasGraphics,
      hasImage: Boolean(page.png),
      visionAvailable: Boolean(client),
      hasText: Boolean(page.text),
    });
    if (page.png && client && scope === "detect") {
      // The page's small vision copy (110 DPI JPEG, ≤1600 px), not the 400-DPI PNG: the boxes are fractions of
      // the page, the model scales a large image down anyway, and the PNG was up to ~2 MB a page to upload —
      // most of a 77-second parse from this PC (2026-11-25). The crops are still cut from the 400-DPI page.
      const dataUrl = page.visionImage
        ? `data:${page.visionMime};base64,${page.visionImage.toString("base64")}`
        : `data:image/png;base64,${page.png.toString("base64")}`;
      /*
       * A PHOTO WAITS FOR ITS FIGURES AT MOST 10 s PAST ITS TEXT. The text is read beside this (earlyTranscription);
       * on the owner's handwritten notes detection took 42–97 s to find nothing after the text was done in 6–11 s
       * (2026-11-25). A fixed 30 s limit was wrong the other way: on a slow upload the text itself took 53–93 s and
       * the limit dropped the figures for no time saved. Past the grace the page is taught without crops.
       */
      let detectionDone = false;
      const detection = detectFigures(client, dataUrl, textRegions).finally(() => { detectionDone = true; });
      const detected = options.photo && earlyTranscription
        ? await Promise.race([
            detection,
            earlyTranscription.then(() => new Promise<PdfDetectedFigure[]>((resolve) => setTimeout(() => {
              // Only when it really ran out: the timer also fires after detection has won the race.
              if (!detectionDone) console.warn(`[parse-pdf] page ${page.pageNumber}: figures still not found ${PHOTO_DETECT_GRACE_MS / 1000} s after the text — read without crops`);
              resolve([]);
            }, PHOTO_DETECT_GRACE_MS))),
          ])
        : await detection;
      figures = keepArtifactFigures(detected, textRegions)
        // Each figure grown to the labels on it or beside it and its own caption: the crop is the figure as printed.
        .map((figure) => {
          const grown = withFigureLabels(figure, pageBlocks);
          return grown.x === figure.x && grown.y === figure.y && grown.width === figure.width && grown.height === figure.height ? figure : { ...figure, ...grown };
        });
    } else if (page.png && scope === "whole-page") {
      // Image-only/scanned pages remain teachable even if Vision is unavailable. The whole page is
      // preserved because there is no separately extractable text to duplicate on the board.
      figures = [{
        type: "other",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        caption: `Page ${page.pageNumber}`,
        description: "Complete image-only PDF page.",
        focusRegions: [],
        instructionalPriority: "high",
        useInLesson: true,
        annotationNeeded: false,
      }];
    }

    if (!pageBlocks.length && figures.length) {
      pageBlocks.push({
        id: `p${page.pageNumber}-visual`,
        type: "image-reference",
        heading: `Page ${page.pageNumber}`,
        text: figures.map((figure) => figure.caption || figure.description).filter(Boolean).join(". "),
        sourceOrder: 0,
        pageNumber: page.pageNumber,
        role: "visual",
      });
    }
    // A formula that came out of the PDF as jumble is read from the page image instead (lib/pdfFormulas.ts).
    if (client && pageHasGarbledFormulas(pageBlocks)) {
      const image = page.visionImage ?? page.png;
      const formulas = image ? await transcribeFormulas(client, image, page.visionImage ? page.visionMime : "image/png") : [];
      const rebuilt = rebuildFormulaBlocks(pageBlocks, formulas, page.pageNumber);
      pageBlocks.splice(0, pageBlocks.length, ...rebuilt);
      if (formulas.length) formulaPages.push({ page: page.pageNumber, formulas });
      console.log(`[parse-pdf] page ${page.pageNumber}: ${formulas.length} formula(s) read from the page image in place of jumbled text`);
    }
    return { page, pageBlocks, figures, textRegions };
  });

  /*
   * Every page's crops, from a single Python process.
   *
   * Null when the pipeline is disabled or the batch failed; each page then falls back to the
   * canvas cropper below exactly as it did before, so losing this costs crop quality, never crops.
   */
  const croppablePages = detectedPages.filter((entry) => entry.page.png !== null);
  stageMark("detect");
  const batchedCrops = await cropFigurePagesWithPython(
    croppablePages.map((entry) => ({
      pagePng: entry.page.png as Buffer,
      figures: entry.figures,
      textBoxes: entry.textRegions,
    })),
  );
  const cropsByPage = new Map<number, PythonCrop[]>();
  croppablePages.forEach((entry, index) => {
    cropsByPage.set(entry.page.pageNumber, batchedCrops?.[index] ?? []);
  });

  stageMark("crop");
  const pageResults = await mapLimit(detectedPages, PAGE_CONCURRENCY, async ({ page, pageBlocks, figures }) => {
    const pageAssets: SuprnotesAsset[] = [];
    const verifiedByIndex = new Map((cropsByPage.get(page.pageNumber) ?? []).map((crop) => [crop.index, crop]));
    if (page.png) {
      /*
       * The crop checks are separate vision calls: all of a page's run at once (2026-11-25 — one after another, a
       * photo with two figures waited twice). Results are kept in figure order.
       */
      const pagePng = page.png;
      const checked = await Promise.all(figures.map(async (figure, index) => {
        const verified = verifiedByIndex.get(index);
        const crop = verified
          ? {
              buffer: verified.buffer,
              width: verified.width,
              height: verified.height,
              cropBox: verified.bbox,
            }
          : await cropFigure(
              pagePng,
              figure,
              page.width,
              page.height,
              canvasModule.loadImage as unknown as (source: Buffer) => Promise<{ width: number; height: number }>,
              canvasModule.createCanvas as unknown as Parameters<typeof cropFigure>[5],
            );
        if (!crop) return null;
        // Second-opinion pass on the crop itself: rejects prose that page-level detection mislabeled
        // as a table/figure because of a nearby caption. Skipped when Vision is unavailable.
        // It is asked of a copy no wider than 1280 px (a photo's: 800 px — the upload is the wait): the stored crop
        // keeps its full 400 DPI.
        const verdict = client
          ? await verifyCropIsArtifact(client, await visionCopy(crop.buffer, canvasModule, options.photo ? 800 : 1280), figure.type)
          : { keep: true, type: figure.type };
        if (!verdict.keep) return null;
        /*
         * A PHOTO'S CROP IS STORED AS JPEG. It is a piece of a photograph, so PNG kept nothing but bytes: one crop of
         * the owner's notes was 2.4 MB, 20 s to save from this PC and the reason its lecture input timed out.
         */
        const stored = options.photo
          ? await (async () => {
              try {
                const image = await canvasModule.loadImage(crop.buffer);
                const surface = canvasModule.createCanvas(image.width, image.height);
                surface.getContext("2d").drawImage(image, 0, 0);
                return { buffer: await surface.encode("jpeg", 85), mime: "image/jpeg" };
              } catch {
                return { buffer: crop.buffer, mime: "image/png" };
              }
            })()
          : { buffer: crop.buffer, mime: "image/png" };
        return { figure, index, crop, verified, verdict, stored };
      }));
      for (const entry of checked) {
        if (!entry) continue;
        const { figure, index, crop, verified, verdict, stored } = entry;
        const resolvedType = verdict.type;
        const id = `p${page.pageNumber}-figure-${index + 1}`;
        const focusRegions = focusRegionsInsidePixelCrop(figure, crop.cropBox, page.width, page.height);
        const labels = focusRegions.map((region) => region.label).filter(Boolean);
        const sourceBlockIds = sourceBlockIdsNearFigure(pageBlocks, figure);
        pageAssets.push({
          id,
          type: "image",
          mimeType: stored.mime,
          url: `data:${stored.mime};base64,${stored.buffer.toString("base64")}`,
          width: crop.width,
          height: crop.height,
          caption: figure.caption || `${resolvedType} from page ${page.pageNumber}`,
          description: figure.description,
          sourceBlockIds,
          pageNumber: page.pageNumber,
          visualType: resolvedType,
          bbox: crop.cropBox,
          visionVerified: Boolean(client),
          teachingUse: {
            kind: "pdf-figure",
            focusRegions,
            suggestedCallouts: labels,
            sourcePage: page.pageNumber,
            instructionalPriority: figure.instructionalPriority,
            useInLesson: figure.useInLesson,
            annotationNeeded: figure.annotationNeeded,
            ocrVerified: verified?.ocrVerified === true,
          },
        });
        for (const block of pageBlocks) {
          if (!sourceBlockIds.includes(block.id)) continue;
          block.assetIds = [...new Set([...(block.assetIds ?? []), id])];
        }
      }
    }

    return { ...page, blocks: pageBlocks, assets: pageAssets };
  });

  /**
   * READ THE PIXELS.
   *
   * Text extraction returns the text objects a PDF declares, and on a real paper that is often only
   * the captions: measured on this repo's AblationStudy_V3.pdf, page 4 declares 985 characters, all
   * of them "Fig. N: ..." lines, while the three images they refer to carry the actual content — the
   * correlation matrix, the axis labels, the distributions. A student asking about that figure was
   * being answered from its caption.
   *
   * So the region the student pointed at is transcribed from the RENDERED PAGE, which is the only
   * representation that contains everything they can see. A drawn region is cropped exactly; with no
   * region, the selected pages are read whole; with no selection at all, nothing is read, because
   * that request is already served by the whole-document lecture.
   */
  const extractedBlocks = pageResults.flatMap((page) => page.blocks);
  /*
   * IS THERE ANY REAL TEXT? A scanned book page has no text layer, but the figure detector still adds
   * a "visual" block per page ("Figure 19.2. Figure 19.3" — the captions it read off the pixels). The
   * scan test counted those, so a scan with figures looked like a document with text: nothing was
   * transcribed, and the lesson had two captions to teach from. Only text-layer blocks count, and a
   * page with almost none of it (a stray page number) is read like a scan.
   */
  const textLayerChars = extractedBlocks
    .filter((block) => block.role !== "visual" && block.type !== "visual")
    .reduce((sum, block) => sum + (block.text ?? "").replace(/\s+/g, "").length, 0);
  const scanned = textLayerChars < 60 * Math.max(1, renderedPages.length);
  /*
   * A TEXT LAYER CAN BE PRESENT AND STILL UNREADABLE. A slide deck's diagrams come through as text —
   * a scatter plot's dots as ". .. ... ..", an axis letter "f", a lone "•" — and its title and
   * bullets as fragments in the wrong order ("Frequency Reuse the available" glued across two lines).
   * The structurer built for book pages cannot recover that; the vision transcription reads the same
   * page cleanly. A page where at least 30% of the blocks are such junk is read by eye instead, and
   * only that page: a clean text layer is always kept, so this costs a vision call only where needed.
   */
  const junkText = (text: string) => {
    const compact = text.replace(/\s+/g, "");
    const letters = (compact.match(/[A-Za-z]/g) ?? []).length;
    return compact.length < 4 || letters < compact.length * 0.4;
  };
  const garbledPages = scanned ? [] : [...new Set(extractedBlocks.map((block) => block.pageNumber))]
    .filter((pageNumber): pageNumber is number => typeof pageNumber === "number")
    .filter((pageNumber) => {
      /*
       * A SLIDE is read by eye too. A landscape page is a slide, and a slide's text layer is built
       * for display, not reading: the Cellular Systems deck gave its bullets in reverse order and
       * glued its title to a wrapped line ("Frequency Reuse the available"), with no junk at all to
       * give it away. The transcription reads a slide in order, title first.
       */
      const rendered = renderedPages.find((page) => page.pageNumber === pageNumber);
      if (rendered && rendered.width > rendered.height * 1.15) return true;
      const own = extractedBlocks.filter((block) => block.pageNumber === pageNumber && block.role !== "visual" && block.type !== "visual");
      const junk = own.filter((block) => junkText(block.text ?? "")).length;
      return own.length >= 4 && junk >= Math.max(2, Math.ceil(own.length * 0.3));
    });
  /** Pages whose blocks come from the vision transcription rather than the text layer. */
  const readByEye = new Set<number>(scanned ? renderedPages.map((page) => page.pageNumber) : garbledPages);
  // A teacher's diagram slides: pages whose text layer says next to nothing (no line placement: a drawing has none).
  const pageTextChars = (pageNumber: number) => extractedBlocks.filter((block) => block.pageNumber === pageNumber).reduce((n, block) => n + (block.text ?? "").replace(/\s+/g, "").length, 0);
  // (A teacher's deck can be almost all drawings: then it counts as "scanned" and every page is read anyway; the
  // drawings are still DESCRIBED, and up to the teacher's page limit rather than OCR_RULES.MAX_PAGES.)
  const diagramPages = new Set<number>(options.describeDiagramPages
    ? renderedPages.map((page) => page.pageNumber).filter((pageNumber) => pageTextChars(pageNumber) < 40)
    : []);
  const ocrMax = options.describeDiagramPages ? Math.max(maxPages, 8) : undefined;

  /*
   * A document with NO extractable text must be read, not refused.
   *
   * A scanned or image-only PDF produces no text objects, so this used to return "No readable text
   * or teachable visuals were found in this PDF" — turning away the one kind of document that can
   * only be read by looking at it. When extraction comes back empty, every page the student chose
   * is transcribed regardless of the usual cost rule, because there is no cheaper way to read it
   * and the alternative is the upload failing.
   */
  /*
   * Whether the lecture will be able to LOOK at these pages.
   *
   * Decides whether a whole-page transcription is worth its call. When the pictures are going to
   * the model anyway, transcribing the same pages here is a second, lossier reading of what it is
   * already looking at — and the slowest part of the parse.
   *
   * Computed from what was actually rendered rather than from intent, so a document whose render
   * failed still gets transcribed: the fallback must key off the pictures existing, not off our
   * having meant to make them.
   */
  const pagesReachModelAsImages = renderedPages.some((page) => page.visionImage !== null);
  const requested = planTranscription(scopedPages, regions, pagesReachModelAsImages);
  const garbledPlan = planTranscription([...new Set([...garbledPages, ...(scanned ? [] : diagramPages)])], [], false, ocrMax).filter((target) => !requested.some((r) => r.page === target.page && !r.rect));
  const transcriptionPlan = requested.length > 0
    ? [...requested, ...garbledPlan]
    : scanned
      // No text at all: read every page regardless of cost. `blocksFromTranscript` is the only
      // source of contentBlocks for a scan, and without them the upload is refused outright.
      ? planTranscription(renderedPages.map((page) => page.pageNumber), [], false, ocrMax)
      : garbledPlan;
  // Line positions for each whole scanned page, read beside its transcription (lib/ocrLayout.ts),
  // so the source panel can box the passage being taught. Never awaited on a page with a text layer.
  stageMark("verify+formulas");
  // A photo's transcription was started beside the figure work (see `earlyTranscription`); anything else is read now.
  const transcriptParts: TranscriptPart[] = earlyTranscription
    ? await earlyTranscription
    : await (async () => { for (const p of diagramPages) diagramPageSet.add(p); return transcribeTargets(transcriptionPlan, (pageNumber) => readByEye.has(pageNumber)); })();

  stageMark("transcribe");
  const ocrTranscript = assembleTranscript(transcriptParts);

  /**
   * Park the page images for the generation call.
   *
   * These are the pictures the lecture is written from. They do not travel back through the browser
   * because they are three to five megabytes that the server produced itself and will consume
   * itself thirty seconds later; a `documentId` crosses the wire instead. See lib/pageImageStore.ts
   * for what that costs (an in-process map, so a restart loses them) and why every read of it is
   * allowed to come back empty.
   *
   * Only the pages actually in scope are stored — the same scope everything else downstream sees,
   * so the model is never shown a page the student took out of the lesson.
   */
  const storedPages: StoredPageImage[] = renderedPages
    .filter((page): page is RenderedPage & { visionImage: Buffer } => page.visionImage !== null)
    .map((page) => ({
      pageNumber: page.pageNumber,
      dataUrl: `data:${page.visionMime};base64,${page.visionImage.toString("base64")}`,
    }));

  const storedRegions: StoredRegionImage[] = (
    await Promise.all(
      regions.map(async (region): Promise<StoredRegionImage | null> => {
        if (!isUsableRegion(region.rect)) return null;
        const page = renderedPages.find((candidate) => candidate.pageNumber === region.page);
        if (!page?.visionImage) return null;
        const cropped = await cropRegionForVision(
          page.visionImage,
          region.rect,
          canvasModule.loadImage as unknown as (source: Buffer) => Promise<{ width: number; height: number }>,
          canvasModule.createCanvas as unknown as Parameters<typeof cropRegionForVision>[3],
        );
        if (!cropped) return null;
        return {
          pageNumber: region.page,
          dataUrl: `data:image/jpeg;base64,${cropped.toString("base64")}`,
          rect: region.rect,
        };
      }),
    )
  ).filter((region): region is StoredRegionImage => region !== null);

  const documentId = putDocumentImages(storedPages, storedRegions, "page");

  /*
   * Dev-only trace of whether the page was actually READ.
   *
   * An OCR miss is otherwise invisible: the transcript comes back empty, grounding silently does
   * not fire, and the lecture goes generic — which is exactly how this went unnoticed through
   * several rounds of "fixed". One line here turns guessing into looking.
   */
  if (process.env.NODE_ENV !== "production") {
    console.log("[parse-pdf] ocr:", JSON.stringify({
      pagesRequested: scopedPages,
      regions: regions.length,
      transcribed: transcriptionPlan.map((t) => ({ page: t.page, region: !!t.rect })),
      parts: transcriptParts.length,
      transcriptChars: ocrTranscript.length,
      visionClient: !!client,
      extractedBlocks: extractedBlocks.length,
      // Whether the lecture will actually be able to LOOK at this document, which is otherwise
      // invisible until the lecture comes back vague.
      pageImages: storedPages.length,
      regionImages: storedRegions.length,
      documentId: documentId ? "stored" : "none",
    }));
  }

  const contentBlocks = [
    // On a scan the figure detector's caption-only "visual" blocks repeat what the transcript now
    // carries properly (its own caption blocks) and became slides called "Figure 19.3".
    ...(scanned
      ? extractedBlocks.filter((block) => block.role !== "visual" && block.type !== "visual")
      // A garbled page's text-layer blocks are replaced by its transcription, below.
      // Only when the transcription actually came back: a failed vision call keeps the text layer.
      : extractedBlocks.filter((block) => !(typeof block.pageNumber === "number" && (readByEye.has(block.pageNumber) || diagramPages.has(block.pageNumber)) && transcriptParts.some((part) => part.page === block.pageNumber && !part.rect)))),
    // Blocks read off the pixels, used when extraction found nothing at all. On a document that
    // does have text, the transcript is still carried separately as the focus passage — it does not
    // need to be duplicated into the block list as well.
    ...(scanned
      ? await placeTranscribedBlocks(blocksFromTranscript(transcriptParts), pageLines)
      // A DRAGGED AREA always becomes a block of its own, headed "Page N (selected area)". Without
      // one, a lecture "from this area" had nothing to be scoped to but the whole page's blocks —
      // so it taught the whole page (lib/beatSourceScope.ts `blocksForSelection`).
      // A garbled page read by eye is placed like a scanned one.
      : await placeTranscribedBlocks(blocksFromTranscript(transcriptParts.filter((part) => Boolean(part.rect) || readByEye.has(part.page) || diagramPages.has(part.page))), pageLines)),
  ];
  const assets = pageResults.flatMap((page) => page.assets);
  if (!contentBlocks.length) {
    return NextResponse.json(
      {
        error: client
          ? "Nothing could be read from this PDF — no text, no figures, and the pages could not be transcribed."
          : "No readable text was found in this PDF, and image reading is unavailable (no OPENAI_API_KEY).",
      },
      { status: 422 },
    );
  }
  applyGlobalSourceOrder(contentBlocks);

  const lessonPlan = buildPdfLessonPlan(contentBlocks, assets);
  stageMark("assemble");
  // Where a slow upload's time went, stage by stage (2026-11-25: a 7-page paper took 77 s).
  console.log(`[parse-pdf] stages: ${stageTimes.join(" ")} (${assets.length} figure(s), ${renderedPages.length} page(s))`);
  /*
   * Named from the first real section, not the first line of page 1: a printed book's first line is
   * its publisher header, and a lesson on photosynthesis was titled "Cambridge University Press" —
   * the name its opening slide then carried. The plan has already dropped that page furniture.
   */
  const firstLine = titleFromText(pageResults[0]?.text ?? "");
  const title =
    // A designer's file name is not a title ("6-8 How does the brain work Redesign V7", "… V5 copy"): the page's
    // own heading is used instead (re-test, 2026-11-25).
    (metadataTitle && !isBoilerplateText(metadataTitle) && !/\b(?:v\d+(?:\.\d+)*|redesign|copy|draft|final|untitled|template|layout|export(?:ed)?|rev\s*\d+)\b|^\d|[_]|\.(?:indd|docx?|pptx?|ai)\b/i.test(metadataTitle) ? metadataTitle : "") ||
    lessonPlan.beats[0]?.title ||
    (isBoilerplateText(firstLine) ? "" : firstLine) ||
    fileObj.name.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").trim();
  const sourceDocument: SuprnotesLessonInput = {
    schemaVersion: "suprnotes.lesson_input.v1",
    source: {
      adapter: "pdf-upload",
      generatedAt: new Date().toISOString(),
      fileName: fileObj.name,
      pageCount: pdf.numPages,
      extractionVersion: "pdf-multistage-animated-v4",
      renderPipeline: pythonPages?.length === pdf.numPages
        ? `pymupdf-${Number(process.env.PDF_RENDER_DPI ?? 400)}dpi-opencv-tesseract`
        : "pdfjs-canvas-fallback",
    },
    lesson: {
      title,
      subject: title,
      language: "en",
      estimatedTeachingMinutes: Math.max(5, lessonPlan.beats.length * 2),
    },
    generationDirectives: {
      imagePolicy: "use_provided_images_only",
      disableAiImageGeneration: true,
      preferredLectureStyle: "semantic_prompt_quality",
      preserveExistingLecturePrompting: true,
      visualUsage: {
        explainEveryExtractedVisual: true,
        progressiveAnnotation: true,
        maintainAspectRatio: true,
      },
    },
    contentGovernance: {
      groundingPolicy: "strict_provided_content_only",
      hallucinationPolicy: "omit_unsupported",
      allowedSourceTypes: ["uploaded_pdf"],
      requireClaimSourceTags: true,
    },
    webPreview: { status: "not_requested" },
    assets,
    contentBlocks,
    lessonPlan,
    suggestedLecturePlan: lessonPlan,
  };

  return NextResponse.json({
    sourceDocument,
    /** Measured spend on reading this document, and calls that returned no usage to price. */
    costUsd: meter.totalUsd,
    unpricedCalls: meter.unpricedCalls,
    /**
     * What was read off the rendered pages, and the pages it came from.
     *
     * Empty when nothing was transcribed — no selection and no region — which the caller treats as
     * "use the document as before" rather than as a failure.
     */
    ocrTranscript,
    ocrPages: transcriptParts.map((p) => p.page),
    /**
     * Handle for the page images this parse rendered, to be passed straight to generation.
     *
     * Null when nothing could be rendered (no Python pipeline, or every page failed), which the
     * caller forwards as-is: generation treats a missing id exactly like an expired one and writes
     * the lecture from text alone.
     */
    documentId,
    /**
     * Every page's text, including pages the student did not select.
     *
     * The lecture is still built only from the selection; this exists so a question asked during
     * the lecture can be about any part of the document they uploaded.
     */
    // The full text keeps the extractor's jumble on formula pages: each such page's formulas as printed are added.
    fullDocumentText: formulaPages.length
      ? `${fullDocumentText}\n\n${formulaPages.sort((a, b) => a.page - b.page).map((f) => `[page ${f.page} formulas, as printed] ${f.formulas.join(" ; ")}`).join("\n")}`.slice(0, FULL_TEXT_CHARS + 4_000)
      : fullDocumentText,
    pageImageCount: storedPages.length,
    regionImageCount: storedRegions.length,
    title,
    pageCount: pdf.numPages,
    // Which pages this parse actually covered. Equals every page unless the caller scoped the
    // request; surfaced so the UI can say "built from pages 3, 7, 8" rather than implying the
    // whole document was read.
    pagesUsed: pageNumbers,
    blockCount: contentBlocks.length,
    assetCount: assets.length,
    figureCount: assets.length,
    warnings: client ? [] : ["PDF visual detection was unavailable; image-only pages were preserved in full."],
  });
}
