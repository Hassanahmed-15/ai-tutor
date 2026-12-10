"use client";

/**
 * GIVE A LESSON TO A CLASS, with a due date. Opened from a lesson (pick the class) or from a class (pick the lesson).
 * A lesson with no link yet is shared on the way (POST /api/teach/classes/[code]/assign publishes it first).
 */
import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Plus, Search } from "lucide-react";
import { Button, Chip, Modal, cx, fieldClass } from "./ui";

type ClassOpt = { code: string; name: string; students: number };
type LessonOpt = { id: string; title: string; shareId?: string; updatedAt: string };

/** A date `days` from today as the date field wants it (yyyy-mm-dd, local). */
const dayFromNow = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The end of a picked day in the teacher's own time zone (a due date means "by tonight", wherever they teach). */
export const endOfLocalDay = (day: string) => new Date(`${day}T23:59:00`).toISOString();

export function AssignDialog({ lesson, classCode, onClose, onDone }: { lesson?: { id: string; title: string }; classCode?: string; onClose: () => void; onDone: () => void }) {
  const [classes, setClasses] = useState<ClassOpt[] | null>(lesson ? null : []);
  const [lessons, setLessons] = useState<LessonOpt[] | null>(classCode ? null : []);
  const [pickedClass, setPickedClass] = useState<string | null>(classCode ?? null);
  const [pickedLesson, setPickedLesson] = useState<string | null>(lesson?.id ?? null);
  const [due, setDue] = useState(dayFromNow(7));
  const [noDue, setNoDue] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newClass, setNewClass] = useState("");

  useEffect(() => {
    if (lesson) fetch("/api/teach/classes", { cache: "no-store" }).then((r) => r.json()).then((d) => { setClasses(d.classes ?? []); if (d.classes?.length === 1) setPickedClass(d.classes[0].code); }).catch(() => setClasses([]));
    if (classCode) fetch("/api/teach/lessons", { cache: "no-store" }).then((r) => r.json()).then((d) => setLessons(d.lessons ?? [])).catch(() => setLessons([]));
  }, [lesson, classCode]);

  const shown = useMemo(() => (lessons ?? []).filter((l) => !q.trim() || l.title.toLowerCase().includes(q.trim().toLowerCase())), [lessons, q]);

  const makeClass = async () => {
    const name = newClass.trim();
    if (!name) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/teach/classes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "The class could not be made.");
      setClasses((c) => [...(c ?? []), { code: d.class.code, name: d.class.name, students: 0 }]);
      setPickedClass(d.class.code);
      setNewClass("");
    } catch (e) { setError(e instanceof Error ? e.message : "The class could not be made."); } finally { setBusy(false); }
  };

  const assign = async () => {
    if (!pickedClass || !pickedLesson) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/teach/classes/${pickedClass}/assign`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lessonId: pickedLesson, ...(noDue ? {} : { dueAt: endOfLocalDay(due) }) }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "It could not be assigned.");
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be assigned."); } finally { setBusy(false); }
  };

  return (
    <Modal title={lesson ? "Assign to a class" : "Assign a lesson"} onClose={onClose} wide={Boolean(classCode)}>
      {lesson && <p className="mb-3 text-[0.9rem] text-[var(--text-muted)]">“{lesson.title}”</p>}
      {lesson && (
        <div data-assign-classes="">
          {!classes ? <Loader2 className="mx-auto my-4 animate-spin text-[var(--text-muted)]" aria-label="Loading" /> : (
            <div className="flex flex-col gap-1.5">
              {classes.map((c) => (
                <button key={c.code} type="button" onClick={() => setPickedClass(c.code)} className={cx("flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition", pickedClass === c.code ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--border-strong)]")} data-assign-class={c.code}>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span><span className="text-[0.78rem] text-[var(--text-muted)]">{c.students} {c.students === 1 ? "student" : "students"}</span></span>
                  {pickedClass === c.code && <Check size={17} className="text-[var(--accent)]" aria-hidden="true" />}
                </button>
              ))}
              <form onSubmit={(e) => { e.preventDefault(); void makeClass(); }} className="flex gap-2 pt-1">
                <input value={newClass} onChange={(e) => setNewClass(e.target.value)} placeholder={classes.length ? "Or a new class, e.g. Grade 9 B" : "Your first class, e.g. Grade 9 B"} maxLength={60} className={fieldClass} aria-label="New class name" data-assign-new-class="" />
                <Button type="submit" variant="outline" disabled={!newClass.trim() || busy}><Plus size={15} aria-hidden="true" /> Add</Button>
              </form>
            </div>
          )}
        </div>
      )}
      {classCode && (
        <div data-assign-lessons="">
          <label className="relative block"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a lesson" className={cx(fieldClass, "pl-9")} aria-label="Find a lesson" /></label>
          {!lessons ? <Loader2 className="mx-auto my-4 animate-spin text-[var(--text-muted)]" aria-label="Loading" /> : !lessons.length ? <p className="py-6 text-center text-[0.9rem] text-[var(--text-muted)]">Make a lesson first, then assign it here.</p> : (
            <div className="mt-2 flex max-h-[300px] flex-col gap-1 overflow-y-auto">
              {shown.map((l) => (
                <button key={l.id} type="button" onClick={() => setPickedLesson(l.id)} className={cx("flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition", pickedLesson === l.id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-transparent hover:bg-[var(--surface-2)]")} data-assign-lesson={l.id}>
                  <span className="min-w-0 flex-1 truncate font-medium">{l.title}</span>
                  {l.shareId ? <Chip tone="ok">Shared</Chip> : <Chip>Draft</Chip>}
                  {pickedLesson === l.id && <Check size={17} className="text-[var(--accent)]" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="mt-4 rounded-2xl bg-[var(--surface-2)] px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.88rem] font-semibold">Due</span>
          {[["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([label, d]) => (
            <button key={label as string} type="button" onClick={() => { setNoDue(false); setDue(dayFromNow(d as number)); }} className={cx("rounded-full px-2.5 py-1 text-[0.78rem] font-semibold", !noDue && due === dayFromNow(d as number) ? "bg-[var(--accent)] text-[var(--accent-on)]" : "bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]")}>{label}</button>
          ))}
          <button type="button" onClick={() => setNoDue(true)} className={cx("rounded-full px-2.5 py-1 text-[0.78rem] font-semibold", noDue ? "bg-[var(--accent)] text-[var(--accent-on)]" : "bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]")}>No date</button>
        </div>
        {!noDue && <input type="date" value={due} min={dayFromNow(0)} onChange={(e) => setDue(e.target.value)} className={cx(fieldClass, "mt-2.5")} aria-label="Due date" data-assign-due="" />}
      </div>
      {error && <p role="alert" className="mt-3 text-[0.86rem] text-[var(--danger)]">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void assign()} disabled={!pickedClass || !pickedLesson || busy} data-assign-go="">{busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Assign</Button>
      </div>
    </Modal>
  );
}
