"use client";

/** EVERY LESSON (/teach/lessons): find one, filter by what it is, and share or assign it from its card. */
import { useMemo, useState } from "react";
import { BookOpen, Plus, Search } from "lucide-react";
import { PageBody, TeacherShell, useTeacher } from "./TeacherShell";
import { LessonCard } from "./LessonCard";
import { Button, Empty, PageHead, cx, fieldClass } from "./ui";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "shared", label: "Shared" },
  { key: "draft", label: "Drafts" },
  { key: "slides", label: "Your slides" },
  { key: "school", label: "From school" },
] as const;

export function LessonsPage() {
  return <TeacherShell active="lessons"><Body /></TeacherShell>;
}

function Body() {
  const { lessons, startPlan, reloadLessons } = useTeacher();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const shown = useMemo(() => (lessons ?? []).filter((l) => {
    if (q.trim() && !l.title.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (filter === "shared") return Boolean(l.shareId);
    if (filter === "draft") return !l.shareId;
    if (filter === "slides") return Boolean(l.slides);
    if (filter === "school") return Boolean(l.copiedFrom);
    return true;
  }), [lessons, q, filter]);
  return (
    <PageBody wide>
      <PageHead title="Lessons" sub={lessons ? `${lessons.length} lesson${lessons.length === 1 ? "" : "s"}` : " "}>
        <Button onClick={() => startPlan({})}><Plus size={16} aria-hidden="true" /> New lesson</Button>
      </PageHead>
      {lessons && lessons.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <label className="relative min-w-[220px] flex-1 sm:max-w-[340px]"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a lesson" className={cx(fieldClass, "pl-9")} aria-label="Find a lesson" data-lessons-search="" /></label>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)} className={cx("rounded-full px-3.5 py-1.5 text-[0.84rem] font-semibold transition", filter === f.key ? "bg-[var(--text)] text-[var(--page)]" : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]")}>{f.label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-6">
        {!lessons ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-[280px] animate-pulse rounded-[20px] bg-[var(--surface-2)]" />)}</div>
        ) : !lessons.length ? (
          <Empty icon={<BookOpen size={24} aria-hidden="true" />} title="No lessons yet" text="Type a topic or add your PDF or slides. Aria makes the lesson board by board, in your voice if you like.">
            <Button onClick={() => startPlan({})}><Plus size={16} aria-hidden="true" /> Make your first lesson</Button>
          </Empty>
        ) : !shown.length ? (
          <p className="py-10 text-center text-[0.92rem] text-[var(--text-muted)]">No lessons match.</p>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-3" data-lessons-grid="">{shown.map((l) => <LessonCard key={l.id} lesson={l} onChanged={reloadLessons} />)}</div>
        )}
      </div>
    </PageBody>
  );
}
