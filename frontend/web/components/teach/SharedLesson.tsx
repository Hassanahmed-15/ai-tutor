"use client";

/**
 * A TEACHER'S LESSON, FROM ITS LINK (/l/[shareId]; lib/teach). The student (signed in) sees who shared it, starts it,
 * and watches it in the real player in the teacher's voice; each board they reach, and the end, is sent to the
 * teacher's report. Phase 2: the lesson's exercise — the practice paper (typed, or photos of their working), handed in
 * once, marked by Aria or the teacher; the marks show here once released. The teacher's own visit is a preview.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, ClipboardList, Loader2, Play, Volume2, X } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { LessonCover } from "@/components/teach/LessonCover";
import { coverBoard, lessonMinutes, lessonUnit } from "@/lib/teach/covers";
import { LessonPlayer } from "@/components/LessonPlayer";
import { ExamPaper, type Pages } from "@/components/practice/ExamPaper";
import { ExamResults } from "@/components/practice/ExamResults";
import type { Answers, ExamResult, StudentQuestion } from "@/components/practice/types";
import { forceVoice } from "@/lib/voiceChoice";
import type { Beat } from "@/lib/lessonContent";

type Exercise = { questions: StudentQuestion[]; marking: "ai" | "teacher" | "ai-review"; topic: string; level: string };
type SubStatus = "marking" | "to-review" | "to-mark" | "released" | "failed";
type Lesson = { shareId: string; title: string; teacherName: string; voice: string | null; beats: Beat[]; own: boolean; exercise: Exercise | null; submission: { status: SubStatus } | null };

export function SharedLesson({ shareId }: { shareId: string }) {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"intro" | "watching" | "done" | "exercise" | "handed-in" | "results">("intro");
  const [status, setStatus] = useState<SubStatus | null>(null);
  const [result, setResult] = useState<ExamResult | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const sent = useRef(new Set<number>());
  const askedSent = useRef(new Set<string>());
  // Opened from the student's class page (/c/<code>): a way back to it.
  const [fromClass] = useState(() => { try { const c = new URLSearchParams(window.location.search).get("c"); return c && /^[A-Z2-9]{6}$/.test(c) ? c : null; } catch { return null; } });

  useEffect(() => {
    const preview = (() => { try { return new URLSearchParams(window.location.search).get("preview") === "1"; } catch { return false; } })();
    fetch(`/api/l/${encodeURIComponent(shareId)}${preview ? "?preview=1" : ""}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "This lesson could not be opened."); return d as Lesson; })
      .then((d) => { setLesson(d); setStatus(d.submission?.status ?? null); forceVoice(d.voice, d.teacherName); })
      .catch((e) => setError(e instanceof Error ? e.message : "This lesson could not be opened."));
    return () => forceVoice(null);
  }, [shareId]);

  const loadResult = useCallback(async () => {
    const r = await fetch(`/api/l/${encodeURIComponent(shareId)}/submission`, { cache: "no-store" });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d?.submission) return null;
    setStatus(d.submission.status);
    if (d.result) setResult(d.result);
    return d.submission.status as SubStatus;
  }, [shareId]);
  // Handed in: checked until Aria has marked it (or the teacher released it).
  useEffect(() => {
    if (phase !== "handed-in") return;
    const t = window.setInterval(async () => {
      const s = await loadResult();
      if (s === "released") setPhase("results");
    }, 4000);
    return () => window.clearInterval(t);
  }, [phase, loadResult]);

  const report = (body: { index?: number; completed?: boolean }) => {
    if (!lesson || lesson.own) return;
    void fetch(`/api/l/${encodeURIComponent(shareId)}/progress`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, total: lesson.beats.length }), keepalive: true }).catch(() => undefined);
  };
  const reached = (i: number) => {
    if (sent.current.has(i)) return;
    sent.current.add(i);
    report({ index: i });
  };
  // What they ask Aria and how they do on the lesson's checks: for the teacher's Insights (never the answers' text).
  const postAsked = (body: { index: number; question?: string; correct?: boolean }) => {
    if (!lesson || lesson.own) return;
    void fetch(`/api/l/${encodeURIComponent(shareId)}/asked`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
  };
  const onAsked = (asked: Array<{ id: string; index: number; question: string }>) => {
    for (const a of asked) {
      if (askedSent.current.has(a.id) || !a.question.trim()) continue;
      askedSent.current.add(a.id);
      postAsked({ index: a.index, question: a.question });
    }
  };
  const onCheck = (c: { beatId: string; question: string; correct: boolean }) => {
    const index = lesson?.beats.findIndex((b) => (b as { id?: string }).id === c.beatId) ?? -1;
    if (index >= 0) postAsked({ index, correct: c.correct, question: c.question });
  };
  const handIn = async (answers: Answers, pages: Pages | null) => {
    setSending(true);
    setSendError(null);
    try {
      const r = await fetch(`/api/l/${encodeURIComponent(shareId)}/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers, ...(pages?.documentId ? { documentId: pages.documentId } : {}), ...(pages?.images?.length ? { images: pages.images } : {}) }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || "Your answers could not be handed in. Please try again.");
      setStatus(d.status);
      setPhase("handed-in");
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Your answers could not be handed in.");
    } finally {
      setSending(false);
    }
  };

  if (error) {
    return <div className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-6 text-center text-[var(--text)]"><div><p role="alert" className="text-[1.05rem]">{error}</p><Link href="/" className="mt-4 inline-block text-[var(--accent)] underline">Go to Aria</Link></div></div>;
  }
  if (!lesson) return <div className="grid min-h-[100dvh] place-items-center bg-[var(--page)]"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Opening the lesson" /></div>;

  if (phase === "watching") {
    return (
      <LessonPlayer
        beats={lesson.beats}
        title={lesson.title}
        autoStart
        onBeatIndexChange={reached}
        onAskedNotes={onAsked}
        onCheckAnswer={onCheck}
        onComplete={() => { reached(lesson.beats.length - 1); report({ completed: true }); setPhase("done"); }}
        onExit={() => setPhase("done")}
      />
    );
  }
  const ex = lesson.exercise;
  if (phase === "exercise" && ex) {
    return (
      <div className="relative" data-shared-exercise="">
        {(sending || sendError) && (
          <div className="fixed inset-x-0 top-0 z-[80] flex justify-center p-3">
            <p role={sendError ? "alert" : "status"} className="rounded-full bg-[var(--surface)] px-4 py-2 text-[0.9rem] shadow-lg">{sending ? "Handing in your answers…" : sendError}</p>
          </div>
        )}
        <ReadAloud questions={ex.questions} voice={lesson.voice} />
        <ExamPaper
          plan={{ topic: ex.topic, level: ex.level, subtopics: [], count: ex.questions.length, mix: { easy: 0, medium: ex.questions.length, hard: 0 }, styles: ["mcq", "short", "worked"], minutes: null }}
          questions={ex.questions}
          minutes={null}
          onSubmit={(answers, pages) => { if (!lesson.own) void handIn(answers, pages); else setPhase("done"); }}
          onExit={() => setPhase(status ? "done" : "intro")}
        />
      </div>
    );
  }
  if (phase === "results" && ex && result) {
    // The practice results screen; its "explain my mistakes" and "new test" belong to practice mode, not a class link.
    return (
      <div className="[&_[data-explain-mistakes]]:hidden [&_[data-retry-missed]]:hidden">
        <ExamResults topic={ex.topic} questions={ex.questions} result={result} onExplain={() => undefined} onRetry={() => undefined} onExit={() => setPhase("done")} />
      </div>
    );
  }

  const handedIn = Boolean(status);
  const exerciseLine = !ex ? null : !handedIn ? `${ex.questions.length} question${ex.questions.length === 1 ? "" : "s"} from ${lesson.teacherName}` : status === "released" ? "Marked: see how you did" : status === "marking" ? "Handed in: Aria is marking it" : `Handed in: ${lesson.teacherName} will mark it`;
  const finished = phase === "done" || phase === "handed-in";
  return (
    <LessonCover
      phase={phase}
      title={lesson.title}
      teacherName={lesson.teacherName}
      boards={lesson.beats.length}
      unit={lessonUnit(lesson.beats)}
      minutes={lessonMinutes(lesson.beats)}
      questions={ex?.questions.length ?? 0}
      hero={coverBoard(lesson.beats)}
      preview={lesson.own}
      onPlay={() => setPhase("watching")}
      playLabel={finished ? "Watch the lesson again" : "Start the lesson"}
      line={phase === "handed-in" ? <><CheckCircle2 size={15} className="mr-1 inline text-[var(--accent)]" aria-hidden="true" />Handed in!</> : phase === "done" ? <><CheckCircle2 size={15} className="mr-1 inline text-[var(--accent)]" aria-hidden="true" />Well done, you watched it all</> : <><b className="font-semibold text-[var(--text)]">{lesson.teacherName}</b> shared a lesson with you</>}
    >
      {phase === "intro" ? (
        <button type="button" onClick={() => setPhase("watching")} className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-[1.02rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-shared-start="">
          <Play size={17} aria-hidden="true" /> Start the lesson
        </button>
      ) : (
        <button type="button" onClick={() => setPhase("watching")} className="rounded-full border border-[var(--border-strong)] py-3 text-[0.95rem] hover:border-[var(--accent)]">Watch it again</button>
      )}
      {ex && (
        <button
          type="button"
          disabled={handedIn && status !== "released"}
          onClick={async () => { if (status === "released") { if (!result) await loadResult(); setPhase("results"); } else setPhase("exercise"); }}
          className={`inline-flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-[0.98rem] font-semibold disabled:opacity-60 ${phase === "intro" ? "border border-[var(--border-strong)] hover:border-[var(--accent)]" : "bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"}`}
          data-shared-exercise-open=""
        >
          <ClipboardList size={17} aria-hidden="true" /> {handedIn ? exerciseLine : `Do the exercise · ${exerciseLine}`}
        </button>
      )}
      {fromClass && <Link href={`/c/${fromClass}`} className="mt-1 inline-flex items-center justify-center gap-1.5 text-[0.9rem] font-semibold text-[var(--accent)] underline-offset-2 hover:underline" data-shared-back-class=""><ArrowLeft size={15} aria-hidden="true" /> Back to your class</Link>}
      {phase !== "intro" && !fromClass && <Link href="/" className="mt-1 text-center text-[0.9rem] text-[var(--text-muted)] underline-offset-2 hover:underline">Go to Aria</Link>}
    </LessonCover>
  );
}

/**
 * THE LINK, SIGNED OUT (owner 2026-12-12): the same cover — the teacher's lesson, not Aria's home page — and "Sign up to
 * start" opens the sign-up form over it. Once in (and through the first-run screens) the lesson itself opens.
 */
