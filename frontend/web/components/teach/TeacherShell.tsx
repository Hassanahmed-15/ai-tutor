"use client";

/**
 * THE TEACHER APP'S FRAME (owner 2026-12-10: "make this UI exceptional"; lib/teach). A sidebar like Claude's — New
 * lesson, then Home · Lessons · Classes · School, the teacher's recent lessons, their voice — and the page on the right.
 * "New lesson" (or a re-teach brief from a lesson's Insights) opens the planning chat right in the page, from anywhere.
 * The first visit is the short setup chat (name, subject, own voice). Every teacher page sits in this frame.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUp, BookOpen, GraduationCap, Home, Loader2, LogOut, Menu, Mic, Plus, Presentation, School, Settings, Users, X } from "lucide-react";
import { ChatPlanner } from "@/components/planner/ChatPlanner";
import type { AttachInput } from "@/components/planner/types";
import { useAuth } from "@/components/auth/AuthGate";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { AriaMark } from "@/components/brand/AriaMark";
import { setTeachBuild } from "@/lib/teach/handoff";
import { lessonVoiceKey, type TeacherProfile, type TeachLesson } from "@/lib/teach/types";
import { VoiceCloneDialog } from "./VoiceCloneDialog";
import { SlidesDialog } from "./SlidesDialog";
import { MoodPicker } from "./MoodPicker";
import { moodOf, type VoiceMood } from "@/lib/teachers";
import { teacherTurn } from "./teacherTurn";
import { cx } from "./ui";

export type LessonRow = TeachLesson & { students: number; averagePercent: number };
export type PlanInput = { text?: string; attachment?: AttachInput };
export type Section = "home" | "lessons" | "vivas" | "classes" | "school";

type Ctx = {
  profile: TeacherProfile;
  setProfile: (p: TeacherProfile) => void;
  lessons: LessonRow[] | null;
  reloadLessons: () => void;
  startPlan: (p: PlanInput) => void;
  openSlides: (file?: File) => void;
  openVoice: () => void;
};
const TeacherCtx = createContext<Ctx | null>(null);
export const useTeacher = () => {
  const c = useContext(TeacherCtx);
  if (!c) throw new Error("useTeacher outside TeacherShell");
  return c;
};

/** A brief waiting to be planned (a lesson's Insights "Re-teach" sends the teacher home with it). */
export const BRIEF_KEY = "aria.teach.brief";

const NAV: Array<{ key: Section; label: string; href: string; icon: typeof Home }> = [
  { key: "home", label: "Home", href: "/teach", icon: Home },
  { key: "lessons", label: "Lessons", href: "/teach/lessons", icon: BookOpen },
  { key: "vivas", label: "Vivas", href: "/teach/vivas", icon: Mic },
  { key: "classes", label: "Classes", href: "/teach/classes", icon: Users },
  { key: "school", label: "School", href: "/teach/school", icon: School },
];

