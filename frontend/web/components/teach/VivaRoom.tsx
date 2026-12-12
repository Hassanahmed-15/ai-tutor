"use client";

/**
 * THE VIVA, FROM ITS LINK (/v/[code]; owner brief 2026-12-12). The student sees what it is and the rules, turns the
 * camera on (their real camera, framed at a desk — owner's choice), and Aria takes the viva out loud over Gemini Live as
 * a teacher. The camera check (useVivaProctor) runs on the device; a warning is spoken by Aria in her own words and a
 * still is kept as proof; past the teacher's limit the viva ends. At the end the transcript, timings and warnings go to
 * /api/v/[code]/finish and Aria marks it for the teacher.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Camera, CheckCircle2, Clock, Loader2, Mic, ShieldCheck, X } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { useGeminiLiveTutor } from "@/lib/useGeminiLiveTutor";
import { END_VIVA_TOOL, formatClock, NEXT_QUESTION_TOOL, nextQuestionReply, START_NOTE, TIME_UP_NOTE, warningNote, type ProctorKind, type VivaEnd, type VivaEvent, type VivaTurn } from "@/lib/teach/vivaRules";
import { useVivaProctor } from "./useVivaProctor";

type Info = { code: string; title: string; teacherName: string; questions: number; minutes: number | null; warnings: number; voice: string; own: boolean; sat: boolean; satLabel: string | null };
type Started = { instruction: string; voice: string; questions: number; minutes: number | null; warnings: number; title: string };
type Phase = "intro" | "starting" | "live" | "dropped" | "finishing" | "finished";

const KIND_WORD: Record<ProctorKind, string> = { away: "Looking away", "no-face": "Face not in camera", faces: "Someone else in view", phone: "Phone seen", tab: "Left the viva page" };

export function VivaRoom({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/v/${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "This viva could not be opened."); return d as Info; })
      .then(setInfo)
      .catch((e) => setError(e instanceof Error ? e.message : "This viva could not be opened."));
  }, [code]);
  if (error) return <Centered><p role="alert" className="text-[1.05rem]">{error}</p><Link href="/" className="mt-4 inline-block text-[var(--accent)] underline">Go to Aria</Link></Centered>;
  if (!info) return <Centered><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Opening the viva" /></Centered>;
  if (info.sat && !info.own) return <Centered><CheckCircle2 size={34} className="mx-auto text-[var(--accent)]" aria-hidden="true" /><h1 className="mt-3 text-[1.5rem] font-bold">{info.title}</h1><p className="mt-2 text-[var(--text-muted)]">You have already sat this viva ({info.satLabel?.toLowerCase()}). {info.teacherName} has your result.</p></Centered>;
  return <Viva info={info} />;
}

function Centered({ children, state }: { children: React.ReactNode; state?: string }) {
  return <main className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-6 text-center text-[var(--text)]" data-viva={state}><div className="max-w-[520px]">{children}</div></main>;
}

function Viva({ info }: { info: Info }) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [agree, setAgree] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [started, setStarted] = useState<Started | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [q, setQ] = useState(0);
  const [events, setEvents] = useState<VivaEvent[]>([]);
  const [caption, setCaption] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [ended, setEnded] = useState<VivaEnd | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const t0 = useRef(0);
  const qRef = useRef(0);
  const turns = useRef<VivaTurn[]>([]);
  const turnStart = useRef<{ examiner: number | null; student: number | null }>({ examiner: null, student: null });
  // When each question was asked: a student's answer belongs to the question being asked when they BEGAN speaking (its
  // written words arrive after Aria has often already moved on — e2e 2026-12-12 filed a right answer under question 2).
  const qHistory = useRef<Array<{ at: number; q: number }>>([]);
  const qAt = (t: number) => { let q = 0; for (const h of qHistory.current) if (h.at <= t) q = h.q; return q; };
  const eventsRef = useRef<VivaEvent[]>([]);
  const endingRef = useRef<VivaEnd | null>(null);
  const finishedRef = useRef(false);
  const instructionRef = useRef("");
  const openingRef = useRef(START_NOTE);
  const timeUpSent = useRef(false);
  const now = () => Math.round(performance.now() - t0.current);

  // The camera, from the intro on (the student sees themselves at the desk before starting).
  useEffect(() => {
    let s: MediaStream | null = null;
    navigator.mediaDevices?.getUserMedia({ video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: "user" }, audio: false })
      .then((m) => { s = m; setStream(m); })
      .catch(() => setCamError("The camera is needed for this viva. Allow camera access in your browser and reload the page."));
    return () => s?.getTracks().forEach((t) => t.stop());
  }, []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const attachVideo = useCallback((el: HTMLVideoElement | null) => { videoRef.current = el; setVideoEl(el); }, []);
  useEffect(() => { const el = videoRef.current; if (el && stream) { el.srcObject = stream; void el.play().catch(() => undefined); } }, [videoEl, stream]);

  const finish = useCallback((how: VivaEnd) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setEnded(how);
    setPhase("finishing");
    const body = JSON.stringify({ turns: turns.current, events: eventsRef.current.map(({ snap, ...e }) => ({ ...e, ...(snap ? { snap: "1" } : {}) })), ended: how });
    fetch(`/api/v/${info.code}/finish`, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: body.length < 60_000 })
      .catch(() => undefined)
      .finally(() => setPhase("finished"));
  }, [info.code]);

  // Her goodbye is let finish (up to 9 s), then the session closes and the viva is handed in.
  const closeRef = useRef<(how: VivaEnd) => void>(() => undefined);
  const tutor = useGeminiLiveTutor({
    voiceSurface: "oral-test",
    gateProfile: "conversation",
    topic: info.title,
    getBeatContext: () => "",
    examMode: true,
    examQuestions: [],
    get systemInstruction() { return instructionRef.current; },
    get examOpening() { return openingRef.current; },
    voiceName: started?.voice ?? info.voice,
    maxSessionMs: ((started?.minutes ?? 30) + 5) * 60_000,
    idleTimeoutMs: 4 * 60_000,
    customTools: [NEXT_QUESTION_TOOL, END_VIVA_TOOL],
    onCustomToolCall: (name, args) => {
      if (name === "next_question") {
        const n = Math.max(1, Math.min(started?.questions ?? info.questions, Math.round(Number(args.number) || qRef.current + 1)));
        qRef.current = n;
        qHistory.current.push({ at: now(), q: n });
        setQ(n);
        // If the connection drops and the hook dials again, the new session carries on here instead of starting over.
        openingRef.current = `(Exam system: the connection was lost for a moment and is back.) Say sorry in a few words, do not greet again, and continue the viva by asking question ${n} again.`;
        return nextQuestionReply(n);
      }
      if (name === "end_viva") {
        const how: VivaEnd = endingRef.current ?? "done";
        endingRef.current = how;
        closeRef.current(how);
        return "The viva is closed. Say nothing more.";
      }
      return "Unknown tool.";
    },
    onBoardRequest: () => {},
    onTranscript: (role, text, final) => {
      const who = role === "tutor" ? "examiner" : "student";
      if (who === "student" && text.trim().startsWith("(Exam system")) return;
      // The transcriber's own tags ("<no speech>", "<noise>") are not words.
      text = text.replace(/<[a-z ]{2,20}>/gi, " ").replace(/\s{2,}/g, " ");
      if (!final) {
        // A new turn starts a new caption; later pieces of the same turn are added to it.
        const fresh = turnStart.current[who] === null;
        if (fresh) turnStart.current[who] = now();
        if (who === "examiner") setCaption((c) => (fresh ? text : `${c}${text}`.slice(-420)));
        return;
      }
      const clean = text.trim();
      if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return;
      const end = now();
      const start = turnStart.current[who] ?? Math.max(0, end - clean.split(/\s+/).length * 380);
      turnStart.current[who] = null;
      // Her turn belongs to the first question she asked in it (a greeting + question 1 is question 1).
      const askedIn = qHistory.current.find((h) => h.at >= start && h.at <= end + 1500)?.q;
      turns.current = [...turns.current, { role: who, text: clean, start, end, q: who === "student" ? qAt(start) || qRef.current : askedIn ?? (qAt(start) || qRef.current) }];
      if (who === "examiner") setCaption(clean);
    },
    onSessionEnded: (reason) => {
      if (finishedRef.current) return;
      if (endingRef.current) { finish(endingRef.current); return; }
      if (reason === "error") { setPhase("dropped"); return; }
      finish(reason === "timeout" ? "time" : "left");
    },
  } as Parameters<typeof useGeminiLiveTutor>[0]);

  useEffect(() => {
    closeRef.current = (how) => {
      const wait = performance.now();
      const close = () => { if (tutor.isSpeaking() && performance.now() - wait < 9000) { window.setTimeout(close, 400); return; } tutor.stop(); finish(how); };
      window.setTimeout(close, 600);
    };
  }, [tutor, finish]);
  const allowed = started?.warnings ?? info.warnings;
  const onViolation = useCallback((kind: ProctorKind) => {
    if (phase !== "live" || endingRef.current) return;
    const n = eventsRef.current.length + 1;
    const ev: VivaEvent = { at: now(), kind, n };
    const snap = videoEl && videoEl.videoWidth ? (() => { const c = document.createElement("canvas"); c.width = 320; c.height = Math.round((320 * videoEl.videoHeight) / videoEl.videoWidth); c.getContext("2d")?.drawImage(videoEl, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.72); })() : null;
    if (snap) { ev.snap = "1"; void fetch(`/api/v/${info.code}/snap`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n, image: snap }) }).catch(() => undefined); }
    eventsRef.current = [...eventsRef.current, ev];
    setEvents(eventsRef.current);
    if (n > allowed) {
      endingRef.current = "cancelled";
      // If she does not close it herself, it is closed for her.
      window.setTimeout(() => { if (!finishedRef.current) { tutor.stop(); finish("cancelled"); } }, 25_000);
    }
    tutor.sendText(warningNote(kind, n, allowed));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, allowed, videoEl, info.code, finish]);
  const { view } = useVivaProctor({ video: videoEl, active: phase === "live", onViolation });

  // The clock, and the time limit.
  useEffect(() => {
    if (phase !== "live") return;
    const t = window.setInterval(() => {
      const e = now();
      setElapsed(e);
      const limit = (started?.minutes ?? 0) * 60_000;
      if (limit && e >= limit && !timeUpSent.current && !endingRef.current) {
        timeUpSent.current = true;
        endingRef.current = "time";
        tutor.sendText(TIME_UP_NOTE);
        window.setTimeout(() => { if (!finishedRef.current) { tutor.stop(); finish("time"); } }, 40_000);
      }
    }, 500);
    return () => window.clearInterval(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, started?.minutes, finish]);

  // Closing the tab mid-viva: what was said is kept, as "left".
  useEffect(() => {
    if (phase !== "live" && phase !== "dropped") return;
    const onLeave = () => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      navigator.sendBeacon?.(`/api/v/${info.code}/finish`, new Blob([JSON.stringify({ turns: turns.current, events: eventsRef.current, ended: "left" })], { type: "application/json" }));
    };
    window.addEventListener("pagehide", onLeave);
    return () => window.removeEventListener("pagehide", onLeave);
  }, [phase, info.code]);

  const begin = async () => {
    setStartError(null);
    setPhase("starting");
    try {
      const r = await fetch(`/api/v/${info.code}/start`, { method: "POST" });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || "The viva could not start.");
      instructionRef.current = d.instruction;
      openingRef.current = START_NOTE;
      setStarted(d);
      t0.current = performance.now();
      setPhase("live");
      queueMicrotask(() => void tutor.start());
    } catch (e) {
      setStartError(e instanceof Error ? e.message : "The viva could not start.");
      setPhase("intro");
    }
  };
  const resume = () => {
    const asked = qRef.current;
    instructionRef.current = `${instructionRef.current.replace(/\n\nRESUMING[\s\S]*$/, "")}\n\nRESUMING: the connection dropped. You have already asked questions 1 to ${asked}. Do not greet again or start over.`;
    openingRef.current = asked ? `The connection came back. Say so in a few words, then ${asked >= (started?.questions ?? 0) ? "finish the viva" : `ask question ${asked} again if it was not answered, otherwise question ${asked + 1}`}.` : START_NOTE;
    setPhase("live");
    void tutor.start();
  };

  if (phase === "finishing" || phase === "finished") {
    return (
      <Centered state={phase}>
        {ended === "cancelled" ? <AlertTriangle size={36} className="mx-auto text-[var(--warn,#f59e0b)]" aria-hidden="true" /> : <CheckCircle2 size={36} className="mx-auto text-[var(--accent)]" aria-hidden="true" />}
        <h1 className="mt-3 text-[1.6rem] font-bold">{ended === "cancelled" ? "The viva was ended" : ended === "time" ? "Time is up" : "Viva finished"}</h1>
        <p className="mt-2 text-[var(--text-muted)]">{ended === "cancelled" ? `It was stopped after ${allowed} warning${allowed === 1 ? "" : "s"}. ${info.teacherName} will see what happened.` : `Thank you. ${info.teacherName} will see how it went.`}</p>
        {phase === "finishing" && <p className="mt-4 inline-flex items-center gap-2 text-[0.9rem] text-[var(--text-muted)]"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Sending your answers…</p>}
        {phase === "finished" && <Link href="/" className="mt-6 inline-block rounded-full border border-[var(--border-strong)] px-5 py-2.5 text-[0.95rem] hover:border-[var(--accent)]">Go to Aria</Link>}
      </Centered>
    );
  }

  const live = phase === "live" || phase === "dropped";
  const limitMs = (started?.minutes ?? info.minutes ?? 0) * 60_000;
  const total = started?.questions ?? info.questions;
  return (
    <main className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-[radial-gradient(120%_80%_at_50%_0%,#1d1838_0%,#0b0a14_55%,#07060d_100%)] text-white" data-viva={phase}>
      {/* Top bar: what this is, the clock, the question, the warnings. */}
      <header className="relative z-10 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.95rem] font-semibold">{info.title}</p>
          <p className="truncate text-[0.78rem] text-white/60">Viva · set by {info.teacherName}</p>
        </div>
        {live && (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[0.82rem] tabular-nums" data-viva-clock=""><Clock size={14} aria-hidden="true" />{limitMs ? formatClock(Math.max(0, limitMs - elapsed)) : formatClock(elapsed)}</span>
            <span className="rounded-full bg-white/10 px-3 py-1 text-[0.82rem]" data-viva-q={q}>{q ? `Question ${q} of ${total}` : `${total} questions`}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[0.82rem]" aria-label={`${events.length} of ${allowed} warnings`} data-viva-warnings={events.length}>
              <ShieldCheck size={14} aria-hidden="true" />
              {Array.from({ length: allowed }, (_, i) => <span key={i} className={`size-2 rounded-full ${i < events.length ? "bg-amber-400" : "bg-white/25"}`} />)}
            </span>
            {phase === "live" && <button type="button" onClick={() => setConfirmEnd(true)} className="rounded-full border border-white/25 px-3 py-1 text-[0.82rem] hover:bg-white/10">End</button>}
          </>
        )}
      </header>

      <div className="relative z-10 mx-auto flex w-full max-w-[1000px] flex-1 flex-col items-center justify-center gap-5 px-4 pb-6">
        {/* The examiner, across the desk. */}
        <div className="flex flex-col items-center">
          <div className={`relative grid ${phase === "intro" || phase === "starting" ? "size-[56px] lg:size-[88px]" : "size-[88px]"} place-items-center rounded-full bg-[radial-gradient(circle_at_35%_30%,#c4b5fd,#7c3aed_55%,#3b0764)] shadow-[0_0_60px_rgba(139,92,246,0.55)] transition-transform duration-300 ${tutor.speaking ? "scale-110" : ""}`} aria-hidden="true">
            {tutor.speaking && <span className="absolute inset-0 animate-ping rounded-full bg-violet-400/30" />}
            <Mic size={26} className="text-white/90" />
          </div>
          <p className="mt-2 text-[0.82rem] text-white/70">{phase === "intro" || phase === "starting" ? "Your examiner is ready" : tutor.speaking ? "Examiner speaking…" : phase === "live" && tutor.status !== "live" && tutor.status !== "idle" ? "Connecting…" : "Examiner listening"}</p>
          {live && caption && <p className="mt-2 max-w-[640px] text-center text-[0.98rem] leading-snug text-white/90" data-viva-caption="">{caption}</p>}
        </div>

        {/* Before it starts: the camera and the rules side by side on a wide screen (Start in view without scrolling). */}
        <div className={phase === "intro" || phase === "starting" ? "grid w-full max-w-[1120px] items-center gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" : "flex w-full flex-col items-center gap-5"}>
        {/* The student at the desk: their real camera, the desk in front of them. */}
        <div className={`relative w-full ${phase === "intro" || phase === "starting" ? "max-w-[min(640px,calc(26dvh*4/3))] justify-self-center lg:max-w-[640px]" : "max-w-[min(640px,calc((100dvh-330px)*4/3))]"}`}>
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[22px] border border-white/15 bg-black shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)]">
            <video ref={attachVideo} muted playsInline className="h-full w-full scale-x-[-1] object-cover" data-viva-camera="" />
            {!stream && <div className="absolute inset-0 grid place-items-center p-6 text-center text-[0.95rem] text-white/75">{camError ?? <span className="inline-flex items-center gap-2"><Camera size={18} aria-hidden="true" /> Turning the camera on…</span>}</div>}
            {stream && (
              <span className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-[0.75rem] font-semibold backdrop-blur ${!view.ready ? "bg-black/50 text-white/80" : view.phone || view.faces > 1 || !view.face || view.away ? "bg-amber-500/85 text-black" : "bg-emerald-500/85 text-black"}`} data-viva-focus="">
                {!view.ready ? "Starting the camera check…" : view.phone ? "Phone in view" : view.faces > 1 ? "Someone else in view" : !view.face ? "Face not in camera" : view.away ? "Look at the screen" : "Focused"}
              </span>
            )}
          </div>
          {/* The desk. */}
          <div className="pointer-events-none relative -mt-7 h-[64px] w-[112%] -translate-x-[5.4%] rounded-t-[14px] bg-[linear-gradient(180deg,#8a5a34_0%,#6b4226_38%,#4a2c18_100%)] shadow-[0_-6px_18px_rgba(0,0,0,0.45),inset_0_2px_0_rgba(255,255,255,0.18)]" aria-hidden="true">
            <div className="absolute inset-x-0 top-0 h-[10px] rounded-t-[14px] bg-[linear-gradient(180deg,#a8754a,#8a5a34)]" />
            <div className="absolute bottom-3 left-[12%] h-[8px] w-[22%] rounded-sm bg-[#f3efe4]/85 shadow" />
            <div className="absolute bottom-3 left-[38%] h-[6px] w-[14%] rotate-[-4deg] rounded-full bg-[#2b2b2b]" />
          </div>
        </div>

        {phase === "intro" || phase === "starting" ? (
          <div className="w-full max-w-[640px] justify-self-center rounded-[20px] border border-white/12 bg-white/[0.06] p-5 backdrop-blur sm:p-6" data-viva-intro="">
            {/* Like walking into an exam room (owner 2026-12-12: what a student sees in a viva, not a description of Aria). */}
            <p className="text-[0.75rem] font-semibold uppercase tracking-[0.14em] text-violet-300">Viva</p>
            <h1 className="mt-1 text-[1.5rem] font-bold leading-tight sm:text-[1.8rem]">{info.title}</h1>
            <div className="mt-3 flex flex-wrap gap-2 text-[0.82rem] text-white/80">
              <span className="rounded-full bg-white/10 px-3 py-1">{info.questions} question{info.questions === 1 ? "" : "s"}</span>
              <span className="rounded-full bg-white/10 px-3 py-1">{info.minutes ? `${info.minutes} minutes` : "No time limit"}</span>
              <span className="rounded-full bg-white/10 px-3 py-1">Spoken answers</span>
            </div>
            <p className="mt-5 text-[0.8rem] font-semibold uppercase tracking-[0.12em] text-white/55">Before you begin</p>
            <ul className="mt-2 space-y-2 text-[0.92rem]" data-viva-checklist="">
              <li className="flex items-center gap-2.5">
                {view.face && view.faces === 1 ? <CheckCircle2 size={18} className="shrink-0 text-emerald-400" aria-hidden="true" /> : <Camera size={18} className="shrink-0 text-amber-300" aria-hidden="true" />}
                <span>{!stream ? "Allow the camera" : !view.ready ? "Checking your camera…" : view.faces > 1 ? "Only you should be in the camera" : view.face ? "Your face is in the camera" : "Move so your face is in the camera"}</span>
              </li>
              <li className="flex items-center gap-2.5"><ShieldCheck size={18} className="shrink-0 text-white/60" aria-hidden="true" /><span>A quiet room, on your own</span></li>
              <li className="flex items-center gap-2.5"><ShieldCheck size={18} className="shrink-0 text-white/60" aria-hidden="true" /><span>No phone, no notes, eyes on the screen</span></li>
            </ul>
            <p className="mt-4 text-[0.86rem] leading-relaxed text-white/70">Each question is asked out loud — answer by speaking, and ask for it again if you need to. If the camera sees something, you get a warning; after {info.warnings} warning{info.warnings === 1 ? "" : "s"} the viva ends.</p>
            <label className="mt-4 flex items-start gap-2.5 text-[0.82rem] text-white/70">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-4 accent-violet-500" data-viva-agree="" />
              <span>I agree to the camera checks. No video is recorded; your answers are written down for {info.teacherName}, and a photo is kept with any warning.</span>
            </label>
            {startError && <p role="alert" className="mt-3 text-[0.88rem] text-amber-300">{startError}</p>}
            <button type="button" disabled={!agree || !stream || phase === "starting"} onClick={() => void begin()} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full bg-violet-500 py-3.5 text-[1.02rem] font-semibold text-white hover:bg-violet-400 disabled:opacity-50" data-viva-start="">
              {phase === "starting" ? <><Loader2 size={17} className="animate-spin" aria-hidden="true" /> Starting…</> : <><Mic size={17} aria-hidden="true" /> I&apos;m ready — begin</>}
            </button>
            {info.own && <p className="mt-2 text-center text-[0.78rem] text-white/55">You set this viva: this is a test run, and you can sit it as often as you like.</p>}
          </div>
        ) : phase === "dropped" ? (
          <div className="w-full max-w-[640px] rounded-[20px] border border-amber-400/40 bg-amber-500/10 p-5 text-center">
            <p className="font-semibold">The connection dropped.</p>
            <p className="mt-1 text-[0.88rem] text-white/75">Your answers so far are safe. Carry on from where you were.</p>
            <div className="mt-4 flex justify-center gap-2">
              <button type="button" onClick={resume} className="rounded-full bg-violet-500 px-5 py-2.5 text-[0.95rem] font-semibold hover:bg-violet-400" data-viva-resume="">Continue the viva</button>
              <button type="button" onClick={() => finish("error")} className="rounded-full border border-white/25 px-5 py-2.5 text-[0.95rem] hover:bg-white/10">Finish here</button>
            </div>
          </div>
        ) : events.length > 0 ? (
          <p className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 px-4 py-1.5 text-[0.85rem] text-amber-200" data-viva-last-warning="">
            <AlertTriangle size={15} aria-hidden="true" /> Warning {Math.min(events.length, allowed)} of {allowed}: {KIND_WORD[events[events.length - 1].kind]}
          </p>
        ) : null}
        </div>
      </div>

      {confirmEnd && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4">
          <div role="dialog" aria-modal="true" aria-label="End the viva" className="w-full max-w-[380px] rounded-[18px] border border-white/15 bg-[#14121f] p-6 text-center">
            <p className="text-[1.05rem] font-semibold">End the viva now?</p>
            <p className="mt-1 text-[0.88rem] text-white/70">Questions not answered yet will count as not answered.</p>
            <div className="mt-5 flex justify-center gap-2">
              <button type="button" onClick={() => setConfirmEnd(false)} className="rounded-full border border-white/25 px-5 py-2.5 text-[0.92rem]">Keep going</button>
              <button type="button" onClick={() => { setConfirmEnd(false); endingRef.current = "left"; tutor.stop(); finish("left"); }} className="rounded-full bg-violet-500 px-5 py-2.5 text-[0.92rem] font-semibold">End it</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

/** Signed out: what the viva is, and sign up / log in to sit it (the same pattern as a lesson link). */
export function VivaSignedOut({ code, onAuthenticated }: { code: string; onAuthenticated: () => void }) {
  const [cover, setCover] = useState<{ title: string; teacherName: string; questions: number; minutes: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<"signup" | "login" | null>(null);
  useEffect(() => {
    fetch(`/api/v/${encodeURIComponent(code)}/cover`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "This viva could not be opened."); return d; })
      .then(setCover)
      .catch((e) => setError(e instanceof Error ? e.message : "This viva could not be opened."));
  }, [code]);
  if (error) return <Centered><p role="alert">{error}</p></Centered>;
  if (!cover) return <Centered><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Opening the viva" /></Centered>;
  return (
    <Centered>
      <p className="text-[0.9rem] text-[var(--text-muted)]"><b className="text-[var(--text)]">{cover.teacherName}</b> set you a viva</p>
      <h1 className="mt-2 text-[2rem] font-bold leading-tight">{cover.title}</h1>
      <p className="mt-2 text-[var(--text-muted)]">{cover.questions} questions{cover.minutes ? ` · about ${cover.minutes} minutes` : ""} · asked out loud by Aria, camera on</p>
      <div className="mt-6 flex flex-col gap-2.5">
        <button type="button" onClick={() => setAuth("signup")} className="rounded-full bg-[var(--accent)] py-3.5 text-[1.02rem] font-semibold text-[var(--accent-on)]" data-viva-signup="">Sign up to start · it&apos;s free</button>
        <button type="button" onClick={() => setAuth("login")} className="rounded-full border border-[var(--border-strong)] py-3 text-[0.95rem]">I have an account · Log in</button>
      </div>
      {auth && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-4 text-left backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) setAuth(null); }}>
          <div role="dialog" aria-modal="true" className="relative my-6 w-full max-w-[26rem] rounded-[18px] border border-[var(--hud-line)] bg-[var(--hud-bg)] px-6 pb-8 pt-10 sm:px-8">
            <button type="button" onClick={() => setAuth(null)} aria-label="Close" className="absolute right-3 top-3 grid size-9 place-items-center rounded-full text-[var(--hud-text-dim)] hover:bg-[var(--hud-surface-2)]"><X size={17} aria-hidden="true" /></button>
            <AuthScreen key={auth} embedded initialMode={auth} note={`The viva “${cover.title}” opens as soon as you're in.`} onAuthenticated={onAuthenticated} />
          </div>
        </div>
      )}
    </Centered>
  );
}