export function SharedLessonSignedOut({ shareId, onAuthenticated }: { shareId: string; onAuthenticated: () => void }) {
  const [cover, setCover] = useState<{ title: string; teacherName: string; boards: number; unit: "slides" | "boards"; minutes: number; questions: number; hero: Beat | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<"signup" | "login" | null>(null);
  useEffect(() => {
    fetch(`/api/l/${encodeURIComponent(shareId)}/cover`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "This lesson could not be opened."); return d; })
      .then(setCover)
      .catch((e) => setError(e instanceof Error ? e.message : "This lesson could not be opened."));
  }, [shareId]);
  useEffect(() => {
    if (!auth) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAuth(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [auth]);
  if (error) return <div className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-6 text-center text-[var(--text)]"><div><p role="alert" className="text-[1.05rem]">{error}</p><Link href="/" className="mt-4 inline-block text-[var(--accent)] underline">Go to Aria</Link></div></div>;
  if (!cover) return <div className="grid min-h-[100dvh] place-items-center bg-[var(--page)]"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Opening the lesson" /></div>;
  return (
    <>
      <LessonCover
        phase="signed-out"
        title={cover.title}
        teacherName={cover.teacherName}
        boards={cover.boards}
        unit={cover.unit}
        minutes={cover.minutes}
        questions={cover.questions}
        hero={cover.hero}
        onPlay={() => setAuth("signup")}
        playLabel="Sign up to start the lesson"
        line={<><b className="font-semibold text-[var(--text)]">{cover.teacherName}</b> shared a lesson with you</>}
      >
        <button type="button" onClick={() => setAuth("signup")} className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-[1.02rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-shared-signup="">
          <Play size={17} aria-hidden="true" /> Sign up to start · it&apos;s free
        </button>
        <button type="button" onClick={() => setAuth("login")} className="rounded-full border border-[var(--border-strong)] py-3 text-[0.95rem] hover:border-[var(--accent)]" data-shared-login="">I have an account · Log in</button>
        <p className="mt-1 text-center text-[0.82rem] text-[var(--text-muted)]">An account lets {cover.teacherName} see that you watched it.</p>
      </LessonCover>
      {auth && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) setAuth(null); }}>
          <div role="dialog" aria-modal="true" aria-label={auth === "signup" ? "Sign up" : "Log in"} className="relative my-6 w-full max-w-[26rem] rounded-[18px] border border-[var(--hud-line)] bg-[var(--hud-bg)] px-6 pb-8 pt-10 shadow-[var(--elev-2)] sm:px-8">
            <button type="button" data-close="" onClick={() => setAuth(null)} aria-label="Close" className="absolute right-3 top-3 grid size-9 place-items-center rounded-full text-[var(--hud-text-dim)] hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)]">
              <X aria-hidden="true" size={17} />
            </button>
            <AuthScreen key={auth} embedded initialMode={auth} note={`“${cover.title}” from ${cover.teacherName} opens as soon as you're in.`} onAuthenticated={onAuthenticated} />
          </div>
        </div>
      )}
    </>
  );
}

