"use client";

/**
 * THE VIVA STUDIO (/teach/viva/[id]; owner brief 2026-12-12). Left: the questions (each with what a full answer must
 * contain and its marks — all editable) and the viva's settings (time or none, Aria's voice, warnings allowed, whether
 * Aria may explain an answer after it is given). Right: the chat with Aria that makes and changes the questions, fed by
 * any upload — a PDF, slides, photos from the phone, typed notes, or the teacher's own questions (kept word for word).
 * Share gives a link and a code. Results: every student's attempt, marked, and the PDF (one page per student).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Download, FileUp, Loader2, Mic, Plus, RotateCcw, Send, Share2, Smartphone, Sparkles, Trash2, X } from "lucide-react";
import { defaultAttach } from "@/components/planner/api";
import { PhoneCapturePanel } from "@/components/upload/PhoneCapturePanel";
import type { CapturedDocument } from "@/lib/pendingBrief";
import { endLabel, formatClock, LIVE_VOICES, type Viva, type VivaAttempt, type VivaQuestion, type VivaSettings } from "@/lib/teach/vivaRules";
import { PageBody, TeacherShell } from "./TeacherShell";
import { Button, Chip, Modal, ShareRow, cx, fieldClass, shortDate } from "./ui";

export function VivaStudio({ id }: { id: string }) {
  return <TeacherShell active="vivas"><Studio id={id} /></TeacherShell>;
}

const VERDICT = { correct: { word: "Correct", tone: "ok" }, partial: { word: "Partly", tone: "warn" }, incorrect: { word: "Incorrect", tone: "danger" }, "not-answered": { word: "Not answered", tone: "plain" } } as const;

function Studio({ id }: { id: string }) {
  const [viva, setViva] = useState<Viva | null>(null);
  const [attempts, setAttempts] = useState<VivaAttempt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"questions" | "results">(() => { try { return new URLSearchParams(window.location.search).get("tab") === "results" ? "results" : "questions"; } catch { return "questions"; } });
  const [share, setShare] = useState<{ url: string; code: string } | null>(null);
  const [sharing, setSharing] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/teach/vivas/${id}`, { cache: "no-store" });
    const d = await r.json().catch(() => null);
    if (!r.ok) { setError(d?.error ?? "This viva could not be opened."); return; }
    setViva(d.viva);
    setAttempts(d.attempts ?? []);
  }, [id]);
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);
  // Results being marked: looked at again until they are done.
  useEffect(() => {
    if (!attempts.some((a) => a.status === "marking" || a.status === "in-progress")) return;
    const t = window.setInterval(() => void load(), 6000);
    return () => window.clearInterval(t);
  }, [attempts, load]);

  const patch = useCallback(async (body: Partial<Pick<Viva, "title" | "questions">> & { settings?: Partial<VivaSettings> }) => {
    const r = await fetch(`/api/teach/vivas/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (r.ok && d?.viva) setViva(d.viva);
  }, [id]);
  const openShare = async () => {
    setSharing(true);
    try {
      const r = await fetch(`/api/teach/vivas/${id}/share`, { method: "POST" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setViva(d.viva);
      setShare({ url: d.url, code: d.code });
    } catch (e) { setError(e instanceof Error ? e.message : "The link could not be made."); } finally { setSharing(false); }
  };

  if (error && !viva) return <PageBody><p role="alert">{error}</p></PageBody>;
  if (!viva) return <PageBody><Loader2 className="mx-auto mt-20 animate-spin text-[var(--text-muted)]" aria-label="Opening the viva" /></PageBody>;
  const marks = viva.questions.reduce((n, q) => n + q.marks, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:h-[100dvh] lg:flex-row" data-viva-studio={viva.id}>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-6 sm:px-8">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="inline-flex items-center gap-1.5 text-[0.78rem] font-semibold uppercase tracking-wider text-[var(--accent)]"><Mic size={13} aria-hidden="true" /> Viva</p>
              <input defaultValue={viva.title} key={viva.title} onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== viva.title) void patch({ title: t }); }} className="mt-1 w-full bg-transparent text-[1.7rem] font-bold leading-tight outline-none focus:underline" aria-label="Viva title" data-viva-title="" />
              <p className="mt-1 text-[0.88rem] text-[var(--text-muted)]">{viva.questions.length} question{viva.questions.length === 1 ? "" : "s"} · {marks} mark{marks === 1 ? "" : "s"} · {viva.settings.minutes ? `${viva.settings.minutes} min` : "no time limit"}{viva.code ? ` · code ${viva.code}` : ""}</p>
            </div>
            {viva.code && <a href={`/v/${viva.code}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-4 py-2.5 text-[0.9rem] font-semibold hover:border-[var(--accent)]" data-viva-try=""><ArrowUpRight size={15} aria-hidden="true" /> Try it</a>}
            <Button onClick={() => void openShare()} disabled={sharing || !viva.questions.length} data-viva-share="">{sharing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />} Share</Button>
          </div>
          <div className="mt-5 flex gap-1 border-b border-[var(--border)]" role="tablist">
            {(["questions", "results"] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx("-mb-px border-b-2 px-4 py-2.5 text-[0.92rem] font-semibold", tab === t ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]")} data-viva-tab={t}>
                {t === "questions" ? "Questions" : `Results${attempts.length ? ` (${attempts.length})` : ""}`}
              </button>
            ))}
          </div>
          {tab === "questions" ? <QuestionsTab viva={viva} patch={patch} /> : <ResultsTab viva={viva} attempts={attempts} reload={load} />}
        </div>
      </div>
      <ChatPanel viva={viva} onViva={setViva} />
      {share && (
        <Modal title="Share the viva" onClose={() => setShare(null)}>
          <p className="text-[0.9rem] text-[var(--text-muted)]">Students open the link (or go to <b>{share.url.replace(/\/v\/.*$/, "/v")}</b> and type the code), sign in, and sit it with their camera on.</p>
          <div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-4 text-center">
            <p className="text-[0.78rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Code</p>
            <p className="mt-1 font-mono text-[2rem] font-bold tracking-[0.25em]" data-viva-code="">{share.code}</p>
            <p className="mt-2 break-all text-[0.85rem]">{share.url}</p>
          </div>
          <div className="mt-4"><ShareRow url={share.url} title={viva.title} message={`Your viva "${viva.title}" is ready. Open this link, sign in and turn your camera on:`} /></div>
        </Modal>
      )}
    </div>
  );
}

function QuestionsTab({ viva, patch }: { viva: Viva; patch: (b: Partial<Pick<Viva, "title" | "questions">> & { settings?: Partial<VivaSettings> }) => Promise<void> }) {
  const s = viva.settings;
  const setQs = (qs: VivaQuestion[]) => void patch({ questions: qs });
  const custom = s.minutes !== null && ![5, 10, 15, 20, 30].includes(s.minutes);
  return (
    <div className="mt-5 space-y-5">
      <section className="grid grid-cols-1 gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2" data-viva-settings="">
        <label className="text-[0.85rem] font-semibold">Time
          <select value={s.minutes === null ? "none" : custom ? "custom" : String(s.minutes)} onChange={(e) => void patch({ settings: { minutes: e.target.value === "none" ? null : e.target.value === "custom" ? 12 : Number(e.target.value) } })} className={cx(fieldClass, "mt-1")} data-viva-minutes="">
            <option value="none">No time limit</option>
            {[5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} minutes</option>)}
            <option value="custom">{custom ? `${s.minutes} minutes` : "Other…"}</option>
          </select>
          {custom && <input type="number" min={1} max={60} defaultValue={s.minutes ?? 12} onBlur={(e) => void patch({ settings: { minutes: Number(e.target.value) || 12 } })} className={cx(fieldClass, "mt-1")} aria-label="Minutes" />}
        </label>
        <label className="text-[0.85rem] font-semibold">Aria&apos;s voice
          <select value={s.voice} onChange={(e) => void patch({ settings: { voice: e.target.value } })} className={cx(fieldClass, "mt-1")} data-viva-voice="">
            {LIVE_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
        <label className="text-[0.85rem] font-semibold">Warnings before it ends
          <select value={s.warnings} onChange={(e) => void patch({ settings: { warnings: Number(e.target.value) } })} className={cx(fieldClass, "mt-1")} data-viva-warnings-setting="">
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} warning{n === 1 ? "" : "s"}</option>)}
          </select>
        </label>
        <label className="flex items-start gap-2.5 self-end rounded-xl px-1 py-2 text-[0.85rem]">
          <input type="checkbox" checked={s.revealAnswers} onChange={(e) => void patch({ settings: { revealAnswers: e.target.checked } })} className="mt-0.5 size-4 accent-[var(--accent)]" data-viva-reveal="" />
          <span><b>Aria may explain an answer</b> after a student has answered it, if they ask. Off: she never gives answers during the viva.</span>
        </label>
      </section>

      {!viva.questions.length ? (
        <div className="rounded-[20px] border border-dashed border-[var(--border-strong)] p-8 text-center" data-viva-empty="">
          <Sparkles size={22} className="mx-auto text-[var(--accent)]" aria-hidden="true" />
          <p className="mt-2 font-semibold">No questions yet</p>
          <p className="mx-auto mt-1 max-w-[420px] text-[0.9rem] text-[var(--text-muted)]">Upload your notes, slides or your own questions on the right (photos from your phone too), or just tell Aria the topic and level.</p>
          <button type="button" onClick={() => setQs([{ id: Math.random().toString(36).slice(2, 10), text: "New question", points: [], marks: 2 }])} className="mt-4 text-[0.88rem] font-semibold text-[var(--accent)] underline-offset-2 hover:underline">or write one yourself</button>
        </div>
      ) : (
        <ol className="space-y-3" data-viva-questions="">
          {viva.questions.map((q, i) => (
            <QuestionCard key={q.id} q={q} n={i + 1} last={i === viva.questions.length - 1}
              onChange={(next) => setQs(viva.questions.map((x) => (x.id === q.id ? next : x)))}
              onRemove={() => setQs(viva.questions.filter((x) => x.id !== q.id))}
              onMove={(d) => { const qs = [...viva.questions]; const j = i + d; if (j < 0 || j >= qs.length) return; [qs[i], qs[j]] = [qs[j], qs[i]]; setQs(qs); }} />
          ))}
          <li>
            <button type="button" onClick={() => setQs([...viva.questions, { id: Math.random().toString(36).slice(2, 10), text: "New question", points: [], marks: 2 }])} className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[var(--border-strong)] px-4 py-2 text-[0.88rem] hover:border-[var(--accent)]" data-viva-add=""><Plus size={15} aria-hidden="true" /> Add a question</button>
          </li>
        </ol>
      )}
    </div>
  );
}

function QuestionCard({ q, n, last, onChange, onRemove, onMove }: { q: VivaQuestion; n: number; last: boolean; onChange: (q: VivaQuestion) => void; onRemove: () => void; onMove: (d: -1 | 1) => void }) {
  return (
    <li className="group rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-4" data-viva-question={n}>
      <div className="flex items-start gap-3">
        <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[0.8rem] font-bold text-[var(--accent-on)]">{n}</span>
        <div className="min-w-0 flex-1">
          <textarea defaultValue={q.text} key={q.text} rows={Math.min(5, Math.max(1, Math.ceil(q.text.length / 70)))} onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== q.text) onChange({ ...q, text: t, exact: q.exact }); }} className="w-full resize-none bg-transparent text-[1rem] font-semibold leading-snug outline-none focus:rounded-lg focus:bg-[var(--surface-2)] focus:px-2" aria-label={`Question ${n}`} />
          <p className="mt-2 text-[0.75rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">A full answer has {q.exact && <Chip className="ml-1 normal-case tracking-normal">your words, kept exactly</Chip>}</p>
          <textarea defaultValue={q.points.join("\n")} key={q.points.join("|")} rows={Math.max(2, q.points.length)} placeholder="One point per line" onBlur={(e) => { const pts = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean); if (pts.join("|") !== q.points.join("|")) onChange({ ...q, points: pts }); }} className="mt-1 w-full resize-none rounded-lg bg-[var(--surface-2)] px-3 py-2 text-[0.88rem] leading-relaxed outline-none" aria-label={`Points for question ${n}`} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <label className="flex items-center gap-1 text-[0.8rem] text-[var(--text-muted)]">
            <input type="number" min={1} max={20} defaultValue={q.marks} key={q.marks} onBlur={(e) => { const m = Math.max(1, Math.min(20, Number(e.target.value) || 1)); if (m !== q.marks) onChange({ ...q, marks: m }); }} className="w-12 rounded-lg border border-[var(--border)] bg-transparent px-1.5 py-1 text-center text-[0.9rem] text-[var(--text)]" aria-label={`Marks for question ${n}`} /> marks
          </label>
          <div className="flex gap-0.5 opacity-60 transition group-hover:opacity-100">
            <button type="button" onClick={() => onMove(-1)} disabled={n === 1} className="grid size-7 place-items-center rounded-full hover:bg-[var(--surface-2)] disabled:opacity-30" aria-label="Move up"><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" onClick={() => onMove(1)} disabled={last} className="grid size-7 place-items-center rounded-full hover:bg-[var(--surface-2)] disabled:opacity-30" aria-label="Move down"><ArrowDown size={14} aria-hidden="true" /></button>
            <button type="button" onClick={onRemove} className="grid size-7 place-items-center rounded-full text-[var(--danger)] hover:bg-[var(--surface-2)]" aria-label={`Remove question ${n}`}><Trash2 size={14} aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </li>
  );
}

function ChatPanel({ viva, onViva }: { viva: Viva; onViva: (v: Viva) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<"material" | "questions">("material");
  const [phone, setPhone] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [viva.chat.length, busy]);

  const send = useCallback(async (message: string, current: Viva = viva) => {
    const m = message.trim();
    if (!m) return;
    setBusy("Aria is working on it…");
    setError(null);
    onViva({ ...current, chat: [...current.chat, { role: "teacher", text: m, at: new Date().toISOString() }] });
    try {
      const r = await fetch(`/api/teach/vivas/${current.id}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || "Aria could not do that.");
      onViva(d.viva);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Aria could not do that.");
      onViva(current);
    } finally { setBusy(null); }
  }, [viva, onViva]);

  const addSource = async (input: File | { documentId: string; name?: string; pageCount?: number; parse?: unknown }, kind: "material" | "questions") => {
    setBusy(input instanceof File ? `Reading ${input.name}…` : "Reading your photos…");
    setError(null);
    try {
      const a = await defaultAttach(input as never, { purpose: kind === "questions" ? "example-questions" : "teach-from" });
      const r = await fetch(`/api/teach/vivas/${viva.id}/sources`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attachmentId: a.id, purpose: kind }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || "That could not be read.");
      onViva(d.viva);
      setBusy(null);
      // A first upload goes straight to work.
      if (!d.viva.questions.length) await send(kind === "questions" ? "Use my questions exactly as written, and write what a full answer to each must contain." : `Make 6 viva questions from "${a.name || "my file"}", a mix of recall and explain-why.`, d.viva);
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be read."); setBusy(null); }
  };
  const removeSource = async (sourceId: string) => {
    const r = await fetch(`/api/teach/vivas/${viva.id}/sources?source=${sourceId}`, { method: "DELETE" });
    const d = await r.json().catch(() => null);
    if (r.ok) onViva(d.viva);
  };

  const ideas = viva.questions.length
    ? ["Add 2 harder 'why' questions", "Make them simpler for younger students", "Make it 5 minutes"]
    : ["Make 6 questions on photosynthesis for Grade 9", "Use my questions exactly", "8 questions, half recall, half explain-why"];
  return (
    <aside className="flex min-h-[520px] w-full shrink-0 flex-col border-t border-[var(--border)] bg-[var(--surface)] lg:h-[100dvh] lg:w-[400px] lg:border-l lg:border-t-0" data-viva-chat="">
      <div className="border-b border-[var(--border)] px-4 py-3">
        <p className="text-[0.95rem] font-semibold">Make it with Aria</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {viva.sources.map((s) => (
            <span key={s.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--surface-2)] py-1 pl-2.5 pr-1 text-[0.78rem]" data-viva-source={s.purpose}>
              <span className="truncate">{s.purpose === "questions" ? "Your questions: " : ""}{s.name}</span>
              <button type="button" onClick={() => void removeSource(s.id)} className="grid size-5 place-items-center rounded-full hover:bg-[var(--surface)]" aria-label={`Remove ${s.name}`}><X size={12} aria-hidden="true" /></button>
            </span>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-0.5 text-[0.78rem]" role="radiogroup" aria-label="What you are uploading">
          {(["material", "questions"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={purpose === k} onClick={() => setPurpose(k)} className={cx("flex-1 rounded-full px-2 py-1 font-semibold", purpose === k ? "bg-[var(--surface)] text-[var(--text)] shadow-sm" : "text-[var(--text-muted)]")} data-viva-purpose={k}>
              {k === "material" ? "Notes / slides to ask about" : "My own questions"}
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-1.5">
          <button type="button" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] hover:border-[var(--accent)] disabled:opacity-50" data-viva-upload=""><FileUp size={14} aria-hidden="true" /> PDF, slides, photo</button>
          <button type="button" disabled={Boolean(busy)} onClick={() => setPhone(true)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] hover:border-[var(--accent)] disabled:opacity-50" data-viva-phone=""><Smartphone size={14} aria-hidden="true" /> From my phone</button>
        </div>
        <input ref={fileRef} type="file" accept=".pdf,.pptx,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addSource(f, purpose); }} />
      </div>
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
        {!viva.chat.length && <p className="text-[0.88rem] text-[var(--text-muted)]">Tell Aria what the viva is about, or upload something. She writes the questions and what a full answer needs; you can change anything, here or on the left.</p>}
        {viva.chat.map((c, i) => (
          <div key={i} className={cx("max-w-[92%] rounded-2xl px-3 py-2 text-[0.88rem] leading-snug", c.role === "teacher" ? "ml-auto bg-[var(--accent)] text-[var(--accent-on)]" : "bg-[var(--surface-2)]")}>{c.text}</div>
        ))}
        {busy && <p className="inline-flex items-center gap-2 text-[0.85rem] text-[var(--text-muted)]" data-viva-busy=""><Loader2 size={14} className="animate-spin" aria-hidden="true" /> {busy}</p>}
        {error && <p role="alert" className="text-[0.85rem] text-[var(--danger)]">{error}</p>}
        <div ref={endRef} />
      </div>
      <div className="border-t border-[var(--border)] p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {ideas.map((t) => <button key={t} type="button" disabled={Boolean(busy)} onClick={() => void send(t)} className="rounded-full border border-[var(--border)] px-2.5 py-1 text-[0.76rem] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-50">{t}</button>)}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); const t = text; setText(""); void send(t); }} className="flex items-end gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const t = text; setText(""); void send(t); } }} rows={2} placeholder="e.g. 6 questions on the heart for Grade 8, two of them 'why'" className={cx(fieldClass, "resize-none text-[0.9rem]")} aria-label="Message Aria" data-viva-input="" />
          <button type="submit" disabled={Boolean(busy) || !text.trim()} className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-40" aria-label="Send" data-viva-send=""><Send size={16} aria-hidden="true" /></button>
        </form>
      </div>
      {phone && <PhoneCapturePanel onClose={() => setPhone(false)} onDocument={(doc: CapturedDocument) => { setPhone(false); if (doc.documentId) void addSource({ documentId: doc.documentId, name: doc.fileName ?? "Phone photos", pageCount: doc.pageCount, parse: doc }, purpose); }} />}
    </aside>
  );
}

function ResultsTab({ viva, attempts, reload }: { viva: Viva; attempts: VivaAttempt[]; reload: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (a: VivaAttempt, how: "remark" | "retake") => {
    if (how === "retake" && !window.confirm(`Let ${a.studentName} sit the viva again? This result will be removed.`)) return;
    setBusy(a.studentId);
    await fetch(`/api/teach/vivas/${viva.id}/attempts/${encodeURIComponent(a.studentId)}`, { method: how === "remark" ? "POST" : "DELETE" }).catch(() => undefined);
    await reload();
    setBusy(null);
  };
  if (!attempts.length) {
    return (
      <div className="mt-6 rounded-[20px] border border-dashed border-[var(--border-strong)] p-8 text-center" data-viva-no-results="">
        <p className="font-semibold">No one has sat it yet</p>
        <p className="mt-1 text-[0.9rem] text-[var(--text-muted)]">{viva.code ? `Students use the link or the code ${viva.code}.` : "Press Share to get the link and code."} Each result appears here, marked by Aria.</p>
      </div>
    );
  }
  const marked = attempts.filter((a) => a.marking);
  const avg = marked.length ? Math.round((marked.reduce((n, a) => n + a.marking!.score / Math.max(1, a.marking!.outOf), 0) / marked.length) * 100) : null;
  return (
    <div className="mt-5" data-viva-results="">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-[0.9rem] text-[var(--text-muted)]">{attempts.length} student{attempts.length === 1 ? "" : "s"}{avg !== null ? ` · average ${avg}%` : ""}</p>
        <a href={`/api/teach/vivas/${viva.id}/report`} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.88rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-viva-pdf=""><Download size={15} aria-hidden="true" /> Download PDF (all)</a>
      </div>
      <ul className="mt-3 space-y-2">
        {attempts.map((a) => {
          const m = a.marking;
          const isOpen = open === a.studentId;
          return (
            <li key={a.studentId} className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)]" data-viva-attempt={a.status}>
              <button type="button" onClick={() => setOpen(isOpen ? null : a.studentId)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{a.studentName}</span>
                  <span className="block text-[0.8rem] text-[var(--text-muted)]">{shortDate(a.startedAt)} · {endLabel(a.ended)} · {a.events.length} warning{a.events.length === 1 ? "" : "s"}</span>
                </span>
                {a.status === "marking" || a.status === "in-progress" ? <Chip><Loader2 size={12} className="mr-1 inline animate-spin" aria-hidden="true" />{a.status === "marking" ? "Marking" : "In progress"}</Chip>
                  : a.status === "failed" ? <Chip tone="danger">Not marked</Chip>
                  : m ? <span className="text-[1.1rem] font-bold tabular-nums">{m.score}<span className="text-[0.85rem] font-semibold text-[var(--text-muted)]"> / {m.outOf}</span></span> : null}
                {a.ended === "cancelled" && <Chip tone="danger">Ended after warnings</Chip>}
              </button>
              {isOpen && (
                <div className="border-t border-[var(--border)] px-4 py-3">
                  {m?.summary && <p className="text-[0.9rem]">{m.summary}</p>}
                  <ol className="mt-3 space-y-3">
                    {viva.questions.map((q, i) => {
                      const mq = m?.questions[i];
                      const v = VERDICT[mq?.verdict ?? "not-answered"];
                      return (
                        <li key={q.id} className="text-[0.88rem]">
                          <p className="font-semibold">{i + 1}. {q.text}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5"><Chip tone={v.tone}>{v.word}{mq ? ` · ${mq.marks}/${mq.outOf}` : ""}</Chip>{mq && <Chip>Hesitation: {mq.hesitation}</Chip>}</div>
                          <p className="mt-1 text-[var(--text)]"><span className="text-[var(--text-muted)]">Answer: </span>{mq?.answer || a.turns.filter((t) => t.role === "student" && t.q === i + 1).map((t) => t.text).join(" ") || "—"}</p>
                          {mq?.feedback && <p className="mt-0.5 italic text-[var(--text-muted)]">{mq.feedback}</p>}
                        </li>
                      );
                    })}
                  </ol>
                  {a.events.length > 0 && (
                    <div className="mt-4">
                      <p className="text-[0.82rem] font-semibold">Warnings</p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {a.events.map((e) => (
                          <figure key={e.n} className="w-[120px] text-[0.72rem] text-[var(--text-muted)]">
                            {e.snap
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={`/api/teach/vivas/${viva.id}/snap?student=${encodeURIComponent(a.studentId)}&n=${e.n}`} alt={`Warning ${e.n}`} className="aspect-[4/3] w-full rounded-lg object-cover" />
                              : <div className="grid aspect-[4/3] w-full place-items-center rounded-lg bg-[var(--surface-2)]">no photo</div>}
                            <figcaption className="mt-0.5">{formatClock(e.at)} · {({ away: "looking away", "no-face": "no face", faces: "another person", phone: "phone", tab: "left the page" } as const)[e.kind]}</figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <a href={`/api/teach/vivas/${viva.id}/report?student=${encodeURIComponent(a.studentId)}`} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] font-semibold hover:border-[var(--accent)]"><Download size={13} aria-hidden="true" /> This page as PDF</a>
                    <button type="button" disabled={busy === a.studentId} onClick={() => void act(a, "remark")} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] font-semibold hover:border-[var(--accent)] disabled:opacity-50">{busy === a.studentId ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />} Mark again</button>
                    <button type="button" disabled={busy === a.studentId} onClick={() => void act(a, "retake")} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] font-semibold hover:border-[var(--accent)] disabled:opacity-50"><RotateCcw size={13} aria-hidden="true" /> Let them sit it again</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
