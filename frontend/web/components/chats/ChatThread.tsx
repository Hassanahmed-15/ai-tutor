"use client";

/**
 * A SAVED CHAT, REOPENED (lib/chats, owner 2026-12-06): everything said for this lesson, in order (the planning
 * questions and answers, the lecture's start and end, the after-the-lecture chat), and then the chat carries on:
 * Aria knows the whole lecture (its digest, kept with the chat, or read from the lecture itself), answers anything
 * about it, plays it again or from where it stopped, or plans a new lesson. What is said now is saved to the same chat.
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Play, Square, CheckCircle2 } from "lucide-react";
import { WrapUpChat, type WrapUpSaved } from "@/components/wrapup/WrapUpChat";
import { fetchReplay, type ReplayPackage } from "@/components/lecture/LectureHistory";
import { afterItems, fetchChat, saveToChat } from "@/lib/chats/client";
import { stoppedAtOf, type ChatDoc, type ChatItem } from "@/lib/chats/types";
import { lectureParts, type WrapUpAction, type WrapUpOption, type WrapUpPart } from "@/lib/wrapup/wrapup";

export type ChatThreadProps = {
  chatId: string;
  onBack: () => void;
  /** Play the lecture (from a board), carrying on in this chat. */
  onPlay: (lecture: ReplayPackage, opts: { chatId: string; startIndex?: number }) => void;
  /** A new lesson in the planning chat. */
  onPlan: (text: string) => void;
  /** A practice sheet on this topic, when practice is on. */
  onPractice?: (topic: string) => void;
};

export function ChatThread({ chatId, onBack, onPlay, onPlan, onPractice }: ChatThreadProps) {
  const [chat, setChat] = useState<ChatDoc | null>(null);
  const [parts, setParts] = useState<WrapUpPart[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchChat(chatId)
      .then(async (doc) => {
        if (!live) return;
        setChat(doc);
        if (doc.parts?.length) setParts(doc.parts);
        else if (doc.lectureId) {
          // Saved before its end (or before digests were kept): the lecture itself says what it taught.
          const pkg = await fetchReplay(doc.lectureId).catch(() => null);
          if (live && pkg?.beats?.length) {
            const p = lectureParts(pkg.beats);
            setParts(p);
            saveToChat(chatId, { parts: p });
          }
        }
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : "That chat could not be loaded."));
    return () => { live = false; };
  }, [chatId]);

  const stoppedAt = useMemo(() => (chat ? stoppedAtOf(chat.items) : null), [chat]);
  const playable = Boolean(chat?.lectureId);

  async function play(startIndex?: number) {
    if (!chat?.lectureId) return;
    setOpening(startIndex ? `board ${startIndex + 1}` : "the start");
    try {
      const pkg = await fetchReplay(chat.lectureId);
      onPlay(pkg, { chatId, ...(startIndex ? { startIndex } : {}) });
    } catch (e) {
      setOpening(null);
      setError(e instanceof Error ? e.message : "That lecture could not be opened. It may still be being made.");
    }
  }

  if (error && !chat) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-4 bg-[var(--page)] px-6 text-center text-[var(--text)]">
        <p role="alert">{error}</p>
        <button type="button" onClick={onBack} className="rounded-full border border-[var(--border-strong)] px-4 py-2 text-[0.9rem] hover:border-[var(--accent)]">Back to chats</button>
      </div>
    );
  }
  if (!chat) {
    return <div className="grid h-[100dvh] place-items-center bg-[var(--page)] text-[var(--text-muted)]"><Loader2 className="animate-spin" aria-label="Loading the chat" /></div>;
  }

  const topic = chat.topic || chat.title;
  const options: WrapUpOption[] = [
    ...(playable && stoppedAt ? [{ label: `Carry on from board ${stoppedAt.part}`, value: `replay:${Math.max(0, stoppedAt.part - 1)}` }] : []),
    ...(playable ? [{ label: stoppedAt ? "Watch from the start" : "Watch the lecture again", value: "action:replay" }] : []),
    { label: "Ask a question about it", value: "another" },
    ...(onPractice ? [{ label: "Practice sheet", value: "action:practice" }] : []),
    { label: "Go deeper", value: "action:deeper" },
  ];
  const text = stoppedAt
    ? `Welcome back! You stopped at board ${stoppedAt.part} of ${stoppedAt.of} of ${topic}. Want to carry on, or ask me anything about it?`
    : chat.items.some((i) => i.kind === "lecture")
      ? `Welcome back! Ask me anything about ${topic}, or pick what you'd like to do.`
      : `Welcome back! Your lesson on ${topic} hasn't started yet. Ask me anything, or plan it again.`;

  const onAction = (a: WrapUpAction) => {
    if (a === "replay") void play();
    else if (a === "practice" && onPractice) onPractice(topic);
    else if (a === "deeper") onPlan(`Teach me ${topic} in depth`);
    else if (a === "home") onBack();
  };

  return (
    <WrapUpChat
      key={chat.id}
      title={chat.title}
      onBack={onBack}
      ctx={{ topic, parts, stoppedAt, can: { replay: playable, practice: Boolean(onPractice), deeper: true, home: true } }}
      opening={{ text, options }}
      before={<SavedHistory items={chat.items} opening={opening} onPlay={playable ? (i) => void play(i) : undefined} />}
      onAction={onAction}
      onReplayFrom={playable ? (i) => void play(i) : undefined}
      onLesson={(t) => onPlan(`${t} (I already had a lesson on ${topic}.)`)}
      // Her "welcome back" is saved only once the student answers it (opening a chat to look must not add to it).
      onSave={(kept: WrapUpSaved) => { if (kept.some((m) => m.role === "student")) saveToChat(chatId, { items: afterItems(kept) }); }}
    />
  );
}