export function TeacherShell({ active, children }: { active: Section; children: ReactNode }) {
  const { profile: learner, openSettings } = useAuth();
  const [profile, setProfile] = useState<TeacherProfile | null | undefined>(undefined);
  const [suggested, setSuggested] = useState("");
  const [lessons, setLessons] = useState<LessonRow[] | null>(null);
  const [plan, setPlan] = useState<(PlanInput & { key: number }) | null>(null);
  const [slides, setSlides] = useState<{ file?: File } | null>(null);
  // This lesson's mood (owner 2026-12-14): the voice settings' mood until the teacher picks another while planning.
  const [planMood, setPlanMood] = useState<VoiceMood | null>(null);
  const [cloning, setCloning] = useState(false);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reloadLessons = useCallback(() => {
    fetch("/api/teach/lessons", { cache: "no-store" }).then((r) => r.json()).then((d) => setLessons(d.lessons ?? [])).catch(() => setLessons([]));
  }, []);
  useEffect(() => {
    queueMicrotask(() => {
      fetch("/api/teach/profile").then((r) => r.json()).then((d) => { setProfile(d.profile ?? null); setSuggested(d.suggestedName ?? ""); }).catch(() => setError("Teacher mode could not be loaded."));
      reloadLessons();
    });
  }, [reloadLessons]);
  // A re-teach brief from a lesson's Insights: planned at once.
  useEffect(() => {
    if (!profile) return;
    try {
      const brief = window.sessionStorage.getItem(BRIEF_KEY);
      if (brief) { window.sessionStorage.removeItem(BRIEF_KEY); queueMicrotask(() => setPlan({ text: brief, key: Date.now() })); }
    } catch { /* nothing waiting */ }
  }, [profile]);

  const startPlan = useCallback((p: PlanInput) => { setMenu(false); setPlanMood(null); setPlan({ ...p, key: Date.now() }); }, []);
  const studentView = () => { try { window.sessionStorage.setItem("aria.asStudent", "1"); } catch { /* the link still goes */ } window.location.assign("/"); };

  if (profile === undefined) return <div className="grid h-[100dvh] place-items-center bg-[var(--page)]"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (profile === null) return <Onboarding suggested={suggested} onDone={(p, wantsVoice) => { setProfile(p); if (wantsVoice) setCloning(true); }} />;

  const ctx: Ctx = { profile, setProfile, lessons, reloadLessons, startPlan, openSlides: (file) => setSlides({ file }), openVoice: () => setCloning(true) };
  const recent = (lessons ?? []).slice(0, 6);

  const sidebar = (
    <aside className="flex h-full w-[272px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar,var(--surface))] text-[var(--text)]" aria-label="Teacher menu" data-teach-sidebar="">
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-4">
        <AriaMark size={28} label="Aria" />
        <span className="flex-1 leading-tight"><span className="block text-[0.98rem] font-bold">Aria</span><span className="block text-[0.72rem] font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">for teachers</span></span>
        <button type="button" onClick={() => setMenu(false)} className="grid size-8 place-items-center rounded-full hover:bg-[var(--surface-2)] lg:hidden" aria-label="Close the menu"><X size={16} aria-hidden="true" /></button>
      </div>
      <div className="px-3">
        <button type="button" onClick={() => startPlan({})} className="flex w-full items-center gap-2 rounded-2xl bg-[var(--accent)] px-3.5 py-2.5 text-[0.92rem] font-semibold text-[var(--accent-on)] shadow-[0_12px_26px_-16px_var(--accent)] transition hover:bg-[var(--accent-hover)]" data-teach-new=""><Plus size={17} aria-hidden="true" /> New lesson</button>
        <button type="button" onClick={() => { setSlides({}); setMenu(false); }} className="mt-1 flex w-full items-center gap-2 rounded-xl px-3.5 py-2 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--sidebar-hover,var(--surface-2))] hover:text-[var(--text)]" data-teach-slides=""><Presentation size={16} aria-hidden="true" /> Narrate my slides</button>
      </div>
      <nav className="mt-4 flex flex-col gap-0.5 px-3" aria-label="Sections">
        {NAV.map((n) => (
          <Link key={n.key} href={n.href} onClick={() => { setPlan(null); setMenu(false); }} aria-current={active === n.key && !plan ? "page" : undefined} className={cx("flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[0.92rem] font-medium transition", active === n.key && !plan ? "bg-[var(--accent-soft)] text-[var(--text)]" : "text-[var(--text-muted)] hover:bg-[var(--sidebar-hover,var(--surface-2))] hover:text-[var(--text)]")} data-teach-nav={n.key}>
            <n.icon size={17} className={active === n.key && !plan ? "text-[var(--accent)]" : ""} aria-hidden="true" />{n.label}
          </Link>
        ))}
      </nav>
      <p className="mx-6 mb-1 mt-6 text-[0.7rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-faint)]">Recent</p>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {!lessons && <Loader2 size={16} className="mx-auto mt-3 animate-spin text-[var(--text-muted)]" aria-label="Loading your lessons" />}
        {lessons && !lessons.length && <p className="px-3.5 py-1 text-[0.82rem] text-[var(--text-faint)]">Your lessons will show here.</p>}
        <ul className="flex flex-col gap-0.5">
          {recent.map((l) => (
            <li key={l.id}>
              <a href={`/teach/lesson/${encodeURIComponent(l.id)}`} className="flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[0.85rem] text-[var(--text-muted)] hover:bg-[var(--sidebar-hover,var(--surface-2))] hover:text-[var(--text)]" data-teach-lesson={l.id} title={l.title}>
                {l.slides ? <Presentation size={13} className="shrink-0 opacity-70" aria-hidden="true" /> : <span className="size-1.5 shrink-0 rounded-full" style={{ background: l.shareId ? "var(--success)" : "var(--text-faint)" }} aria-hidden="true" />}
                <span className="truncate">{l.title}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t border-[var(--border)] px-3 py-3">
        <VoiceControl profile={profile} onChange={setProfile} onRecord={() => setCloning(true)} />
        <div className="mt-2 flex items-center gap-1">
          <button type="button" onClick={studentView} className="flex-1 rounded-lg px-2 py-1.5 text-left text-[0.8rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" data-teach-student-view="">Student view</button>
          <button type="button" onClick={openSettings} className="grid size-8 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Account and settings" title="Account and settings"><Settings size={15} aria-hidden="true" /></button>
        </div>
      </div>
    </aside>
  );

  return (
    <TeacherCtx.Provider value={ctx}>
      <div className="teach-ui flex h-[100dvh] bg-[var(--page)] text-[var(--text)]" data-teacher-home="" data-teach-section={active}>
        <div className="hidden lg:flex">{sidebar}</div>
        {menu && (
          <>
            <button type="button" aria-label="Close the menu" onClick={() => setMenu(false)} className="fixed inset-0 z-40 bg-[var(--scrim)] lg:hidden" />
            <div className="fixed inset-y-0 left-0 z-50 flex lg:hidden">{sidebar}</div>
          </>
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 lg:hidden">
            <button type="button" onClick={() => setMenu(true)} className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" aria-label="Menu" data-teach-menu=""><Menu size={18} aria-hidden="true" /></button>
            <span className="flex-1 text-[0.95rem] font-semibold">Aria <span className="text-[var(--accent)]">for teachers</span></span>
            <button type="button" onClick={() => startPlan({})} className="grid size-9 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)]" aria-label="New lesson"><Plus size={17} aria-hidden="true" /></button>
          </div>
          {error && <p role="alert" className="px-4 py-2 text-[0.9rem] text-[var(--danger)]">{error}</p>}
          {plan ? (
            <div className="teach-ui-off flex min-h-0 flex-1 flex-col">
              <div className="teach-ui border-b border-[var(--border)] px-4 py-2" data-teach-plan-mood="">
                <MoodPicker size="sm" label="Voice mood for this lesson" value={planMood ?? moodOf(profile?.voiceMood).key} onChange={setPlanMood} />
              </div>
              <div className="min-h-0 flex-1">
              <ChatPlanner
                key={plan.key}
                mode="lesson"
                speakerName={profile?.lessonVoice === "own" && profile.voice && profile.displayName?.trim() ? profile.displayName.trim() : undefined}
                turn={teacherTurn}
                title="Plan a lesson for your class"
                greeting="What are you teaching? Give me the topic and the class, or add your notes or slides."
                placeholder="e.g. Photosynthesis for Grade 9, 20 minutes"
                initialText={plan.text}
                initialAttachment={plan.attachment}
                learner={(learner as { learner?: unknown } | null)?.learner ?? undefined}
                onExit={() => setPlan(null)}
                onReady={(result) => { setTeachBuild(result, lessonVoiceKey(profile, planMood)); window.location.assign("/teach/build"); }}
              />
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          )}
        </main>
        {slides && <SlidesDialog initialFile={slides.file} defaultMood={moodOf(profile?.voiceMood).key} onClose={() => setSlides(null)} />}
        {cloning && <VoiceCloneDialog onClose={() => setCloning(false)} onDone={(p) => { setProfile(p); setCloning(false); }} />}
      </div>
    </TeacherCtx.Provider>
  );
}

/** A page's width and padding inside the frame. */
export function PageBody({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx("mx-auto w-full px-4 pb-16 pt-6 sm:px-8 sm:pt-10", wide ? "max-w-[1180px]" : "max-w-[1040px]")}>{children}</div>;
}

/** The first visit, as a chat: the name students know them by, their subject, and their own voice (or not). */
function Onboarding({ suggested, onDone }: { suggested: string; onDone: (p: TeacherProfile, wantsVoice: boolean) => void }) {
  const [step, setStep] = useState<"name" | "subject" | "voice" | "saving">("name");
  const [name, setName] = useState(suggested);
  const [subject, setSubject] = useState("");
  const [draft, setDraft] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  const said: Array<{ who: "aria" | "you"; text: string }> = [{ who: "aria", text: "Hi! I'm Aria. What do your students call you?" }];
  if (step !== "name") said.push({ who: "you", text: name }, { who: "aria", text: `Nice to meet you, ${name}! What do you teach?` });
  if (step === "voice" || step === "saving") said.push({ who: "you", text: subject || "Skip" }, { who: "aria", text: "Should your lessons use your own voice? It takes one minute to record." });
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
    <div className="teach-ui flex h-[100dvh] flex-col bg-[var(--page)] text-[var(--text)]" data-teach-setup="">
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
              <button type="button" onClick={() => void finish(true)} className="rounded-full bg-[var(--accent)] px-4 py-2 text-[0.9rem] font-semibold text-[var(--accent-on)]" data-teach-voice-yes=""><Mic size={14} className="mr-1 inline" aria-hidden="true" />Yes, record it</button>
              <button type="button" onClick={() => void finish(false)} className={chip} data-teach-voice-no="">Not now</button>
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
  // One line until opened (owner 2026-12-12: the sidebar was too much for a new teacher).
  const [open, setOpen] = useState(false);
  const mood = moodOf(profile.voiceMood);
  const name = `${current === "own" ? "My own voice" : (voices.find((v) => v.key === current)?.label ?? "Aria")}${mood.key === "normal" ? "" : ` · ${mood.label}`}`;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-2 rounded-2xl bg-[var(--page)] px-3 py-2.5 text-left text-[0.84rem] hover:bg-[var(--surface-2)]" data-teach-voice-card="" aria-expanded="false">
        <Mic size={14} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate"><span className="text-[var(--text-muted)]">Voice: </span><b className="font-semibold">{name}</b></span>
        <span className="text-[0.76rem] font-semibold text-[var(--accent)]">Change</span>
      </button>
    );
  }
  return (
    <div className="rounded-2xl bg-[var(--page)] px-3 py-2.5" data-teach-voice-card="" aria-expanded="true">
      <p className="flex items-center gap-1.5 text-[0.76rem] font-semibold text-[var(--text-muted)]"><Mic size={13} aria-hidden="true" /> <span className="flex-1">Voice for your lessons</span><button type="button" onClick={() => setOpen(false)} className="font-semibold text-[var(--accent)]">Done</button></p>
      <select value={current} disabled={busy} onChange={(e) => void post("/api/teach/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lessonVoice: e.target.value }) })} className="mt-1.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-[0.85rem]" aria-label="Voice for your lessons" data-teach-voice-select="">
        {profile.voice && <option value="own">My own voice</option>}
        {(voices.length ? voices : [{ key: "aria", label: "Aria", hint: "" }]).map((v) => <option key={v.key} value={v.key}>{v.label}{v.hint ? ` (${v.hint})` : ""}</option>)}
      </select>
      <div className="mt-2"><MoodPicker size="sm" value={mood.key} disabled={busy} onChange={(m) => void post("/api/teach/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voiceMood: m }) })} /></div>
      <div className="mt-1.5 flex items-center gap-2 text-[0.78rem]">
        <button type="button" onClick={onRecord} disabled={busy} className="font-semibold text-[var(--accent)] hover:underline" data-teach-voice-record="">{profile.voice ? "Record again" : "Record my voice"}</button>
        {profile.voice && <button type="button" onClick={() => void post("/api/teach/voice", { method: "DELETE" })} disabled={busy} className="text-[var(--text-muted)] hover:underline">Stop using it</button>}
      </div>
    </div>
  );
}
