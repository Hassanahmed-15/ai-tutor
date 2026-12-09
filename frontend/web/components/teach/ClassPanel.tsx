"use client";

/**
 * THE CLASS TAB OF THE LESSON STUDIO (lib/teach, owner 2026-12-09): everyone on the link, ranked — exercise score, then
 * how much of the lesson they watched — with what still needs marking. A student's row opens their work: each question,
 * their answer (typed, or read from their photos), Aria's mark and feedback, the teacher's own mark and comment, their
 * photos; Save keeps the marks, Release shows them to the student.
 */
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Loader2, Trophy } from "lucide-react";
import { ExamMath } from "@/components/practice/bits";
import type { QuestionResult, StoredQuestion } from "@/lib/practice/types";
import type { LeaderRow, Submission } from "@/lib/teach/exerciseRules";
import type { ShareViewRow } from "@/lib/teach/types";

type SubRow = { studentId: string; name: string; email: string; status: Submission["status"]; submittedAt: string; photos: number; score: { total: number; max: number; percent: number } | null };
const STATUS: Record<string, string> = { marking: "Aria is marking", "to-review": "Check Aria's marks", "to-mark": "To mark", released: "Marked", failed: "Failed", "not-submitted": "No exercise yet" };

export function ClassPanel({ lessonId, published, views, hasExercise }: { lessonId: string; published: boolean; views: ShareViewRow[]; hasExercise: boolean }) {
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [subs, setSubs] = useState<SubRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/submissions`, { cache: "no-store" });
    const d = await res.json().catch(() => null);
    if (res.ok) { setRows(d.rows ?? []); setSubs(d.submissions ?? []); }
  }, [lessonId]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  // Aria marking someone's work: refreshed until she is done.
  useEffect(() => {
    if (!subs.some((s) => s.status === "marking")) return;
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [subs, load]);

  if (!published) return <p className="px-4 py-6 text-[0.9rem] text-[var(--text-muted)]">Generate the link and share it with your class. Everyone who opens it shows up here: how much they watched{hasExercise ? ", their exercise and its marks" : ""}.</p>;
  if (open) return <Review lessonId={lessonId} studentId={open} onBack={() => { setOpen(null); void load(); }} />;
  if (!rows) return <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (!rows.length) return <p className="px-4 py-6 text-[0.9rem] text-[var(--text-muted)]">No one has opened the link yet.</p>;
  const toMark = subs.filter((s) => s.status === "to-mark" || s.status === "to-review").length;
  const viewOf = (id: string) => views.find((v) => v.studentId === id);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" data-studio-students="">
      <div className="flex items-center gap-2 px-2 pb-2 text-[0.8rem] text-[var(--text-muted)]">
        <Trophy size={14} className="text-[var(--accent)]" aria-hidden="true" /> Leaderboard
        {toMark > 0 && <span className="ml-auto rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--text)]">{toMark} to mark</span>}
      </div>
      <ol className="flex flex-col gap-1">
        {rows.map((r) => {
          const sub = subs.find((s) => s.studentId === r.studentId);
          const v = viewOf(r.studentId);
          return (
            <li key={r.studentId}>
              <button type="button" disabled={!sub} onClick={() => setOpen(r.studentId)} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-[var(--surface-2)] disabled:cursor-default disabled:hover:bg-transparent" data-class-row={r.studentId}>
                <div className="flex items-center gap-2">
                  <span className="w-5 text-[0.8rem] font-bold tabular-nums text-[var(--text-muted)]">{r.rank}</span>
                  <span className="min-w-0 flex-1 truncate text-[0.9rem] font-semibold">{r.name}</span>
                  {r.score !== null && <span className="text-[0.85rem] font-semibold tabular-nums">{r.score}%</span>}
                </div>
                <div className="mt-1 ml-7 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]" title={`Watched ${r.watched}%`}><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${r.watched}%` }} /></div>
                <p className="mt-1 ml-7 truncate text-[0.74rem] text-[var(--text-muted)]">
                  Watched {r.watched}%{v ? ` · ${v.boardsSeen} of ${v.total} boards` : ""}{hasExercise ? ` · ${STATUS[r.status] ?? r.status}` : ""}{sub && sub.photos ? ` · ${sub.photos} photo${sub.photos === 1 ? "" : "s"}` : ""}
                </p>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

type Detail = { submission: Submission & { photos: string[] }; questions: StoredQuestion[]; results: QuestionResult[]; score: { total: number; max: number; percent: number } };

