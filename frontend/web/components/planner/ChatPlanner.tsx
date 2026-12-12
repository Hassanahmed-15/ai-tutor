"use client";

/**
 * THE CHAT PLANNER (docs/chat-planner.md "Client"): one chat, like Claude's, for planning every lesson and practice
 * test. Aria's words on the left with Dot and the teacher's name, the student's on the right; her one interactive
 * piece (answer chips, the upload card, the plan card) under her latest message; the plan strip and the composer
 * (📎 file, 📱 phone QR, mic, send) at the bottom; "Start now" always there.
 *
 * The worksheet is the server's: every turn sends PlannerTurnRequest and takes the slots back as they come. `turn`
 * and `attach` are injectable (default: POST /api/planner/turn and /api/planner/attach), so /planner-lab runs it on
 * a scripted mock for free.
 */
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, Paperclip, RotateCcw, Smartphone } from "lucide-react";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { PhoneCapturePanel } from "@/components/upload/PhoneCapturePanel";
import { PhotoReview } from "@/components/photos/PhotoReview";
import type { PrepareFn } from "@/lib/photos/client";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import type { CapturedDocument } from "@/lib/pendingBrief";
import { teacherOf } from "@/lib/teachers";
import { voiceChoice } from "@/lib/voiceChoice";
import { PlannerCallError, TURN_TIMEOUT_MS, defaultAttach, defaultTurn } from "./api";
import { PlannerReplyError, cleanPlannerResponse, cleanPlannerSlots, cleanUi } from "./response";
import { AriaText, AttachmentChip, OptionsPiece, PlanStrip, ReadyPiece, ThinkingDots, UploadPiece, type PendingUpload } from "./pieces";
import { attachmentKindOf, buildTurnRequest, changePrompt, greetingFor, plannerTranscript, stripChips, type StripChip } from "./strip";
import type { AttachFn, AttachInput, Attachment, PlannerMessage, PlannerMode, PlannerResult, PlannerSlots, PlannerTurnRequest, PlannerUi, TurnFn } from "./types";

/** A photo (not a PDF or slides): it is checked — cropped, sharpened, croppable — before it is used (PhotoReview). */
const isPhotoFile = (f: File) => /^image\//i.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);

export type PhonePanelProps = { onClose: () => void; onDocument: (doc: CapturedDocument) => void; purpose?: "lesson" | "answers" };

export type ChatPlannerProps = {
  /** Who the student or teacher is talking to, by name, in place of the chosen teacher's (a teacher's own voice: their name). */
  speakerName?: string;
  mode: PlannerMode;
  /** The student's first words (the home page's box): sent at once as their first turn. */
  initialText?: string;
  /** A file already chosen (or already attached) before the chat opened. */
  initialAttachment?: Attachment | AttachInput;
  onReady: (result: PlannerResult) => void;
  onExit: () => void;
  turn?: TurnFn;
  attach?: AttachFn;
  /** learnerBasics from the page, passed through on every turn. */
  learner?: unknown;
  /** The phone QR panel (default: the real PhoneCapturePanel; the lab passes a fake). */
  /** Crops and sharpens a photo before it is used (default: POST /api/photos/prepare); the lab injects a mock. */
  prepare?: PrepareFn;
  PhonePanel?: ComponentType<PhonePanelProps>;
  /** The header's title; default "Plan your lesson" / "Plan your practice". */
  title?: string;
  /** Aria's first words and the box's hint; default the student's ("What would you like to learn?"). The teacher app
   *  asks what they are teaching (owner 2026-12-12: student words in the teacher's planner). */
  greeting?: string;
  placeholder?: string;
  /** A chat kept from before (Back from the outline or the practice sheet, a reload): it carries on from there. */
  saved?: SavedChat;
  /** Every change of the chat, for the page to keep (sessionStorage). */
  onSave?: (chat: SavedChat) => void;
};

