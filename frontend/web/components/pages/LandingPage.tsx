"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, BookOpen, CircleHelp, Gamepad2, GraduationCap, MessageSquare, Paperclip, Smartphone, Waypoints, X } from "lucide-react";
import type { PageName } from "@/components/hud/HudKit";
import { setPendingBrief, type CapturedDocument } from "@/lib/pendingBrief";
import { PhoneCapturePanel } from "@/components/upload/PhoneCapturePanel";
import { useAuth } from "@/components/auth/AuthGate";
import { Leaderboard } from "@/components/adhd/Leaderboard";
import { Thoughts } from "@/components/adhd/Thoughts";
import { isAdhdLearner } from "@/lib/adhd/gate";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import { LectureHistory, type ReplayPackage } from "@/components/lecture/LectureHistory";
import { GuideSheet, guideSeen } from "@/components/pages/GuideSheet";
import { setPendingLecture } from "@/lib/pendingLecture";
import { peekPendingCurriculum, peekPendingTopic, takePendingCurriculum, takePendingTopic } from "@/lib/pendingTopic";
import { PromptTiles } from "@/components/pages/PromptTiles";
import { ScreenMarkHelp } from "@/components/pages/ScreenMarkHelp";
import { PdfShelfCard, ReadPdfPill } from "@/components/pages/PdfReaderDoor";
import { takeReaderHandoff } from "@/lib/readerShelf";
import { findYouTubeLink } from "@/lib/youtube/videoUrl";
import { YouTubeLauncher } from "@/components/pages/YouTubeLauncher";
import { AriaMark } from "@/components/brand/AriaMark";
import { AriaBot } from "@/components/pages/AriaBot";
import { MiniAria } from "@/components/avatar/MiniAria";
import { SpendPill } from "@/components/SpendPill";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { PastPaperPractice } from "@/components/courses/PastPaperPractice";
import { PracticeExam, practiceExamOn, type PracticePreset } from "@/components/practice/PracticeExam";
import { PracticePicker } from "@/components/practice/PracticePicker";
import { ChatPlanner, type SavedChat } from "@/components/planner/ChatPlanner";
import { clearKeptChat, keptChat, keepChat } from "@/components/planner/keep";
import { chatPlannerOn } from "@/components/planner/switch";
import type { AttachInput, PlannerResult } from "@/components/planner/types";
import { toExamPlan } from "@/lib/planner/worksheet";
import { planningItems, saveToChat } from "@/lib/chats/client";
import { ChatsDrawer } from "@/components/chats/ChatsDrawer";
import { ChatThread } from "@/components/chats/ChatThread";
import { ChatsSidebar, SIDE_KEY } from "@/components/chats/ChatsSidebar";
import { newChatId } from "@/lib/chats/types";
import { takeTeachBuild } from "@/lib/teach/handoff";
import { forceVoice } from "@/lib/voiceChoice";

/**
 * A labelled header door (My map, Guide), drawn like `.home-round` but wide enough for its word. The word's size sits
 * on its span: globals.css gives buttons `font: inherit`, which beats a utility class on the button itself.
 */
const HEADER_PILL =
  "inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card-glass)] px-[10px] text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] aria-pressed:border-[var(--accent)] aria-pressed:text-[var(--accent)] sm:px-3.5";

/**
 * THE FRONT PAGE, with as little to read as a page can have: Aria herself saying hello, one place
 * to answer her, the last lecture to go back to, and three ways in picked for this student. The library (every lecture) is a sheet opened from the top right, not a list
 * beside the page — history is recognised from a shelf when it is wanted, never read past to start.
 *
 * Everything else is quieter than the composer. A file can be dropped anywhere on the page; a
 * YouTube link pasted in the box goes through the video launcher's own check. The handoff to
 * LearnPage still travels through sessionStorage (lib/pendingBrief.ts), unchanged.
 */
