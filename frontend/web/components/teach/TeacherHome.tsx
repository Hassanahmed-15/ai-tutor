"use client";

/**
 * THE TEACHER APP (/teach; lib/teach, owner 2026-12-10: "a completely different interface for teachers… chat type").
 * Like Claude: a sidebar with the teacher's lessons (New lesson, Narrate my slides, their voice, "Use Aria as a
 * student"), and the main area a chat with Aria — "What are we teaching today?" — where a topic is typed or a PDF,
 * slides or photos are added. A topic or a file for a lesson opens the planning chat right there (then the build and
 * the Lesson Studio); slides can instead be narrated exactly as made. The first visit is a short chat too: the name
 * students know them by, their subject, and whether lessons should be in their own voice.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ArrowUp, Check, Copy, GraduationCap, Loader2, LogOut, Menu, Mic, Paperclip, Plus, Presentation, Settings, Users, X } from "lucide-react";
import { ChatPlanner } from "@/components/planner/ChatPlanner";
import type { AttachInput } from "@/components/planner/types";
import { useAuth } from "@/components/auth/AuthGate";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { AriaMark } from "@/components/brand/AriaMark";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import { setTeachBuild } from "@/lib/teach/handoff";
import { lessonVoiceKey, type TeacherProfile, type TeachLesson } from "@/lib/teach/types";
import { VoiceCloneDialog } from "./VoiceCloneDialog";
import { SlidesDialog } from "./SlidesDialog";

type Row = TeachLesson & { students: number; averagePercent: number };
type Plan = { text?: string; attachment?: AttachInput; key: number };

const SUGGESTIONS = ["Photosynthesis for Grade 8", "Solving quadratic equations, with worked examples", "Causes of the First World War", "Loops in Python for beginners"];

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function TeacherHome() {
  const { profile: learner, openSettings } = useAuth();
  const [profile, setProfile] = useState<TeacherProfile | null | undefined>(undefined);
  const [suggested, setSuggested] = useState("");
  const [lessons, setLessons] = useState<Row[] | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [slides, setSlides] = useState<{ file?: File } | null>(null);
  const [cloning, setCloning] = useState(false);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/teach/profile").then((r) => r.json()).then((d) => { setProfile(d.profile ?? null); setSuggested(d.suggestedName ?? ""); }).catch(() => setError("Teacher mode could not be loaded."));
    fetch("/api/teach/lessons").then((r) => r.json()).then((d) => setLessons(d.lessons ?? [])).catch(() => setLessons([]));
  }, []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  const startPlan = (p: Omit<Plan, "key">) => { setMenu(false); setPlan({ ...p, key: Date.now() }); };
  const studentView = () => { try { window.sessionStorage.setItem("aria.asStudent", "1"); } catch { /* the link still goes */ } window.location.assign("/"); };

  if (profile === undefined) return <div className="grid h-[100dvh] place-items-center bg-[var(--page)]"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (profile === null) return <Onboarding suggested={suggested} onDone={(p, wantsVoice) => { setProfile(p); if (wantsVoice) setCloning(true); }} />;

  const sidebar = (
    <aside className="flex h-full w-[284px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] text-[var(--text)]" aria-label="Your teaching" data-teach-sidebar="">
      <div className="flex items-center gap-2 px-4 pb-3 pt-4">
        <AriaMark size={28} label="Aria" />
        <span className="flex-1 text-[0.98rem] font-semibold">Aria <span className="text-[var(--accent)]">for teachers</span></span>
        <button type="button" onClick={() => setMenu(false)} className="grid size-8 place-items-center rounded-full hover:bg-[var(--surface-2)] lg:hidden" aria-label="Close the menu"><X size={16} aria-hidden="true" /></button>
      </div>
      <div className="flex flex-col gap-1.5 px-3">
        <button type="button" onClick={() => { setPlan(null); setMenu(false); }} className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-[0.92rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-teach-new=""><Plus size={16} aria-hidden="true" /> New lesson</button>
        <button type="button" onClick={() => { setSlides({}); setMenu(false); }} className="flex items-center gap-2 rounded-xl px-3 py-2 text-[0.9rem] hover:bg-[var(--surface-2)]" data-teach-slides=""><Presentation size={16} className="text-[var(--text-muted)]" aria-hidden="true" /> Narrate my slides</button>
      </div>
      <p className="mx-4 mb-1 mt-4 text-[0.72rem] font-semibold uppercase tracking-wide text-[var(--text-faint)]">Your lessons</p>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!lessons && <Loader2 size={16} className="mx-auto mt-4 animate-spin text-[var(--text-muted)]" aria-label="Loading your lessons" />}
        {lessons && !lessons.length && <p className="px-3 py-2 text-[0.82rem] text-[var(--text-muted)]">Your lessons appear here.</p>}
        <ul className="flex flex-col gap-0.5">
          {lessons?.map((l) => (
            <li key={l.id}>
              <a href={`/teach/lesson/${encodeURIComponent(l.id)}`} className="block rounded-lg px-3 py-2 hover:bg-[var(--surface-2)]" data-teach-lesson={l.id} title={l.title}>
                <span className="flex items-center gap-1.5 text-[0.88rem]">{l.slides && <Presentation size={12} className="shrink-0 text-[var(--text-faint)]" aria-label="Narrated slides" />}<span className="truncate">{l.title}</span></span>
                <span className="mt-0.5 block text-[0.72rem] text-[var(--text-muted)]">{l.shareId ? `${l.students} student${l.students === 1 ? "" : "s"} · ${l.averagePercent}% watched` : "Not shared yet"}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t border-[var(--border)] px-3 py-3">
        <VoiceControl profile={profile} onChange={setProfile} onRecord={() => setCloning(true)} />
        <div className="mt-2 flex items-center gap-1">
          <button type="button" onClick={studentView} className="flex-1 rounded-lg px-2 py-1.5 text-left text-[0.8rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" data-teach-student-view="">Use Aria as a student</button>
          <button type="button" onClick={openSettings} className="grid size-8 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Account and settings" title="Account and settings"><Settings size={15} aria-hidden="true" /></button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="flex h-[100dvh] bg-[var(--page)] text-[var(--text)]" data-teacher-home="">
      <div className="hidden lg:flex">{sidebar}</div>
      {menu && (
        <>
          <button type="button" aria-label="Close the menu" onClick={() => setMenu(false)} className="fixed inset-0 z-40 bg-[var(--scrim)] lg:hidden" />
          <div className="fixed inset-y-0 left-0 z-50 flex lg:hidden">{sidebar}</div>
        </>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 lg:hidden">
          <button type="button" onClick={() => setMenu(true)} className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" aria-label="Your lessons" data-teach-menu=""><Menu size={18} aria-hidden="true" /></button>
          <span className="text-[0.95rem] font-semibold">Aria <span className="text-[var(--accent)]">for teachers</span></span>
        </div>
        {error && <p role="alert" className="px-4 py-2 text-[0.9rem] text-[var(--danger)]">{error}</p>}
        {plan ? (
          <div className="min-h-0 flex-1">
            <ChatPlanner
              key={plan.key}
              mode="lesson"
              title="Plan a lesson for your class"
              initialText={plan.text}
              initialAttachment={plan.attachment}
              learner={(learner as { learner?: unknown } | null)?.learner ?? undefined}
              onExit={() => setPlan(null)}
              onReady={(result) => { setTeachBuild(result, lessonVoiceKey(profile)); window.location.assign("/teach/build"); }}
            />
          </div>
        ) : (
          <Composer name={profile.displayName} lessons={lessons ?? []} onPlan={startPlan} onSlides={(file) => setSlides({ file })} />
        )}
      </main>
      {slides && <SlidesDialog initialFile={slides.file} onClose={() => setSlides(null)} />}
      {cloning && <VoiceCloneDialog onClose={() => setCloning(false)} onDone={(p) => { setProfile(p); setCloning(false); }} />}
    </div>
  );
}

/** The main area: Aria asks what to teach; a topic, or a file (a lesson from it, or the slides narrated as made). */
function Composer({ name, lessons, onPlan, onSlides }: { name: string; lessons: Row[]; onPlan: (p: { text?: string; attachment?: AttachInput }) => void; onSlides: (file: File) => void }) {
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
    <div className="min-h-0 flex-1 overflow-y-auto" data-teach-composer="">
      <div className="mx-auto flex w-full max-w-[760px] flex-col px-4 pb-10 pt-[min(14vh,120px)] sm:px-6">
        <div className="flex items-center gap-3">
          <span className="size-12 shrink-0" aria-hidden="true"><DotAvatar state="idle" still className="h-full w-full" /></span>
          <p className="text-[0.95rem] text-[var(--text-muted)]">{greeting()}, {name}</p>
        </div>
        <h1 className="mt-3 text-[2rem] font-bold leading-tight tracking-[-0.02em] sm:text-[2.5rem]">What are we teaching today?</h1>
        <div className="mt-6 rounded-[24px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 pb-3 pt-3.5 shadow-[0_20px_44px_-30px_var(--accent)] focus-within:border-[var(--accent)]">
          {file && (
            <div className="mb-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5" data-teach-file="">
              <p className="flex items-center gap-2 text-[0.88rem]"><Paperclip size={14} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" onClick={() => setFile(null)} className="text-[var(--text-muted)] hover:text-[var(--text)]" aria-label="Remove the file"><X size={15} aria-hidden="true" /></button></p>
              {slideLike && (
                <div className="mt-2 flex flex-wrap gap-2 text-[0.82rem]">
                  <button type="button" onClick={() => onSlides(file)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)] px-3 py-1.5 font-semibold hover:bg-[var(--accent-soft)]" data-teach-file-slides=""><Presentation size={13} aria-hidden="true" /> Show my slides exactly, narrated</button>
                  <button type="button" onClick={() => onPlan({ text: draft.trim() || undefined, attachment: file })} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 hover:border-[var(--accent)]" data-teach-file-lesson="">Make a lesson from it</button>
                </div>
              )}
            </div>
          )}
          <label htmlFor="teach-box" className="sr-only">What are we teaching today?</label>
          <textarea id="teach-box" ref={boxRef} rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={file ? "Anything Aria should know? (optional)" : "A topic, a chapter, or what your class needs… e.g. “Photosynthesis for Grade 8”"} className="block max-h-[200px] w-full resize-none bg-transparent text-[1.02rem] leading-[1.5] outline-none placeholder:text-[var(--text-faint)]" />
          <div className="mt-2 flex items-center gap-1">
            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.85rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Add a PDF, slides or photos" data-teach-attach=""><Paperclip size={16} aria-hidden="true" /> <span className="hidden sm:inline">PDF, slides or photos</span></button>
            <VoicePromptButton baseText={draft} onTranscript={setDraft} title="Say it instead" className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" />
            <span className="flex-1" />
            <button type="button" onClick={send} disabled={!draft.trim() && !file} aria-label="Start" className="grid size-10 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-30" data-teach-send=""><ArrowUp size={18} strokeWidth={2.4} aria-hidden="true" /></button>
          </div>
          <input ref={fileRef} type="file" accept=".pdf,.ppt,.pptx,image/*" className="hidden" data-teach-file-input="" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(f); }} />
        </div>
        {!file && (
          <div className="mt-4 flex flex-wrap gap-2" aria-label="Ideas">
            {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => onPlan({ text: s })} className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-[0.85rem] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]">{s}</button>)}
          </div>
        )}
        {lessons.length > 0 && (
          <section className="mt-10" aria-label="Recent lessons">
            <h2 className="text-[0.8rem] font-semibold uppercase tracking-wide text-[var(--text-faint)]">Recent lessons</h2>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
              {lessons.slice(0, 4).map((l) => <LessonCard key={l.id} lesson={l} />)}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function LessonCard({ lesson }: { lesson: Row }) {
  const [copied, setCopied] = useState(false);
  const url = lesson.shareId ? `${typeof window !== "undefined" ? window.location.origin : ""}/l/${lesson.shareId}` : "";
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3" data-teach-card={lesson.id}>
      <a href={`/teach/lesson/${encodeURIComponent(lesson.id)}`} className="min-w-0">
        <span className="flex items-center gap-1.5 text-[0.95rem] font-semibold hover:underline">{lesson.slides && <Presentation size={14} className="shrink-0 text-[var(--accent)]" aria-label="Narrated slides" />}<span className="truncate">{lesson.title}</span></span>
        <span className="mt-0.5 block text-[0.78rem] text-[var(--text-muted)]">{lesson.shareId ? (lesson.changedSincePublish ? "Shared · changed since" : "Shared") : "Not shared yet"} · {new Date(lesson.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
      </a>
      <div className="mt-2 flex items-center gap-2">
        {lesson.shareId && <span className="inline-flex items-center gap-1 text-[0.78rem] text-[var(--text-muted)]"><Users size={13} aria-hidden="true" /> {lesson.students} · {lesson.averagePercent}%</span>}
        <span className="flex-1" />
        {lesson.shareId && <button type="button" onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); }} className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] px-2.5 py-1 text-[0.78rem] hover:border-[var(--accent)]">{copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}{copied ? "Copied" : "Copy link"}</button>}
      </div>
    </div>
  );
}

/** The first visit, as a chat: the name students know them by, their subject, and their own voice (or not). */
function Onboarding({ suggested, onDone }: { suggested: string; onDone: (p: TeacherProfile, wantsVoice: boolean) => void }) {
  const [step, setStep] = useState<"name" | "subject" | "voice" | "saving">("name");
  const [name, setName] = useState(suggested);
  const [subject, setSubject] = useState("");
  const [draft, setDraft] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  const said: Array<{ who: "aria" | "you"; text: string }> = [{ who: "aria", text: "Hi! I'm Aria, your teaching assistant. I'll turn your topics, PDFs and slides into lessons your class can watch, and show you how they did. First: what do your students call you?" }];
  if (step !== "name") said.push({ who: "you", text: name }, { who: "aria", text: `Nice to meet you, ${name}! Which subject do you teach? (You can skip this.)` });
  if (step === "voice" || step === "saving") said.push({ who: "you", text: subject || "Skip" }, { who: "aria", text: "Last one: do you want your lessons in your own voice? You read two short clips (about a minute) and I teach in your voice. Or I can use one of my voices; you can change this any time." });
  const finish = async (wantsVoice: boolean) => {
    setStep("saving");
    setError(null);
    try {
      const res = await fetch("/api/teach/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, subject }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save.");
      onDone(d.profile, wantsVoice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
      setStep("voice");
    }
  };
  const chip = "rounded-full border border-[var(--border-strong)] px-3.5 py-1.5 text-[0.9rem] hover:border-[var(--accent)]";
  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--page)] text-[var(--text)]" data-teach-setup="">
      <header className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
        <AriaMark size={26} label="Aria" />
        <span className="flex-1 text-[0.95rem] font-semibold">Aria <span className="text-[var(--accent)]">for teachers</span></span>
        <Link href="/" className="inline-flex items-center gap-1 text-[0.82rem] text-[var(--text-muted)] hover:text-[var(--text)]"><LogOut size={13} aria-hidden="true" /> Student app</Link>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5 px-4 py-8 sm:px-6">
          <GraduationCap size={30} className="text-[var(--accent)]" aria-hidden="true" />
          {said.map((m, i) => m.who === "aria" ? (
            <div key={i} className="flex items-start gap-3"><span className="size-9 shrink-0" aria-hidden="true">{i === said.length - 1 && <DotAvatar state="idle" still className="h-full w-full" />}</span><div><p className="mb-1 text-[0.78rem] font-semibold text-[var(--text-muted)]">Aria</p><p className="text-[1rem] leading-[1.6]">{m.text}</p></div></div>
          ) : (
            <div key={i} className="flex justify-end"><p className="max-w-[80%] rounded-[20px] rounded-br-md bg-[var(--surface-2)] px-4 py-2.5">{m.text}</p></div>
          ))}
          {step === "subject" && (
            <div className="ml-12 flex flex-wrap gap-2">
              {["Maths", "Science", "English", "Computer Science", "History", "Biology"].map((s) => <button key={s} type="button" onClick={() => { setSubject(s); setStep("voice"); }} className={chip}>{s}</button>)}
              <button type="button" onClick={() => { setSubject(""); setStep("voice"); }} className={`${chip} text-[var(--text-muted)]`}>Skip</button>
            </div>
          )}
          {step === "voice" && (
            <div className="ml-12 flex flex-wrap gap-2" data-teach-ask-voice="">
              <button type="button" onClick={() => void finish(true)} className="rounded-full bg-[var(--accent)] px-4 py-2 text-[0.9rem] font-semibold text-[var(--accent-on)]" data-teach-voice-yes=""><Mic size={14} className="mr-1 inline" aria-hidden="true" />Yes, record my voice</button>
              <button type="button" onClick={() => void finish(false)} className={chip} data-teach-voice-no="">Not now, use Aria&apos;s voice</button>
            </div>
          )}
          {step === "saving" && <Loader2 className="ml-12 animate-spin text-[var(--text-muted)]" aria-label="Saving" />}
          {error && <p role="alert" className="ml-12 text-[0.88rem] text-[var(--danger)]">{error}</p>}
        </div>
      </div>
      {(step === "name" || step === "subject") && (
        <div className="border-t border-[var(--border)] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
          <form onSubmit={(e) => { e.preventDefault(); const t = draft.trim(); if (!t) return; if (step === "name") { setName(t.slice(0, 60)); setDraft(""); setStep("subject"); } else { setSubject(t.slice(0, 60)); setDraft(""); setStep("voice"); } }} className="mx-auto flex w-full max-w-[680px] items-center gap-2 rounded-[22px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 focus-within:border-[var(--accent)]">
            <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder={step === "name" ? "e.g. Ms Ayesha" : "Your subject"} aria-label={step === "name" ? "The name your students call you" : "Your subject"} className="min-w-0 flex-1 bg-transparent px-1 py-1 text-[1rem] outline-none placeholder:text-[var(--text-faint)]" data-teach-setup-input="" />
            <button type="submit" disabled={!draft.trim()} aria-label="Send" className="grid size-9 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-30"><ArrowUp size={17} aria-hidden="true" /></button>
          </form>
        </div>
      )}
    </div>
  );
}

