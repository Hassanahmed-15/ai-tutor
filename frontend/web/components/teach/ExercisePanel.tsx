"use client";

/**
 * THE EXERCISE TAB OF THE LESSON STUDIO (lib/teach/exerciseRules.ts, owner 2026-12-09). No exercise yet: choose where
 * the questions come from (Aria writes them from the lesson / like my questions / my questions exactly — a PDF, photos
 * or the phone), how many, how hard, which kinds, and who marks. Then the sheet, with each question's answer, a chat to
 * change it ("make Q3 harder", "add a question on probing", "remove Q2"), and who marks it.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronDown, FileUp, Loader2, RotateCcw, Smartphone, Trash2 } from "lucide-react";
import { ExamMath } from "@/components/practice/bits";
import { PhoneCapturePanel } from "@/components/upload/PhoneCapturePanel";
import { defaultAttach } from "@/components/planner/api";
import type { CapturedDocument } from "@/lib/pendingBrief";
import type { StoredQuestion, Style } from "@/lib/practice/types";
import type { ExerciseSettings, ExerciseSource, LessonExercise, Marking } from "@/lib/teach/exerciseRules";

const SOURCES: Array<{ value: ExerciseSource; label: string; hint: string }> = [
  { value: "lesson", label: "Aria writes them from this lesson", hint: "Exam-style questions on what the lesson taught, each checked by a second solver." },
  { value: "like", label: "Like my questions", hint: "Upload your questions; Aria writes new ones in the same style." },
  { value: "exact", label: "Use my questions exactly", hint: "Upload your sheet; Aria keeps every word and works out the answers." },
];
const MARKING: Array<{ value: Marking; label: string }> = [
  { value: "ai", label: "Aria marks it (students see marks at once)" },
  { value: "ai-review", label: "Aria marks, I check and release" },
  { value: "teacher", label: "I'll mark it myself" },
];
const STYLES: Array<{ value: Style; label: string }> = [{ value: "mcq", label: "Multiple choice" }, { value: "short", label: "Short answer" }, { value: "worked", label: "Worked (on paper)" }];

export function ExercisePanel({ lessonId, onChanged }: { lessonId: string; onChanged: () => void }) {
  const [exercise, setExercise] = useState<LessonExercise | null | undefined>(undefined);
  const [questions, setQuestions] = useState<StoredQuestion[]>([]);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const busy = exercise?.status === "writing" || exercise?.status === "changing";

  const load = useCallback(async () => {
    const res = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/exercise`, { cache: "no-store" });
    const d = await res.json().catch(() => null);
    if (res.ok) { setExercise(d.exercise); setQuestions(d.questions ?? []); }
    return d as { exercise: LessonExercise | null } | null;
  }, [lessonId]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  // Writing or changing: checked every 4 s until done.
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(async () => {
      const d = await load();
      if (d?.exercise && d.exercise.status !== "writing" && d.exercise.status !== "changing") onChanged();
    }, 4000);
    return () => window.clearInterval(t);
  }, [busy, load, onChanged]);

  const patch = async (body: Record<string, unknown>) => {
    setError(null);
    const res = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/exercise`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => null);
    if (!res.ok) { setError(d?.error || "That did not work."); return; }
    if (d.exercise) setExercise(d.exercise);
    if (d.questions) setQuestions(d.questions);
    onChanged();
  };
  const sendChange = async () => {
    const instruction = draft.trim();
    if (!instruction || busy) return;
    setDraft("");
    await patch({ instruction });
  };

  if (exercise === undefined) return <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (!exercise || making || exercise.status === "failed") {
    return <ExerciseForm lessonId={lessonId} error={exercise?.status === "failed" ? exercise.error ?? "The questions could not be written." : null} initial={exercise?.settings} onCancel={exercise?.examId ? () => setMaking(false) : undefined} onStarted={(e) => { setMaking(false); setExercise(e); onChanged(); }} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-studio-exercise="">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
        <span className="text-[0.85rem] font-semibold">{questions.length} question{questions.length === 1 ? "" : "s"}</span>
        <select value={exercise.settings.marking} onChange={(e) => void patch({ marking: e.target.value })} disabled={busy} className="ml-auto max-w-[210px] rounded-lg border border-[var(--border-strong)] bg-[var(--page)] px-2 py-1 text-[0.78rem]" aria-label="Who marks it">
          {MARKING.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label="Questions">
        {busy && <li className="mb-2 flex items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-[0.85rem]"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> {exercise.status === "writing" ? "Writing the questions… (about a minute)" : "Changing the questions…"}</li>}
        {questions.map((q) => <QuestionRow key={q.id} q={q} disabled={busy} onRemove={() => void patch({ remove: q.id })} onAnswerOn={(on) => void patch({ answerOn: { id: q.id, on } })} />)}
      </ol>
      <div className="border-t border-[var(--border)] px-3 pb-3 pt-2">
        {exercise.changes.slice(-3).map((c) => (
          <p key={c.at} className="mb-1 flex items-start gap-1.5 text-[0.78rem] text-[var(--text-muted)]">
            {c.ok ? <Check size={12} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" /> : busy ? <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" /> : <RotateCcw size={12} className="mt-0.5 shrink-0 text-[var(--danger)]" aria-hidden="true" />}
            <span>{c.instruction}{!c.ok && !busy ? ` (failed${c.error ? `: ${c.error}` : ""})` : ""}</span>
          </p>
        ))}
        {error && <p role="alert" className="mb-1 text-[0.82rem] text-[var(--danger)]">{error}</p>}
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--page)] px-3 pb-2 pt-2 focus-within:border-[var(--accent)]">
          <label htmlFor="exercise-box" className="text-[0.75rem] font-semibold text-[var(--text-muted)]">Change the questions</label>
          <textarea id="exercise-box" rows={2} value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void sendChange(); } }} placeholder="e.g. Make Q3 harder · Add a question on quadratic probing · Fewer multiple choice" className="mt-1 block w-full resize-none bg-transparent text-[0.92rem] outline-none placeholder:text-[var(--text-faint)] disabled:opacity-50" />
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setMaking(true)} disabled={busy} className="text-[0.75rem] text-[var(--text-muted)] underline-offset-2 hover:underline disabled:opacity-50">Start again</button>
            <button type="button" onClick={() => void sendChange()} disabled={!draft.trim() || busy} aria-label="Send the change" className="grid size-8 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-30"><ArrowUp size={16} aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}

function QuestionRow({ q, disabled, onRemove, onAnswerOn }: { q: StoredQuestion; disabled: boolean; onRemove: () => void; onAnswerOn: (on: "screen" | "paper") => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="group mb-2 rounded-xl border border-[var(--border)] bg-[var(--page)] px-3 py-2.5" data-exercise-question={q.id}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-[0.8rem] font-bold text-[var(--accent)]">Q{q.n}</span>
        <div className="min-w-0 flex-1 text-[0.88rem] leading-snug">
          <ExamMath text={q.stem} />
          {q.options && <ul className="mt-1 grid gap-0.5 text-[0.82rem] text-[var(--text-muted)]">{(["A", "B", "C", "D"] as const).map((k) => <li key={k}><b>{k}</b> <ExamMath text={q.options![k]} /></li>)}</ul>}
          {q.parts.filter((p) => p.text).map((p) => <p key={p.label} className="mt-1 text-[0.84rem]"><b>({p.label})</b> <ExamMath text={p.text} /> <span className="text-[var(--text-faint)]">[{p.marks}]</span></p>)}
        </div>
        <button type="button" onClick={onRemove} disabled={disabled} className="grid size-7 shrink-0 place-items-center rounded-md text-[var(--text-faint)] opacity-0 hover:text-[var(--danger)] group-hover:opacity-100 disabled:opacity-0" aria-label={`Remove question ${q.n}`} title="Remove"><Trash2 size={13} aria-hidden="true" /></button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
      {q.style !== "mcq" && (
        <span className="inline-flex overflow-hidden rounded-full border border-[var(--border-strong)] text-[0.72rem]" role="group" aria-label={`How question ${q.n} is answered`}>
          {(["screen", "paper"] as const).map((on) => (
            <button key={on} type="button" disabled={disabled} aria-pressed={q.answerOn === on} onClick={() => q.answerOn !== on && onAnswerOn(on)} className={`px-2 py-0.5 ${q.answerOn === on ? "bg-[var(--accent)] text-[var(--accent-on)]" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`} data-answer-on={on}>{on === "screen" ? "Typed" : "On paper"}</button>
          ))}
        </span>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-[0.75rem] text-[var(--text-muted)] hover:text-[var(--text)]">
        <ChevronDown size={12} className={open ? "rotate-180" : ""} aria-hidden="true" /> {q.difficulty} · {q.marks} mark{q.marks === 1 ? "" : "s"} · {open ? "hide" : "show"} the answer
      </button>
      </div>
      {open && (
        <div className="mt-1.5 rounded-lg bg-[var(--surface-2)] px-2.5 py-2 text-[0.8rem]">
          {q.scheme.answer && <p><b>Answer:</b> {q.scheme.answer}</p>}
          {q.scheme.points.map((p, i) => <p key={i}>{p.label ? `(${p.label}) ` : ""}<ExamMath text={p.text} /> <span className="text-[var(--text-faint)]">[{p.marks}]</span></p>)}
          {q.scheme.working.length > 0 && <p className="mt-1 text-[var(--text-muted)]"><ExamMath text={q.scheme.working.join(" · ")} /></p>}
        </div>
      )}
    </li>
  );
}

function ExerciseForm({ lessonId, error: initialError, initial, onCancel, onStarted }: { lessonId: string; error: string | null; initial?: ExerciseSettings; onCancel?: () => void; onStarted: (e: LessonExercise) => void }) {
  const [source, setSource] = useState<ExerciseSource>(initial?.source ?? "lesson");
  const [count, setCount] = useState(initial?.count ?? 8);
  const [difficulty, setDifficulty] = useState<ExerciseSettings["difficulty"]>(initial?.difficulty ?? "balanced");
  const [styles, setStyles] = useState<Style[]>(initial?.styles ?? ["mcq", "short"]);
  const [marking, setMarking] = useState<Marking>(initial?.marking ?? "ai");
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (input: File | { documentId: string; name?: string; pageCount?: number; parse?: unknown }) => {
    setUploading(true);
    setError(null);
    try {
      const a = await defaultAttach(input as never, { purpose: "example-questions" });
      setFile({ id: a.id, name: a.name || "Your questions" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setUploading(false);
    }
  };
  const onPhoneDoc = (doc: CapturedDocument) => {
    setPhone(false);
    if (doc.documentId) void upload({ documentId: doc.documentId, name: doc.fileName ?? "Phone photos", pageCount: doc.pageCount, parse: doc });
  };
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/teach/lessons/${encodeURIComponent(lessonId)}/exercise`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ settings: { source, count, difficulty, styles, marking }, attachmentId: file?.id }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "The exercise could not be started.");
      onStarted(d.exercise);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The exercise could not be started.");
    } finally {
      setBusy(false);
    }
  };
  const needsFile = source !== "lesson";
  const radio = (on: boolean) => `flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left ${on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" data-exercise-form="">
      <h2 className="text-[1rem] font-semibold">Add an exercise sheet</h2>
      <p className="text-[0.82rem] text-[var(--text-muted)]">Students do it after the lesson: typed, or on paper with photos.</p>
      <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="Where the questions come from">
        {SOURCES.map((s) => (
          <button key={s.value} type="button" role="radio" aria-checked={source === s.value} onClick={() => setSource(s.value)} className={radio(source === s.value)}>
            <span className={`mt-1 size-3.5 shrink-0 rounded-full border-2 ${source === s.value ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--border-strong)]"}`} />
            <span><span className="block text-[0.9rem] font-semibold">{s.label}</span><span className="block text-[0.78rem] text-[var(--text-muted)]">{s.hint}</span></span>
          </button>
        ))}
      </div>
      {needsFile && (
        <div className="mt-3 rounded-xl border border-dashed border-[var(--border-strong)] px-3 py-3">
          {file ? <p className="flex items-center gap-2 text-[0.88rem]"><Check size={15} className="text-[var(--accent)]" aria-hidden="true" /> {file.name} <button type="button" onClick={() => setFile(null)} className="ml-auto text-[0.78rem] text-[var(--text-muted)] underline">change</button></p> : (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]"><FileUp size={14} aria-hidden="true" /> {uploading ? "Reading your questions…" : "PDF or photos"}</button>
              <button type="button" disabled={uploading} onClick={() => setPhone(true)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]"><Smartphone size={14} aria-hidden="true" /> Use my phone</button>
            </div>
          )}
          <input ref={fileRef} type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        </div>
      )}
      {source !== "exact" && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-[0.8rem] font-semibold">Questions<select value={count} onChange={(e) => setCount(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--page)] px-2 py-1.5 text-[0.88rem]">{Array.from({ length: 13 }, (_, i) => i + 3).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          <label className="text-[0.8rem] font-semibold">How hard<select value={difficulty} onChange={(e) => setDifficulty(e.target.value as ExerciseSettings["difficulty"])} className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--page)] px-2 py-1.5 text-[0.88rem]"><option value="easy">Easy</option><option value="balanced">Mixed</option><option value="hard">Hard</option></select></label>
          <div className="col-span-2 flex flex-wrap gap-1.5" role="group" aria-label="Kinds of question">
            {STYLES.map((s) => { const on = styles.includes(s.value); return <button key={s.value} type="button" aria-pressed={on} onClick={() => setStyles((x) => (on ? (x.length > 1 ? x.filter((y) => y !== s.value) : x) : [...x, s.value]))} className={`rounded-full border px-3 py-1 text-[0.8rem] ${on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)]"}`}>{s.label}</button>; })}
          </div>
        </div>
      )}
      <label className="mt-3 block text-[0.8rem] font-semibold">Who marks it<select value={marking} onChange={(e) => setMarking(e.target.value as Marking)} className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--page)] px-2 py-1.5 text-[0.88rem]">{MARKING.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
      {error && <p role="alert" className="mt-3 text-[0.85rem] text-[var(--danger)]">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={() => void create()} disabled={busy || uploading || (needsFile && !file)} className="flex-1 rounded-full bg-[var(--accent)] py-2.5 text-[0.92rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50" data-exercise-create="">{busy ? "Starting…" : source === "exact" ? "Use my questions" : "Write the questions"}</button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-full border border-[var(--border-strong)] px-4 py-2.5 text-[0.88rem]">Cancel</button>}
      </div>
      {phone && <PhoneCapturePanel onClose={() => setPhone(false)} onDocument={onPhoneDoc} />}
    </div>
  );
}
