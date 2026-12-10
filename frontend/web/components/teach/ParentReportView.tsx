"use client";

/**
 * A STUDENT'S PROGRESS, FOR THEIR PARENTS (/r/[token]; owner 2026-12-10). Opened from the teacher's private link with no
 * sign-in: the class, how many lessons were set and done, what is late, the marks the teacher released, how active the
 * child was this week, and each lesson in a list. It prints cleanly on one page.
 */
import { useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, Printer } from "lucide-react";
import { AriaMark } from "@/components/brand/AriaMark";
import { dueLabel, type ParentReport } from "@/lib/teach/classRules";
import { Bar, Chip } from "./ui";

export function ParentReportView({ token }: { token: string }) {
  const [r, setR] = useState<ParentReport | null>(null);
  const [at, setAt] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/r/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (res) => { const d = await res.json().catch(() => null); if (!res.ok) throw new Error(d?.error || "This report could not be opened."); setR(d.report); setAt(d.generatedAt); })
      .catch((e) => setError(e instanceof Error ? e.message : "This report could not be opened."));
  }, [token]);
  if (error) return <div className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-6 text-center text-[var(--text)]"><p role="alert">{error}</p></div>;
  if (!r) return <div className="min-h-[100dvh] bg-[var(--page)]" />;
  const s = r.summary;
  return (
    <div className="teach-ui min-h-[100dvh] bg-[var(--page)] text-[var(--text)] print:bg-white" data-parent-report="">
      <main className="mx-auto w-full max-w-[720px] px-5 pb-16 pt-8">
        <header className="flex items-center gap-2">
          <AriaMark size={26} label="Aria" />
          <span className="flex-1 text-[0.9rem] font-semibold">Aria · progress report</span>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] font-semibold print:hidden"><Printer size={14} aria-hidden="true" /> Print</button>
        </header>
        <h1 className="mt-8 text-[2.1rem] font-bold leading-tight tracking-[-0.02em]">{r.studentName}</h1>
        <p className="mt-1 text-[0.98rem] text-[var(--text-muted)]">{r.className}{r.subject ? ` · ${r.subject}` : ""} · taught by {r.teacherName}</p>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Big value={`${s.done}/${s.assigned}`} label="lessons done" />
          <Big value={s.late} label="late" tone={s.late ? "danger" : "ok"} />
          <Big value={s.averageScore === null ? "–" : `${s.averageScore}%`} label="average mark" />
          <Big value={s.thisWeek} label="times active this week" />
        </div>
        <h2 className="mt-9 text-[1.1rem] font-bold">Lessons</h2>
        {!r.assignments.length ? <p className="mt-2 text-[0.92rem] text-[var(--text-muted)]">No lessons set yet.</p> : (
          <ul className="mt-3 flex flex-col gap-2.5">
            {r.assignments.map((a, i) => (
              <li key={i} className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 print:break-inside-avoid">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 font-semibold">{a.title}</p>
                  {a.state === "done" ? <Chip tone="ok"><CheckCircle2 size={11} aria-hidden="true" /> Done</Chip> : <Chip tone={a.state === "late" ? "danger" : a.state === "due-soon" ? "warn" : "plain"}><CalendarClock size={11} aria-hidden="true" /> {dueLabel(a.dueAt)}</Chip>}
                  {a.score !== null && <Chip tone={a.score >= 70 ? "ok" : a.score >= 45 ? "warn" : "danger"}>Mark {a.score}%</Chip>}
                  {a.exercise === "handed-in" && <Chip tone="accent">Work handed in</Chip>}
                  {a.exercise === "not-done" && <Chip>Exercise not done</Chip>}
                </div>
                <div className="mt-2 flex items-center gap-3"><Bar value={a.watched} className="flex-1" label="Watched" /><span className="text-[0.78rem] tabular-nums text-[var(--text-muted)]">watched {a.watched}%</span></div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-8 text-[0.78rem] text-[var(--text-faint)]">Up to date as of {at ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "now"}. Marks show once the teacher releases them.</p>
      </main>
    </div>
  );
}

function Big({ value, label, tone }: { value: React.ReactNode; label: string; tone?: "danger" | "ok" }) {
  return (
    <div className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
      <p className={`text-[1.6rem] font-bold leading-none tabular-nums ${tone === "danger" ? "text-[var(--danger)]" : ""}`}>{value}</p>
      <p className="mt-1.5 text-[0.76rem] text-[var(--text-muted)]">{label}</p>
    </div>
  );
}
