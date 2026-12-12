"use client";

/**
 * A lesson, as a card (Home, Lessons): its cover (the first slide for narrated slides), what it is, how the class is
 * doing on it, and the two things a teacher does next — share it and give it to a class.
 */
import { useState } from "react";
import { BookCopy, CalendarPlus, Presentation, Share2, Users } from "lucide-react";
import type { LessonRow } from "./TeacherShell";
import { AssignDialog } from "./AssignDialog";
import { Bar, Chip, Cover, Modal, ShareRow, shortDate } from "./ui";

export const lessonUrl = (shareId: string) => `${typeof window !== "undefined" ? window.location.origin : ""}/l/${shareId}`;
export const coverImage = (l: Pick<LessonRow, "id" | "slides">) => (l.slides ? `/api/canvas-lecture/image/slide-${l.id}-1` : null);

/** Three of a deck's slides for its cover: the first, one from the middle, one near the end (where diagrams usually are). */
export function coverFan(l: Pick<LessonRow, "id" | "slides">): string[] {
  const n = l.slides?.count ?? 0;
  if (!n) return [];
  const picks = [...new Set([1, Math.max(1, Math.round(n * 0.45)), Math.max(1, Math.round(n * 0.8))])].filter((k) => k <= n);
  return picks.map((k) => `/api/canvas-lecture/image/slide-${l.id}-${k}`);
}

/** A card's fan: a deck's slides, or an Aria-made lesson's own pictures; none for a lesson copied from a colleague. */
export const lessonFan = (l: Pick<LessonRow, "id" | "slides" | "copiedFrom" | "covers">): string[] | undefined =>
  l.copiedFrom ? undefined : l.slides ? coverFan(l) : l.covers?.length ? l.covers : undefined;

export function LessonCard({ lesson, onChanged }: { lesson: LessonRow; onChanged?: () => void }) {
  const [sharing, setSharing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const href = `/teach/lesson/${encodeURIComponent(lesson.id)}`;
  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--surface)] transition hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-[var(--elev-1)]" data-teach-card={lesson.id}>
      <a href={href} className="block" aria-label={`Open ${lesson.title}`}>
        <Cover title={lesson.title} fan={lessonFan(lesson)} board={!lesson.slides} count={lesson.slides?.count} className="aspect-[16/8]">
          <div className="absolute left-3 top-3 flex gap-1.5 rounded-full bg-[var(--surface)] shadow-sm">
            {lesson.copiedFrom ? <Chip tone="accent"><BookCopy size={11} aria-hidden="true" /> From {lesson.copiedFrom.teacherName}</Chip> : lesson.slides ? <Chip tone="accent"><Presentation size={11} aria-hidden="true" /> Your slides</Chip> : null}
          </div>
          <div className="absolute right-3 top-3 rounded-full bg-[var(--surface)] shadow-sm">{lesson.shareId ? <Chip tone="ok">Shared</Chip> : <Chip>Draft</Chip>}</div>
        </Cover>
      </a>
      <div className="flex flex-1 flex-col px-4 pb-3.5 pt-3">
        <a href={href} className="line-clamp-2 text-[1rem] font-semibold leading-snug hover:underline">{lesson.title}</a>
        <p className="mt-0.5 text-[0.78rem] text-[var(--text-muted)]">Edited {shortDate(lesson.updatedAt)}</p>
        {lesson.shareId ? (
          <div className="mt-3">
            <div className="flex items-center justify-between text-[0.78rem] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1"><Users size={13} aria-hidden="true" /> {lesson.students} {lesson.students === 1 ? "student" : "students"}</span>
              <span className="tabular-nums">{lesson.averagePercent}% watched</span>
            </div>
            <Bar value={lesson.averagePercent} className="mt-1.5" label="Average watched" />
          </div>
        ) : <div className="flex-1" />}
        <div className="mt-3.5 flex items-center gap-1.5">
          <button type="button" onClick={() => setAssigning(true)} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[0.8rem] font-semibold hover:bg-[var(--accent)] hover:text-[var(--accent-on)]" data-card-assign=""><CalendarPlus size={14} aria-hidden="true" /> Assign</button>
          {lesson.shareId && <button type="button" onClick={() => setSharing(true)} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8rem] font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" data-card-share=""><Share2 size={14} aria-hidden="true" /> Share</button>}
        </div>
      </div>
      {sharing && lesson.shareId && (
        <Modal title="Share this lesson" onClose={() => setSharing(false)}>
          <p className="text-[0.9rem] text-[var(--text-muted)]">Students open it on any phone or computer and sign in once. Their watching shows up in your report.</p>
          <p className="mt-3 truncate rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[0.85rem]">{lessonUrl(lesson.shareId)}</p>
          <div className="mt-3"><ShareRow url={lessonUrl(lesson.shareId)} title={lesson.title} message={`Today's lesson: "${lesson.title}"`} /></div>
        </Modal>
      )}
      {assigning && <AssignDialog lesson={{ id: lesson.id, title: lesson.title }} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); onChanged?.(); }} />}
    </article>
  );
}
