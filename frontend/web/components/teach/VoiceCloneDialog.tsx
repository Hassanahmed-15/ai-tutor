"use client";

/**
 * "LESSONS IN YOUR OWN VOICE" (Teacher mode phase 3; lib/teach/voiceRules.ts). Two short recordings in the browser: the
 * consent sentence, read exactly (Google checks it), then a passage of a teacher's everyday words (~40–60 s). Each can
 * be played back and recorded again; the teacher confirms it is their own voice; then POST /api/teach/voice clones it.
 * Recordings are turned into 24 kHz mono WAV here, as Google's voice API takes. Only the teacher's own voice.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Mic, Square, X } from "lucide-react";
import { CONSENT_SENTENCE, SAMPLE_SCRIPT, recordingProblem, wavFromSamples } from "@/lib/teach/voiceRules";
import type { TeacherProfile } from "@/lib/teach/types";

type Take = { wav: Uint8Array; url: string; seconds: number };
const RATE = 24000;

/** The microphone's sound resampled to 24 kHz mono (Google's voice API takes WAV): no codec, the same in every browser. */
async function toRate(chunks: Float32Array[], rate: number): Promise<Float32Array> {
  const n = chunks.reduce((t, c) => t + c.length, 0);
  const all = new Float32Array(n);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  if (rate === RATE || !n) return all;
  const frames = Math.max(1, Math.ceil((n / rate) * RATE));
  const off = new OfflineAudioContext(1, frames, RATE);
  const buf = off.createBuffer(1, n, rate);
  buf.copyToChannel(all, 0);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

type Live = { stop: () => Promise<void>; cancel: () => void };

/**
 * One recording: raw sound straight from the microphone (Web Audio), so nothing has to be decoded afterwards (a
 * MediaRecorder file the browser could not read back failed silently). While asking for the microphone it says so;
 * while recording, a level bar shows it hears you; a blocked microphone says how to allow it.
 */
function Recorder({ kind, label, text, take, onTake }: { kind: "consent" | "sample"; label: string; text: string; take: Take | null; onTake: (t: Take | null) => void }) {
  const [state, setState] = useState<"idle" | "asking" | "recording" | "reading">("idle");
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const live = useRef<Live | null>(null);
  const started = useRef(0);
  useEffect(() => {
    if (state !== "recording") return;
    const t = window.setInterval(() => setSecs((Date.now() - started.current) / 1000), 200);
    return () => window.clearInterval(t);
  }, [state]);
  useEffect(() => () => live.current?.cancel(), []);

  const start = async () => {
    setProblem(null);
    if (!navigator.mediaDevices?.getUserMedia) { setProblem("This browser can't record here. Open Aria in Chrome, Edge or Safari."); return; }
    setState("asking");
    // A permission prompt the teacher has not seen yet: say where it is instead of waiting in silence.
    const nudge = window.setTimeout(() => setProblem("Allow the microphone: look for the prompt at the top of your browser."), 2500);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (e) {
      window.clearTimeout(nudge);
      setState("idle");
      const name = (e as { name?: string }).name;
      setProblem(name === "NotAllowedError" || name === "SecurityError"
        ? "The microphone is blocked. Click the lock or mic icon in the address bar, allow the microphone, then press Record again."
        : name === "NotFoundError" ? "No microphone was found. Plug one in, then press Record again." : "Aria could not use your microphone. Please try again.");
      return;
    }
    window.clearTimeout(nudge);
    setProblem(null);
    const ctx = new AudioContext();
    await ctx.resume().catch(() => undefined);
    const source = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    let peak = 0;
    node.onaudioprocess = (ev) => {
      const d = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(d));
      let m = 0;
      for (let i = 0; i < d.length; i += 8) m = Math.max(m, Math.abs(d[i]));
      peak = Math.max(peak, m);
      setLevel(m);
    };
    source.connect(node);
    node.connect(ctx.destination);
    const end = () => { node.disconnect(); source.disconnect(); stream.getTracks().forEach((t) => t.stop()); void ctx.close(); };
    live.current = {
      cancel: end,
      stop: async () => {
        end();
        setState("reading");
        try {
          const seconds = chunks.reduce((t, c) => t + c.length, 0) / ctx.sampleRate;
          const p = recordingProblem(kind, seconds, peak);
          if (p) { setProblem(p); onTake(null); return; }
          const wav = wavFromSamples(await toRate(chunks, ctx.sampleRate), RATE);
          onTake({ wav, seconds, url: URL.createObjectURL(new Blob([wav.slice().buffer as ArrayBuffer], { type: "audio/wav" })) });
        } catch {
          setProblem("That recording could not be kept. Please try again.");
        } finally {
          setState("idle");
          setLevel(0);
        }
      },
    };
    started.current = Date.now();
    setSecs(0);
    setState("recording");
  };
  const stop = () => { const l = live.current; live.current = null; void l?.stop(); };
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--page)] p-4" data-voice-recorder={kind}>
      <p className="text-[0.8rem] font-semibold text-[var(--text-muted)]">{label}</p>
      <p className={`mt-1.5 leading-relaxed ${kind === "consent" ? "text-[1.05rem] font-semibold" : "text-[0.95rem]"}`}>{text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {state === "recording" ? (
          <>
            <button type="button" onClick={stop} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger)] px-4 py-2 text-[0.88rem] font-semibold text-white" data-voice-stop={kind}><Square size={13} aria-hidden="true" fill="currentColor" /> Stop · {Math.floor(secs)} s</button>
            <span className="h-2 w-28 overflow-hidden rounded-full bg-[var(--surface-2)]" aria-label="Microphone level" data-voice-level=""><span className="block h-full rounded-full bg-[var(--accent)] transition-[width] duration-100" style={{ width: `${Math.min(100, Math.round(level * 260))}%` }} /></span>
          </>
        ) : (
          <button type="button" onClick={() => void start()} disabled={state !== "idle"} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.88rem] font-semibold text-[var(--accent-on)] disabled:opacity-60" data-voice-record={kind}>
            {state === "asking" || state === "reading" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
            {state === "asking" ? "Starting the microphone…" : state === "reading" ? "Saving…" : take ? "Record again" : "Record"}
          </button>
        )}
        {take && state === "idle" && <><audio src={take.url} controls className="h-9 max-w-[220px]" /><span className="inline-flex items-center gap-1 text-[0.8rem] text-[var(--text-muted)]"><Check size={13} className="text-[var(--accent)]" aria-hidden="true" />{Math.round(take.seconds)} s</span></>}
      </div>
      {problem && <p role="alert" className="mt-2 text-[0.85rem] text-[var(--danger)]">{problem}</p>}
    </div>
  );
}

