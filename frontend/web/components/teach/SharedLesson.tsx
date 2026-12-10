"use client";

/**
 * A TEACHER'S LESSON, FROM ITS LINK (/l/[shareId]; lib/teach). The student (signed in) sees who shared it, starts it,
 * and watches it in the real player in the teacher's voice; each board they reach, and the end, is sent to the
 * teacher's report. Phase 2: the lesson's exercise — the practice paper (typed, or photos of their working), handed in
 * once, marked by Aria or the teacher; the marks show here once released. The teacher's own visit is a preview.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ClipboardList, GraduationCap, Loader2, Play, Volume2 } from "lucide-react";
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
      .then((d) => { setLesson(d); setStatus(d.submission?.status ?? null); forceVoice(d.voice); })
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
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-5 text-[var(--text)]" data-shared-lesson={phase}>
      <div className="w-full max-w-[520px] rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-7 text-center">
        {lesson.own && <p className="mb-4 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-[0.85rem]">Preview: this is what your students see. Your own views are not counted.</p>}
        {phase === "done" || phase === "handed-in" ? <CheckCircle2 size={34} className="mx-auto text-[var(--accent)]" aria-hidden="true" /> : <GraduationCap size={34} className="mx-auto text-[var(--accent)]" aria-hidden="true" />}
        <p className="mt-3 text-[0.9rem] text-[var(--text-muted)]">{phase === "handed-in" ? "Handed in!" : phase === "done" ? "Well done! You watched" : `${lesson.teacherName} shared a lesson with you`}</p>
        <h1 className="mt-1 text-[1.7rem] font-bold leading-tight">{lesson.title}</h1>
        <p className="mt-2 text-[0.9rem] text-[var(--text-muted)]">{lesson.beats.length} boards · taught by {lesson.teacherName}</p>
        <div className="mt-6 flex flex-col gap-2">
          {phase === "intro" ? (
            <button type="button" onClick={() => setPhase("watching")} className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3 text-[1rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-shared-start="">
              <Play size={17} aria-hidden="true" /> Start the lesson
            </button>
          ) : (
            <button type="button" onClick={() => setPhase("watching")} className="rounded-full border border-[var(--border-strong)] py-2.5 text-[0.95rem] hover:border-[var(--accent)]">Watch it again</button>
          )}
          {ex && (
            <button
              type="button"
              disabled={handedIn && status !== "released"}
              onClick={async () => { if (status === "released") { if (!result) await loadResult(); setPhase("results"); } else setPhase("exercise"); }}
              className={`inline-flex w-full items-center justify-center gap-2 rounded-full py-3 text-[0.98rem] font-semibold disabled:opacity-60 ${phase === "intro" ? "border border-[var(--border-strong)] hover:border-[var(--accent)]" : "bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"}`}
              data-shared-exercise-open=""
            >
              <ClipboardList size={17} aria-hidden="true" /> {handedIn ? exerciseLine : `Do the exercise · ${exerciseLine}`}
            </button>
          )}
          {fromClass && <Link href={`/c/${fromClass}`} className="mt-1 text-[0.9rem] font-semibold text-[var(--accent)] underline-offset-2 hover:underline" data-shared-back-class="">Back to your class</Link>}
          {phase !== "intro" && !fromClass && <Link href="/" className="mt-1 text-[0.9rem] text-[var(--text-muted)] underline-offset-2 hover:underline">Go to Aria</Link>}
        </div>
      </div>
    </main>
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
