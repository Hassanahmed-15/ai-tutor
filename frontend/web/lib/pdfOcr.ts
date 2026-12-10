/**
 * Reading the page as PIXELS, because that is the only place all of its content lives.
 *
 * WHY THIS EXISTS. Text extraction is PyMuPDF's `page.get_text` — it returns the text objects a PDF
 * *declares*. Anything typeset as vector strokes, pasted as an image, or scanned is simply not
 * there. Measured on this repo's own `AblationStudy_V3.pdf`: page 4 declares 985 characters, and all
 * of them are captions — "Fig. 2: Per-feature distributions…", "Fig. 3: Lower-triangular Pearson
 * correlation matrix…" — while the three images those captions refer to (1846x819, 793x706,
 * 549x868) contain the actual content. Ask about figure 3 and text extraction can only hand you the
 * sentence describing it.
 *
 * That is also why retrieval alone did not fix this: it was searching a haystack the needle was
 * never in.
 *
 * WHY A VISION MODEL AND NOT `pytesseract`. Tesseract is already a dependency, and it stays where it
 * is (crop-edge checks in `scripts/pdf_pipeline.py`). It is built for prose: a fraction bar becomes a
 * dash, subscripts and summation limits are dropped or inlined. That is exactly the content being
 * asked about, so an OCR pass that mangles it is worse than none — it produces confident nonsense
 * the lecture would then teach.
 *
 * Everything in this file is pure. The vision call itself lives in the route; the geometry, the
 * limits and the prompt live here so they can be tested without an API key.
 */

/** A rectangle in normalised page coordinates: 0-1 on both axes, origin top-left. */
export type NormalisedRect = { x: number; y: number; width: number; height: number };

/** A rectangle in rendered-image pixels. */
export type PixelRect = { x: number; y: number; width: number; height: number };

/** What the student pointed at: a page, and optionally a part of it. */
export type PageRegion = { page: number; rect?: NormalisedRect };

/** One transcribed piece of the document. */
export type TranscriptPart = { page: number; rect?: NormalisedRect; text: string };

export const OCR_RULES = {
  /**
   * Ceiling on pages transcribed in one upload.
   *
   * One vision call per page, so an unbounded pass over a thirty-page paper is real money spent on
   * pages nobody asked about. The student has already narrowed the document by selecting pages;
   * this is the backstop for when they select a lot of them.
   */
  MAX_PAGES: 8,
  /**
   * A crop smaller than this is a stray click, not a selection, and would be transcribed as noise.
   * Expressed as a fraction of the page.
   */
  MIN_REGION: 0.02,
  MAX_TRANSCRIPT_CHARS: 12_000,
} as const;

/**
 * Turn a rectangle drawn on a thumbnail into a box in the full-resolution render.
 *
 * Normalised on purpose: the selector draws on a thumbnail that is a different size from the page
 * the server renders at OCR DPI, and every version of this that passed pixels ended up cropping the
 * wrong part of the page the first time a thumbnail size changed.
 *
 * Clamped to the page, because a drag that ends outside the image is a normal thing to do with a
 * mouse and must not produce a crop with negative width or one that runs off the canvas.
 */
export function pixelRect(rect: NormalisedRect, pageWidth: number, pageHeight: number): PixelRect {
  const x0 = clamp01(rect.x);
  const y0 = clamp01(rect.y);
  const x1 = clamp01(rect.x + rect.width);
  const y1 = clamp01(rect.y + rect.height);

  // A drag upward or leftward yields a negative width; normalise rather than reject, because the
  // student did make a real selection.
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);

  const px = Math.round(left * pageWidth);
  const py = Math.round(top * pageHeight);
  return {
    x: px,
    y: py,
    width: Math.max(1, Math.round((right - left) * pageWidth)),
    height: Math.max(1, Math.round((bottom - top) * pageHeight)),
  };
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Is this rectangle a real selection, or a stray click? */
export function isUsableRegion(rect: NormalisedRect | undefined): rect is NormalisedRect {
  if (!rect) return false;
  const w = Math.abs(rect.width);
  const h = Math.abs(rect.height);
  return w >= OCR_RULES.MIN_REGION && h >= OCR_RULES.MIN_REGION;
}

