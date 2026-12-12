"use client";

/**
 * THE LESSON STUDIO (/teach/lesson/[id]; lib/teach, owner 2026-12-09). The lesson plays on the left, the real player,
 * filling in board by board while it is made. On the right: its boards (pick one, take it out or put it back), a chat
 * to change the picked board ("add an example", "explain this more simply", "make the picture bigger") that redraws it
 * with the real board writer, the link (Generate link / Update the link / Copy), and the students who watched.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowUp, BarChart3, BookCopy, CalendarPlus, Check, Copy, Eye, EyeOff, Link2, Loader2, Play, RotateCcw, Sparkles, Users } from "lucide-react";
import { LessonPlayer } from "@/components/LessonPlayer";
import type { Beat } from "@/lib/lessonContent";
import type { Share, ShareViewRow, TeachLesson } from "@/lib/teach/types";
import { ExercisePanel } from "./ExercisePanel";
import { ClassPanel } from "./ClassPanel";
import { BuildView, type BuildCard } from "./BuildView";
import { InsightsPanel } from "./InsightsPanel";
import { AssignDialog } from "./AssignDialog";
import { ShareRow } from "./ui";
import { forceVoice } from "@/lib/voiceChoice";

type Snapshot = {
  beats: Beat[]; complete: boolean; plannedBeatCount: number; topic: string; error: string | null; status: string;
  /** A lecture: every planned board and how far it is (lib/progressiveLectureTypes.ts beatStatus). */
  beatStatus?: Array<{ sequence: number; title: string; state: string }>;
  /** Narrated slides: every slide's own picture from the start, and whether it is explained yet. */
  slides?: Array<{ n: number; image: string; title: string; ready: boolean; made?: "added" | "changed" | null }>;
};
type Data = { lesson: TeachLesson; share: Share | null; views: ShareViewRow[]; /** A copy of a colleague's lesson: its frozen boards. */ beats?: Beat[]; /** The teacher's name: the speaker when the lesson is in their own voice. */ teacherName?: string };
type Tab = "boards" | "exercise" | "students" | "insights";
const TABS: Tab[] = ["boards", "exercise", "students", "insights"];

