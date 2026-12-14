import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { lessonCaller } from "@/lib/auth";
import { parsePdfForm } from "@/lib/parsePdf";
import { DOCUMENT_LIMITS, limitsFor } from "@/lib/documentLimits";
import { teacherProfile } from "@/lib/teach/store";
import { getDocumentImages } from "@/lib/pageImageStore";
import { isSuprnotesLessonInput } from "@/lib/suprnotes";
import { POST as parsePptx } from "@/app/api/parse-pptx/route";
import { attachmentFromParse, fullParseOf } from "@/lib/planner/attachments";
import { putAttachment, readExampleFor } from "@/lib/planner/server";
import { EXAMPLE_MARK } from "@/lib/planner/agent";
import { getJson, putJson } from "@/lib/capture/store";
import { trackWork } from "@/lib/server/inflight";
import type { Attachment, AttachmentParse } from "@/lib/planner/types";

/**
 * POST /api/planner/attach — a file or photos added in the chat planner (docs/chat-planner.md), read by the same
 * parsers a normal upload uses (lib/parsePdf.ts, /api/parse-pptx): the WHOLE document, at most 20 pages
 * (DOCUMENT_LIMITS; the parsers refuse more). Answers the `Attachment` the chat shows (plus `costUsd`); the full parse
 * is cached server-side for 30 minutes under the attachment's id (lib/planner/server.ts) for the page to build from.
 *
 * Body: multipart `file` (a .pdf, .pptx, .txt/.md, or one or more JPEG/PNG photos as repeated `file` fields), with
 * optional `id`, `purpose`; or JSON `{ documentId, captureId?, parse?, name?, id?, purpose? }` after a phone capture —
 * `parse` is what /api/capture/[id]/finish answered (that session is deleted once finished, so its parse comes from
 * the page; with only a documentId the attachment has the page images but no text).
 * A practice example (`purpose: "example-questions"`) is read once here (one luna call).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PURPOSES = ["teach-from", "example-questions", "answers"] as const;
const purposeOf = (v: unknown): Attachment["purpose"] => PURPOSES.find((p) => p === v);
const cleanId = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{4,80}$/.test(v) ? v : randomUUID());
const NOTES_MAX_CHARS = DOCUMENT_LIMITS.MAX_PDF_TEXT_CHARS;

type Parsed = { ok: true; parse: AttachmentParse; kind: Attachment["kind"]; name: string; costUsd?: number } | { ok: false; response: Response };

async function fromResponse(res: Response, kind: Attachment["kind"], name: string): Promise<Parsed> {
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // A parser's own words ("Invalid PDF structure", QA 2026-11-29) become a sentence a student can act on.
    const said = typeof json.error === "string" ? json.error : "";
    const technical = !said || /invalid|structure|xref|trailer|corrupt|encrypt|password|parse|unexpected|stream|object/i.test(said);
    return { ok: false, response: NextResponse.json({ error: technical ? "I couldn't open that file. It may be damaged or password-protected: try saving it again as a PDF, or send photos of the pages instead." : said }, { status: res.status }) };
  }
  return { ok: true, parse: fullParseOf(json), kind, name, costUsd: Number(json.costUsd) || 0 };
}

/** Photos as one PDF, a page each (JPEG or PNG), the long side 792 pt like the phone capture's (lib/capture/read.ts). */
async function photosPdf(files: File[]): Promise<{ bytes: Uint8Array; renderDpi: number }> {
  const pdf = await PDFDocument.create();
  let longest = 0;
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const isPng = f.type === "image/png" || /\.png$/i.test(f.name);
    const image = isPng ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    const scale = 792 / Math.max(image.width, image.height);
    const page = pdf.addPage([image.width * scale, image.height * scale]);
    page.drawImage(image, { x: 0, y: 0, width: image.width * scale, height: image.height * scale });
    longest = Math.max(longest, image.width, image.height);
  }
  return { bytes: await pdf.save(), renderDpi: Math.max(150, Math.min(400, Math.round(longest / 11))) };
}

/** Pages and text one upload may carry: a teacher's limits (Teacher mode) or a student's. */
type Limits = ReturnType<typeof limitsFor>;

