"use client";

/**
 * THE TEACHER'S HOME (/teach; owner 2026-12-10: "make this UI exceptional"). Aria asks what to teach (a topic, or a
 * PDF, slides or photos) — then what needs the teacher today: work to mark, what students asked Aria this week, and
 * what is due in their classes — then their classes and latest lessons. A new teacher sees three steps to start.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, CalendarClock, Check, ClipboardCheck, MessageCircleQuestion, Mic, Paperclip, Plus, Presentation, Users, X } from "lucide-react";
import type { AttachInput } from "@/components/planner/types";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import { PageBody, TeacherShell, useTeacher, type LessonRow } from "./TeacherShell";
import { LessonCard } from "./LessonCard";
import { Bar, Card, Chip, cx } from "./ui";

export type Overview = {
  toMark: number; toMarkLessons: Array<{ id: string; title: string; count: number }>;
  questions: number; questionLessons: Array<{ id: string; title: string; count: number }>;
  due: Array<{ code: string; className: string; title: string; lessonId: string; label: string; late: boolean; done: number; total: number }>;
  classes: number;
};
export type ClassCardData = { code: string; name: string; subject: string | null; students: number; assignments: number; late: number; watched: number; next: { title: string; label: string } | null };

const SUGGESTIONS = ["Photosynthesis", "Quadratic equations", "Loops in Python", "The French Revolution"];

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function TeacherHome() {
  return <TeacherShell active="home"><HomeBody /></TeacherShell>;
}

function HomeBody() {
  const { profile, lessons, startPlan, openSlides, reloadLessons } = useTeacher();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [classes, setClasses] = useState<ClassCardData[] | null>(null);
  useEffect(() => {
    fetch("/api/teach/overview", { cache: "no-store" }).then((r) => r.json()).then(setOverview).catch(() => setOverview(null));
    fetch("/api/teach/classes", { cache: "no-store" }).then((r) => r.json()).then((d) => setClasses(d.classes ?? [])).catch(() => setClasses([]));
  }, []);
  const fresh = lessons !== null && classes !== null && !lessons.length && !classes.length;
  return (
    <PageBody>
      <Composer name={profile.displayName} onPlan={startPlan} onSlides={openSlides} />
      <MakeRow onSlides={() => openSlides()} />
      {fresh ? <StartSteps /> : (
        <>
          <NeedsYou overview={overview} />
          <section className="mt-10" aria-label="Your classes">
            <SectionHead title="Your classes" href="/teach/classes" more="All classes" />
            {!classes ? <SkeletonRow /> : !classes.length ? (
              <Card className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="grid size-11 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Users size={20} aria-hidden="true" /></span>
                <div className="min-w-0 flex-1"><p className="font-semibold">Make your first class</p><p className="text-[0.86rem] text-[var(--text-muted)]">Students join once with a code; then you assign lessons with due dates.</p></div>
                <Link href="/teach/classes?new=1" className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.88rem] font-semibold text-[var(--accent-on)]"><Plus size={15} aria-hidden="true" /> New class</Link>
              </Card>
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">{classes.slice(0, 3).map((c) => <ClassCard key={c.code} c={c} />)}</div>
            )}
          </section>
          <section className="mt-10" aria-label="Recent lessons">
            <SectionHead title="Recent lessons" href="/teach/lessons" more="All lessons" />
            {!lessons ? <SkeletonRow /> : !lessons.length ? <p className="text-[0.9rem] text-[var(--text-muted)]">Your lessons will show here.</p> : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-3">{lessons.slice(0, 3).map((l: LessonRow) => <LessonCard key={l.id} lesson={l} onChanged={reloadLessons} />)}</div>
            )}
          </section>
        </>
      )}
    </PageBody>
  );
}

function SectionHead({ title, href, more }: { title: string; href: string; more: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between">
      <h2 className="text-[1.1rem] font-bold tracking-[-0.01em]">{title}</h2>
      <Link href={href} className="inline-flex items-center gap-1 text-[0.85rem] font-semibold text-[var(--accent)] hover:underline">{more} <ArrowRight size={14} aria-hidden="true" /></Link>
    </div>
  );
}

const SkeletonRow = () => <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[132px] animate-pulse rounded-[20px] bg-[var(--surface-2)]" />)}</div>;

export function ClassCard({ c }: { c: ClassCardData }) {
  return (
    <Link href={`/teach/classes/${c.code}`} className="group flex flex-col rounded-[20px] border border-[var(--border)] bg-[var(--surface)] px-5 py-4 transition hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-[var(--elev-1)]" data-teach-class-card={c.code}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[1.05rem] font-bold">{c.name}</p>
          <p className="text-[0.8rem] text-[var(--text-muted)]">{c.subject ? `${c.subject} · ` : ""}{c.students} {c.students === 1 ? "student" : "students"}</p>
        </div>
        <span className="rounded-lg bg-[var(--surface-2)] px-2 py-1 font-mono text-[0.75rem] font-semibold tracking-[0.12em]">{c.code}</span>
      </div>
      <div className="mt-4 flex-1">
        {c.next ? (
          <p className="flex items-center gap-1.5 text-[0.84rem]"><CalendarClock size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /><span className="truncate">{c.next.title}</span><span className="shrink-0 text-[var(--text-muted)]">· {c.next.label.replace(/^Due /, "")}</span></p>
        ) : <p className="text-[0.84rem] text-[var(--text-muted)]">{c.assignments ? `${c.assignments} lesson${c.assignments === 1 ? "" : "s"} assigned` : "Nothing assigned yet"}</p>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Bar value={c.watched} className="flex-1" label="Average watched" />
        <span className="text-[0.75rem] tabular-nums text-[var(--text-muted)]">{c.watched}%</span>
        {c.late > 0 && <Chip tone="danger">{c.late} late</Chip>}
      </div>
    </Link>
  );
}

/** What needs the teacher today. */
function NeedsYou({ overview }: { overview: Overview | null }) {
  if (!overview) return <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[150px] animate-pulse rounded-[20px] bg-[var(--surface-2)]" />)}</div>;
  const calm = !overview.toMark && !overview.questions && !overview.due.length;
  if (calm) return (
    <Card className="mt-8 flex items-center gap-3 px-5 py-4" data-needs-you="calm">
      <span className="grid size-10 place-items-center rounded-full bg-[var(--success-soft)] text-[var(--success)]"><Check size={18} aria-hidden="true" /></span>
      <p className="text-[0.92rem]"><b>All caught up.</b> <span className="text-[var(--text-muted)]">Nothing to mark, and nothing due this week.</span></p>
    </Card>
  );
  return (
    <section className="mt-8" aria-label="Needs you" data-needs-you="">
      <h2 className="mb-3 text-[1.1rem] font-bold tracking-[-0.01em]">Needs you</h2>
      {/* Only what needs the teacher: a tile that would say 0 is left out (owner 2026-12-12: too much for a new teacher). */}
      <div className={cx("grid grid-cols-[minmax(0,1fr)] gap-3", [overview.toMark, overview.questions, overview.due.length].filter(Boolean).length > 1 ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {overview.toMark > 0 && <Tile icon={<ClipboardCheck size={18} aria-hidden="true" />} value={overview.toMark} label={overview.toMark === 1 ? "piece of work to mark" : "pieces of work to mark"} tone={overview.toMark ? "warn" : undefined}>
          {overview.toMarkLessons.slice(0, 3).map((l) => <TileLink key={l.id} href={`/teach/lesson/${encodeURIComponent(l.id)}?tab=students`} text={l.title} count={l.count} />)}
        </Tile>}
        {overview.questions > 0 && <Tile icon={<MessageCircleQuestion size={18} aria-hidden="true" />} value={overview.questions} label="questions asked to Aria this week" tone={overview.questions ? "accent" : undefined}>
          {overview.questionLessons.slice(0, 3).map((l) => <TileLink key={l.id} href={`/teach/lesson/${encodeURIComponent(l.id)}?tab=insights`} text={l.title} count={l.count} />)}
        </Tile>}
        {overview.due.length > 0 && <Tile icon={<CalendarClock size={18} aria-hidden="true" />} value={overview.due.length} label="due this week" tone={overview.due.some((d) => d.late) ? "danger" : undefined}>
          {overview.due.slice(0, 3).map((d) => (
            <Link key={`${d.code}-${d.lessonId}`} href={`/teach/classes/${d.code}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[0.82rem] hover:bg-[var(--surface-2)]">
              <span className="min-w-0 flex-1 truncate">{d.title} <span className="text-[var(--text-muted)]">· {d.className}</span></span>
              <span className={cx("shrink-0 tabular-nums", d.late ? "text-[var(--danger)]" : "text-[var(--text-muted)]")}>{d.done}/{d.total}</span>
            </Link>
          ))}
        </Tile>}
      </div>
    </section>
  );
}

function Tile({ icon, value, label, tone, children }: { icon: ReactNode; value: number; label: string; tone?: "warn" | "accent" | "danger"; children?: ReactNode }) {
  const t = tone === "warn" ? "bg-[var(--warning-soft)] text-[var(--warning)]" : tone === "danger" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : tone === "accent" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--surface-2)] text-[var(--text-muted)]";
  return (
    <Card className="flex flex-col px-4 pb-3 pt-4">
      <div className="flex items-center gap-3">
        <span className={cx("grid size-10 place-items-center rounded-2xl", t)}>{icon}</span>
        <div className="min-w-0"><p className="text-[1.6rem] font-bold leading-none tabular-nums">{value}</p><p className="mt-1 text-[0.78rem] text-[var(--text-muted)]">{label}</p></div>
      </div>
      {children && <div className="mt-2 flex flex-col">{children}</div>}
    </Card>
  );
}

const TileLink = ({ href, text, count }: { href: string; text: string; count: number }) => (
  <a href={href} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[0.82rem] hover:bg-[var(--surface-2)]"><span className="min-w-0 flex-1 truncate">{text}</span><span className="shrink-0 tabular-nums text-[var(--text-muted)]">{count}</span></a>
);

/** A new teacher's first three steps. */
function StartSteps() {
  const steps = [
    { n: 1, title: "Make a lesson", text: "Type a topic above, or add your PDF or slides. Aria builds it board by board." },
    { n: 2, title: "Make a class", text: "Students join once with a 6-letter code, from any phone.", href: "/teach/classes?new=1" },
    { n: 3, title: "Assign and watch", text: "Give the lesson a due date. See who watched, what they asked, and mark their work." },
  ];
  return (
    <section className="mt-10" aria-label="Get started" data-teach-start="">
      <h2 className="mb-3 text-[1.1rem] font-bold">Get started</h2>
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-3">
        {steps.map((s) => (
          <li key={s.n}>
            <Card className="h-full px-5 py-4">
              <span className="grid size-8 place-items-center rounded-full bg-[var(--accent)] text-[0.85rem] font-bold text-[var(--accent-on)]">{s.n}</span>
              <p className="mt-3 font-semibold">{s.title}</p>
              <p className="mt-1 text-[0.86rem] text-[var(--text-muted)]">{s.text}</p>
              {s.href && <Link href={s.href} className="mt-2 inline-flex items-center gap-1 text-[0.85rem] font-semibold text-[var(--accent)]">New class <ArrowRight size={14} aria-hidden="true" /></Link>}
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * WHAT A TEACHER CAN MAKE, at a glance (owner 2026-12-12: "too complicated for a new user"): the box above makes a
 * lesson; these three are the other things — narrate their own slides, a viva, a class — one tap each.
 */
function MakeRow({ onSlides }: { onSlides: () => void }) {
  const item = "group flex items-center gap-3 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left transition hover:-translate-y-0.5 hover:border-[var(--border-strong)]";
  const icon = "grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]";
  return (
    <section className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3" aria-label="Make something else" data-teach-make="">
      <button type="button" onClick={onSlides} className={item} data-make-slides="">
        <span className={icon}><Presentation size={19} aria-hidden="true" /></span>
        <span className="min-w-0"><span className="block font-semibold">Narrate my slides</span><span className="block text-[0.82rem] text-[var(--text-muted)]">Your slides, explained by Aria</span></span>
      </button>
      <Link href="/teach/vivas?new=1" className={item} data-make-viva="">
        <span className={icon}><Mic size={19} aria-hidden="true" /></span>
        <span className="min-w-0"><span className="block font-semibold">Viva</span><span className="block text-[0.82rem] text-[var(--text-muted)]">Aria asks your questions out loud</span></span>
      </Link>
      <Link href="/teach/classes?new=1" className={item} data-make-class="">
        <span className={icon}><Users size={19} aria-hidden="true" /></span>
        <span className="min-w-0"><span className="block font-semibold">Class</span><span className="block text-[0.82rem] text-[var(--text-muted)]">Students join with a code</span></span>
      </Link>
    </section>
  );
}

/** Aria asks what to teach: a topic, or a file (a lesson from it, or the slides narrated as made). */
function Composer({ name, onPlan, onSlides }: { name: string; onPlan: (p: { text?: string; attachment?: AttachInput }) => void; onSlides: (file: File) => void }) {
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);
  const send = () => {
    const text = draft.trim();
    if (file) { onPlan({ text: text || undefined, attachment: file }); return; }
    if (text) onPlan({ text });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  const slideLike = file && (/\.pdf$/i.test(file.name) || file.type === "application/pdf");
  return (
    <div data-teach-composer="">
      <div className="flex items-center gap-3">
        <span className="size-11 shrink-0" aria-hidden="true"><DotAvatar state="idle" still className="h-full w-full" /></span>
        <p className="text-[0.95rem] text-[var(--text-muted)]">{greeting()}, {name}</p>
      </div>
      <h1 className="mt-3 text-[2rem] font-bold leading-[1.1] tracking-[-0.025em] sm:text-[2.6rem]">What are we teaching today?</h1>
      <div className="mt-6 rounded-[26px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 pb-3 pt-3.5 shadow-[0_24px_50px_-34px_var(--accent)] transition focus-within:border-[var(--accent)]">
        {file && (
          <div className="mb-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5" data-teach-file="">
            <p className="flex items-center gap-2 text-[0.88rem]"><Paperclip size={14} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" onClick={() => setFile(null)} className="text-[var(--text-muted)] hover:text-[var(--text)]" aria-label="Remove the file"><X size={15} aria-hidden="true" /></button></p>
            {slideLike && (
              <div className="mt-2 flex flex-wrap gap-2 text-[0.82rem]">
                <button type="button" onClick={() => onSlides(file)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)] px-3 py-1.5 font-semibold hover:bg-[var(--accent-soft)]" data-teach-file-slides=""><Presentation size={13} aria-hidden="true" /> Narrate my slides</button>
                <button type="button" onClick={() => onPlan({ text: draft.trim() || undefined, attachment: file })} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 hover:border-[var(--accent)]" data-teach-file-lesson="">Make a lesson</button>
              </div>
            )}
          </div>
        )}
        <label htmlFor="teach-box" className="sr-only">What are we teaching today?</label>
        <textarea id="teach-box" ref={boxRef} rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={file ? "Anything to add? (optional)" : "Type a topic, or add your PDF or slides"} className="block max-h-[200px] w-full resize-none bg-transparent text-[1.02rem] leading-[1.5] outline-none placeholder:text-[var(--text-faint)]" />
        <div className="mt-2 flex items-center gap-1">
          <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.85rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Add a PDF, slides or photos" data-teach-attach=""><Paperclip size={16} aria-hidden="true" /> <span className="hidden sm:inline">Add file</span></button>
          <VoicePromptButton baseText={draft} onTranscript={setDraft} title="Say it instead" className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" />
          <span className="flex-1" />
          <button type="button" onClick={send} disabled={!draft.trim() && !file} aria-label="Start" className="grid size-10 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] transition disabled:opacity-30" data-teach-send=""><ArrowUp size={18} strokeWidth={2.4} aria-hidden="true" /></button>
        </div>
        <input ref={fileRef} type="file" accept=".pdf,.ppt,.pptx,image/*" className="hidden" data-teach-file-input="" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(f); }} />
      </div>
      {!file && (
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Ideas">
          {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => onPlan({ text: s })} className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-[0.84rem] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]">{s}</button>)}
        </div>
      )}
    </div>
  );
}
