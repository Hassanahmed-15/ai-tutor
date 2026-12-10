"use client";

/**
 * A STUDENT'S CLASS (/c/[code]) and THEIR CLASSES (/c). Opening the teacher's join link shows the class and its teacher
 * with one Join button; once joined, the class's lessons in order of what is due, each with where the student is on it
 * (not started, watched some, done, exercise handed in or marked) and a button to start or go on.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarClock, CheckCircle2, GraduationCap, Loader2, Play, Users } from "lucide-react";
import { AriaMark } from "@/components/brand/AriaMark";
import { cleanCode, type DueState, type Mark } from "@/lib/teach/classRules";
import { Bar, Chip, cx, fieldClass } from "./ui";

type Item = { lessonId: string; shareId: string; title: string; dueAt?: string; dueLabel: string; mark: Mark };
type ClassView = { code: string; name: string; subject: string | null; teacherName: string; own?: boolean; joined?: boolean; students?: number; assignments: Item[] };

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="teach-ui min-h-[100dvh] bg-[var(--page)] text-[var(--text)]">
      <header className="mx-auto flex w-full max-w-[760px] items-center gap-2 px-5 py-4">
        <AriaMark size={26} label="Aria" />
        <Link href="/" className="flex-1 text-[0.95rem] font-semibold">Aria</Link>
        <Link href="/c" className="text-[0.85rem] font-semibold text-[var(--text-muted)] hover:text-[var(--text)]">My classes</Link>
      </header>
      <main className="mx-auto w-full max-w-[760px] px-5 pb-16">{children}</main>
    </div>
  );
}

const ORDER: Record<DueState, number> = { late: 0, "due-soon": 1, open: 2, "no-date": 3, done: 4 };
const sorted = (items: Item[]) => [...items].sort((a, b) => ORDER[a.mark.state] - ORDER[b.mark.state] || (Date.parse(a.dueAt ?? "9999") - Date.parse(b.dueAt ?? "9999")));

export function ClassJoin({ code }: { code: string }) {
  const [c, setC] = useState<ClassView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/c/${encodeURIComponent(code)}`, { cache: "no-store" });
    const d = await r.json().catch(() => null);
    if (!r.ok) { setError(d?.error || "This class could not be opened."); return; }
    setC(d);
  }, [code]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  const join = async () => {
    setJoining(true);
    const r = await fetch(`/api/c/${encodeURIComponent(code)}`, { method: "POST" });
    const d = await r.json().catch(() => null);
    if (!r.ok) { setError(d?.error || "You could not join."); setJoining(false); return; }
    await load();
    setJoining(false);
  };

  if (error) return <Frame><div className="mt-16 text-center"><p role="alert" className="text-[1.05rem]">{error}</p><Link href="/c" className="mt-4 inline-block font-semibold text-[var(--accent)]">Enter a class code</Link></div></Frame>;
  if (!c) return <Frame><Loader2 className="mx-auto mt-24 animate-spin text-[var(--text-muted)]" aria-label="Loading" /></Frame>;
  if (c.own) return <Frame><div className="mt-16 text-center"><p className="text-[1.05rem]">This is your own class, {c.name}.</p><Link href={`/teach/classes/${c.code}`} className="mt-4 inline-block font-semibold text-[var(--accent)]">Open it in Teacher mode</Link></div></Frame>;
  if (!c.joined) return (
    <Frame>
      <div className="mt-10 rounded-[28px] border border-[var(--border)] bg-[var(--surface)] px-6 py-9 text-center" data-class-join="">
        <span className="mx-auto grid size-16 place-items-center rounded-3xl bg-[var(--accent-soft)] text-[var(--accent)]"><GraduationCap size={30} aria-hidden="true" /></span>
        <p className="mt-5 text-[0.92rem] text-[var(--text-muted)]">{c.teacherName} invited you to</p>
        <h1 className="mt-1 text-[2rem] font-bold leading-tight tracking-[-0.02em]">{c.name}</h1>
        <p className="mt-2 text-[0.9rem] text-[var(--text-muted)]">{c.subject ? `${c.subject} · ` : ""}<Users size={13} className="inline" aria-hidden="true" /> {c.students ?? 0} joined</p>
        <button type="button" onClick={() => void join()} disabled={joining} className="mt-7 inline-flex w-full max-w-[320px] items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3 text-[1rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-60" data-class-join-go="">
          {joining ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />} Join the class
        </button>
        <p className="mt-3 text-[0.8rem] text-[var(--text-faint)]">Your teacher will see the lessons you watch and the work you hand in.</p>
      </div>
    </Frame>
  );
  return (
    <Frame>
      <ClassBlock c={c} />
    </Frame>
  );
}

function ClassBlock({ c }: { c: ClassView }) {
  const items = sorted(c.assignments);
  const todo = items.filter((i) => i.mark.state !== "done").length;
  return (
    <section className="mt-6" data-class-view={c.code}>
      <p className="text-[0.85rem] text-[var(--text-muted)]">{c.teacherName}{c.subject ? ` · ${c.subject}` : ""}</p>
      <h1 className="text-[1.9rem] font-bold leading-tight tracking-[-0.02em]">{c.name}</h1>
      <p className="mt-1 text-[0.92rem] text-[var(--text-muted)]">{items.length ? (todo ? `${todo} to do` : "All done. Well done!") : "Nothing to do yet."}</p>
      <ul className="mt-5 flex flex-col gap-3">
        {items.map((i) => <AssignmentItem key={i.shareId} i={i} code={c.code} />)}
      </ul>
    </section>
  );
}

function AssignmentItem({ i, code }: { i: Item; code: string }) {
  const m = i.mark;
  const tone = m.state === "late" ? "danger" : m.state === "due-soon" ? "warn" : m.state === "done" ? "ok" : "plain";
  const action = m.completed ? "Watch again" : m.opened ? "Go on" : "Start";
  return (
    <li className={cx("rounded-[20px] border bg-[var(--surface)] px-5 py-4", m.state === "late" ? "border-[var(--danger)]/40" : "border-[var(--border)]")} data-class-item={i.shareId}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[1.02rem] font-semibold">{i.title}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Chip tone={tone}>{m.state === "done" ? <CheckCircle2 size={11} aria-hidden="true" /> : <CalendarClock size={11} aria-hidden="true" />}{m.state === "done" ? "Done" : i.dueLabel}</Chip>
            {m.exercise === "not-done" && <Chip>Exercise to do</Chip>}
            {m.exercise === "handed-in" && <Chip tone="accent">Exercise handed in</Chip>}
            {m.exercise === "marked" && m.score !== null && <Chip tone={m.score >= 70 ? "ok" : m.score >= 45 ? "warn" : "danger"}>Score {m.score}%</Chip>}
          </div>
        </div>
        <a href={`/l/${i.shareId}?c=${code}`} className={cx("inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[0.88rem] font-semibold", m.completed ? "border border-[var(--border-strong)] hover:border-[var(--accent)]" : "bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)]")} data-class-item-go="">{m.completed ? null : <Play size={14} aria-hidden="true" />}{action}</a>
      </div>
      {m.opened && !m.completed && <div className="mt-3 flex items-center gap-3"><Bar value={m.watched} className="flex-1" label="Watched" /><span className="text-[0.78rem] tabular-nums text-[var(--text-muted)]">{m.watched}%</span></div>}
    </li>
  );
}

/** /c: every class the student is in, and a box to join another with its code. */
export function MyClasses() {
  const [classes, setClasses] = useState<ClassView[] | null>(null);
  const [code, setCode] = useState("");
  useEffect(() => { fetch("/api/c", { cache: "no-store" }).then((r) => r.json()).then((d) => setClasses(d.classes ?? [])).catch(() => setClasses([])); }, []);
  const go = () => { const c = cleanCode(code); if (c) window.location.assign(`/c/${c}`); };
  return (
    <Frame>
      <h1 className="mt-6 text-[1.9rem] font-bold tracking-[-0.02em]">My classes</h1>
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="mt-4 flex gap-2" data-my-classes-join="">
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={7} placeholder="Class code, e.g. K7P2QX" className={cx(fieldClass, "font-mono tracking-[0.16em]")} aria-label="Class code" />
        <button type="submit" disabled={!cleanCode(code)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-[0.92rem] font-semibold text-[var(--accent-on)] disabled:opacity-40">Join <ArrowRight size={15} aria-hidden="true" /></button>
      </form>
      {!classes ? <Loader2 className="mx-auto mt-12 animate-spin text-[var(--text-muted)]" aria-label="Loading" /> : !classes.length ? (
        <p className="mt-10 text-center text-[0.95rem] text-[var(--text-muted)]">You are not in a class yet. Ask your teacher for the class code.</p>
      ) : classes.map((c) => <div key={c.code} className="mt-8 border-t border-[var(--border)] pt-2"><ClassBlock c={c} /></div>)}
    </Frame>
  );
}
