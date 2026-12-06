"use client";

/**
 * AFTER THE LECTURE, A CHAT (owner, 2026-12-06): replaces the "Lecture complete — what would you like to do next?"
 * cards for the standard lecture. The planning chat's look (components/planner/ChatPlanner.tsx pieces): Aria asks
 * whether it all made sense; "yes" offers the old screen's choices as chips; "a part wasn't clear" lists the
 * lecture's parts and explains the one picked; "I want to learn more" takes their words. Anything typed goes to
 * POST /api/lesson-wrapup, which answers in the chat or says a new lesson (planned in the planning chat) or one of
 * the end screen's actions fits. The scripted steps are lib/wrapup/wrapup.ts; `turn` is injectable for the lab.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, Home, RotateCcw } from "lucide-react";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { AriaText, OptionsPiece, ThinkingDots } from "@/components/planner/pieces";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import { ensureSpendTag } from "@/lib/spendTag";
import { teacherOf } from "@/lib/teachers";
import { voiceChoice } from "@/lib/voiceChoice";
import type { PlannerUi } from "@/lib/planner/types";
import {
  CHECK_VALUES, actionOf, afterAnswerOptions, nextStepOptions, openingLine, partOf, partOptions, understoodOptions,
  type WrapUpAction, type WrapUpContext, type WrapUpOption, type WrapUpReply, type WrapUpTurnRequest,
} from "@/lib/wrapup/wrapup";

export type WrapUpTurnFn = (request: WrapUpTurnRequest, opts: { signal: AbortSignal }) => Promise<WrapUpReply>;

export const defaultWrapUpTurn: WrapUpTurnFn = async (request, { signal }) => {
  let tag: string | null = null;
  try { tag = ensureSpendTag(); } catch { /* untagged */ }
  const res = await fetch("/api/lesson-wrapup", {
    method: "POST",
    headers: { "content-type": "application/json", ...(tag ? { "x-aria-spend": tag } : {}) },
    body: JSON.stringify(request),
    signal,
  });
  const data = (await res.json().catch(() => null)) as (WrapUpReply & { error?: string }) | null;
  if (!res.ok || !data?.kind) throw new Error(data?.error || "I couldn't answer that just now. Please try again.");
  return data;
};

export type WrapUpChatProps = {
  ctx: WrapUpContext;
  /** One of the end screen's choices (practice sheet, go deeper, replay, mind map, summary, next lesson, home). */
  onAction: (action: WrapUpAction) => void;
  /** "Watch that part again": the same lecture from that board. */
  onReplayFrom?: (index: number) => void;
  /** A new lesson on what they asked: the planning chat opens with these words. */
  onLesson: (request: string) => void;
  /** The notes as a PDF, when the lecture has them. */
  notesPdf?: ReactNode;
  turn?: WrapUpTurnFn;
  /** The chat as it was (back from the practice sheet, a replay or a new lesson's Back): it carries on from there. */
  saved?: WrapUpSaved;
  onSave?: (kept: WrapUpSaved) => void;
  /** A saved chat reopened (components/chats/ChatThread.tsx): her first words and chips instead of "did it make sense?". */
  opening?: { text: string; options: WrapUpOption[] };
  /** The chat so far (planning, the lecture's cards), above what is said now. */
  before?: ReactNode;
  /** The header: its title, and a Back on the left (default: none). */
  title?: string;
  onBack?: () => void;
};

/** The chat as kept between visits. */
export type WrapUpSaved = Array<{ id: string; role: "student" | "aria"; text: string; ui?: Extract<PlannerUi, { kind: "options" }> }>;

type Msg = { id: string; role: "student" | "aria"; text: string; ui?: Extract<PlannerUi, { kind: "options" }>; animate?: boolean; revealed?: boolean };

