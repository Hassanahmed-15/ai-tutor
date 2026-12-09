"use client";

/**
 * A TEACHER'S LESSON, FROM ITS LINK (/l/[shareId]; lib/teach). The student (signed in) sees who shared it, starts it,
 * and watches it in the real player in the teacher's voice; each board they reach, and the end, is sent to the
 * teacher's report. The teacher opening their own link sees a preview, not counted.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, GraduationCap, Loader2, Play } from "lucide-react";
import { LessonPlayer } from "@/components/LessonPlayer";
import { forceVoice } from "@/lib/voiceChoice";
import type { Beat } from "@/lib/lessonContent";

type Lesson = { shareId: string; title: string; teacherName: string; voice: string | null; beats: Beat[]; own: boolean };

export function SharedLesson({ shareId }: { shareId: string }) {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"intro" | "watching" | "done">("intro");
  const sent = useRef(new Set<number>());

  useEffect(() => {
    fetch(`/api/l/${encodeURIComponent(shareId)}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "This lesson could not be opened."); return d as Lesson; })
      .then((d) => { setLesson(d); forceVoice(d.voice); })
      .catch((e) => setError(e instanceof Error ? e.message : "This lesson could not be opened."));
    return () => forceVoice(null);
  }, [shareId]);

  const report = (body: { index?: number; completed?: boolean }) => {
    if (!lesson || lesson.own) return;
    void fetch(`/api/l/${encodeURIComponent(shareId)}/progress`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, total: lesson.beats.length }), keepalive: true }).catch(() => undefined);
  };
  const reached = (i: number) => {
    if (sent.current.has(i)) return;
    sent.current.add(i);
    report({ index: i });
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
        onComplete={() => { reached(lesson.beats.length - 1); report({ completed: true }); setPhase("done"); }}
        onExit={() => setPhase("done")}
      />
    );
  }

  return (
    <main className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-5 text-[var(--text)]" data-shared-lesson={phase}>
      <div className="w-full max-w-[520px] rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-7 text-center">
        {lesson.own && <p className="mb-4 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-[0.85rem]">Preview: this is what your students see. Your own views are not counted.</p>}
        {phase === "done" ? <CheckCircle2 size={34} className="mx-auto text-[var(--accent)]" aria-hidden="true" /> : <GraduationCap size={34} className="mx-auto text-[var(--accent)]" aria-hidden="true" />}
        <p className="mt-3 text-[0.9rem] text-[var(--text-muted)]">{phase === "done" ? "Well done! You watched" : `${lesson.teacherName} shared a lesson with you`}</p>
        <h1 className="mt-1 text-[1.7rem] font-bold leading-tight">{lesson.title}</h1>
        <p className="mt-2 text-[0.9rem] text-[var(--text-muted)]">{lesson.beats.length} boards · taught by {lesson.teacherName}</p>
        {phase === "done" ? (
          <div className="mt-6 flex flex-col gap-2">
            <button type="button" onClick={() => setPhase("watching")} className="rounded-full border border-[var(--border-strong)] py-2.5 text-[0.95rem] hover:border-[var(--accent)]">Watch it again</button>
            <Link href="/" className="rounded-full bg-[var(--accent)] py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]">Go to Aria</Link>
          </div>
        ) : (
          <button type="button" onClick={() => setPhase("watching")} className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3 text-[1rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-shared-start="">
            <Play size={17} aria-hidden="true" /> Start the lesson
          </button>
        )}
      </div>
    </main>
  );
}
