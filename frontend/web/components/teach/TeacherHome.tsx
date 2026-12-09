"use client";

/**
 * TEACHER MODE HOME (/teach; lib/teach, owner 2026-12-09). First visit: the name students will see. Then: New lesson
 * (the planning chat: a prompt, PDF, slides or phone photos; strictly from the pages or with Aria adding), and every
 * lesson the teacher made, each with its link and how many students opened it.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, GraduationCap, Link2, Loader2, Plus, Users } from "lucide-react";
import { ChatPlanner } from "@/components/planner/ChatPlanner";
import { useAuth } from "@/components/auth/AuthGate";
import { setTeachBuild } from "@/lib/teach/handoff";
import type { TeacherProfile, TeachLesson } from "@/lib/teach/types";

type Row = TeachLesson & { students: number; averagePercent: number };

export function TeacherHome() {
  const { profile: learner } = useAuth();
  const [profile, setProfile] = useState<TeacherProfile | null | undefined>(undefined);
  const [suggested, setSuggested] = useState("");
  const [lessons, setLessons] = useState<Row[] | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/teach/profile").then((r) => r.json()).then((d) => { setProfile(d.profile ?? null); setSuggested(d.suggestedName ?? ""); }).catch(() => setError("Teacher mode could not be loaded."));
    fetch("/api/teach/lessons").then((r) => r.json()).then((d) => setLessons(d.lessons ?? [])).catch(() => setLessons([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (planning) {
    return (
      <div className="h-[100dvh] bg-[var(--page)]">
        <ChatPlanner
          mode="lesson"
          title="Plan a lesson for your class"
          learner={(learner as { learner?: unknown } | null)?.learner ?? undefined}
          onExit={() => setPlanning(false)}
          onReady={(result) => { setTeachBuild(result); window.location.assign("/"); }}
        />
      </div>
    );
  }

  return (
    <main className="min-h-[100dvh] bg-[var(--page)] text-[var(--text)]" data-teacher-home="">
      <header className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"><ArrowLeft size={16} aria-hidden="true" /> Aria</Link>
        <h1 className="flex flex-1 items-center gap-2 text-[1.05rem] font-semibold"><GraduationCap size={19} className="text-[var(--accent)]" aria-hidden="true" /> Teacher mode</h1>
        {profile && <span className="hidden text-[0.85rem] text-[var(--text-muted)] sm:inline">Students see: <b className="text-[var(--text)]">{profile.displayName}</b></span>}
      </header>
      <div className="mx-auto w-full max-w-[880px] px-4 py-8 sm:px-8">
        {error && <p role="alert" className="mb-4 text-[var(--danger)]">{error}</p>}
        {profile === undefined && <div className="grid place-items-center py-20"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>}
        {profile === null && <Setup suggested={suggested} onDone={(p) => setProfile(p)} />}
        {profile && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-[1.9rem] font-bold tracking-[-0.02em]">Your lessons</h2>
                <p className="mt-1 text-[0.95rem] text-[var(--text-muted)]">Make a lesson from a topic, a PDF, your slides or photos of your notes, then share one link with your class.</p>
              </div>
              <button type="button" onClick={() => setPlanning(true)} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-teach-new="">
                <Plus size={17} aria-hidden="true" /> New lesson
              </button>
            </div>
            <div className="mt-8 grid gap-3">
              {!lessons && <Loader2 className="mx-auto animate-spin text-[var(--text-muted)]" aria-label="Loading your lessons" />}
              {lessons && !lessons.length && (
                <div className="rounded-2xl border border-dashed border-[var(--border-strong)] px-6 py-10 text-center text-[var(--text-muted)]">
                  No lessons yet. Press <b className="text-[var(--text)]">New lesson</b>: tell Aria the topic or add your file, and watch it being made.
                </div>
              )}
              {lessons?.map((l) => <LessonCard key={l.id} lesson={l} />)}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function LessonCard({ lesson }: { lesson: Row }) {
  const [copied, setCopied] = useState(false);
  const url = lesson.shareId ? `${typeof window !== "undefined" ? window.location.origin : ""}/l/${lesson.shareId}` : "";
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4" data-teach-lesson={lesson.id}>
      <a href={`/teach/lesson/${encodeURIComponent(lesson.id)}`} className="min-w-0 flex-1">
        <span className="block truncate text-[1.02rem] font-semibold hover:underline">{lesson.title}</span>
        <span className="mt-0.5 block text-[0.82rem] text-[var(--text-muted)]">
          {lesson.shareId ? (lesson.changedSincePublish ? "Shared · changed since (update the link in the studio)" : "Shared") : "Not shared yet"} · {new Date(lesson.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
        </span>
      </a>
      {lesson.shareId && (
        <span className="inline-flex items-center gap-1.5 text-[0.85rem] text-[var(--text-muted)]" title="Students who opened the link · average watched">
          <Users size={15} aria-hidden="true" /> {lesson.students} · {lesson.averagePercent}% watched
        </span>
      )}
      {lesson.shareId ? (
        <button type="button" onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); }} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]">
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copied" : "Copy link"}
        </button>
      ) : (
        <a href={`/teach/lesson/${encodeURIComponent(lesson.id)}`} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]"><Link2 size={14} aria-hidden="true" /> Open studio</a>
      )}
    </div>
  );
}

function Setup({ suggested, onDone }: { suggested: string; onDone: (p: TeacherProfile) => void }) {
  const [name, setName] = useState(suggested);
  const [school, setSchool] = useState("");
  const [subject, setSubject] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (suggested) queueMicrotask(() => setName((n) => n || suggested)); }, [suggested]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/teach/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, school, subject }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save.");
      onDone(d.profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };
  const field = "mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5 text-[1rem] outline-none focus:border-[var(--accent)]";
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mx-auto max-w-[520px] rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-7" data-teach-setup="">
      <GraduationCap size={30} className="text-[var(--accent)]" aria-hidden="true" />
      <h2 className="mt-3 text-[1.6rem] font-bold">Set up Teacher mode</h2>
      <p className="mt-1 text-[0.95rem] text-[var(--text-muted)]">Make lessons for your class and share them with one link. You will see who watched and how much.</p>
      <label className="mt-6 block text-[0.88rem] font-semibold">Your name, as students see it<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ms Ayesha" maxLength={60} required className={field} /></label>
      <label className="mt-4 block text-[0.88rem] font-semibold">School <span className="font-normal text-[var(--text-muted)]">(optional)</span><input value={school} onChange={(e) => setSchool(e.target.value)} maxLength={100} className={field} /></label>
      <label className="mt-4 block text-[0.88rem] font-semibold">Subject <span className="font-normal text-[var(--text-muted)]">(optional)</span><input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Chemistry" maxLength={60} className={field} /></label>
      {error && <p role="alert" className="mt-3 text-[0.9rem] text-[var(--danger)]">{error}</p>}
      <button type="submit" disabled={busy || !name.trim()} className="mt-6 w-full rounded-full bg-[var(--accent)] py-3 text-[1rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50">{busy ? "Saving…" : "Start teaching"}</button>
    </form>
  );
}