/** The chat as kept between visits: its messages, the plan and the files. */
export type SavedChat = { messages: Array<{ id: string; role: "student" | "aria"; text: string; ui?: PlannerUi; file?: Pick<Attachment, "name" | "kind" | "pageCount" | "title">; speaker?: string }>; slots: PlannerSlots; attachments: Attachment[] };

type Msg = {
  id: string;
  role: "student" | "aria";
  text: string;
  ui?: PlannerUi;
  /** Student: the file sent with this message. */
  file?: Pick<Attachment, "name" | "kind" | "pageCount" | "title">;
  /** Aria: the reveal has finished (or never ran), so her ui piece may show. */
  revealed?: boolean;
  /** Aria: reveal this one word by word. */
  animate?: boolean;
  /** Aria: the teacher's name when she said it (a later teacher choice never relabels old messages). */
  speaker?: string;
};

const ACCEPT = ".pdf,.pptx,.ppt,image/*";
let seq = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${++seq}`;

function isAttachment(x: unknown): x is Attachment {
  return Boolean(x) && typeof x === "object" && typeof (x as Attachment).id === "string" && typeof (x as Attachment).kind === "string" && !(typeof File !== "undefined" && x instanceof File);
}

function ChatPlannerChat({ speakerName, mode, initialText, initialAttachment, onReady, onExit, turn = defaultTurn, attach = defaultAttach, learner, PhonePanel = PhoneCapturePanel, prepare, title, saved, onSave, greeting, placeholder }: ChatPlannerProps) {
  // A kept chat is checked like a reply (it may be from an older version of the page).
  const [messages, setMessages] = useState<Msg[]>(() => (Array.isArray(saved?.messages) ? saved.messages : [])
    .filter((m) => m && (m.role === "student" || m.role === "aria") && typeof m.text === "string")
    .map((m) => ({ ...m, ui: cleanUi(m.ui), revealed: true, animate: false })));
  const [slots, setSlots] = useState<PlannerSlots>(() => cleanPlannerSlots(saved?.slots, mode));
  // Back with answers given asks first (QA 2026-11-30: the plan was dropped without a word).
  const [leaving, setLeaving] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>(() => saved?.attachments ?? []);
  // The "Other…" chip asks for their own words: the box says so (QA 2026-11-29).
  const [otherHint, setOtherHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ error: string; request: PlannerTurnRequest; startNow: boolean; retry: boolean } | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<PendingUpload | null>(null);
  const [cardUpload, setCardUpload] = useState<PendingUpload | null>(null);
  /** The file the chat opened with, for "Try again" if reading it failed (owner 2026-12-10: the chat stayed blank). */
  const firstFile = useRef<{ input: AttachInput; text: string } | null>(null);
  const [phone, setPhone] = useState<null | "composer" | "card">(null);
  const [announce, setAnnounce] = useState("");
  const [voice, setVoice] = useState<string | null>(null);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<"composer" | "card">("composer");
  /** Photos being checked before they are used (2026-12-03): where they go once the student says "use these". */
  const [review, setReview] = useState<{ files: File[]; target: "composer" | "card"; purpose?: Attachment["purpose"]; opts: { text?: string; autoSend?: boolean }; first?: boolean } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  // The latest state for async callbacks (a turn can land after more state changed).
  const live = useRef({ messages, slots, attachments, learner });
  live.current = { messages, slots, attachments, learner };

  useEffect(() => {
    setVoice(voiceChoice());
    const on = () => setVoice(voiceChoice());
    window.addEventListener("aria:voice-changed", on);
    return () => window.removeEventListener("aria:voice-changed", on);
  }, []);
  // A practice test has no teacher (QA 2026-11-29: "Kai" in practice planning): Aria plans it.
  const chosen = teacherOf(mode === "practice" ? "aria" : slots.teacher ?? voice);
  const teacher = speakerName && mode !== "practice" ? { ...chosen, name: speakerName } : chosen;

  const latestAria = useMemo(() => [...messages].reverse().find((m) => m.role === "aria"), [messages]);
  const lastIsAria = messages[messages.length - 1]?.role === "aria";
  const activeUi = lastIsAria && latestAria?.revealed && !busy ? latestAria.ui : undefined;
  const isReady = latestAria?.ui?.kind === "ready";
  const askedUpload = latestAria?.ui?.kind === "upload" ? latestAria.ui : undefined;
  const phonePurpose: "lesson" | "answers" = mode === "practice" && askedUpload?.purpose === "answers" ? "answers" : "lesson";
  const askedUploadRef = useRef(askedUpload);
  askedUploadRef.current = askedUpload;

  const scrollDown = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (near || !smooth) endRef.current?.scrollIntoView({ block: "end", behavior: smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }, []);
  useEffect(() => scrollDown(false), [messages.length, busy, scrollDown]);
  // Her answer chips or cards appear after the words: bring them into view.
  useEffect(() => {
    if (activeUi) requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }, [activeUi]);

  const result = useCallback((s: PlannerSlots): PlannerResult => ({ slots: s, attachments: live.current.attachments, transcript: plannerTranscript(live.current.messages.map((m) => ({ role: m.role, text: m.text })), teacherOf(mode === "practice" ? "aria" : s.teacher ?? voiceChoice()).name) }), [mode]);

  // The turn in flight: a reply that lands after the page stopped waiting (timeout, Back) is dropped.
  // (Not aborted on unmount: React's development double mount would kill the first turn, as it once did the outline.)
  const inflight = useRef<AbortController | null>(null);

  const run = useCallback(
    async (request: PlannerTurnRequest) => {
      inflight.current?.abort();
      const ctl = new AbortController();
      inflight.current = ctl;
      setBusy(true);
      setFailed(null);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // A reply that never comes is given up on (QA 2026-11-30: "…" for 70 s with no way out but Back).
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            ctl.abort();
            reject(new PlannerCallError(`${(mode !== "practice" && speakerName) || teacherOf(mode === "practice" ? "aria" : live.current.slots.teacher ?? voiceChoice()).name} is taking too long to answer. Please try again.`));
          }, TURN_TIMEOUT_MS);
        });
        // Checked before it is drawn (QA 2026-11-30: a malformed reply crashed the whole page).
        const res = cleanPlannerResponse(await Promise.race([turn(request, { signal: ctl.signal }), timeout]), mode, live.current.slots);
        if (inflight.current !== ctl) return;
        setSlots(res.slots);
        // The server re-read an attachment (a practice example's excerpt): its list replaces ours.
        if (res.attachments?.length) setAttachments(res.attachments);
        const reply = res.reply?.trim() || (res.ui?.kind === "ready" ? "Here's the plan." : "");
        const speaker = (mode !== "practice" && speakerName) || teacherOf(mode === "practice" ? "aria" : res.slots.teacher ?? voiceChoice()).name;
        setMessages((m) => [...m, { id: nid("a"), role: "aria", text: reply, ui: res.ui, animate: true, revealed: !reply, speaker }]);
        setAnnounce(`${speaker}: ${reply}`);
        // "Start now" means start: the plan card still shows, and the page builds at once.
        if (request.message.startNow && res.ui?.kind === "ready") onReady(result(res.slots));
      } catch (e) {
        if (inflight.current !== ctl) return;
        // Only our own words reach the student; anything else is logged (QA 2026-11-30: "E.reply?.trim is not a function").
        const known = e instanceof PlannerCallError || e instanceof PlannerReplyError;
        if (!known) console.warn("[planner] turn failed:", e);
        setFailed({ error: known ? (e as Error).message : "Something went wrong. Please try again.", request, startNow: Boolean(request.message.startNow), retry: !(e instanceof PlannerCallError) || e.retry });
      } finally {
        clearTimeout(timer);
        if (inflight.current === ctl) {
          inflight.current = null;
          setBusy(false);
        }
      }
    },
    [turn, onReady, result, mode, speakerName],
  );

  /** One student turn: their bubble (unless it is a silent Start now), then the request. */
  const send = useCallback(
    (message: PlannerMessage, shown: string, extra?: { add?: Attachment; file?: Msg["file"] }) => {
      const { messages: prev, slots: s, attachments: atts, learner: lr } = live.current;
      const nextAtts = extra?.add && !atts.some((a) => a.id === extra.add!.id) ? [...atts, extra.add] : atts;
      if (nextAtts !== atts) setAttachments(nextAtts);
      if (shown || extra?.file) setMessages((m) => [...m, { id: nid("s"), role: "student", text: shown, file: extra?.file }]);
      const request = buildTurnRequest({ slots: s, attachments: nextAtts, history: prev.map((m) => ({ role: m.role, text: m.text })), message, learner: lr, rememberedTeacher: voiceChoice() });
      void run(request);
    },
    [run],
  );

  const upload = useCallback(
    async (input: AttachInput, target: "composer" | "card", purpose?: Attachment["purpose"], opts: { text?: string; autoSend?: boolean } = {}) => {
      const name = input instanceof File ? input.name : input.name ?? ("photos" in input ? "Photos" : "Phone photos");
      const kind = input instanceof File ? attachmentKindOf(input.name, input.type) : "photos";
      const localId = nid("u");
      const set = target === "card" ? setCardUpload : setPending;
      set({ localId, name, kind, progress: 0.02 });
      try {
        const a = await attach(input, { purpose, onProgress: (p) => set((u) => (u && u.localId === localId ? { ...u, progress: Math.max(u.progress, p) } : u)) });
        const att: Attachment = { ...a, purpose: a.purpose ?? purpose };
        const done: PendingUpload = { localId, name: att.name || name, kind: att.kind, progress: 1, attachment: att };
        // The upload card asked for it, so it goes at once; the composer's waits for Send (unless Aria asked).
        // Phone photos go at once too (QA 2026-11-29: after Done they sat in the box with nothing saying "Send"), with
        // whatever was typed; so does the home page's file, with the words typed beside it.
        if (target === "card" || opts.autoSend || (askedUploadRef.current && !textRef.current?.value.trim())) {
          set(null);
          const words = (opts.text ?? (opts.autoSend ? textRef.current?.value ?? "" : "")).trim();
          if (opts.autoSend && !opts.text) setDraft("");
          send({ text: words, attachmentId: att.id }, words, { add: att, file: { name: done.name, kind: done.kind, pageCount: att.pageCount, title: att.title } });
        } else set((u) => (u && u.localId === localId ? done : u));
      } catch (e) {
        set((u) => (u && u.localId === localId ? { ...u, error: e instanceof Error ? e.message : "That file could not be read." } : u));
      }
    },
    [attach, send],
  );
  // The first message: the page's text (and file) as the student's first turn, or Aria's greeting.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // A kept chat carries on: nothing is sent again.
    if (saved?.messages.length) return;
    const text = initialText?.trim() ?? "";
    if (initialAttachment && isAttachment(initialAttachment)) {
      send({ text, attachmentId: initialAttachment.id }, text, { add: initialAttachment, file: initialAttachment });
    } else if (initialAttachment) {
      // The words typed beside the home page's file go WITH it (QA 2026-11-29: they sat unsent in the box).
      const input = initialAttachment as AttachInput;
      if (input instanceof File && isPhotoFile(input)) setReview({ files: [input], target: "card", opts: { text }, first: true });
      else { firstFile.current = { input, text }; void upload(input, "card", undefined, { text }); }
    } else if (text) {
      send({ text }, text);
    } else {
      setMessages([{ id: nid("a"), role: "aria", text: (greeting ?? greetingFor(mode)), animate: true }]);
      setAnnounce((greeting ?? greetingFor(mode)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  // The chat is kept (QA 2026-11-29: Back from the outline, or a reload, lost the whole plan).
  useEffect(() => {
    if (!onSave || !messages.length) return;
    onSave({ messages: messages.map(({ id, role, text, ui, file, speaker }) => ({ id, role, text, ...(ui ? { ui } : {}), ...(file ? { file } : {}), ...(speaker ? { speaker } : {}) })), slots, attachments });
  }, [messages, slots, attachments, onSave]);

  // The box grows with what is typed (to a limit, then it scrolls).
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);

  const canSend = !busy && (Boolean(draft.trim()) || Boolean(pending?.attachment)) && !(pending && !pending.attachment && !pending.error);
  const submit = () => {
    if (!canSend) return;
    const text = draft.trim();
    const att = pending?.attachment;
    setDraft("");
    setPending(null);
    setOtherHint(false);
    send({ text, attachmentId: att?.id }, text, att ? { add: att, file: att } : undefined);
    textRef.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const focusBox = (text?: string) => {
    // Focus NOW, in the tap itself, so typing straight away lands in the box (QA 2026-11-29: words typed right after
    // tapping a plan chip were lost and only "Change topic:" was sent); words already there are kept after the prefix.
    textRef.current?.focus();
    if (text !== undefined) setDraft((d) => (d.startsWith(text) ? d : `${text}${d.trim()}`));
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  /** A tapped chip, with what its question settles and every chip it offered, so code saves the answer itself. */
  const choose = (values: string[], labels: string[], ui?: Extract<PlannerUi, { kind: "options" }>) => {
    const known = ui?.about === "known";
    // A file waiting in the box goes with the answer (QA 2026-11-29: she then asked for pages already attached).
    const att = pending?.attachment;
    if (att) setPending(null);
    send({
      text: labels.join(", "),
      choice: known ? labels : values,
      ...(ui?.about ? { about: ui.about, offered: ui.options.map((o) => (known ? o.label : o.value ?? o.label)) } : {}),
      ...(att ? { attachmentId: att.id } : {}),
    }, labels.join(", "), att ? { add: att, file: att } : undefined);
  };
  /** "Other…" typed in the options themselves: sent as a typed message, exactly as the box sends one. */
  const sendTyped = (text: string) => {
    const att = pending?.attachment;
    if (att) setPending(null);
    setOtherHint(false);
    send({ text, attachmentId: att?.id }, text, att ? { add: att, file: att } : undefined);
  };
  const startNow = () => {
    if (busy) return;
    if (isReady && lastIsAria) onReady(result(live.current.slots));
    else send({ text: "Start now", startNow: true }, "Start now");
  };
  const startFromCard = () => onReady(result(live.current.slots));

  const pickFile = (target: "composer" | "card") => {
    fileTarget.current = target;
    fileRef.current?.click();
  };
  /** A chosen or dropped file: photos are checked first (PhotoReview), anything else goes straight up. */
  const takeFiles = (list: File[], target: "composer" | "card", purpose?: Attachment["purpose"]) => {
    const photos = list.filter(isPhotoFile);
    if (photos.length && photos.length === list.length) setReview({ files: photos, target, purpose, opts: {} });
    else if (list[0]) void upload(list[0], target, purpose);
  };
  const onFile = (list: File[]) => takeFiles(list, fileTarget.current, askedUpload?.purpose);
  const reviewDone = (pages: File[]) => {
    const r = review;
    setReview(null);
    if (!r || !pages.length) return;
    void upload({ photos: pages, name: pages.length === 1 ? (r.files[0]?.name ?? "Photo") : `Photos (${pages.length} pages)` }, r.target, r.purpose, r.opts);
  };
  const reviewCancel = () => {
    const r = review;
    setReview(null);
    // The chat opened with these photos and nothing else: it starts as if they had not been sent.
    if (r?.first && !messages.length) {
      const text = r.opts.text?.trim() ?? "";
      if (text) send({ text }, text);
      else {
        setMessages([{ id: nid("a"), role: "aria", text: (greeting ?? greetingFor(mode)), animate: true }]);
        setAnnounce((greeting ?? greetingFor(mode)));
      }
    }
  };
  const onPhoneDoc = (doc: CapturedDocument) => {
    const target = phone ?? "composer";
    setPhone(null);
    if (!doc.documentId) {
      (target === "card" ? setCardUpload : setPending)({ localId: nid("u"), name: doc.fileName ?? "Phone photos", kind: "photos", progress: 0, error: "Those photos could not be kept. Try again." });
      return;
    }
    void upload({ documentId: doc.documentId, name: doc.fileName ?? undefined, pageCount: doc.pageCount, parse: doc }, target, askedUpload?.purpose, { autoSend: true });
  };

  const chips = useMemo(() => stripChips(slots, attachments), [slots, attachments]);
  // A PDF is already here (owner 2026-11-30: "it doesn't make sense to have double pdf"): no second file picker, only
  // the phone's QR for photographed pages.
  const hasPdf = attachments.some((a) => a.kind === "pdf") || pending?.attachment?.kind === "pdf";
  const onChip = (c: StripChip) => focusBox(changePrompt(c));
  // A level picked from the Level chip's list (UX audit 2026-12-04): sent as the very words the student would have
  // typed ("Change level: A Level"), through the same send as the box (a file waiting in the box goes with it).
  const onPickChip = (c: StripChip, value: string) => {
    if (busy) return;
    const text = `${changePrompt(c)}${value}`;
    const att = pending?.attachment;
    if (att) setPending(null);
    send({ text, attachmentId: att?.id }, text, att ? { add: att, file: att } : undefined);
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--page)] text-[var(--text)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2.5 sm:px-5">
        <button type="button" onClick={() => (messages.some((m) => m.role === "student") && !isReady ? setLeaving(true) : onExit())} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          <ArrowLeft size={16} aria-hidden="true" /> Back
        </button>
        <h1 className="flex-1 truncate text-center text-[0.95rem] font-semibold">{title ?? (mode === "practice" ? "Plan your practice" : "Plan your lesson")}</h1>
        <span className="w-[68px]" aria-hidden="true" />
      </header>
      {leaving && (
        <div role="alertdialog" aria-label="Leave this plan?" className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[0.9rem]">
          <span className="text-[var(--text)]">Leave this plan? Your answers so far will be lost.</span>
          <span className="flex gap-2">
            <button type="button" autoFocus onClick={() => setLeaving(false)} className="rounded-full border border-[var(--border-strong)] px-3 py-1 text-[0.85rem] hover:border-[var(--accent)]">Keep planning</button>
            <button type="button" onClick={() => { inflight.current?.abort(); onExit(); }} className="rounded-full bg-[var(--accent)] px-3 py-1 text-[0.85rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]">Leave</button>
          </span>
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pb-6 pt-6 sm:px-6" aria-label="Planning chat" role="region">
          {messages.map((m) => {
            if (m.role === "student") {
              return (
                <div key={m.id} className="flex flex-col items-end gap-1.5">
                  {m.file && <div className="w-full max-w-[300px]"><AttachmentChip upload={{ localId: m.id, name: m.file.name, kind: m.file.kind, progress: 1, attachment: { id: m.id, ...m.file } }} /></div>}
                  {m.text && <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--surface-2)] px-4 py-2.5 text-[1rem] leading-[1.55] text-[var(--text)]">{m.text}</div>}
                </div>
              );
            }
            const latest = m.id === latestAria?.id;
            const face = latest && !busy;
            return (
              <div key={m.id} className="flex items-start gap-3">
                <span className="hidden w-9 shrink-0 sm:block">{face && <AriaFace thinking={false} />}</span>
                <div className="min-w-0 flex-1">
                  <p className="mb-1 flex items-center gap-2 text-[0.78rem] font-semibold text-[var(--text-muted)]">
                    {face && <span className="-my-1 sm:hidden"><AriaFace thinking={false} small /></span>}
                    {m.speaker ?? teacher.name}
                  </p>
                  {m.text && (
                    <AriaText
                      text={m.text}
                      animate={Boolean(m.animate)}
                      onProgress={() => scrollDown(true)}
                      onDone={() => setMessages((all) => all.map((x) => (x.id === m.id && !x.revealed ? { ...x, revealed: true, animate: false } : x)))}
                    />
                  )}
                  {latest && activeUi && (
                    <div className="motion-safe:animate-[plannerIn_240ms_ease-out]">
                      {activeUi.kind === "options" && <OptionsPiece key={m.id} ui={activeUi} disabled={busy} onChoose={(v, l) => choose(v, l, activeUi)} onOtherText={sendTyped} />}
                      {activeUi.kind === "upload" && <UploadPiece ui={hasPdf ? { ...activeUi, accept: ["phone"] } : activeUi} disabled={busy || Boolean(cardUpload && !cardUpload.error)} upload={cardUpload} onPickFile={() => pickFile("card")} onDropFile={(f) => takeFiles([f], "card", activeUi.purpose)} onPhone={() => setPhone("card")} />}
                      {activeUi.kind === "ready" && <ReadyPiece ui={activeUi} disabled={busy} onStart={startFromCard} />}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {/* THE FILE THE CHAT OPENED WITH, while it is read (owner 2026-12-10: a PDF sent from the home page opened an
              empty chat for 10 s or more, and a file that failed to read left it blank for good). */}
          {!messages.length && cardUpload && (
            <div className="flex flex-col items-end gap-1.5" data-planner-first-file="">
              <div className="w-full max-w-[300px]"><AttachmentChip upload={cardUpload} /></div>
            </div>
          )}
          {!messages.length && cardUpload && !cardUpload.error && !busy && (
            <div className="flex items-start gap-3" data-planner-reading="">
              <span className="hidden w-9 shrink-0 sm:block"><AriaFace thinking /></span>
              <div>
                <p className="mb-1 text-[0.78rem] font-semibold text-[var(--text-muted)]">{teacher.name}</p>
                <p className="flex items-center gap-2 text-[0.95rem] text-[var(--text-muted)]"><ThinkingDots name={teacher.name} /> Reading your file…</p>
              </div>
            </div>
          )}
          {!messages.length && cardUpload?.error && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--danger)] px-4 py-3 text-[0.9rem]" data-planner-first-file-error="">
              <span className="min-w-0 flex-1">{cardUpload.error}</span>
              {firstFile.current && <button type="button" onClick={() => { const f = firstFile.current!; setCardUpload(null); void upload(f.input, "card", undefined, { text: f.text }); }} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]"><RotateCcw size={14} aria-hidden="true" /> Try again</button>}
              <button type="button" onClick={onExit} className="rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]">Back</button>
            </div>
          )}
          {busy && (
            <div className="flex items-start gap-3">
              <span className="hidden w-9 shrink-0 sm:block"><AriaFace thinking /></span>
              <div>
                <p className="mb-1 flex items-center gap-2 text-[0.78rem] font-semibold text-[var(--text-muted)]"><span className="-my-1 sm:hidden"><AriaFace thinking small /></span>{teacher.name}</p>
                <ThinkingDots name={teacher.name} />
              </div>
            </div>
          )}
          {failed && !busy && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--danger)] px-4 py-3 text-[0.9rem]">
              <span className="min-w-0 flex-1 text-[var(--text)]">{failed.error}</span>
              {failed.retry && <button type="button" onClick={() => void run(failed.request)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]">
                <RotateCcw size={14} aria-hidden="true" /> Try again
              </button>}
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--page)] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 sm:px-5">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2">
          <PlanStrip chips={chips} onChip={onChip} onPick={onPickChip} onStartNow={startNow} startLabel={isReady && lastIsAria ? "Start" : "Start now"} disabled={busy} />
          <div className="rounded-[22px] border border-[var(--input-border,var(--border-strong))] bg-[var(--surface)] px-3 pb-2 pt-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.06)] focus-within:border-[var(--accent)]">
            {pending && <div className="mb-2 max-w-[320px]"><AttachmentChip upload={pending} onRemove={() => setPending(null)} /></div>}
            <label htmlFor="planner-box" className="sr-only">Message {teacher.name}</label>
            <textarea
              id="planner-box"
              ref={textRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              placeholder={otherHint ? "Type your own answer…" : placeholder ?? (mode === "practice" ? "Tell me what to practise…" : "Tell me what you want to learn…")}
              className="block max-h-[200px] w-full resize-none bg-transparent px-1 text-[1rem] leading-[1.5] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
            />
            <div className="mt-1.5 flex items-center gap-1">
              {!hasPdf && <button type="button" onClick={() => pickFile("composer")} disabled={busy} aria-label="Attach a PDF, slides or photo" title="Attach a PDF, slides or photo" className="grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                <Paperclip size={18} aria-hidden="true" />
              </button>}
              <button type="button" onClick={() => setPhone("composer")} disabled={busy} aria-label="Use my phone to take photos" title="Use my phone (QR)" className="grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                <Smartphone size={18} aria-hidden="true" />
              </button>
              <VoicePromptButton baseText={draft} onTranscript={setDraft} title="Say it instead" className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]" />
              <span className="flex-1" />
              <button type="button" onClick={submit} disabled={!canSend} aria-label="Send" className="grid size-9 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] transition-opacity hover:bg-[var(--accent-hover)] disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
                <ArrowUp size={18} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Several at once only make sense for photos: they are checked together and become one document. */}
      <input ref={fileRef} type="file" accept={ACCEPT} multiple className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; onFile(list); }} />
      {review && <PhotoReview files={review.files} onDone={reviewDone} onCancel={reviewCancel} {...(prepare ? { prepare } : {})} />}
      {phone && <PhonePanel purpose={phonePurpose} onClose={() => setPhone(null)} onDocument={onPhoneDoc} />}
      <div aria-live="polite" aria-atomic="true" className="sr-only">{announce}</div>
      <style>{`@keyframes plannerIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
    </div>
  );
}