async function parseForm(form: FormData, limits: Limits): Promise<Parsed> {
  const files = form.getAll("file").filter((f): f is File => typeof f !== "string");
  if (!files.length) return { ok: false, response: NextResponse.json({ error: "No file uploaded." }, { status: 400 }) };
  const first = files[0];
  const lower = first.name.toLowerCase();
  if (files.some((f) => f.size > DOCUMENT_LIMITS.MAX_BYTES)) return { ok: false, response: NextResponse.json({ error: "File too large. Maximum size is 20 MB." }, { status: 413 }) };

  if (lower.endsWith(".pdf")) {
    const fd = new FormData();
    fd.append("file", first);
    // A teacher's PDF (teacher limits): its diagram-only slides are read and described too (lib/parsePdf.ts).
    return fromResponse(await parsePdfForm(fd, { limits, describeDiagramPages: limits.MAX_PAGES > DOCUMENT_LIMITS.MAX_PAGES }), "pdf", first.name);
  }
  if (lower.endsWith(".pptx")) {
    const fd = new FormData();
    fd.append("file", first);
    const res = await parsePptx(new Request("http://planner.local/api/parse-pptx", { method: "POST", body: fd, headers: { "x-teach-max-pages": String(limits.MAX_PAGES) } }) as unknown as NextRequest);
    return fromResponse(res, "pptx", first.name);
  }
  if (/\.(txt|md)$/i.test(lower) || first.type === "text/plain" || first.type === "text/markdown") {
    const body = (await first.text()).replace(/\r\n/g, "\n").trim();
    if (!body) return { ok: false, response: NextResponse.json({ error: "That file is empty." }, { status: 422 }) };
    if (body.length > Math.max(NOTES_MAX_CHARS, limits.MAX_PDF_TEXT_CHARS)) return { ok: false, response: NextResponse.json({ error: `That file has more text than one lesson can read (${Math.max(NOTES_MAX_CHARS, limits.MAX_PDF_TEXT_CHARS).toLocaleString("en-US")} characters at most).` }, { status: 413 }) };
    const title = body.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "").trim().slice(0, 120) ?? first.name;
    return { ok: true, kind: "notes", name: first.name, parse: { sourceDocument: null, documentId: null, ocrTranscript: "", fullDocumentText: body, title, pageCount: 1 } };
  }
  const images = files.filter((f) => /^image\/(jpeg|jpg|png)$/i.test(f.type) || /\.(jpe?g|png)$/i.test(f.name));
  if (images.length === files.length) {
    if (images.length > limits.MAX_PAGES) return { ok: false, response: NextResponse.json({ error: `At most ${limits.MAX_PAGES} photos at a time.` }, { status: 413 }) };
    let pdf: { bytes: Uint8Array; renderDpi: number };
    try {
      pdf = await photosPdf(images);
    } catch {
      return { ok: false, response: NextResponse.json({ error: "That photo could not be read. Please send a JPEG or PNG." }, { status: 422 }) };
    }
    const fd = new FormData();
    const name = images.length === 1 ? images[0].name : `Photos (${images.length} pages)`;
    fd.append("file", new File([pdf.bytes as BlobPart], "photos.pdf", { type: "application/pdf" }));
    return fromResponse(await parsePdfForm(fd, { renderDpi: pdf.renderDpi, photo: true, limits }), "photos", name);
  }
  return { ok: false, response: NextResponse.json({ error: "Send a PDF, a PowerPoint (.pptx), a text file, or JPEG/PNG photos." }, { status: 415 }) };
}

function parseCapture(body: Record<string, unknown>, limits: Limits): Parsed {
  const documentId = typeof body.documentId === "string" ? body.documentId : "";
  const images = documentId ? getDocumentImages(documentId) : null;
  const given = body.parse && typeof body.parse === "object" ? (body.parse as Record<string, unknown>) : null;
  // Nothing sent at all is a bad request, not photos that expired (QA 2026-11-30).
  if (!documentId && !given) return { ok: false, response: NextResponse.json({ error: "Send a file, or a documentId from a phone capture." }, { status: 400 }) };
  const hasParse = Boolean(given && isSuprnotesLessonInput(given.sourceDocument));
  if (!images && !hasParse) return { ok: false, response: NextResponse.json({ error: "Those photos are no longer here. Please take them again." }, { status: 404 }) };
  const parse = fullParseOf({ ...(given ?? {}), documentId: images ? documentId : null });
  if (!parse.pageCount) parse.pageCount = images?.pages.length ?? 0;
  if (parse.pageCount > limits.MAX_PAGES) return { ok: false, response: NextResponse.json({ error: `At most ${limits.MAX_PAGES} pages at a time.` }, { status: 413 }) };
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : typeof given?.fileName === "string" ? given.fileName.slice(0, 120) : `Phone photos (${parse.pageCount} page${parse.pageCount === 1 ? "" : "s"})`;
  return { ok: true, parse, kind: "photos", name };
}

