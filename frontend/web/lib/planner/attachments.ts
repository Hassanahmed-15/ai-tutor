/**
 * A parsed upload as the chat planner talks about it (docs/chat-planner.md): what /api/parse-pdf, /api/parse-pptx or
 * a phone capture's finish answers, turned into an `Attachment` (title, sections, a ≤ 3000-character digest of every
 * section, a ≤ 4000-character excerpt) and the full parse the page later builds from. Pure: unit-tested.
 */
import { EXCERPT_MAX } from "./worksheet";
import type { Attachment, AttachmentParse } from "./types";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const flat = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const tidy = (v: unknown) => (typeof v === "string" ? v.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "");

/**
 * A heading that names a part of the document. "Page 1", "Page 2 of 3": a page with no heading of its own, not a part
 * to teach (test run 2026-12-05: offered as "what do you already know?" chips, and the plan read "knows Page 1").
 */
function isSectionHeading(h: string): boolean {
  return Boolean(h) && !/^\(?untitled/i.test(h) && !/^(page|p\.?)\s*\d+(\s*(of|\/)\s*\d+)?$/i.test(h);
}

/** The document's headings in reading order, each once (at most 24). */
export function sectionsOf(sourceDocument: unknown): string[] {
  const blocks = isRec(sourceDocument) && Array.isArray(sourceDocument.contentBlocks) ? (sourceDocument.contentBlocks as unknown[]).filter(isRec) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of blocks.slice().sort((a, c) => (Number(a.sourceOrder) || 0) - (Number(c.sourceOrder) || 0))) {
    const h = flat(b.heading, 120);
    const k = h.toLowerCase();
    if (!isSectionHeading(h) || seen.has(k)) continue;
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

/* ── the digest: the whole file, a line per section ─────────────────────────────────────────────────────── */

/**
 * THE WHOLE FILE FOR THE PLANNER (owner, 2026-12-06: "questions … from that context to get an idea of where the user is
 * standing"). The agent read ≤ 2,500 characters of the excerpt and the intake ≤ 6,000 of title + sections + excerpt,
 * so a long file's later sections were never seen and their checks were guessed. The digest is built by code, free:
 * each section's heading and its first sentence or two, in reading order, at most DIGEST_MAX characters, every
 * section kept (each line is trimmed, a later section is never dropped). A file with no headings (photos, scans) is
 * cut into its pages, or into even chunks of its text.
 */
export const DIGEST_MAX = 3000;
/** A file this short is wholly in the excerpt the agent reads: it needs no digest. */
export const DIGEST_MIN_TEXT = 2500;
const LINE_MAX = 180;
const MAX_CHUNKS = 8;

type DigestEntry = { label: string; text: string };

/** At most `max` characters, cut at a word, marked with "…" when cut. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 1) return "…".slice(0, max);
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, "")}…`;
}

/** The first sentence, and the second when the first is short, at most LINE_MAX characters. */
function leadOf(text: string, label = ""): string {
  let t = text.replace(/\s+/g, " ").trim();
  // A block that starts by repeating its own heading says nothing new with it.
  if (label && t.toLowerCase().startsWith(label.toLowerCase())) t = t.slice(label.length).replace(/^[\s:.,–—-]+/, "");
  if (!t) return "";
  const sentences = t.split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/);
  let out = sentences[0] ?? "";
  if (out.length < 90 && sentences[1]) out = `${out} ${sentences[1]}`;
  return clip(out, LINE_MAX);
}

function blockBody(b: Rec): string {
  const items = Array.isArray(b.items) ? (b.items as unknown[]).filter((x): x is string => typeof x === "string") : [];
  return [typeof b.text === "string" ? b.text : "", ...items].join(" ").replace(/\s+/g, " ").trim();
}

function sortedBlocks(sourceDocument: unknown): Rec[] {
  const blocks = isRec(sourceDocument) && Array.isArray(sourceDocument.contentBlocks) ? (sourceDocument.contentBlocks as unknown[]).filter(isRec) : [];
  return blocks.slice().sort((a, c) => (Number(a.sourceOrder) || 0) - (Number(c.sourceOrder) || 0));
}

/** One entry per heading, in reading order (a heading met again adds to its first entry); text before any heading is "Opening". */
function entriesFromHeadings(blocks: Rec[]): DigestEntry[] {
  const out: DigestEntry[] = [];
  const byKey = new Map<string, DigestEntry>();
  let current: DigestEntry | null = null;
  let opening = "";
  for (const b of blocks) {
    const h = flat(b.heading, 120);
    const body = blockBody(b);
    if (isSectionHeading(h)) {
      const key = h.toLowerCase();
      current = byKey.get(key) ?? null;
      if (!current) {
        current = { label: h, text: "" };
        byKey.set(key, current);
        out.push(current);
      }
    }
    if (!body) continue;
    if (current) {
      if (current.text.length < 600) current.text = `${current.text} ${body}`.trim();
    } else if (opening.length < 600) opening = `${opening} ${body}`.trim();
  }
  if (!out.length) return [];
  return opening ? [{ label: "Opening", text: opening }, ...out] : out;
}

/** "# Heading" lines in a typed notes file. */
function entriesFromMarkdown(text: string): DigestEntry[] {
  const out: DigestEntry[] = [];
  let current: DigestEntry | null = null;
  let opening = "";
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s{0,3}#{1,4}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      current = { label: m[1].slice(0, 120), text: "" };
      out.push(current);
    } else if (current) {
      if (current.text.length < 600) current.text = `${current.text} ${line}`.trim();
    } else if (opening.length < 600) opening = `${opening} ${line}`.trim();
  }
  if (out.length < 2) return [];
  return opening ? [{ label: "Opening", text: opening }, ...out] : out;
}