/**
 * Decide what to transcribe.
 *
 * The rules, in the student's own terms: a region drawn means transcribe that part; no region means
 * transcribe the pages they selected; and taking the whole document while drawing nothing means
 * transcribe nothing, because that is a request for the existing whole-document lecture and running
 * a vision call per page over it buys no precision at all.
 *
 * @param pagesGoToModelAsImages
 *   True when the lecture will receive these pages as PICTURES. Then transcribing them whole is
 *   reading the same pixels twice — once here, once again at generation — for two bills and, on a
 *   nine-page upload, about twenty extra seconds. Measured: a nine-page parse spent ~20-25s of its
 *   59s on eight transcription calls whose 12,023-character output was then truncated at
 *   MAX_TRANSCRIPT_CHARS anyway.
 *
 *   It narrows what is transcribed; it never disables it. A DRAWN REGION is still transcribed,
 *   because verbatim precision on the one thing the student pointed at is worth a call, and it is
 *   what pins the subject through `focusFromTranscript`. And the caller's separate fallback for a
 *   document with no extractable text still asks for every page — a scanned PDF has no content
 *   blocks without `blocksFromTranscript`, and would be refused outright.
 */
export function planTranscription(
  selectedPages: number[],
  regions: PageRegion[],
  pagesGoToModelAsImages = false,
  /** The most pages read (OCR_RULES.MAX_PAGES; a teacher's upload reads up to its page limit). */
  maxPages: number = OCR_RULES.MAX_PAGES,
): PageRegion[] {
  const usable = regions.filter((r) => isUsableRegion(r.rect));
  if (usable.length > 0) return usable.slice(0, maxPages);

  // Nothing was pointed at, and the model can see the pages itself. Transcribing them would buy a
  // second, worse reading of what it is already looking at.
  if (pagesGoToModelAsImages) return [];

  /*
   * No region: transcribe the pages the student selected.
   *
   * An empty selection means "use the whole document", and falls out of here as an empty plan —
   * deliberately, not incidentally. A vision call per page across a thirty-page paper buys no
   * precision over the whole-document lecture that request already gets. An explicit early return
   * for it was removed: mutation testing showed no test could tell it apart from this line, because
   * an empty set produces an empty plan anyway, and a guard nothing can protect is just a claim.
   */
  return [...new Set(selectedPages)]
    .sort((a, b) => a - b)
    .slice(0, maxPages)
    .map((page) => ({ page }));
}

/**
 * What the vision model is asked to do.
 *
 * TRANSCRIBE, not describe. A model asked about an image writes a summary, and a summary of a
 * formula is not a formula — the whole failure being fixed is content arriving as a paraphrase of
 * itself. LaTeX is requested for mathematics because it is the only plain-text form that survives
 * subscripts, superscripts and summation limits intact.
 */
/**
 * The model declining instead of transcribing — "I'm sorry, I can't transcribe text from this
 * image." Short, apologetic, and about the task rather than the content. A real transcript that
 * happens to contain "sorry" is long and does not open with it.
 */
export function isTranscriptionRefusal(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  /*
   * AN ECHO IS NOT A TRANSCRIPT EITHER. The model sometimes returns these instructions instead of
   * the image's text — measured on a box drawn over two paragraphs of a paper — and the lecture
   * "from this area" was then planned with no idea what the area said. Long, so it is checked before
   * the length gate below.
   */
  if (echoesTranscribePrompt(t)) return true;
  if (t.length > 240) return false;
  return /^(?:i['’]?m\s+sorry|sorry|i\s+(?:can(?:no|['’])t|cannot|am\s+unable|'m\s+unable)|unfortunately|i\s+apologi[sz]e)\b|\b(?:can(?:no|['’])t|cannot|unable\s+to)\s+(?:transcribe|read|assist|help|process)\b/i.test(t);
}