/**
 * THE EXERCISE, READ ALOUD (owner brief: "exercise sheet … with voice over"): each question in the teacher's voice, on a
 * tap. Its clip is made once (lib/narrationAudio.ts keeps it by voice and words) and then every student hears that one.
 */
function ReadAloud({ questions, voice }: { questions: StudentQuestion[]; voice: string | null }) {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const words = (q: StudentQuestion) => [
    `Question ${q.n}.`, q.stem.replace(/\$/g, ""),
    ...(q.options ? (["A", "B", "C", "D"] as const).map((k) => `${k}: ${q.options![k]}.`) : []),
    ...q.parts.filter((p) => p.text).map((p) => `Part ${p.label}: ${p.text.replace(/\$/g, "")}`),
  ].join(" ");
  const play = async (q: StudentQuestion) => {
    audio.current?.pause();
    if (playing === q.id) { setPlaying(null); return; }
    setPlaying(q.id);
    try {
      const res = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: words(q).slice(0, 1500), ...(voice ? { voice } : {}) }) });
      if (!res.ok) throw new Error("no voice");
      const a = new Audio(URL.createObjectURL(await res.blob()));
      audio.current = a;
      a.onended = () => setPlaying((x) => (x === q.id ? null : x));
      await a.play();
    } catch {
      setPlaying(null);
    }
  };
  useEffect(() => () => audio.current?.pause(), []);
  return (
    <div className="fixed bottom-24 left-3 z-[75] flex max-w-[calc(100vw-24px)] items-center gap-1.5 overflow-x-auto rounded-full border border-[var(--hud-line)] bg-[var(--hud-bg-2)] px-2 py-1.5 shadow-lg" aria-label="Hear the questions" data-read-aloud="">
      <Volume2 size={15} className="ml-1 shrink-0 text-[var(--hud-cyan)]" aria-hidden="true" />
      <span className="shrink-0 pr-1 text-[0.78rem] text-[var(--hud-text-dim)]">Listen</span>
      {questions.map((q) => (
        <button key={q.id} type="button" onClick={() => void play(q)} aria-pressed={playing === q.id} className={`shrink-0 rounded-full px-2.5 py-1 text-[0.78rem] font-semibold ${playing === q.id ? "bg-[var(--hud-cyan)] text-[var(--hud-bg)]" : "text-[var(--hud-text)] hover:bg-[var(--hud-surface)]"}`} data-read-q={q.id}>
          Q{q.n}
        </button>
      ))}
    </div>
  );
}