/** The pages of a file with no headings: by the blocks' page numbers, else by the text's page marks. */
function entriesFromPages(blocks: Rec[], text: string): DigestEntry[] {
  const pages = new Map<number, string>();
  for (const b of blocks) {
    const n = Math.round(Number(b.pageNumber));
    const body = blockBody(b);
    if (!Number.isFinite(n) || n < 1 || !body) continue;
    const had = pages.get(n) ?? "";
    if (had.length < 600) pages.set(n, `${had} ${body}`.trim());
  }
  if (pages.size >= 2) return [...pages.entries()].sort((a, b) => a[0] - b[0]).map(([n, t]) => ({ label: `Page ${n}`, text: t }));
  // "[page 3] …" (parse-pdf's text layer) or "--- page 3 ---" / "--- slide 3 ---" (a transcript).
  const marks = [...text.matchAll(/\[page (\d+)\]|^-{3} (page|slide) (\d+)[^\n]*-{3}\s*$/gim)];
  if (marks.length < 2) return [];
  return marks.map((m, i) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index ?? text.length : text.length;
    const unit = m[2] ? m[2].toLowerCase() : "page";
    return { label: `${unit === "slide" ? "Slide" : "Page"} ${m[1] ?? m[3]}`, text: text.slice(start, end).slice(0, 1200) };
  }).filter((e) => e.text.trim());
}

/** Even chunks of the text, at most MAX_CHUNKS, cut at paragraph or sentence ends. */
function entriesFromChunks(text: string): DigestEntry[] {
  const pieces = text.split(/\n\s*\n|(?<=[.!?])\s+(?=[A-Z0-9])/).map((p) => p.trim()).filter(Boolean);
  if (!pieces.length) return [];
  const size = Math.max(1, text.length / MAX_CHUNKS);
  const out: DigestEntry[] = [];
  let buf = "";
  for (const p of pieces) {
    buf = buf ? `${buf} ${p}` : p;
    if (buf.length >= size && out.length < MAX_CHUNKS - 1) {
      out.push({ label: `Part ${out.length + 1}`, text: buf });
      buf = "";
    }
  }
  if (buf) out.push({ label: `Part ${out.length + 1}`, text: buf });
  return out.length >= 2 ? out : [];
}

/**
 * Lines into at most `max` characters, all of them kept: when they do not fit, every line longer than a common cap is
 * trimmed to it (the largest cap that fits), so short lines keep their words and no line is dropped.
 */
export function fitLines(lines: string[], max: number): string {
  if (!lines.length) return "";
  const room = max - (lines.length - 1);
  const total = lines.reduce((n, l) => n + l.length, 0);
  if (total <= room) return lines.join("\n");
  let lo = 1;
  let hi = Math.max(...lines.map((l) => l.length));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (lines.reduce((n, l) => n + Math.min(l.length, mid), 0) <= room) lo = mid;
    else hi = mid - 1;
  }
  return lines.map((l) => clip(l, lo)).join("\n");
}

/**
 * The whole file in at most DIGEST_MAX characters: "Heading: its first sentence or two", a line per section, in reading
 * order. Empty when the file is short enough for the excerpt to hold all of it.
 */
export function digestOf(parse: Partial<AttachmentParse> & { sourceDocument?: unknown }, max = DIGEST_MAX): string {
  const blocks = sortedBlocks(parse.sourceDocument);
  const text = tidy(parse.fullDocumentText) || tidy(parse.ocrTranscript) || blocks.map(blockBody).filter(Boolean).join("\n\n");
  const blockText = blocks.reduce((n, b) => n + blockBody(b).length, 0);
  if (Math.max(text.length, blockText) <= DIGEST_MIN_TEXT) return "";
  let entries = entriesFromHeadings(blocks);
  if (!entries.length) entries = entriesFromMarkdown(tidy(parse.fullDocumentText));
  if (!entries.length) entries = entriesFromPages(blocks, text);
  if (!entries.length) entries = entriesFromChunks(text);
  const lines = entries.map((e) => {
    const lead = leadOf(e.text, e.label);
    return lead ? `${e.label}: ${lead}` : e.label;
  });
  return fitLines(lines, max);
}

/**
 * What the intake (lib/intakeParts.ts) reads of a file for its parts and checks: title, sections, the digest of every
 * section, then the opening word for word. The digest comes before the excerpt, so the intake's 6,000-character cut
 * falls on the excerpt and never on a later section.
 */
export function documentSummaryOf(a: Attachment): string {
  return [
    a.title ? `Title: ${a.title}` : "",
    a.sections?.length ? `Sections: ${a.sections.join("; ")}` : "",
    a.digest ? `Section by section (the whole file):\n${a.digest}` : "",
    a.excerpt ? `${a.digest ? "Its opening, word for word:\n" : ""}${a.excerpt}` : "",
  ].filter(Boolean).join("\n") || "(no readable content extracted)";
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
  const digest = digestOf(parse);
  return {
    id: meta.id,
    kind: meta.kind,
    name: flat(meta.name, 120) || "Your file",
    ...(parse.documentId ? { documentId: parse.documentId } : {}),
    ...(parse.pageCount ? { pageCount: parse.pageCount } : {}),
    ...(parse.title ? { title: parse.title } : {}),
    ...(sections.length ? { sections } : {}),
    ...(digest ? { digest } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(meta.purpose ? { purpose: meta.purpose } : {}),
  };
}