/** The voice the teacher's lessons speak in (their own once recorded, or one of Aria's), in the sidebar. */
function VoiceControl({ profile, onChange, onRecord }: { profile: TeacherProfile; onChange: (p: TeacherProfile) => void; onRecord: () => void }) {
  const [voices, setVoices] = useState<Array<{ key: string; label: string; hint: string }>>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/voices").then((r) => r.json()).then((d) => setVoices(d.voices ?? [])).catch(() => undefined); }, []);
  const current = profile.lessonVoice === "own" && profile.voice ? "own" : profile.lessonVoice ?? "aria";
  const post = async (url: string, init: RequestInit) => {
    setBusy(true);
    try {
      const res = await fetch(url, init);
      const d = await res.json().catch(() => null);
      if (res.ok && d?.profile) onChange(d.profile);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-xl bg-[var(--page)] px-3 py-2.5" data-teach-voice-card="">
      <p className="flex items-center gap-1.5 text-[0.78rem] font-semibold text-[var(--text-muted)]"><Mic size={13} aria-hidden="true" /> Lessons speak in</p>
      <select value={current} disabled={busy} onChange={(e) => void post("/api/teach/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lessonVoice: e.target.value }) })} className="mt-1.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-[0.85rem]" aria-label="Voice for your lessons" data-teach-voice-select="">
        {profile.voice && <option value="own">My own voice</option>}
        {(voices.length ? voices : [{ key: "aria", label: "Aria", hint: "" }]).map((v) => <option key={v.key} value={v.key}>{v.label}{v.hint ? ` (${v.hint})` : ""}</option>)}
      </select>
      <div className="mt-1.5 flex items-center gap-2 text-[0.78rem]">
        <button type="button" onClick={onRecord} disabled={busy} className="font-semibold text-[var(--accent)] hover:underline" data-teach-voice-record="">{profile.voice ? "Record again" : "Record my voice"}</button>
        {profile.voice && <button type="button" onClick={() => void post("/api/teach/voice", { method: "DELETE" })} disabled={busy} className="text-[var(--text-muted)] hover:underline">Stop using it</button>}
      </div>
    </div>
  );
}