export function LandingPage({ go }: { go: (p: PageName) => void; onStart: () => void }) {
  const [topic, setTopic] = useState("");
  const [dragging, setDragging] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // SAVED CHATS (lib/chats, owner 2026-12-06): the list (like Claude's) and the chat reopened from it.
  const [chatsOpen, setChatsOpen] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  // The sidebar on wide screens (like Claude's): open unless the student folded it (remembered per browser).
  const [sideOpen, setSideOpen] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem(SIDE_KEY) === "closed") queueMicrotask(() => setSideOpen(false)); } catch { /* open */ }
  }, []);
  const toggleSide = () => setSideOpen((o) => {
    try { localStorage.setItem(SIDE_KEY, o ? "closed" : "open"); } catch { /* not remembered */ }
    return !o;
  });
  const newLesson = () => { setChatsOpen(false); window.scrollTo({ top: 0, behavior: "smooth" }); briefRef.current?.focus(); };
  const [guideOpen, setGuideOpen] = useState(false);
  /** A link typed into the prompt box, handed to the YouTube launcher; `key` remounts it per hand-over. */
  const [videoHandOff, setVideoHandOff] = useState<{ url: string; key: number } | null>(null);
  // The QR capture panel ("Phone" beside "File").
  const [phoneOpen, setPhoneOpen] = useState(false);
  /** Lesson: the box starts a lecture. Practice: it writes an exam-style test on what was typed (components/practice). */
  const [mode, setMode] = useState<"lesson" | "practice">("lesson");
  const [practiceTopic, setPracticeTopic] = useState<string | null>(null);
  /** A practice sheet on a saved lecture, picked in Practice mode (components/practice/PracticePicker.tsx). */
  const [practiceSheet, setPracticeSheet] = useState<PracticePreset | null>(null);
  /**
   * THE CHAT PLANNER (docs/chat-planner.md), when its switch is on: the box, a dropped file, the phone's pages and
   * Practice all open the chat instead of today's planning; its finished plan goes to the same builders.
   */
  const [chat, setChat] = useState<{ mode: "lesson" | "practice"; text?: string; attachment?: AttachInput; key: number; saved?: SavedChat } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  // Read after mount (it reads localStorage in development), so the first render matches the server's.
  const [chatOn, setChatOn] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-time read of the browser's switch after mount
  useEffect(() => setChatOn(chatPlannerOn()), []);
  // A kept chat comes back (components/planner/keep.ts): Back from the outline or the practice sheet, or a reload
  // in the middle of planning, returns to it instead of losing the plan (QA 2026-11-29).
  useEffect(() => {
    if (!chatPlannerOn()) return;
    const kept = keptChat();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only after mount: one-time restore
    if (kept) setChat({ mode: kept.mode, key: Date.now(), saved: kept.chat });
  }, []);
  // The open chat is a browser history entry ("#plan"), so the browser's Back (or Android's back gesture) comes home
  // and keeps the chat, and Forward opens it again (QA 2026-11-30: Back left the app and the plan was lost).
  const chatOpen = Boolean(chat);
  useEffect(() => {
    if (chatOpen && window.location.hash !== "#plan") window.history.pushState(null, "", `${window.location.pathname}${window.location.search}#plan`);
  }, [chatOpen]);
  useEffect(() => {
    const onPop = () => {
      if (window.location.hash === "#plan") {
        const kept = keptChat();
        if (kept) setChat((c) => c ?? { mode: kept.mode, key: Date.now(), saved: kept.chat });
      } else setChat(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  /** The chat's own Back (confirmed in the chat): the plan is dropped and its history entry with it. */
  function leaveChat() {
    clearKeptChat();
    setChat(null);
    if (window.location.hash === "#plan") window.history.back();
  }
  const fileRef = useRef<HTMLInputElement>(null);
  const briefRef = useRef<HTMLTextAreaElement>(null);
  const dragDepth = useRef(0);
  const { user, profile, openSettings } = useAuth();
  const adhd = isAdhdLearner(profile);
  const canStart = topic.trim().length > 0;
  const practising = mode === "practice";

  function openChat(next: { mode: "lesson" | "practice"; text?: string; attachment?: AttachInput }) {
    setChatError(null);
    clearKeptChat();
    // The box is emptied: its words now live in the chat, and Back must not bring them back under new typing.
    setTopic("");
    setChat({ ...next, text: next.text?.trim() || undefined, key: Date.now() });
  }
  /**
   * The chat's plan, handed to today's builders unchanged. A lesson goes to LearnPage with the plan (it skips the
   * planning cards); a practice test opens PracticeExam at its summary, its material read in full first.
   */
  async function planReady(result: PlannerResult) {
    if (result.slots.mode === "practice") {
      const fullText: Record<string, string> = {};
      const wanted = [result.slots.source?.attachmentId].filter((id): id is string => Boolean(id));
      await Promise.all(wanted.map(async (id) => {
        try {
          const res = await fetch(`/api/planner/attach/${encodeURIComponent(id)}`);
          const data = res.ok ? await res.json() : null;
          const text = typeof data?.fullDocumentText === "string" && data.fullDocumentText.trim() ? data.fullDocumentText : typeof data?.ocrTranscript === "string" ? data.ocrTranscript : "";
          if (text.trim()) fullText[id] = text;
        } catch {
          /* the excerpt the chat already holds is used instead */
        }
      }));
      const plan = toExamPlan(result.slots, result.attachments, fullText);
      setChat(null);
      setPracticeSheet({ plan, subtopics: plan.subtopics, fromChat: true });
      return;
    }
    // SAVED CHATS (lib/chats): the planning chat becomes this lesson's saved chat; the lesson adds to it from here.
    const chatId = newChatId();
    const kept = keptChat();
    const title = result.slots.topic?.trim() || result.slots.request?.trim() || "Lesson";
    saveToChat(chatId, { items: kept ? planningItems(kept.chat.messages) : [] }, { title, topic: title });
    setPendingBrief({ topic: result.slots.topic ?? "", file: null, planned: result, chatId });
    go("learn");
  }

  function startWithFile(chosen: File) {
    if (chatPlannerOn()) { openChat({ mode, text: topic, attachment: chosen }); return; }
    // The upload is the request: the next screen asks which pages and which part.
    setPendingBrief({ topic: "", file: chosen });
    go("learn");
  }
  /** The phone's pages, read and assembled (components/upload/PhoneCapturePanel.tsx): the builder asks reference or strict. */
  function startWithCaptured(captured: CapturedDocument) {
    setPhoneOpen(false);
    if (chatPlannerOn() && typeof captured.documentId === "string" && captured.documentId) {
      openChat({ mode, text: topic, attachment: { documentId: captured.documentId, name: typeof captured.fileName === "string" ? captured.fileName : "Phone photos", pageCount: typeof captured.pageCount === "number" ? captured.pageCount : undefined, parse: captured } });
      return;
    }
    setPendingBrief({ topic: "", file: null, captured });
    go("learn");
  }
  function startWithVideo(url: string) {
    setPendingBrief({ topic: "", file: null, videoUrl: url });
    go("learn");
  }
  function start() {
    if (!canStart) return;
    // A YouTube link in the box is a source, not a subject: the launcher runs its length check.
    const video = findYouTubeLink(topic);
    if (video) {
      setVideoHandOff({ url: video.link.url, key: Date.now() });
      return;
    }
    if (chatPlannerOn()) { openChat({ mode, text: topic }); return; }
    if (practising) { setPracticeTopic(topic.trim()); return; }
    setPendingBrief({ topic: topic.trim(), file: null });
    go("learn");
  }
  function replayLecture(lecture: ReplayPackage) {
    setPendingLecture({ ...lecture, mode: lecture.mode ?? "standard" });
    go("learn");
  }

  // TEACHER MODE (lib/teach): a lesson planned on /teach is built here, then the Lesson Studio opens.
  useEffect(() => {
    const build = takeTeachBuild();
    if (!build) return;
    const { planned, voice } = build;
    // Made in the teacher's chosen voice (their own, once cloned): the lesson's narration is made in it.
    if (voice) forceVoice(voice);
    setPendingBrief({ topic: planned.slots.topic ?? "", file: null, planned, teacher: true });
    go("learn");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  // A topic typed on the welcome page before the account existed: start that lesson now. The guide
  // waits for a later visit — this student already knows what they came for.
  // Peeked at render (a pure read, safe to run twice), taken in the effect.
  // A course lesson picked in the course browser arrives the same way, as an address.
  const [arrivedWithLesson] = useState(() => (typeof window !== "undefined" ? peekPendingCurriculum() : null));
  const [arrivedWithTopic] = useState(() => (typeof window !== "undefined" ? (arrivedWithLesson ? "course lesson" : peekPendingTopic()) : null));
  useEffect(() => {
    if (!arrivedWithTopic) return;
    if (arrivedWithLesson) {
      takePendingCurriculum();
      setPendingBrief({ topic: "", file: null, curriculum: arrivedWithLesson });
    } else {
      takePendingTopic();
      setPendingBrief({ topic: arrivedWithTopic, file: null });
    }
    go("learn");
  }, [arrivedWithTopic, arrivedWithLesson, go]);

  // "Make a lesson" / "Practice" in the PDF reader (public/screen/read.html): the PDF and what was marked
  // arrive here and open the planning chat, as if the student had attached the file and typed the request.
  // (No "still mounted" guard: the note is taken once, and React's double effect in development
  // would otherwise drop it.)
  useEffect(() => {
    void takeReaderHandoff().then((handed) => {
      if (!handed) return;
      if (chatPlannerOn()) {
        setChatError(null);
        clearKeptChat();
        setChat({ mode: handed.mode, text: handed.text || undefined, attachment: handed.file, key: Date.now() });
        return;
      }
      setPendingBrief({ topic: handed.text, file: handed.file });
      go("learn");
    });
  }, [go]);

  // A brand-new account meets the guide once, by itself; after that it waits behind its door.
  useEffect(() => {
    if (!user || arrivedWithTopic) return;
    const t = window.setTimeout(() => { if (!guideSeen()) setGuideOpen(true); }, 900);
    return () => window.clearTimeout(t);
  }, [user, arrivedWithTopic]);

  // Escape closes the library, as it closes any sheet.
  useEffect(() => {
    if (!libraryOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLibraryOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [libraryOpen]);

  if (threadId && !chat) {
    return (
      <div className={`has-side ${sideOpen ? "side-open" : "side-rail"} bg-[var(--page)]`}>
      <ChatsSidebar open={sideOpen} onToggle={toggleSide} activeId={threadId} onOpen={(id) => setThreadId(id)} onNew={() => { setThreadId(null); queueMicrotask(newLesson); }} onLibrary={() => { setThreadId(null); setLibraryOpen(true); }} />
      <ChatThread
        key={threadId}
        chatId={threadId}
        onBack={() => { setThreadId(null); if (window.innerWidth < 1100) setChatsOpen(true); }}
        onPlay={(lecture, opts) => { setPendingLecture({ ...lecture, mode: lecture.mode ?? "standard", chatId: opts.chatId, startIndex: opts.startIndex }); go("learn"); }}
        onPlan={(text) => { setThreadId(null); openChat({ mode: "lesson", text }); }}
        onPractice={practiceExamOn() ? (t) => { setThreadId(null); setPracticeTopic(t); } : undefined}
      />
      </div>
    );
  }
  if (chat) {
    return (
      <div className="flex h-[100dvh] flex-col bg-[var(--page)]">
        {chatError && <p role="alert" className="shrink-0 px-4 py-2 text-center text-sm text-[var(--text-muted)]">{chatError}</p>}
        <div className="min-h-0 flex-1">
          <ChatPlanner
            key={chat.key}
            mode={chat.mode}
            initialText={chat.text}
            initialAttachment={chat.attachment}
            learner={profile?.learner ?? undefined}
            saved={chat.saved}
            onSave={(kept) => keepChat(chat.mode, kept)}
            onReady={(result) => { void planReady(result).catch(() => setChatError("Couldn't start that. Please try Start again.")); }}
            onExit={leaveChat}
          />
        </div>
      </div>
    );
  }
  // A practice test or sheet takes the whole screen; its Back comes home here (docs/practice-exam.md).
  if (practiceSheet) return <PracticeExam key={practiceSheet.plan.topic} topic={practiceSheet.plan.topic} preset={practiceSheet} go={go} onDone={() => {
    setPracticeSheet(null);
    // Back from a chat-planned sheet returns to the chat (the test, once started, forgets it: keep.ts).
    const kept = practiceSheet.fromChat ? keptChat() : null;
    if (kept) setChat({ mode: kept.mode, key: Date.now(), saved: kept.chat });
  }} />;
  if (practiceTopic) {
    if (practiceExamOn()) return <PracticeExam key={practiceTopic} topic={practiceTopic} go={go} onDone={() => setPracticeTopic(null)} />;
    return <PastPaperPractice key={practiceTopic} topic={practiceTopic} part={1} onDone={() => setPracticeTopic(null)} />;
  }

  return (
    <main
      className={`home-page relative flex flex-col${user ? ` has-side${sideOpen ? " side-open" : " side-rail"}` : ""}`}
      onDragEnter={(e) => { e.preventDefault(); dragDepth.current += 1; setDragging(true); }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => { dragDepth.current -= 1; if (dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) startWithFile(dropped);
      }}
    >
      {/* Drop anywhere: the page says so only while something is being dragged over it. */}
      {dragging && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--hud-cyan)] bg-[var(--hud-bg)]/80">
          <span className="font-display text-[2rem] italic text-[var(--hud-cyan)]">Drop it here</span>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={chatOn ? ".pdf,.pptx,.ppt,image/*" : ".pdf,.pptx,.ppt,.docx,.doc,.json"}
        className="sr-only"
        aria-label="Attach a PDF, slide deck, or document"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          if (chosen) startWithFile(chosen);
        }}
      />

      {/* z-20, one above the page below it, so the spend pill's breakdown opens over the content. */}
      {user && <ChatsSidebar open={sideOpen} onToggle={toggleSide} onOpen={(id) => setThreadId(id)} onNew={newLesson} onLibrary={() => setLibraryOpen(true)} />}
      <header className="home-header relative z-20 flex items-center justify-between">
        <span className="home-brand relative inline-flex items-center" aria-label="Aria">
          <AriaMark size={34} label="Aria" />
        </span>
        <nav aria-label="Main" className="flex items-center gap-2.5">
          {/* Desktop app only: how to mark anything on the screen, in a panel under this door. */}
          {user && <ScreenMarkHelp />}
          {/* Owner 2026-12-06: no Read a PDF here — it is in the ask box and first on the Explore shelf. */}
          {/* Owner 2026-12-06: YouTube up here (Read PDF took its place in the ask box). A link pasted in the box opens it too. */}
          {/* Every lesson's chat, kept (owner 2026-12-06: "like Claude"): the sidebar on wide screens, this door on narrow ones. */}
          {user && (
            <button type="button" onClick={() => setChatsOpen(true)} aria-label="Chats: every lesson's chat" title="Your chats: every lesson, with everything you and Aria said" className={`${HEADER_PILL} home-chats-pill`} data-chats-open="">
              <MessageSquare aria-hidden="true" size={16} strokeWidth={1.8} /> <span className="text-[0.8125rem] font-medium">Chats</span>
            </button>
          )}
          {user && <YouTubeLauncher key={videoHandOff?.key ?? 0} initialUrl={videoHandOff?.url} onStart={startWithVideo} label="YouTube" buttonClassName={HEADER_PILL} />}
          {/* Map and Guide say what they are (UX audit 2026-12-04: four unlabelled icons); theme and account stay icons. */}
          {user && (
            <button type="button" onClick={() => go("knowledge")} aria-label="My map: what to review next" title="My map: what you know and what to review next" className={HEADER_PILL}>
              <Waypoints aria-hidden="true" size={16} strokeWidth={1.8} /> <span className="text-[0.8125rem] font-medium">My map</span>
            </button>
          )}
          <button type="button" onClick={() => setGuideOpen(true)} aria-pressed={guideOpen} aria-label="Guide: how Aria works" title="Guide: how Aria works" className={HEADER_PILL}>
            <CircleHelp aria-hidden="true" size={16} strokeWidth={1.8} /> <span className="hidden text-[0.8125rem] font-medium sm:inline">Guide</span>
          </button>
          <ThemeToggle />
          {user && (
            <>
              {/* Today's AI spend — Hassan's and Minahil's accounts only (renders nothing for anyone else). */}
              <SpendPill />
              <button
                type="button"
                data-account-button
                onClick={openSettings}
                aria-label={`Account: ${user.username}`}
                title="Account and settings"
                className="home-round text-[0.875rem] font-semibold uppercase"
              >
                {(profile?.displayName ?? user.username).trim().charAt(0) || "A"}
              </button>
            </>
          )}
        </nav>
      </header>

      {/* THE OWNER'S HOMEPAGE (UI_motivation, 2026-11-27): Aria on her stage at the left, the question and the
          ask box at the right, with the chips and the Explore shelf under it. One column on a phone. */}
      <div className="home-grid relative z-10">
        <div className="hud-materialize min-h-0">
          <AriaBot variant="stage" />
        </div>

        <section className="home-right">
          <div className="home-inner">
            <h2 className="home-title">What shall we <em>learn</em> today?</h2>

            {/* Above the shelf: the Video panel opens out of this box over it. */}
            <div className={`home-askarea relative z-20 ${topic.trim() ? "is-typing" : ""}`}>
              {/* Mini Aria peeks over the box while the student types, and thinks when they stop. */}
              <div className="home-pal" aria-hidden="true">
                <MiniAria text={topic} className="home-mini" />
                <div className="home-thought"><i className="t2" /><i className="t1" /><div className="tb"><b /><b /><b /></div></div>
              </div>
              <form className="home-ask" onSubmit={(e) => { e.preventDefault(); start(); }}>
                <label htmlFor="brief" className="sr-only">{practising ? "Topic to practise" : "What should Aria teach?"}</label>
                <textarea
                  id="brief"
                  ref={briefRef}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); start(); }
                  }}
                  placeholder={practising ? "Name a topic for exam-style questions, e.g. Moles" : "Ask anything…"}
                  autoFocus
                  className="min-h-0 w-full flex-1 resize-none bg-transparent text-[1.0625rem] font-medium leading-relaxed text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <div className="home-tools flex items-center gap-2">
                  {/* Lesson or Practice questions: what the box does with what is typed. */}
                  {user && (
                    // A sliding switch (owner 2026-11-27): the violet thumb glides under the chosen side.
                    <div role="group" aria-label="Mode" className="home-mode" data-mode={mode}>
                      <span className="home-mode-thumb" aria-hidden="true" />
                      {(["lesson", "practice"] as const).map((m) => (
                        <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} aria-label={m === "lesson" ? "Lesson" : "Practice questions"}>{m === "lesson" ? "Lesson" : "Practice"}</button>
                      ))}
                    </div>
                  )}
                  {/* With the chat planner a practice test takes a file too: example questions, or material to test on. */}
                  {(!practising || chatOn) && (
                    <>
                      <button type="button" onClick={() => fileRef.current?.click()} className="home-pill" aria-label="File">
                        <Paperclip aria-hidden="true" size={14} strokeWidth={1.8} /> <span className="home-pill-label">File</span>
                      </button>
                      {/* Photograph pages with the phone (the QR capture): read as they are taken, then taught like a PDF. */}
                      {user && (
                        <button type="button" onClick={() => setPhoneOpen(true)} className="home-pill" aria-label="Phone">
                          <Smartphone aria-hidden="true" size={14} strokeWidth={1.8} /> <span className="home-pill-label">Phone</span>
                        </button>
                      )}
                      {/* Owner 2026-12-06: Read PDF where the Video chip was (YouTube is in the header now). */}
                      {!practising && user && <ReadPdfPill />}
                    </>
                  )}
                  <span className="flex-1" />
                  <VoicePromptButton baseText={topic} onTranscript={setTopic} title="Say it instead" />
                  <button type="submit" disabled={!canStart} aria-label={practising ? "Get questions" : "Start"} className="home-send">
                    <ArrowUp aria-hidden="true" size={17} strokeWidth={2.2} />
                  </button>
                </div>
              </form>
            </div>

            {/* Picking a chip puts its words in the box, as the design does; Enter or the arrow starts it. */}
            <PromptTiles
              variant="chips"
              mode={mode}
              onPick={(prompt) => {
                setTopic(prompt);
                briefRef.current?.focus();
              }}
            />

            {/* Practice mode: a saved lecture to practise, or any topic (typed, suggested or random). */}
            {user && practising && practiceExamOn() && <div className="mt-5"><PracticePicker onSheet={setPracticeSheet} onTopic={(t) => (chatPlannerOn() ? openChat({ mode: "practice", text: t }) : setPracticeTopic(t))} columns={1} /></div>}

            {user && (
              <nav className="home-explore" aria-labelledby="home-explore">
                <h3 id="home-explore">Explore</h3>
                {/* Three rooms: Practice questions is the ask box's own Practice switch, so it is not a card here as well
                    (UX audit 2026-12-04: the card only flipped that switch). */}
                <div className="home-shelf">
                  {/* Owner 2026-12-06: the PDF reader as a main door, across the shelf and first. */}
                  <PdfShelfCard />
                  <a className="home-row" href="/courses" aria-label="Browse courses">
                    <span className="home-ico" aria-hidden="true"><GraduationCap size={20} strokeWidth={1.8} /></span>
                    <span className="home-rb"><b>Courses</b><span>IGCSE, O Level, A Level, AP</span></span>
                    <span className="home-go" aria-hidden="true"><ArrowRight size={14} /></span>
                  </a>
                  <button type="button" className="home-row is-mint" onClick={() => setLibraryOpen(true)} aria-label="Open library">
                    <span className="home-ico" aria-hidden="true"><BookOpen size={20} strokeWidth={1.8} /></span>
                    <span className="home-rb"><b>Library</b><span>Every lecture you take</span></span>
                    <span className="home-go" aria-hidden="true"><ArrowRight size={14} /></span>
                  </button>
                  {/* Owner 2026-11-27: Games here instead of Map (Map is in the header). */}
                  <a className="home-row is-amber" href="/games/math-quest" aria-label="Games: Math Quest">
                    <span className="home-ico" aria-hidden="true"><Gamepad2 size={20} strokeWidth={1.8} /></span>
                    <span className="home-rb"><b>Games</b><span>Math Quest: a maths adventure</span></span>
                    <span className="home-go" aria-hidden="true"><ArrowRight size={14} /></span>
                  </a>
                </div>
              </nav>
            )}

            {adhd && <div className="mt-6 flex flex-col gap-4"><Leaderboard /><Thoughts /></div>}
          </div>
        </section>
      </div>

      {guideOpen && <GuideSheet onClose={() => setGuideOpen(false)} onTry={(t) => setTopic(t)} />}

      {/* THE LIBRARY SHEET: every lecture, on shelves by day, from the right. */}
      {chatsOpen && (
        <ChatsDrawer
          onClose={() => setChatsOpen(false)}
          onOpen={(id) => { setChatsOpen(false); setThreadId(id); }}
          onNew={newLesson}
        />
      )}
      {libraryOpen && (
        <>
          <button type="button" aria-label="Close the library" onClick={() => setLibraryOpen(false)} className="fixed inset-0 z-40 bg-[var(--scrim)]" />
          <aside aria-label="Your lectures" className="home-sheet-in fixed inset-y-0 right-0 z-50 flex w-[min(22rem,92vw)] flex-col border-l border-[var(--hud-line)] bg-[var(--sidebar)] shadow-[var(--elev-2)]">
            <div className="flex h-16 shrink-0 items-center justify-between px-4">
              <span className="font-display text-[1.4rem] text-[var(--hud-text)]">Library</span>
              <button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close" className="grid size-9 place-items-center rounded-full text-[var(--hud-text-dim)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--hud-text)]">
                <X aria-hidden="true" size={16} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-6">
              <LectureHistory onReplay={replayLecture} />
            </div>
          </aside>
        </>
      )}
      {phoneOpen && <PhoneCapturePanel onClose={() => setPhoneOpen(false)} onDocument={startWithCaptured} />}
    </main>
  );
}
