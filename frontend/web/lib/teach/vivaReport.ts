import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getFile } from "@/lib/capture/store";
import { snapFile } from "./viva";
import { endLabel, formatClock, hesitationOf, type Viva, type VivaAttempt } from "./vivaRules";

/**
 * THE VIVA REPORT (owner brief: "a PDF to the teacher, one page per student — each question with the student's answer
 * under it, whether it met the requirement, how much they hesitated, a small structured analysis"). A4, one page per
 * student (a second only when the answers truly do not fit), the warning snapshots small at the foot.
 */

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
const INK = rgb(0.1, 0.1, 0.14);
const DIM = rgb(0.42, 0.42, 0.48);
const LINE = rgb(0.86, 0.86, 0.9);
const ACCENT = rgb(0.45, 0.33, 0.93);
const VERDICT = { correct: rgb(0.09, 0.55, 0.3), partial: rgb(0.8, 0.52, 0.04), incorrect: rgb(0.8, 0.2, 0.2), "not-answered": rgb(0.5, 0.5, 0.55) } as const;
const VERDICT_WORD = { correct: "Correct", partial: "Partly correct", incorrect: "Incorrect", "not-answered": "Not answered" } as const;

/** Standard PDF fonts speak WinAnsi only: anything else (another script, emoji) becomes a plain stand-in. */
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(private pdf: PDFDocument, private fonts: { regular: PDFFont; bold: PDFFont; italic: PDFFont }, private header: string) { this.newPage(); }
  newPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.y = A4.h - M;
    this.page.drawText(safe(this.header), { x: M, y: A4.h - 24, size: 7.5, font: this.fonts.regular, color: DIM });
  }
  need(h: number) { if (this.y - h < M + 10) this.newPage(); }
  text(s: string, o: { size?: number; bold?: boolean; italic?: boolean; color?: ReturnType<typeof rgb>; indent?: number; gap?: number; maxLines?: number } = {}) {
    const size = o.size ?? 9.5;
    const font = o.bold ? this.fonts.bold : o.italic ? this.fonts.italic : this.fonts.regular;
    let lines = wrap(s, font, size, A4.w - 2 * M - (o.indent ?? 0));
    if (o.maxLines && lines.length > o.maxLines) lines = [...lines.slice(0, o.maxLines - 1), `${lines[o.maxLines - 1].slice(0, 90)}...`];
    for (const l of lines) {
      this.need(size * 1.35);
      this.page.drawText(l, { x: M + (o.indent ?? 0), y: this.y - size, size, font, color: o.color ?? INK });
      this.y -= size * 1.35;
    }
    this.y -= o.gap ?? 2;
  }
  rule() { this.need(8); this.page.drawLine({ start: { x: M, y: this.y - 3 }, end: { x: A4.w - M, y: this.y - 3 }, thickness: 0.6, color: LINE }); this.y -= 9; }
}

export async function vivaReportPdf(v: Viva, attempts: VivaAttempt[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${v.title} - viva results`);
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold), italic: await pdf.embedFont(StandardFonts.HelveticaOblique) };
  const done = attempts.filter((a) => a.status === "marked" || a.status === "failed" || a.ended);
  if (!done.length) {
    const w = new Writer(pdf, fonts, `${v.title} - viva`);
    w.text(v.title, { size: 18, bold: true, gap: 6 });
    w.text("No student has finished this viva yet.", { color: DIM });
  }
  for (const a of done) {
    const w = new Writer(pdf, fonts, `${v.title}  |  viva by ${v.teacherName}  |  ${new Date(a.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`);
    const m = a.marking;
    const lasted = a.turns.length ? a.turns[a.turns.length - 1].end : 0;
    // Name, score, how it went.
    w.text(a.studentName || a.email || "Student", { size: 17, bold: true, gap: 1 });
    w.text(`${v.title}  ·  ${endLabel(a.ended)}  ·  ${formatClock(lasted)} long  ·  ${a.events.length} warning${a.events.length === 1 ? "" : "s"}`, { size: 9, color: DIM, gap: 4 });
    if (m) {
      w.page.drawText(safe(`${m.score} / ${m.outOf}`), { x: A4.w - M - fonts.bold.widthOfTextAtSize(`${m.score} / ${m.outOf}`, 20), y: A4.h - M - 20, size: 20, font: fonts.bold, color: ACCENT });
      w.text(m.summary, { size: 9.5, gap: 4 });
    } else {
      w.text(a.status === "failed" ? `Could not be marked: ${a.error ?? "unknown error"}` : "Being marked…", { color: DIM, gap: 4 });
    }
    w.rule();
    // Each question, the answer under it.
    v.questions.forEach((q, i) => {
      const mq = m?.questions[i];
      const h = hesitationOf(a.turns, i + 1);
      w.need(48);
      w.text(`${i + 1}. ${q.text}`, { bold: true, size: 9.8, gap: 1 });
      const verdict = mq?.verdict ?? "not-answered";
      w.text(`${VERDICT_WORD[verdict]}${mq ? `  ·  ${mq.marks} / ${mq.outOf}` : ""}  ·  Hesitation: ${mq?.hesitation ?? "-"}${mq?.hesitationNote ? ` (${mq.hesitationNote})` : ""}${h.waitMs !== null ? `  ·  started after ${(h.waitMs / 1000).toFixed(1)} s` : ""}`, { size: 8.5, bold: true, color: VERDICT[verdict], indent: 12, gap: 1 });
      w.text(`Answer: ${mq?.answer || (a.turns.filter((t) => t.role === "student" && t.q === i + 1).map((t) => t.text).join(" ") || "-")}`, { size: 9, indent: 12, gap: 1, maxLines: 5 });
      if (mq?.feedback) w.text(mq.feedback, { size: 8.5, italic: true, color: DIM, indent: 12, gap: 1, maxLines: 3 });
      w.y -= 4;
    });
    // Integrity: the warnings and their snapshots.
    w.rule();
    if (!a.events.length) w.text("Integrity: no warnings during the viva.", { size: 9, color: DIM });
    else {
      w.text(`Integrity: ${m?.integrity || `${a.events.length} warning(s).`}`, { size: 9, gap: 3 });
      w.text(a.events.map((e) => `${formatClock(e.at)} ${({ away: "looking away", "no-face": "face not in camera", faces: "another person", phone: "phone seen", tab: "left the page" } as const)[e.kind]} (#${e.n})`).join("   ·   "), { size: 8.5, color: DIM, gap: 4 });
      const snaps = (await Promise.all(a.events.slice(0, 5).map(async (e) => (e.snap ? getFile(snapFile(v.id, a.studentId, e.n)).catch(() => null) : null)))).filter((b): b is Buffer => Boolean(b));
      if (snaps.length) {
        const sw = 96, sh = 72;
        w.need(sh + 6);
        let x = M;
        for (const b of snaps) {
          try {
            const img = await pdf.embedJpg(b);
            w.page.drawImage(img, { x, y: w.y - sh, width: sw, height: sh });
            x += sw + 8;
          } catch { /* a snapshot that is not a JPEG is left out */ }
        }
        w.y -= sh + 6;
      }
    }
  }
  return pdf.save();
}
