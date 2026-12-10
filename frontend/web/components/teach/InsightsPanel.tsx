"use client";

/**
 * INSIGHTS (Lesson Studio tab; owner 2026-12-10, "show the teacher what they did not understand"). From the students on
 * this lesson's link: where they stopped, board by board; what they asked Aria and on which board; the checks inside
 * the lesson they got wrong; the exercise questions most missed. Aria reads it all on request (one small call) into a
 * few themes and the points to teach again — and "Make a re-teach lesson" plans that lesson in one tap.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, MessageCircleQuestion, RefreshCw, Sparkles, TrendingDown } from "lucide-react";
import type { LessonInsightsAi } from "@/lib/teach/classRules";
import { BRIEF_KEY } from "./TeacherShell";
import { Bar, Chip, Initials, cx, shortDate } from "./ui";

type Board = { index: number; title: string; reached: number; asked: number; right: number; wrong: number; wrongQuestions: string[] };
type Data = {
  shared: boolean; students?: number; completed?: number; boards?: Board[]; drop?: { index: number; lost: number } | null;
  asked?: Array<{ name: string; index: number; question: string; at: string }>;
  exercise?: Array<{ id: string; n: number; stem: string; percent: number | null; answered: number }>;
  submissions?: number; ai?: LessonInsightsAi | null; aiFresh?: boolean; reteach?: string;
};

export function InsightsPanel({ lessonId, onPlayBoard }: { lessonId: string; onPlayBoard?: (index: number) => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/insights`, { cache: "no-store" });
    setD(await r.json().catch(() => ({ shared: false })));
  }, [lessonId]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  const read = async () => {
    setReading(true);
    setError(null);
    try {
      const r = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/insights`, { method: "POST" });
      const x = await r.json();
      if (!r.ok) throw new Error(x.error || "Aria could not read it.");
      setD((old) => (old ? { ...old, ai: x.ai, aiFresh: true, reteach: x.reteach } : old));
    } catch (e) { setError(e instanceof Error ? e.message : "Aria could not read it."); } finally { setReading(false); }
  };
  const reteach = () => {
    if (!d?.reteach) return;
    try { window.sessionStorage.setItem(BRIEF_KEY, d.reteach); } catch { /* the home page asks again */ }
    window.location.assign("/teach");
  };

  if (!d) return <div className="grid flex-1 place-items-center py-10"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (!d.shared) return <p className="px-4 py-6 text-[0.9rem] text-[var(--text-muted)]">Share the lesson (or assign it to a class). What your students find hard shows up here.</p>;
  const boards = d.boards ?? [];
  const students = d.students ?? 0;
  if (!students) return <p className="px-4 py-6 text-[0.9rem] text-[var(--text-muted)]">No student has opened it yet. Their progress, questions and results will show up here.</p>;
  const asked = d.asked ?? [];
  const hardChecks = boards.filter((b) => b.wrong > 0).sort((a, b) => b.wrong - a.wrong);
  const exercise = (d.exercise ?? []).filter((q) => q.percent !== null).sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0));
  const max = Math.max(1, ...boards.map((b) => b.reached));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 pt-3" data-studio-insights="">
      <div className="grid grid-cols-3 gap-2">
        <Mini value={students} label="opened" />
        <Mini value={`${Math.round(((d.completed ?? 0) / students) * 100)}%`} label="finished" />
        <Mini value={asked.length} label="questions" />
      </div>

      <section className="mt-3 rounded-2xl bg-[var(--accent-soft)] px-3.5 py-3" aria-label="Aria's reading" data-insights-ai="">
        <p className="flex items-center gap-1.5 text-[0.82rem] font-semibold"><Sparkles size={14} className="text-[var(--accent)]" aria-hidden="true" /> Aria&apos;s reading</p>
        {d.ai ? (
          <>
            <p className="mt-1.5 text-[0.86rem] leading-relaxed">{d.ai.summary}</p>
            {d.ai.groups.length > 0 && (
              <ul className="mt-2.5 flex flex-col gap-1.5">
                {d.ai.groups.map((g, i) => (
                  <li key={i} className="rounded-xl bg-[var(--surface)] px-3 py-2">
                    <p className="flex items-center gap-2 text-[0.84rem] font-semibold"><span className="min-w-0 flex-1">{g.theme}</span><Chip tone="accent">{g.count}</Chip></p>
                    {g.examples[0] && <p className="mt-0.5 truncate text-[0.76rem] italic text-[var(--text-muted)]">“{g.examples[0]}”</p>}
                    {g.boards.length > 0 && <p className="mt-1 flex flex-wrap gap-1">{g.boards.map((b) => <button key={b} type="button" onClick={() => onPlayBoard?.(b)} className="rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[0.7rem] font-semibold hover:bg-[var(--accent)] hover:text-[var(--accent-on)]">Board {b + 1}</button>)}</p>}
                  </li>
                ))}
              </ul>
            )}
            {!d.aiFresh && <p className="mt-2 text-[0.74rem] text-[var(--text-muted)]">New answers came in since Aria read it ({shortDate(d.ai.at)}).</p>}
          </>
        ) : <p className="mt-1 text-[0.84rem] text-[var(--text-muted)]">Aria can group what your students asked and got wrong into a few themes.</p>}
        {error && <p role="alert" className="mt-2 text-[0.8rem] text-[var(--danger)]">{error}</p>}
        <div className="mt-2.5 flex flex-wrap gap-2">
          {(!d.ai || !d.aiFresh) && (
            <button type="button" onClick={() => void read()} disabled={reading} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1.5 text-[0.8rem] font-semibold text-[var(--accent-on)] disabled:opacity-60" data-insights-read="">
              {reading ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : d.ai ? <RefreshCw size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />} {reading ? "Reading…" : d.ai ? "Read again" : "Ask Aria to read it"}
            </button>
          )}
          {d.reteach && (
            <button type="button" onClick={reteach} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[0.8rem] font-semibold hover:border-[var(--accent)]" title={d.reteach} data-insights-reteach="">Make a re-teach lesson <ArrowRight size={13} aria-hidden="true" /></button>
          )}
        </div>
      </section>

      <Section title="Where they stopped" icon={<TrendingDown size={14} aria-hidden="true" />}>
        {d.drop && d.drop.lost > 0 && <p className="mb-2 flex items-start gap-1.5 rounded-xl bg-[var(--warning-soft)] px-2.5 py-1.5 text-[0.78rem]"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden="true" /><span><b>{d.drop.lost}</b> stopped before board {d.drop.index + 1}, “{boards[d.drop.index]?.title}”.</span></p>}
        <ol className="flex flex-col gap-1" data-insights-funnel="">
          {boards.map((b) => (
            <li key={b.index}>
              <button type="button" onClick={() => onPlayBoard?.(b.index)} className={cx("w-full rounded-lg px-2 py-1 text-left hover:bg-[var(--surface-2)]", d.drop?.index === b.index && "bg-[var(--warning-soft)]")}>
                <span className="flex items-center gap-2 text-[0.78rem]"><span className="w-5 shrink-0 tabular-nums text-[var(--text-faint)]">{b.index + 1}</span><span className="min-w-0 flex-1 truncate">{b.title}</span>{b.asked > 0 && <span className="inline-flex items-center gap-0.5 text-[var(--accent)]"><MessageCircleQuestion size={11} aria-hidden="true" />{b.asked}</span>}<span className="w-7 shrink-0 text-right tabular-nums text-[var(--text-muted)]">{b.reached}</span></span>
                <span className="ml-7 mt-1 block"><Bar value={(b.reached / max) * 100} /></span>
              </button>
            </li>
          ))}
        </ol>
      </Section>

      <Section title={`What they asked Aria (${asked.length})`} icon={<MessageCircleQuestion size={14} aria-hidden="true" />}>
        {!asked.length ? <p className="text-[0.8rem] text-[var(--text-muted)]">No questions yet.</p> : (
          <ul className="flex flex-col gap-1.5" data-insights-asked="">
            {asked.slice(0, 30).map((a, i) => (
              <li key={i} className="flex items-start gap-2 rounded-xl px-1.5 py-1">
                <Initials name={a.name} size={22} />
                <div className="min-w-0 flex-1"><p className="text-[0.82rem] leading-snug">{a.question}</p><p className="text-[0.7rem] text-[var(--text-muted)]">{a.name} · board {a.index + 1} · {shortDate(a.at)}</p></div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {hardChecks.length > 0 && (
        <Section title="Checks they got wrong" icon={<AlertTriangle size={14} aria-hidden="true" />}>
          <ul className="flex flex-col gap-1.5">
            {hardChecks.map((b) => (
              <li key={b.index} className="rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5 text-[0.8rem]">
                <p className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">Board {b.index + 1}: {b.title}</span><span className="tabular-nums text-[var(--danger)]">{b.wrong} wrong</span><span className="tabular-nums text-[var(--success)]">{b.right} right</span></p>
                {b.wrongQuestions[0] && <p className="mt-0.5 truncate text-[0.74rem] text-[var(--text-muted)]">{b.wrongQuestions[0]}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {exercise.length > 0 && (
        <Section title={`Exercise (${d.submissions} marked)`} icon={<Sparkles size={14} aria-hidden="true" />}>
          <ul className="flex flex-col gap-2" data-insights-exercise="">
            {exercise.map((q) => (
              <li key={q.id}>
                <p className="flex items-center gap-2 text-[0.78rem]"><b className="text-[var(--accent)]">Q{q.n}</b><span className="min-w-0 flex-1 truncate">{q.stem.replace(/\$/g, "")}</span><span className="tabular-nums">{q.percent}%</span></p>
                <Bar value={q.percent ?? 0} tone="score" className="mt-1" />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

const Mini = ({ value, label }: { value: React.ReactNode; label: string }) => (
  <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-2"><p className="text-[1.15rem] font-bold leading-none tabular-nums">{value}</p><p className="mt-1 text-[0.7rem] text-[var(--text-muted)]">{label}</p></div>
);

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[0.8rem] font-semibold text-[var(--text-muted)]">{icon}{title}</h3>
      {children}
    </section>
  );
}
