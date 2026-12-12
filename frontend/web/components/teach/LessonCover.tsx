"use client";

/**
 * A TEACHER'S LESSON, ITS COVER (owner 2026-12-12: "I don't like the cover page… it should be what the student sees"):
 * the lesson's own board, big, with who shared it, how long it is, and what to do next. One page for everyone who opens
 * the link — signed out (sign up to start), a student, and the teacher's own preview (a thin bar on top, nothing else).
 */
import type { ReactNode } from "react";
import { ClipboardList, Clock, Eye, Layers, Play } from "lucide-react";
import { BoardThumb } from "@/components/teach/BuildView";
import type { Beat } from "@/lib/lessonContent";

export function LessonCover({ title, teacherName, boards, unit = "boards", minutes, questions, hero, line, preview, onPlay, playLabel, children, phase }: {
  title: string;
  teacherName: string;
  boards: number;
  unit?: "slides" | "boards";
  minutes: number;
  questions: number;
  hero: Beat | null;
  /** Above the title: "<teacher> shared a lesson with you", or how it went. */
  line: ReactNode;
  /** The teacher's own visit. */
  preview?: boolean;
  onPlay: () => void;
  playLabel: string;
  /** The buttons under the title. */
  children: ReactNode;
  phase: string;
}) {
  return (
    <main className="flex min-h-[100dvh] flex-col bg-[var(--page)] text-[var(--text)]" data-shared-lesson={phase}>
      {preview && (
        <div className="sticky top-0 z-10 flex items-center justify-center gap-2 border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2 text-center text-[0.85rem]" data-shared-preview="">
          <Eye size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span><b className="font-semibold">Preview</b> · exactly what your students see. Your own views are not counted.</span>
        </div>
      )}
      <div className="flex flex-1 items-center justify-center px-4 py-8 sm:px-8">
        <div className="grid w-full max-w-[1120px] items-center gap-7 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] md:gap-10">
          <button
            type="button"
            onClick={onPlay}
            className="group relative block aspect-[1000/560] w-full overflow-hidden rounded-[22px] border border-[var(--border)] bg-[#0b0b12] text-left shadow-[0_30px_70px_-30px_rgba(0,0,0,0.75)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            aria-label={playLabel}
            data-shared-hero=""
          >
            {hero ? <BoardThumb beat={hero} /> : <div className="grid h-full place-items-center px-6 text-center text-[1.4rem] font-semibold text-white/80">{title}</div>}
            <span className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent transition group-hover:from-black/50" aria-hidden="true" />
            <span className="absolute bottom-4 right-4 grid size-[60px] place-items-center rounded-full bg-[var(--accent)]/90 text-[var(--accent-on)] shadow-[0_12px_30px_-8px_rgba(0,0,0,0.6)] backdrop-blur-sm transition group-hover:scale-110 group-hover:bg-[var(--accent)]" aria-hidden="true">
              <Play size={26} className="translate-x-[2px]" fill="currentColor" />
            </span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[0.95rem] font-bold text-[var(--accent-on)]" aria-hidden="true">{(teacherName.trim()[0] ?? "A").toUpperCase()}</span>
              <p className="text-[0.92rem] text-[var(--text-muted)]">{line}</p>
            </div>
            <h1 className="mt-4 text-[clamp(1.7rem,3.2vw,2.5rem)] font-bold leading-[1.1] tracking-[-0.01em]">{title}</h1>
            <div className="mt-4 flex flex-wrap gap-2 text-[0.84rem] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1"><Layers size={14} aria-hidden="true" /> {boards} {unit}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1"><Clock size={14} aria-hidden="true" /> about {minutes} min</span>
              {questions > 0 && <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1"><ClipboardList size={14} aria-hidden="true" /> {questions} question{questions === 1 ? "" : "s"} after</span>}
            </div>
            <div className="mt-7 flex flex-col gap-2.5">{children}</div>
          </div>
        </div>
      </div>
    </main>
  );
}
