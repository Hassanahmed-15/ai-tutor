import { cleanText, dataImage, ndjson, runId, screenCaller, spendAs } from "@/lib/screen/common";
import { explainMark, mockExplain, pdfMarkOf } from "@/lib/screen/explain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** A mark from the desktop overlay (public/screen/): Aria's words stream back as NDJSON (lib/screen/common.ts). */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const mock = body.mock === true;
  const caller = await screenCaller(mock);
  if (caller instanceof Response) return caller;
  const crop = dataImage(body.crop);
  if (!crop) return Response.json({ error: "No picture of the mark came with the request." }, { status: 400 });
  const context = dataImage(body.context);
  const question = cleanText(body.question, 300);
  // A follow-up carries what Aria already said about this mark, so she builds on it.
  const before = question ? cleanText(body.before, 1000) : "";
  // From the PDF reader (public/screen/read.js): the PDF's own words under the mark, and "decide"
  // lets Aria choose a drawing or words only.
  const pdf = pdfMarkOf(body.pdf);
  const decide = body.decide === true;
  return ndjson(req, async (send, signal) => {
    const run = runId();
    send({ t: "run", run });
    const started = Date.now();
    const result = mock ? await mockExplain(send, { decide, pdf }) : await spendAs(caller, "questions", () => explainMark({ crop, context, question, before, pdf, decide, signal, send }));
    send({ t: "done", ...result, ms: Date.now() - started });
  });
}
