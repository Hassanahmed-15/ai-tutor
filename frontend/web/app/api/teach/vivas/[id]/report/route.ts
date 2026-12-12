import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { listAttempts, vivaOf } from "@/lib/teach/viva";
import { vivaReportPdf } from "@/lib/teach/vivaReport";
import { VIVA_ID } from "@/lib/teach/vivaRules";

/** GET /api/teach/vivas/[id]/report[?student=<id>] — the PDF: one page per student (or just that student's). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { id } = await params;
  const viva = VIVA_ID.test(id) ? await vivaOf(me.id, id) : null;
  if (!viva) return NextResponse.json({ error: "That viva was not found." }, { status: 404 });
  const student = new URL(req.url).searchParams.get("student");
  const attempts = (await listAttempts(id)).filter((a) => !student || a.studentId === student);
  const pdf = await vivaReportPdf(viva, attempts);
  const name = `${viva.title.replace(/[^\w -]+/g, "").trim().slice(0, 60) || "viva"} - results.pdf`;
  return new NextResponse(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