export function VoiceCloneDialog({ onClose, onDone }: { onClose: () => void; onDone: (p: TeacherProfile) => void }) {
  const [consent, setConsent] = useState<Take | null>(null);
  const [sample, setSample] = useState<Take | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    if (!consent || !sample || !agree) return;
    setBusy(true);
    setError(null);
    try {
      // Tests on a developer's machine make a test voice without calling Google (the server ignores this in production).
      let dry = false;
      try { dry = window.localStorage.getItem("aria.teach.voiceDryRun") === "1"; } catch { /* no */ }
      const res = await fetch("/api/teach/voice", { method: "POST", headers: { "content-type": "application/json", ...(dry ? { "x-teach-voice-dry-run": "1" } : {}) }, body: JSON.stringify({ consent: b64(consent.wav), sample: b64(sample.wav), agree: true }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "Your voice could not be made.");
      onDone(d.profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your voice could not be made.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-[var(--scrim)] p-4" role="dialog" aria-label="Lessons in your own voice">
      <div className="max-h-[92dvh] w-full max-w-[600px] overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text)]" data-voice-dialog="">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.35rem] font-bold">Lessons in your own voice</h2>
            <p className="mt-1 text-[0.9rem] text-[var(--text-muted)]">Two short recordings in a quiet room.</p>
          </div>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)]" aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="mt-5 flex flex-col gap-3">
          <Recorder kind="consent" label="1 · Read this exactly" text={`“${CONSENT_SENTENCE}”`} take={consent} onTake={setConsent} />
          <Recorder kind="sample" label="2 · Read this in your teaching voice" text={SAMPLE_SCRIPT} take={sample} onTake={setSample} />
        </div>
        <label className="mt-4 flex items-start gap-2.5 text-[0.88rem]">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 size-4 accent-[var(--accent)]" data-voice-agree="" />
          <span>This is my own voice, and I agree to Aria using it for my lessons.</span>
        </label>
        {/* What is still missing, so a greyed-out button is never a puzzle (owner 2026-12-10: "I can't make my voice"). */}
        {!busy && (!consent || !sample || !agree) && (
          <p className="mt-3 text-[0.85rem] text-[var(--text-muted)]" data-voice-missing="">
            {!consent ? "Record step 1 (the sentence) to continue." : !sample ? "Record step 2 (the passage) to continue." : "Tick the box to continue."}
          </p>
        )}
        {error && <p role="alert" className="mt-3 text-[0.88rem] text-[var(--danger)]">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={() => void make()} disabled={!consent || !sample || !agree || busy} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-[0.98rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] disabled:opacity-50" data-voice-make="">{busy ? "Making your voice… (up to a minute)" : "Make my voice"}</button>
          <button type="button" onClick={onClose} className="rounded-full border border-[var(--border-strong)] px-5 py-3 text-[0.92rem]">Not now</button>
        </div>
      </div>
    </div>
  );
}