function Review({ lessonId, studentId, onBack }: { lessonId: string; studentId: string; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [marks, setMarks] = useState<Record<string, { awarded: number; comment: string }>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const url = `/api/teach/lessons/${encodeURIComponent(lessonId)}/submissions/${encodeURIComponent(studentId)}`;
  useEffect(() => {
    fetch(url, { cache: "no-store" }).then((r) => r.json()).then((x: Detail) => {
      setD(x);
      setMarks(Object.fromEntries(x.results.map((r) => [r.id, { awarded: r.awarded, comment: x.submission.teacher?.[r.id]?.comment ?? "" }])));
    }).catch(() => undefined);
  }, [url]);
  const save = async (release: boolean) => {
    setSaving(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ marks, release }) });
      const x = await res.json();
      if (res.ok) {
        setD((old) => (old ? { ...old, results: x.results, score: x.score, submission: { ...old.submission, status: x.status } } : old));
        setSaved(release ? "Released: the student can see their marks." : "Saved.");
      }
    } finally {
      setSaving(false);
    }
  };
  if (!d) return <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  const total = Object.values(marks).reduce((t, m) => t + (Number(m.awarded) || 0), 0);
  const sub = d.submission;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-class-review="">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <button type="button" onClick={onBack} className="grid size-8 place-items-center rounded-full hover:bg-[var(--surface-2)]" aria-label="Back to the class"><ArrowLeft size={16} aria-hidden="true" /></button>
        <div className="min-w-0 flex-1"><p className="truncate text-[0.92rem] font-semibold">{sub.name}</p><p className="text-[0.74rem] text-[var(--text-muted)]">{STATUS[sub.status] ?? sub.status} · {total}/{d.score.max}</p></div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {sub.photos.length > 0 && (
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1" aria-label="Their photos">
            {sub.photos.map((p, i) => <a key={p} href={p} target="_blank" rel="noreferrer" className="shrink-0"><img src={p} alt={`Page ${i + 1} of their working`} className="h-28 rounded-lg border border-[var(--border)] object-cover" /></a>)}
          </div>
        )}
        {d.questions.map((q) => {
          const r = d.results.find((x) => x.id === q.id);
          const typed = sub.answers[q.id];
          const answer = r?.studentAnswer || typed?.choice || typed?.text || (q.answerOn === "paper" ? "(on paper: see the photos)" : "(no answer)");
          const m = marks[q.id] ?? { awarded: 0, comment: "" };
          return (
            <div key={q.id} className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--page)] px-3 py-2.5" data-review-question={q.id}>
              <p className="text-[0.84rem]"><b className="text-[var(--accent)]">Q{q.n}</b> <ExamMath text={q.stem} /></p>
              <p className="mt-1.5 text-[0.8rem] text-[var(--text-muted)]">Their answer</p>
              <p className="whitespace-pre-wrap text-[0.86rem]"><ExamMath text={answer} /></p>
              {r?.feedback && sub.ai && <p className="mt-1 text-[0.78rem] text-[var(--text-muted)]">Aria ({sub.ai.results.find((x) => x.id === q.id)?.awarded ?? 0}/{r.max}): <ExamMath text={r.feedback} /></p>}
              <p className="mt-1 text-[0.76rem] text-[var(--text-faint)]">Answer: {q.scheme.answer ? q.scheme.answer : <ExamMath text={q.scheme.points.map((p) => p.text).join("; ")} />}</p>
              <div className="mt-2 flex items-center gap-2">
                <label className="text-[0.78rem] font-semibold">Mark
                  <input type="number" min={0} max={r?.max ?? q.marks} value={m.awarded} onChange={(e) => setMarks((x) => ({ ...x, [q.id]: { ...m, awarded: Math.max(0, Math.min(r?.max ?? q.marks, Number(e.target.value) || 0)) } }))} className="ml-1.5 w-14 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-1.5 py-0.5 text-[0.85rem]" />
                </label>
                <span className="text-[0.78rem] text-[var(--text-muted)]">/ {r?.max ?? q.marks}</span>
                <input value={m.comment} onChange={(e) => setMarks((x) => ({ ...x, [q.id]: { ...m, comment: e.target.value } }))} placeholder="Comment (optional)" maxLength={600} className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[0.8rem]" />
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-[var(--border)] px-3 py-2.5">
        {saved && <span className="flex items-center gap-1 text-[0.78rem] text-[var(--text-muted)]"><Check size={13} aria-hidden="true" />{saved}</span>}
        <button type="button" onClick={() => void save(false)} disabled={saving} className="ml-auto rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem]">Save</button>
        <button type="button" onClick={() => void save(true)} disabled={saving || sub.status === "marking"} className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-[0.85rem] font-semibold text-[var(--accent-on)] disabled:opacity-50" data-review-release="">{sub.status === "released" ? "Update marks" : "Release marks"}</button>
      </div>
    </div>
  );
}