let seq = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${++seq}`;
const options = (question: string, opts: WrapUpOption[], allowOther = false): Extract<PlannerUi, { kind: "options" }> => ({ kind: "options", question, options: opts, allowOther });

export function WrapUpChat({ ctx, onAction, onReplayFrom, onLesson, notesPdf, turn = defaultWrapUpTurn, saved, onSave, opening, before, title, onBack }: WrapUpChatProps) {
  // Shown only after a lecture or from the chats list (never in the first server render), so read at once.
  const [teacherName] = useState(() => (typeof window === "undefined" ? "Aria" : teacherOf(voiceChoice()).name));
  const [messages, setMessages] = useState<Msg[]>(() => saved?.length
    ? saved.map((m) => ({ ...m, animate: false, revealed: true }))
    : opening
      ? [{ id: nid("a"), role: "aria", text: opening.text, ui: opening.options.length ? options("What next?", opening.options, true) : undefined, animate: true }]
      : [{ id: nid("a"), role: "aria", text: openingLine(ctx), ui: options("Did everything make sense?", understoodOptions()), animate: true }]);
  useEffect(() => {
    onSave?.(messages.map(({ id, role, text, ui }) => ({ id, role, text, ...(ui ? { ui } : {}) })));
  }, [messages, onSave]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ error: string; message: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [announce, setAnnounce] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const live = useRef(messages);
  useEffect(() => { live.current = messages; }, [messages]);
  const inflight = useRef<AbortController | null>(null);
  useEffect(() => () => inflight.current?.abort(), []);

  const latestAria = useMemo(() => [...messages].reverse().find((m) => m.role === "aria"), [messages]);
  const lastIsAria = messages[messages.length - 1]?.role === "aria";
  const activeUi = lastIsAria && latestAria?.revealed && !busy ? latestAria.ui : undefined;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [messages.length, busy, activeUi]);

  const say = useCallback((text: string, ui?: Msg["ui"]) => {
    setMessages((m) => [...m, { id: nid("a"), role: "aria", text, ui, animate: true, revealed: !text }]);
    setAnnounce(`${teacherName}: ${text}`);
  }, [teacherName]);
  const heard = (text: string) => setMessages((m) => [...m, { id: nid("s"), role: "student", text }]);
  const nextSteps = (question = "What would you like to do next?") => options(question, nextStepOptions(ctx));
  const focusBox = () => requestAnimationFrame(() => textRef.current?.focus());

  /** The student's words to the model; `shown` is their bubble (a chip's label), `message` what the model reads. */
  const ask = useCallback(async (message: string, shown?: string, lessonTopic?: string) => {
    if (shown !== undefined) heard(shown);
    inflight.current?.abort();
    const ctl = new AbortController();
    inflight.current = ctl;
    setBusy(true);
    setFailed(null);
    // The history the model reads: the visible chat (before this message), words only.
    const history = live.current.map((m) => ({ role: m.role, text: m.text })).filter((m) => m.text.trim()).slice(-16);
    try {
      const reply = await turn({ topic: ctx.topic, parts: ctx.parts, history, message, teacher: teacherName }, { signal: ctl.signal });
      if (inflight.current !== ctl) return;
      if (reply.kind === "lesson") {
        say(reply.reply, options("Plan a lesson?", [
          { label: `Plan a lesson on ${reply.lessonTopic}`, value: `lesson:${reply.lessonTopic}` },
          { label: "Just explain it here", value: `here:${message}` },
        ]));
      } else if (reply.kind === "action" && ctx.can[reply.action]) {
        say(reply.reply);
        window.setTimeout(() => onAction(reply.action), 900);
      } else {
        const part = reply.kind === "answer" && reply.part ? ctx.parts[reply.part - 1] : null;
        say(reply.reply, options("Does that help?", afterAnswerOptions(onReplayFrom ? part : null, lessonTopic ?? message)));
      }
    } catch (e) {
      if (inflight.current !== ctl || ctl.signal.aborted) return;
      setFailed({ error: e instanceof Error ? e.message : "Something went wrong. Please try again.", message });
    } finally {
      if (inflight.current === ctl) {
        inflight.current = null;
        setBusy(false);
      }
    }
  }, [turn, ctx, teacherName, say, onAction, onReplayFrom]);

  const choose = (value: string, label: string) => {
    const action = actionOf(value);
    if (action) { heard(label); onAction(action); return; }
    if (value === CHECK_VALUES.clear) {
      heard(label);
      say("Great work! What would you like to do next?", nextSteps("What next?"));
      return;
    }
    if (value === CHECK_VALUES.unclear) {
      heard(label);
      if (ctx.parts.length) say("No problem, let's fix that. Which part wasn't clear?", options("Which part?", partOptions(ctx.parts), true));
      else { say("No problem. Tell me what wasn't clear, and I'll explain it another way."); focusBox(); }
      return;
    }
    if (value === CHECK_VALUES.more) {
      heard(label);
      say("Sure! What would you like to learn more about? Ask me anything, or name a topic.",
        ctx.parts.length ? options("More on…", ctx.parts.slice(0, 6).map((p) => ({ label: `More on ${p.title}`, value: `more:${p.index}` })), true) : undefined);
      focusBox();
      return;
    }
    const part = partOf(value, ctx.parts);
    if (part) { void ask(`I didn't fully understand the part "${part.title}". Can you explain it again more simply?`, label, part.title); return; }
    const more = /^more:(\d+)$/.exec(value);
    if (more) {
      const p = ctx.parts.find((x) => x.index === Number(more[1]));
      if (p) { void ask(`Tell me more about "${p.title}", beyond what the lecture said.`, label, p.title); return; }
    }
    if (value === "got-it") {
      heard(label);
      say("Glad that helped! Anything else, or what would you like to do next?", nextSteps("What next?"));
      return;
    }
    if (value === "another") { heard(label); say("Go ahead, what's your question?"); focusBox(); return; }
    const replay = /^replay:(\d+)$/.exec(value);
    if (replay && onReplayFrom) { heard(label); onReplayFrom(Number(replay[1])); return; }
    if (value.startsWith("lesson:")) { heard(label); onLesson(value.slice("lesson:".length)); return; }
    if (value.startsWith("here:")) { void ask(`${value.slice("here:".length)}\n\n(Please just explain it briefly here in the chat; no new lesson.)`, label); return; }
    // Their own words from "Other…".
    void ask(label, label);
  };

  const canSend = !busy && Boolean(draft.trim());
  const submit = () => {
    if (!canSend) return;
    const text = draft.trim();
    setDraft("");
    void ask(text, text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  return (
    <div className="flex h-[100dvh] min-h-0 w-full flex-col bg-[var(--page)] text-[var(--text)]" data-wrapup-chat="">
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2.5 sm:px-5">
        {onBack ? (
          <button type="button" onClick={onBack} className="inline-flex w-[84px] items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            <ArrowLeft size={16} aria-hidden="true" /> Chats
          </button>
        ) : <span className="w-[84px]" aria-hidden="true" />}
        <h1 className="flex-1 truncate text-center text-[0.95rem] font-semibold">{title ?? (ctx.stoppedAt ? "Lecture stopped" : "Lecture complete")}</h1>
        <button type="button" onClick={() => onAction("home")} className="inline-flex w-[84px] items-center justify-end gap-1.5 rounded-full px-2.5 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]" data-end-home="">
          <Home size={15} aria-hidden="true" /> Home
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pb-6 pt-6 sm:px-6" role="region" aria-label="After the lecture">
          {before}
          {messages.map((m) => {
            if (m.role === "student") {
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--surface-2)] px-4 py-2.5 text-[1rem] leading-[1.55]">{m.text}</div>
                </div>
              );
            }
            const latest = m.id === latestAria?.id;
            const face = latest && !busy;
            return (
              <div key={m.id} className="flex items-start gap-3">
                <span className="hidden w-9 shrink-0 sm:block">{face && <Face thinking={false} />}</span>
                <div className="min-w-0 flex-1">
                  <p className="mb-1 flex items-center gap-2 text-[0.78rem] font-semibold text-[var(--text-muted)]">
                    {face && <span className="-my-1 sm:hidden"><Face thinking={false} small /></span>}
                    {teacherName}
                  </p>
                  {m.text && (
                    <AriaText
                      text={m.text}
                      animate={Boolean(m.animate)}
                      onDone={() => setMessages((all) => all.map((x) => (x.id === m.id && !x.revealed ? { ...x, revealed: true, animate: false } : x)))}
                    />
                  )}
                  {latest && activeUi && (
                    <div className="motion-safe:animate-[wrapIn_240ms_ease-out]">
                      <OptionsPiece key={m.id} ui={activeUi} disabled={busy} onChoose={(v, l) => choose(v[0] ?? "", l[0] ?? "")} onOtherText={(t) => void ask(t, t)} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {busy && (
            <div className="flex items-start gap-3">
              <span className="hidden w-9 shrink-0 sm:block"><Face thinking /></span>
              <div>
                <p className="mb-1 text-[0.78rem] font-semibold text-[var(--text-muted)]">{teacherName}</p>
                <ThinkingDots name={teacherName} />
              </div>
            </div>
          )}
          {failed && !busy && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--danger)] px-4 py-3 text-[0.9rem]">
              <span className="min-w-0 flex-1">{failed.error}</span>
              <button type="button" onClick={() => void ask(failed.message)} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.85rem] hover:border-[var(--accent)]">
                <RotateCcw size={14} aria-hidden="true" /> Try again
              </button>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--page)] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 sm:px-5">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2">
          {notesPdf && <div className="flex justify-center">{notesPdf}</div>}
          <div className="rounded-[22px] border border-[var(--input-border,var(--border-strong))] bg-[var(--surface)] px-3 pb-2 pt-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.06)] focus-within:border-[var(--accent)]">
            <label htmlFor="wrapup-box" className="sr-only">Message {teacherName}</label>
            <textarea
              id="wrapup-box"
              ref={textRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              placeholder="Ask anything about the lecture, or what to learn next…"
              className="block max-h-[160px] w-full resize-none bg-transparent px-1 text-[1rem] leading-[1.5] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
            />
            <div className="mt-1.5 flex items-center gap-1">
              <VoicePromptButton baseText={draft} onTranscript={setDraft} title="Say it instead" className="grid size-9 place-items-center rounded-full hover:bg-[var(--surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]" />
              <span className="flex-1" />
              <button type="button" onClick={submit} disabled={!canSend} aria-label="Send" className="grid size-9 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-on)] transition-opacity hover:bg-[var(--accent-hover)] disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
                <ArrowUp size={18} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true" className="sr-only">{announce}</div>
      <style>{`@keyframes wrapIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
    </div>
  );
}

function Face({ thinking, small = false }: { thinking: boolean; small?: boolean }) {
  return (
    <span className={`block shrink-0 ${small ? "size-8" : "-ml-2 -mt-2 size-12"}`} aria-hidden="true">
      <DotAvatar state={thinking ? "thinking" : "idle"} still className="h-full w-full" />
    </span>
  );
}
