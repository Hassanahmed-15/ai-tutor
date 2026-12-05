/**
 * A parsed upload as the chat planner talks about it (docs/chat-planner.md): what /api/parse-pdf, /api/parse-pptx or
 * a phone capture's finish answers, turned into an `Attachment` (title, sections, a ≤ 4000-character excerpt) and
 * the full parse the page later builds from. Pure: unit-tested.
 */
import { EXCERPT_MAX } from "./worksheet";
import type { Attachment, AttachmentParse } from "./types";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const flat = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const tidy = (v: unknown) => (typeof v === "string" ? v.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "");

/** The document's headings in reading order, each once (at most 24). */
export function sectionsOf(sourceDocument: unknown): string[] {
  const blocks = isRec(sourceDocument) && Array.isArray(sourceDocument.contentBlocks) ? (sourceDocument.contentBlocks as unknown[]).filter(isRec) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of blocks.slice().sort((a, c) => (Number(a.sourceOrder) || 0) - (Number(c.sourceOrder) || 0))) {
    const h = flat(b.heading, 120);
    const k = h.toLowerCase();
    // "Page 1", "Page 2 of 3": a page with no heading of its own, not a part to teach (test run 2026-12-05: offered as
    // "what do you already know?" chips, and the plan read "knows Page 1").
    if (!h || /^\(?untitled/i.test(h) || /^(page|p\.?)\s*\d+(\s*(of|\/)\s*\d+)?$/i.test(h) || seen.has(k)) continue;
    seen.add(k);
    out.push(h);
    if (out.length >= 24) break;
  }
  return out;
}

/** What the document says, for the agent: its full text, else the transcript of its pages, else its blocks' text. */
export function excerptOf(parse: Partial<AttachmentParse> & { sourceDocument?: unknown }, max = EXCERPT_MAX): string {
  const full = tidy(parse.fullDocumentText) || tidy(parse.ocrTranscript);
  if (full) return full.slice(0, max);
  const blocks = isRec(parse.sourceDocument) && Array.isArray(parse.sourceDocument.contentBlocks) ? (parse.sourceDocument.contentBlocks as unknown[]).filter(isRec) : [];
  return blocks.map((b) => [flat(b.heading, 120), tidy(b.text)].filter(Boolean).join("\n")).filter(Boolean).join("\n\n").slice(0, max);
}

/** The parse's fields the page builds from (GET /api/planner/attach/[id]). */
export function fullParseOf(raw: unknown): AttachmentParse {
  const r: Rec = isRec(raw) ? raw : {};
  const lesson = isRec(r.sourceDocument) && isRec(r.sourceDocument.lesson) ? r.sourceDocument.lesson : {};
  const pageCount = Math.round(Number(r.pageCount));
  return {
    sourceDocument: r.sourceDocument ?? null,
    documentId: typeof r.documentId === "string" && r.documentId ? r.documentId : null,
    ocrTranscript: tidy(r.ocrTranscript),
    fullDocumentText: tidy(r.fullDocumentText),
    title: flat(r.title, 200) || flat(lesson.title, 200),
    pageCount: Number.isFinite(pageCount) && pageCount > 0 ? pageCount : 0,
  };
}

/** The attachment the chat shows and the agent reads, from a full parse. */
export function attachmentFromParse(parse: AttachmentParse, meta: { id: string; kind: Attachment["kind"]; name: string; purpose?: Attachment["purpose"] }): Attachment {
  const sections = sectionsOf(parse.sourceDocument);
  const excerpt = excerptOf(parse);
  return {
    id: meta.id,
    kind: meta.kind,
    name: flat(meta.name, 120) || "Your file",
    ...(parse.documentId ? { documentId: parse.documentId } : {}),
    ...(parse.pageCount ? { pageCount: parse.pageCount } : {}),
    ...(parse.title ? { title: parse.title } : {}),
    ...(sections.length ? { sections } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(meta.purpose ? { purpose: meta.purpose } : {}),
  };
}
