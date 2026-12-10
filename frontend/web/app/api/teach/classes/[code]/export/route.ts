import { NextResponse } from "next/server";
import { teacherAndClass } from "@/lib/teach/classServer";
import { classNumbers } from "@/lib/teach/classData";
import { marksCsv } from "@/lib/teach/classRules";

/** GET /api/teach/classes/[code]/export — the class's marks book as a CSV file (Excel, Google Sheets). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const got = await teacherAndClass((await params).code);
  if (got instanceof NextResponse) return got;
  const n = await classNumbers(got.cls.code, got.cls.assignments);
  const csv = marksCsv(got.cls.name, got.cls.assignments, n.book);
  const file = `${got.cls.name.replace(/[^A-Za-z0-9 _-]/g, "").trim() || "class"} marks.csv`;
  // A byte-order mark first, so Excel reads names in any language correctly.
  return new NextResponse(`\uFEFF${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" } });
}