/** What was said before, read-only: bubbles as in the chats, the lecture as cards. */
function SavedHistory({ items, opening, onPlay }: { items: ChatItem[]; opening: string | null; onPlay?: (startIndex?: number) => void }) {
  return (
    <div className="flex flex-col gap-6" data-chat-history="">
      {items.map((i) => {
        if (i.kind === "lecture") {
          const Icon = i.event === "started" ? Play : i.event === "stopped" ? Square : CheckCircle2;
          const label = i.event === "started" ? "Lecture started" : i.event === "stopped" ? `Lecture stopped at board ${i.part ?? "?"}${i.of ? ` of ${i.of}` : ""}` : "Lecture finished";
          return (
            <div key={i.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3" data-chat-lecture={i.event}>
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><Icon size={16} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.95rem] font-semibold text-[var(--text)]">{label}</span>
                <span className="block truncate text-[0.82rem] text-[var(--text-muted)]">{i.topic} · {when(i.at)}</span>
              </span>
              {onPlay && i.event === "started" && (
                <button type="button" onClick={() => onPlay()} disabled={Boolean(opening)} className="shrink-0 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.82rem] hover:border-[var(--accent)] disabled:opacity-50">
                  {opening ? "Opening…" : "Watch"}
                </button>
              )}
            </div>
          );
        }
        if (i.role === "student") {
          return (
            <div key={i.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--surface-2)] px-4 py-2.5 text-[1rem] leading-[1.55]">{i.text}</div>
            </div>
          );
        }
        return (
          <div key={i.id} className="flex items-start gap-3">
            <span className="hidden w-9 shrink-0 sm:block" />
            <div className="min-w-0 flex-1">
              <p className="mb-1 text-[0.78rem] font-semibold text-[var(--text-muted)]">{i.speaker ?? "Aria"}</p>
              <p className="whitespace-pre-wrap text-[1rem] leading-[1.65] text-[var(--text)]">{i.text}</p>
              {i.options && i.options.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Choices she offered">
                  {i.options.map((o, n) => <span key={n} className="rounded-full border border-[var(--border)] px-3 py-1 text-[0.82rem] text-[var(--text-muted)]">{o}</span>)}
                </div>
              )}
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-3 text-[0.75rem] text-[var(--text-faint)]" aria-hidden="true">
        <span className="h-px flex-1 bg-[var(--border)]" /> Today <span className="h-px flex-1 bg-[var(--border)]" />
      </div>
    </div>
  );
}

function when(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