/**
 * The chat inside its own error boundary (QA 2026-11-30: one bad piece replaced the whole app with "This page couldn't
 * load"). A crash shows "Something went wrong" with Try again, which reopens the chat as it was last kept.
 */
export function ChatPlanner(props: ChatPlannerProps) {
  const last = useRef<SavedChat | undefined>(props.saved);
  // Try again reopens the chat from what was last kept (read in the tap, not while drawing).
  const [restart, setRestart] = useState<{ round: number; saved?: SavedChat }>({ round: 0 });
  const onSave = useCallback((chat: SavedChat) => {
    last.current = chat;
    props.onSave?.(chat);
  }, [props.onSave]); // eslint-disable-line react-hooks/exhaustive-deps -- only the page's own save callback
  return (
    <PlannerBoundary key={restart.round} onExit={props.onExit} onRetry={() => setRestart((r) => ({ round: r.round + 1, saved: last.current }))}>
      <ChatPlannerChat {...props} saved={restart.round ? restart.saved : props.saved} onSave={onSave} />
    </PlannerBoundary>
  );
}

class PlannerBoundary extends Component<{ children: ReactNode; onExit: () => void; onRetry: () => void }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[planner] the chat crashed:", error);
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--page)] px-6 text-center text-[var(--text)]">
        <p className="text-[1rem]">Something went wrong. Your answers are kept.</p>
        <div className="flex gap-2">
          <button type="button" onClick={this.props.onRetry} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.9rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"><RotateCcw size={14} aria-hidden="true" /> Try again</button>
          <button type="button" onClick={this.props.onExit} className="rounded-full border border-[var(--border-strong)] px-4 py-2 text-[0.9rem] hover:border-[var(--accent)]">Back</button>
        </div>
      </div>
    );
  }
}

/**
 * Dot beside Aria's words — on her latest message only (thinking while she waits), so one canvas runs, and she
 * moves down the chat as it grows. Beside the name on a phone, in the left column on wider screens.
 */
function AriaFace({ thinking, small = false }: { thinking: boolean; small?: boolean }) {
  return (
    <span className={`block shrink-0 ${small ? "size-8" : "-ml-2 -mt-2 size-12"}`} aria-hidden="true">
      <DotAvatar state={thinking ? "thinking" : "idle"} still className="h-full w-full" />
    </span>
  );
}