export async function POST(req: Request) {
  if (process.env.CHAT_PLANNER !== "on") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const caller = await lessonCaller();
  // A teacher (Teacher mode set up) may bring up to 50 pages; everyone else keeps the student app's 20.
  const limits = limitsFor(Boolean(caller && (await teacherProfile(caller.userId).catch(() => null))));
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  const type = req.headers.get("content-type") ?? "";
  let input: { form: FormData } | { body: Record<string, unknown> };
  if (type.includes("multipart/form-data")) {
    try {
      input = { form: await req.formData() };
    } catch {
      return NextResponse.json({ error: "Expected multipart/form-data with a 'file' field." }, { status: 400 });
    }
  } else {
    input = { body: (await req.json().catch(() => ({}))) as Record<string, unknown> };
  }
  const background = "form" in input ? input.form.get("async") === "1" : input.body.async === true;
  // READ IN THE BACKGROUND (owner 2026-12-13, a viva PDF: "Aria could not read that file (504)"): Azure's gateway ends a
  // request at 240 s whatever maxDuration says, and a teacher's 60-page deck with its diagram slides described can take
  // longer. The answer is a job id at once; the page asks GET ?job= until the attachment is ready.
  if (background) {
    const job = randomUUID();
    await putJson(jobName(caller.userId, job), { status: "reading", startedAt: Date.now() } satisfies AttachJob);
    void trackWork(`read upload ${job.slice(0, 8)}`, (async () => {
      const done = await readUpload(caller.userId, input, limits).catch((err: unknown): Outcome => {
        console.warn("[planner] background attach failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
        return { status: 500, body: { error: "I couldn't read that file. Please try again." } };
      });
      const record: AttachJob = done.status < 300 ? { status: "done", startedAt: Date.now(), attachment: done.body } : { status: "failed", startedAt: Date.now(), error: String(done.body.error ?? "I couldn't read that file."), code: done.status };
      await putJson(jobName(caller.userId, job), record).catch((e) => console.warn("[planner] attach job save failed:", e));
    })());
    return NextResponse.json({ job }, { status: 202 });
  }
  const done = await readUpload(caller.userId, input, limits);
  return NextResponse.json(done.body, { status: done.status });
}

/** GET /api/planner/attach?job=<id> — a background read: {status: "reading"} until "done" (with the attachment) or "failed". */
export async function GET(req: Request) {
  if (process.env.CHAT_PLANNER !== "on") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const caller = await lessonCaller();
  if (!caller) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const job = new URL(req.url).searchParams.get("job") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(job)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const record = await getJson<AttachJob>(jobName(caller.userId, job)).catch(() => null);
  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // A read whose server was stopped before it could finish (or saved nothing for this long) will not finish now.
  if (record.status === "reading" && Date.now() - record.startedAt > JOB_STALE_MS) return NextResponse.json({ status: "failed", error: "Reading that file took too long. Please try again, or send fewer pages at a time." });
  return NextResponse.json(record);
}

type AttachJob = { status: "reading"; startedAt: number } | { status: "done"; startedAt: number; attachment: Record<string, unknown> } | { status: "failed"; startedAt: number; error: string; code?: number };
type Outcome = { status: number; body: Record<string, unknown> };
/** The longest a background read is waited for: a 60-page teacher deck with every diagram described is well inside it. */
const JOB_STALE_MS = 12 * 60_000;
const jobName = (userId: string, job: string) => `planner/attach-jobs/${userId}/${job}.json`;

/** The file read and kept: the attachment the planner chat carries, or what went wrong. */
async function readUpload(userId: string, input: { form: FormData } | { body: Record<string, unknown> }, limits: Limits): Promise<Outcome> {
  let parsed: Parsed;
  let id: string;
  let purpose: Attachment["purpose"];
  if ("form" in input) {
    const form = input.form;
    id = cleanId(form.get("id"));
    purpose = purposeOf(form.get("purpose"));
    try {
      parsed = await parseForm(form, limits);
    } catch (err) {
      // A parser's own words ("Invalid PDF structure") mean nothing to a student (QA 2026-11-29); the log keeps them.
      console.warn("[planner] attach failed:", err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300));
      return { status: 500, body: { error: "I couldn't open that file. It may be damaged or password-protected: try saving it again as a PDF, or send photos of the pages instead." } };
    }
  } else {
    const body = input.body;
    id = cleanId(body.id);
    purpose = purposeOf(body.purpose);
    parsed = parseCapture(body, limits);
  }
  if (!parsed.ok) return { status: parsed.response.status, body: (await parsed.response.json().catch(() => ({ error: "I couldn't read that file." }))) as Record<string, unknown> };
  const caller = { userId };

  let attachment = attachmentFromParse(parsed.parse, { id, kind: parsed.kind, name: parsed.name, purpose });
  // Stored before the answer, so the Start that reads it may land on any replica (lib/planner/server.ts).
  await putAttachment(caller.userId, attachment, parsed.parse);
  // The reading itself (parse vision calls) plus the example read below.
  let costUsd = parsed.costUsd ?? 0;
  // A practice example is read once, now (lib/planner/server.ts readExampleFor; cached with the attachment).
  if (purpose === "example-questions" && process.env.OPENAI_API_KEY) {
    try {
      const read = await readExampleFor(caller.userId)(attachment);
      costUsd += read.costUsd;
      if (read.excerpt.startsWith(EXAMPLE_MARK)) attachment = { ...attachment, excerpt: read.excerpt };
    } catch {
      // The parse's own text stands in: the agent reads it on the next turn.
    }
  }
  return { status: 200, body: { ...attachment, costUsd: Math.round(costUsd * 1e6) / 1e6 } };
}