export function LessonStudio({ id }: { id: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  // The player restarts from a board only when the teacher picks one (or a changed board is ready).
  const [playFrom, setPlayFrom] = useState({ index: 0, key: 0 });
  // The player starts talking as soon as it shows, so it shows only once the teacher asks to see the lesson.
  const [previewing, setPreviewing] = useState(false);
  // ?tab=insights (Home's questions, a class's assignment) or ?tab=students (work to mark) opens that tab.
  const [tab, setTab] = useState<Tab>(() => { try { const t = new URLSearchParams(window.location.search).get("tab"); return TABS.includes(t as Tab) ? (t as Tab) : "boards"; } catch { return "boards"; } });
  const [assigning, setAssigning] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const editing = data?.lesson.edits.filter((e) => e.status === "running") ?? [];
  const editingRef = useRef(editing.length);
  useEffect(() => { editingRef.current = editing.length; }, [editing.length]);

  const loadLesson = useCallback(async () => {
    const res = await fetch(`/api/teach/lessons/${encodeURIComponent(id)}`, { cache: "no-store" });
    const d = await res.json().catch(() => null);
    if (!res.ok) throw new Error(d?.error || "This lesson could not be loaded.");
    setData(d);
    // A colleague's lesson, copied: its boards are frozen on its link (no session, nothing being made).
    if (d.lesson?.copiedFrom) setSnap({ beats: d.beats ?? [], complete: true, plannedBeatCount: (d.beats ?? []).length, topic: d.lesson.title, error: null, status: "ready" });
    if (d.share) setLink((l) => l ?? `${window.location.origin}/l/${d.share.shareId}`);
    return d as Data;
  }, [id]);
  // A lecture's boards come from its session; "Your slides, narrated" from its slides (app/api/teach/lessons/[id]/slides).
  const isCopy = Boolean(data?.lesson.copiedFrom);
  const isSlides = data ? (isCopy ? null : Boolean(data.lesson.slides)) : null;
  const loadSnap = useCallback(async () => {
    if (isSlides === null) return;
    const res = await fetch(isSlides ? `/api/teach/lessons/${encodeURIComponent(id)}/slides` : `/api/progressive-lectures/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (res.ok) setSnap(await res.json());
  }, [id, isSlides]);

  useEffect(() => { queueMicrotask(() => { loadLesson().catch((e) => setError(e.message)); }); }, [loadLesson]);
  // The preview speaks in the voice the lesson was made in (its narration is already made in it).
  const lessonVoice = data?.lesson.voice ?? null;
  const teacherName = data?.teacherName ?? null;
  useEffect(() => {
    forceVoice(lessonVoice, teacherName);
    return () => forceVoice(null);
  }, [lessonVoice, teacherName]);

  // While it is being made: the boards as they come (the same stream the lesson page listens to).
  // Narrated slides: checked every 3 s until every slide is explained.
  const slidesDone = Boolean(isSlides && snap?.complete);
  useEffect(() => {
    if (!isSlides) return;
    queueMicrotask(() => void loadSnap());
    if (slidesDone) return;
    const t = window.setInterval(() => { if (!editingRef.current) void loadSnap(); }, 3000);
    return () => window.clearInterval(t);
  }, [isSlides, slidesDone, loadSnap]);
  useEffect(() => {
    if (isSlides !== false) return;
    let es: EventSource | null = null;
    queueMicrotask(() => void loadSnap());
    es = new EventSource(`/api/progressive-lectures/${encodeURIComponent(id)}/events`);
    es.addEventListener("snapshot", (ev) => {
      const s = JSON.parse((ev as MessageEvent).data) as Snapshot;
      // A board being changed drops out of the stream until it is ready: keep showing the lesson as it was.
      if (editingRef.current) return;
      setSnap(s);
      if (s.complete) es?.close();
    });
    es.addEventListener("stream-error", () => es?.close());
    return () => es?.close();
  }, [id, loadSnap, isSlides]);

  // A change in progress: checked every 3 s until it is done, then the new board plays.
  useEffect(() => {
    if (!editing.length) return;
    const t = window.setInterval(async () => {
      const d = await loadLesson().catch(() => null);
      if (d && !d.lesson.edits.some((e) => e.status === "running")) {
        await loadSnap();
        const last = d.lesson.edits[d.lesson.edits.length - 1];
        if (last) { setPreviewing(true); setPlayFrom((p) => ({ index: last.sequence, key: p.key + 1 })); }
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [editing.length, loadLesson, loadSnap]);

  const beats = snap?.beats ?? [];
  const total = Math.max(snap?.plannedBeatCount ?? 0, beats.length);
  const hidden = new Set(data?.lesson.hidden ?? []);

  const pick = (i: number) => { setSelected(i); setPreviewing(true); setPlayFrom((p) => ({ index: i, key: p.key + 1 })); };
  const toggleHidden = async (i: number) => {
    const res = await fetch(`/api/teach/lessons/${encodeURIComponent(id)}/hide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sequence: i, hidden: !hidden.has(i) }) });
    const d = await res.json().catch(() => null);
    if (res.ok && d?.lesson) setData((x) => (x ? { ...x, lesson: d.lesson } : x));
  };
  const send = async () => {
    const instruction = draft.trim();
    if (!instruction || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/teach/lessons/${encodeURIComponent(id)}/edit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sequence: selected, instruction }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "That change could not be started.");
      setDraft("");
      setData((x) => (x ? { ...x, lesson: d.lesson } : x));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That change could not be started.");
    } finally {
      setSending(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };
  const publish = async () => {
    setPublishing(true);
    setError(null);
    try {
      const res = await fetch(`/api/teach/lessons/${encodeURIComponent(id)}/publish`, { method: "POST" });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "The link could not be made.");
      setLink(`${window.location.origin}/l/${d.share.shareId}`);
      setData((x) => (x ? { ...x, lesson: d.lesson, share: d.share } : x));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The link could not be made.");
    } finally {
      setPublishing(false);
    }
  };
  const copy = () => { if (link) void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); };

  if (error && !data) {
    return <div className="grid h-[100dvh] place-items-center bg-[var(--page)] px-6 text-center text-[var(--text)]"><div><p role="alert">{error}</p><Link href="/teach" className="mt-4 inline-block underline">Back to your lessons</Link></div></div>;
  }
  // Every board (or slide) of the lesson, as the build view shows it while it is made and after.
  const cards: BuildCard[] = (() => {
    if (snap?.slides) {
      const firstWaiting = snap.slides.findIndex((x) => !x.ready);
      return snap.slides.map((x, i) => ({ index: i, title: x.title, image: x.image, beat: beats[i], made: x.made ?? null, state: x.ready ? "ready" : snap.status === "making" && firstWaiting >= 0 && i < firstWaiting + 4 ? "making" : snap.status === "making" ? "waiting" : "failed" }));
    }
    const n = Math.max(total, beats.length, snap?.beatStatus?.length ?? 0);
    return Array.from({ length: n }, (_, i) => {
      const b = beats[i];
      const st = snap?.beatStatus?.find((x) => x.sequence === i);
      const state: BuildCard["state"] = b ? "ready" : st?.state === "failed" ? "failed" : st && st.state !== "planned" && st.state !== "not-started" ? "making" : "waiting";
      return { index: i, title: b?.title ?? st?.title ?? `Board ${i + 1}`, state, beat: b };
    });
  })();
  const lesson = data?.lesson;
  const status = !snap ? "Loading…" : snap.error ? "Something went wrong while it was made" : snap.complete ? `Ready · ${beats.length} boards` : `Being made · ${beats.length} of ${total || "?"} boards`;
  const published = Boolean(data?.share);

  return (
    <div className="teach-ui flex h-[100dvh] flex-col bg-[var(--page)] text-[var(--text)] lg:flex-row" data-lesson-studio="">
      <div className="relative min-h-[55vh] min-w-0 flex-1 overflow-hidden lg:min-h-0">
        {!previewing ? (
          <BuildView title={lesson?.title ?? snap?.topic ?? "Lesson"} cards={cards} total={cards.length} complete={Boolean(snap?.complete)} onOpen={pick} onPreview={() => pick(beats[selected] ? selected : 0)} onRetry={isSlides ? () => { void fetch(`/api/teach/lessons/${encodeURIComponent(id)}/slides`, { method: "POST" }).then(() => loadSnap()); } : undefined} />
        ) : beats.length ? (
          <div className="teach-ui-off contents">
          <LessonPlayer
            key={`studio-${playFrom.key}`}
            beats={beats}
            title={lesson?.title ?? snap?.topic ?? "Lesson"}
            startIndex={Math.min(playFrom.index, beats.length - 1)}
            autoStart={false}
            hasMoreBeats={!snap?.complete}
            totalBeatCount={total || undefined}
            onBeatIndexChange={(i) => setSelected(i)}
            onExit={() => window.location.assign("/teach")}
          />
          </div>
        ) : (
          <div className="grid h-full place-items-center text-center text-[var(--text-muted)]">
            <div><Loader2 className="mx-auto animate-spin" aria-hidden="true" /><p className="mt-3">Aria is making the first boards…</p></div>
          </div>
        )}
      </div>

      <aside className="flex w-full shrink-0 flex-col border-t border-[var(--border)] bg-[var(--surface)] lg:h-[100dvh] lg:w-[400px] lg:border-l lg:border-t-0" aria-label="Lesson studio">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Link href="/teach" className="grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Back to your lessons"><ArrowLeft size={17} aria-hidden="true" /></Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[1rem] font-semibold">{lesson?.title ?? "Lesson"}</h1>
            <p className="text-[0.78rem] text-[var(--text-muted)]" data-studio-status="">{status}</p>
          </div>
        </div>

        <div className="border-b border-[var(--border)] px-4 py-3">
          {published && link ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--page)] px-3 py-2">
                <Link2 size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-[0.85rem]" data-studio-link="">{link}</span>
                <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[0.8rem] font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)]">{copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{copied ? "Copied" : "Copy"}</button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <ShareRow url={link} title={lesson?.title ?? "Lesson"} message={`Today's lesson: "${lesson?.title ?? "Lesson"}"`} compact />
                <button type="button" onClick={() => setAssigning(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[0.8rem] font-semibold hover:bg-[var(--accent)] hover:text-[var(--accent-on)]" data-studio-assign=""><CalendarPlus size={14} aria-hidden="true" /> Assign to class</button>
              </div>
              {lesson?.changedSincePublish && (
                <button type="button" onClick={() => void publish()} disabled={publishing || !snap?.complete} className="rounded-full bg-[var(--accent)] py-2 text-[0.88rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50">{publishing ? "Updating…" : "Update the link"}</button>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => void publish()} disabled={publishing || !snap?.complete || editing.length > 0} className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-2.5 text-[0.95rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50" data-studio-publish="">
              <Link2 size={16} aria-hidden="true" /> {publishing ? "Making the link…" : "Share with class"}
            </button>
          )}
        </div>

        <div className="flex border-b border-[var(--border)] px-2" role="tablist">
          {TABS.filter((t) => !(isCopy && t === "exercise")).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`flex-1 whitespace-nowrap border-b-2 px-1.5 py-2.5 text-[0.82rem] font-semibold ${tab === t ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
              {t === "boards" ? "Boards" : t === "exercise" ? "Exercise" : t === "insights" ? <span className="inline-flex items-center gap-1.5" data-studio-tab-insights=""><BarChart3 size={14} aria-hidden="true" /> Insights</span> : <span className="inline-flex items-center gap-1.5"><Users size={14} aria-hidden="true" /> Class{data?.views.length ? ` (${data.views.length})` : ""}</span>}
            </button>
          ))}
        </div>

        {tab === "boards" ? (
          <>
            {previewing && <button type="button" onClick={() => setPreviewing(false)} className="mx-3 mt-2 self-start text-[0.8rem] text-[var(--accent)] hover:underline" data-studio-all-boards="">See all boards</button>}
            <ol className="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="Boards">
              {Array.from({ length: Math.max(total, beats.length) }, (_, i) => {
                const b = beats[i];
                const off = hidden.has(i);
                const busy = editing.some((e) => e.sequence === i);
                return (
                  <li key={i} className={`group flex items-center gap-2 rounded-lg px-2 py-1.5 ${selected === i ? "bg-[var(--surface-2)]" : ""}`} data-studio-board={i}>
                    <button type="button" disabled={!b} onClick={() => pick(i)} className={`flex min-w-0 flex-1 items-center gap-2 text-left ${off ? "opacity-45" : ""}`}>
                      <span className="grid size-6 shrink-0 place-items-center rounded-full border border-[var(--border-strong)] text-[0.72rem] tabular-nums">{i + 1}</span>
                      <span className={`truncate text-[0.88rem] ${off ? "line-through" : ""}`}>{b?.title ?? "Being made…"}</span>
                    </button>
                    {busy && <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" aria-label="Being changed" />}
                    {b && !busy && !isCopy && (
                      <>
                        <button type="button" onClick={() => pick(i)} className="grid size-7 place-items-center rounded-md text-[var(--text-faint)] opacity-0 hover:text-[var(--text)] group-hover:opacity-100" aria-label={`Play board ${i + 1}`} title="Play from here"><Play size={13} aria-hidden="true" /></button>
                        <button type="button" onClick={() => void toggleHidden(i)} className={`grid size-7 place-items-center rounded-md ${off ? "text-[var(--accent)]" : "text-[var(--text-faint)] opacity-0 group-hover:opacity-100"} hover:text-[var(--text)]`} aria-label={off ? `Put board ${i + 1} back` : `Take board ${i + 1} out`} title={off ? "Put it back" : "Take it out of the lesson"}>{off ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}</button>
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
            {isCopy ? (
              <p className="flex items-start gap-2 border-t border-[var(--border)] px-4 py-3 text-[0.82rem] text-[var(--text-muted)]" data-studio-copy-note=""><BookCopy size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />{lesson?.copiedFrom?.teacherName}&apos;s lesson from your school library. Its boards stay as they made them; your students&apos; numbers are yours.</p>
            ) : lesson && (lesson.slides || snap?.complete) ? (
              <SlidesChatBox lesson={lesson} unit={lesson.slides ? "slide" : "board"} open={selected} draft={draft} setDraft={setDraft} onSend={() => void send()} sending={sending} error={error} />
            ) : (
            <div className="border-t border-[var(--border)] px-3 pb-3 pt-2">
              <History lesson={lesson} />
              {error && <p role="alert" className="mb-2 flex items-center gap-2 text-[0.85rem] text-[var(--danger)]"><RotateCcw size={13} aria-hidden="true" />{error}</p>}
              <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--page)] px-3 pb-2 pt-2 focus-within:border-[var(--accent)]">
                <label htmlFor="studio-box" className="text-[0.75rem] font-semibold text-[var(--text-muted)]">Change board {selected + 1}</label>
                <textarea
                  id="studio-box"
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onKey}
                  disabled={!beats[selected] || editing.some((e) => e.sequence === selected)}
                  placeholder="e.g. add an example"
                  className="mt-1 block w-full resize-none bg-transparent text-[0.95rem] leading-[1.45] outline-none placeholder:text-[var(--text-faint)] disabled:opacity-50"
                />
                <div className="flex items-center justify-between">
                  <span />
                  <button type="button" onClick={() => void send()} disabled={!draft.trim() || sending || !beats[selected]} aria-label="Send the change" className="grid size-8 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-30"><ArrowUp size={16} aria-hidden="true" /></button>
                </div>
              </div>
            </div>
            )}
          </>
        ) : tab === "exercise" ? (
          <ExercisePanel lessonId={id} onChanged={() => void loadLesson().catch(() => undefined)} />
        ) : tab === "insights" ? (
          <InsightsPanel lessonId={id} onPlayBoard={(i) => { if (beats[i]) pick(i); }} />
        ) : (
          <ClassPanel lessonId={id} published={published} views={data?.views ?? []} hasExercise={Boolean(data?.share?.exercise || lesson?.exercise?.examId)} />
        )}
      </aside>
      {assigning && <AssignDialog lesson={{ id, title: lesson?.title ?? "Lesson" }} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); void loadLesson().catch(() => undefined); }} />}
    </div>
  );
}

function History({ lesson }: { lesson?: TeachLesson }) {
  const edits = (lesson?.edits ?? []).slice(-4);
  if (!edits.length) return null;
  return (
    <ul className="mb-2 flex flex-col gap-1" aria-label="Your changes" data-studio-history="">
      {edits.map((e) => (
        <li key={`${e.at}-${e.sequence}`} className="flex items-start gap-2 text-[0.8rem]">
          {e.status === "running" ? <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin text-[var(--accent)]" aria-hidden="true" /> : e.ok ? <Check size={13} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" /> : <RotateCcw size={13} className="mt-0.5 shrink-0 text-[var(--danger)]" aria-hidden="true" />}
          <span className="min-w-0 text-[var(--text-muted)]"><b className="text-[var(--text)]">Board {e.sequence + 1}:</b> {e.instruction}{e.status === "running" ? " (redrawing…)" : e.ok ? "" : ` (failed${e.error ? `: ${e.error}` : ""})`}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * THE SLIDES CHAT, on the right (owner 2026-12-10: "the chat should do everything"). The teacher's messages and Aria's
 * answers; anything about the open slide or the whole deck — say it differently, leave something out, add a slide in
 * the same design, change what a slide shows, take one out, move one (lib/teach/slideChat.ts).
 */
function SlidesChatBox({ lesson, unit, open, draft, setDraft, onSend, sending, error }: { lesson: TeachLesson; /** What the lesson is made of: the teacher's slides, or Aria's boards. */ unit: "slide" | "board"; open: number; draft: string; setDraft: (v: string) => void; onSend: () => void; sending: boolean; error: string | null }) {
  const thread = lesson.edits.slice(-12);
  const busy = thread.some((e) => e.status === "running");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [thread.length, busy]);
  const ideas = unit === "slide"
    ? [`Don't explain the picture on slide ${open + 1}`, `Make slide ${open + 1} simpler`, `Add a slide after slide ${open + 1} about `]
    : [`Add an everyday example to board ${open + 1}`, `Change the picture on board ${open + 1} to `, `Add a board after board ${open + 1} about `];
  return (
    <div className="flex max-h-[52%] min-h-[180px] flex-col border-t border-[var(--border)]" data-slides-chat="">
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2.5">
        {!thread.length && (
          <p className="flex items-start gap-2 px-1 pb-2 text-[0.82rem] text-[var(--text-muted)]"><Sparkles size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />{unit === "slide" ? <>Tell Aria what to change: what she says on a slide, what to leave out, new slides in your deck&apos;s design, the order.</> : <>Tell Aria what to change: what she says on a board, its picture, new boards, what to leave out, the order.</>}</p>
        )}
        <ul className="flex flex-col gap-2 pb-2">
          {thread.map((e) => (
            <li key={e.at} className="flex flex-col gap-1.5" data-chat-turn={e.status ?? "done"}>
              <p className="ml-auto max-w-[88%] rounded-[16px] rounded-br-md bg-[var(--surface-2)] px-3 py-2 text-[0.86rem]">{e.instruction}</p>
              <div className="flex max-w-[92%] items-start gap-2">
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><Sparkles size={12} aria-hidden="true" /></span>
                {e.status === "running" && e.waiting ? (
                  <p className="flex items-start gap-1.5 text-[0.84rem] text-[var(--text-muted)]" data-chat-waiting=""><Loader2 size={13} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" /> I&apos;ll do this as soon as your {unit === "slide" ? "slides are all explained" : "boards are all made"} ({e.waiting} ready).</p>
                ) : e.status === "running" ? (
                  <p className="flex items-center gap-1.5 text-[0.84rem] text-[var(--text-muted)]"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Working on it… {unit === "slide" ? "a new slide takes about a minute" : "a new or redrawn board takes a few minutes, like when the lesson was made"}.</p>
                ) : e.ok ? (
                  <p className="text-[0.86rem] leading-snug" data-chat-reply="">{e.reply ?? "Done."}</p>
                ) : (
                  <p className="text-[0.86rem] text-[var(--danger)]">{e.error ?? "That did not work. Try saying it another way."}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div ref={end} />
      </div>
      <div className="px-3 pb-3 pt-1">
        {!draft && !busy && (
          <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
            {ideas.map((t) => <button key={t} type="button" onClick={() => setDraft(t)} className="shrink-0 rounded-full border border-[var(--border)] px-2.5 py-1 text-[0.74rem] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]">{t.trim()}{t.endsWith(" ") ? "…" : ""}</button>)}
          </div>
        )}
        {error && <p role="alert" className="mb-2 flex items-center gap-2 text-[0.82rem] text-[var(--danger)]"><RotateCcw size={13} aria-hidden="true" />{error}</p>}
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--page)] px-3 pb-2 pt-2 focus-within:border-[var(--accent)]">
          <label htmlFor="studio-box" className="text-[0.74rem] font-semibold text-[var(--text-muted)]">Ask Aria · {unit} {open + 1} is open</label>
          <textarea
            id="studio-box"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) onSend(); } }}
            disabled={busy}
            placeholder={unit === "slide" ? "e.g. add a slide after this one on our prices, in the same design" : "e.g. add a board after this one with a worked example"}
            className="mt-1 block w-full resize-none bg-transparent text-[0.92rem] leading-[1.45] outline-none placeholder:text-[var(--text-faint)] disabled:opacity-50"
            data-slides-chat-input=""
          />
          <div className="flex items-center justify-end">
            <button type="button" onClick={onSend} disabled={!draft.trim() || sending || busy} aria-label="Send" className="grid size-8 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-30" data-slides-chat-send=""><ArrowUp size={16} aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