/** The reply repeats the transcription instructions: two or more of their distinctive phrases. */
function echoesTranscribePrompt(text: string): boolean {
  const phrases = [
    /transcribe everything visible in this image/i,
    /preserve every subscript, superscript/i,
    /do not redraw them in text/i,
    /on a separate line beginning ['‘’]?shape:/i,
    /do not summari[sz]e, do not explain/i,
    /write \[illegible\] there rather than guessing/i,
  ];
  return phrases.filter((phrase) => phrase.test(text)).length >= 2;
}

/**
 * A teacher's slide that is a drawing (lib/parsePdf.ts describeDiagramPages): its words exactly, then what the drawing
 * shows — the state it is in, what is highlighted — so a lesson can be taught from it. Only what is visible.
 */
export const DIAGRAM_PAGE_PROMPT = [
  "This page is a slide that is mostly a drawing (a diagram, graph, tree, chart, figure or picture).",
  "",
  "1. Transcribe every printed word on it exactly (titles, labels, numbers, captions). Mathematics in LaTeX.",
  "2. Then, on lines beginning 'SHOWS:', describe for a teacher exactly what the drawing shows on THIS page: its parts",
  "   and how they connect (for a graph: which nodes link to which, and the arrows' directions), and everything that is",
  "   marked, highlighted, coloured, crossed out, numbered or filled in (for example which nodes are shaded, which edges",
  "   are drawn in colour, what a table cell holds). If it is one step of a process, say what state the process is in.",
  "",
  "Only what is visible. Do not explain the topic, do not guess what the next step will be, and invent nothing.",
].join("\n");

export const TRANSCRIBE_PROMPT = [
  "Transcribe everything visible in this image, exactly as it appears.",
  "",
  "- Mathematics: write real equations and formulas in LaTeX. Preserve every subscript, superscript,",
  "  index, summation limit and operator. Do not simplify, rename variables, or 'clean up' notation.",
  "- Drawings (trees of nodes, graphs, circuits, apparatus, cells, maps): do NOT redraw them in text —",
  "  no LaTeX arrays, no ASCII art, no node-by-node layout. Write only the figure's printed caption.",
  "- Tables: transcribe as rows of cells, keeping the header row and every value exactly.",
  "- Charts and diagrams: transcribe the axis labels, tick values, series names, legend entries and",
  "  any text inside the figure. Then, on a separate line beginning 'SHAPE:', state briefly what the",
  "  data does — the trend, the relationship, or the flow between labelled parts.",
  "- Ordinary prose: transcribe verbatim.",
  "",
  "Do not summarise, do not explain, and do not add anything that is not in the image.",
  "If part of it is illegible, write [illegible] there rather than guessing.",
].join("\n");

/**
 * Assemble the parts into the passage the lecture will be about.
 *
 * Labelled by page or slide, so a lecture can say where something came from, and so a student
 * asking about "page 7" can see that page 7 is what was read.
 */
export function assembleTranscript(parts: TranscriptPart[], unit: "page" | "slide" = "page"): string {
  const usable = parts.filter((p) => p.text.trim().length > 0);
  if (usable.length === 0) return "";

  let out = usable
    .map((p) => {
      // "page 1" of a PowerPoint is wrong, and the label ends up quoted in the lecture.
      const where = p.rect ? `${unit} ${p.page}, selected region` : `${unit} ${p.page}`;
      return `--- ${where} ---\n${p.text.trim()}`;
    })
    .join("\n\n");

  if (out.length > OCR_RULES.MAX_TRANSCRIPT_CHARS) {
    out = `${out.slice(0, OCR_RULES.MAX_TRANSCRIPT_CHARS)}\n[transcript truncated]`;
  }
  return out;
}


/**
 * Turn a transcript into content blocks, so a document with no extractable text still has a source.
 *
 * The case this exists for: a scanned or image-only PDF yields no text objects at all, so
 * `contentBlocks` comes back empty and the upload was rejected with "No readable text or teachable
 * visuals were found in this PDF" — refusing the one kind of document that can ONLY be read by
 * looking at it. What the pixels say is a perfectly good lesson source; it just arrives by a
 * different route.
 */
export function blocksFromTranscript(parts: TranscriptPart[]): Array<{
  id: string;
  type: string;
  heading: string;
  text: string;
  pageNumber: number;
  sourceOrder: number;
  role?: string;
}> {
  const out: Array<{ id: string; type: string; heading: string; text: string; pageNumber: number; sourceOrder: number; role?: string }> = [];
  let order = 0;
  parts.forEach((part, index) => {
    const text = part.text.trim();
    if (!text) return;
    // A dragged area stays ONE block headed "(selected area)": selection scoping keys on it.
    if (part.rect) {
      out.push({ id: `ocr-p${part.page}-${index}`, type: "section", heading: `Page ${part.page} (selected area)`, text, pageNumber: part.page, sourceOrder: ++order });
      return;
    }
    for (const [i, block] of structureTranscribedPage(text).entries()) {
      out.push({
        id: `ocr-p${part.page}-${index}-${i}`,
        type: block.kind === "caption" ? "caption" : "paragraph",
        heading: block.heading ?? `Page ${part.page}`,
        text: block.text,
        pageNumber: part.page,
        sourceOrder: ++order,
        role: block.kind === "caption" ? "caption" : "paragraph",
      });
    }
  });
  return out;
}

/**
 * A SCANNED PAGE, READ INTO SECTIONS. The transcript of a scanned page used to become one block
 * titled "Page N" — fenced in ``` marks, with the running header, the ASCII drawing of every figure
 * and the vision model's own "SHAPE:" description of the figures all in it — so a scanned chapter on
 * deleting from a binary search tree was planned as two slides called "Figure 19.3" and "Page 2".
 * This splits it the way the text-layer reader splits a real PDF: numbered headings start sections,
 * figure captions are their own blocks, paragraphs stay paragraphs, and everything that is not the
 * book's own words (fences, headers, drawings, the model's description) is dropped.
 */
/** LaTeX that lays out a drawing rather than stating an equation. */
const LATEX_LAYOUT = /\\(?:begin\{array\}|underset|overset|hspace|vspace|begin\{matrix\}|diagup|diagdown|searrow|swarrow)/;

export function structureTranscribedPage(raw: string): Array<{ kind: "paragraph" | "caption"; text: string; heading?: string }> {
  // Everything after "SHAPE:" is the vision model describing the figures — not the book's text.
  const body = raw
    .split(/^\s*SHAPE:/im)[0]
    .replace(/^\s*```[a-z]*\s*$/gim, "")
    // A drawing laid out in LaTeX ("\begin{array}{cc} \underset{}{7} & …") is not the book's text:
    // the tree figures of a scanned data-structures page came back this way and became slide titles.
    .replace(/\$\$[\s\S]*?\$\$/g, (block) => (LATEX_LAYOUT.test(block) ? "\n" : block))
    .replace(/\\begin\{(array|matrix|tabular|aligned|gathered)\}[\s\S]*?\\end\{\1\}/g, "\n");
  const lines = body.split("\n");
  const blocks: Array<{ kind: "paragraph" | "caption"; text: string; heading?: string }> = [];
  let heading: string | undefined;
  let pending: string[] = [];
  let seenText = false;

  const flush = () => {
    const text = pending.join(" ").replace(/\u00ad\s*/g, "").replace(/(\w)-\s+(\w)/g, "$1$2").replace(/\s+/g, " ").trim();
    pending = [];
    if (text.length >= 3) blocks.push({ kind: "paragraph", text, heading });
  };

  for (const rawLine of lines) {
    // LaTeX spacing the transcriber leaves in prose — "\\" line breaks, "\ ", "\quad" — titled a
    // slide "\ \ Binary Search Trees". A backslash standing alone is never the book's text.
    const line = rawLine
      .replace(/\\\\+/g, " ")
      .replace(/\\(?:q?quad|[,;:! ])/g, " ")
      .replace(/(^|\s)\\(?=\s|$)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) {
      flush();
      continue;
    }
    // The transcriber's own stand-in for a picture ("![Image: Binary search trees …]") describes the
    // figure in its words; it became a block, and then a slide title, on a scanned BST page.
    if (/^!?\[(?:image|figure|diagram|picture|illustration|graphic)\b[^\]]*\](?:\([^)]*\))?$/i.test(line)) {
      flush();
      continue;
    }
    // …and its bracketed variant: "(Images with nodes and connections)" on a line of its own titled
    // the first slide of a reference lecture. A parenthesised line that describes a picture is the
    // model narrating the page, not the book — the book's own asides run inside sentences.
    if (/^\(\s*(?:an?\s+|the\s+)?(?:images?|figures?|diagrams?|pictures?|illustrations?|graphics?|drawings?|photos?|tree\s+diagrams?|charts?|sketch(?:es)?)\b[^()]*\)$/i.test(line)) {
      flush();
      continue;
    }
    // A line that is mostly LaTeX layout commands is drawing markup, however many letters they have.
    const commands = line.match(/\\[A-Za-z]+/g) ?? [];
    const prose = line.replace(/\\[A-Za-z]+/g, "").replace(/[{}&$^_]/g, "");
    if (commands.length >= 2 && (prose.match(/[A-Za-z]{3,}/g) ?? []).length < 3) {
      flush();
      continue;
    }
    const letters = (line.match(/[A-Za-z]/g) ?? []).length;
    // An ASCII drawing of a figure ("  / \", "1   5", "(a)"): mostly not letters.
    if (letters < line.replace(/\s/g, "").length * 0.4 || /^\(?[a-z]\)?$/i.test(line)) {
      flush();
      continue;
    }
    // A running header at the top of the page: a short line with a page number at one end.
    if (!seenText && /^(?:\d{1,4}\s+.{2,50}|.{2,50}\s+\d{1,4})$/.test(line) && line.split(" ").length <= 7) continue;
    seenText = true;
    // A caption is its own block.
    if (/^fig(?:ure)?\.?\s*\d+(?:\.\d+)*\b/i.test(line)) {
      flush();
      blocks.push({ kind: "caption", text: line, heading });
      continue;
    }
    // A numbered section heading ("19.1.2 C++ Implementation") starts a new section.
    const numbered = line.match(/^\d+(?:\.\d+)+\s+([A-Z].{1,70})$/);
    if (numbered && line.split(" ").length <= 10 && !/[.!?]$/.test(line)) {
      flush();
      heading = numbered[1].trim();
      continue;
    }
    pending.push(line);
  }
  flush();
  return blocks;
}
