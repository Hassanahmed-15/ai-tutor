"use client";

import { useEffect, useState } from "react";
import { AlertCircle, FileText, Layers, MessageSquare, Presentation as PresentationIcon, Loader2, Search, Video } from "lucide-react";
import type { Beat } from "@/lib/lessonContent";
import type { LectureMode } from "@/lib/db/cosmos";

export type HistoryItem = {
  id: string;
  topic: string;
  sourceType: "prompt" | "pdf" | "pptx" | "suprnotes" | "task-folder" | "youtube";
  mode?: LectureMode;
  status: "processing-videos" | "ready" | "ready-with-errors" | "failed";
  beatCount: number;
  manimVideoCount: number;
  createdAt: string;
  error: string | null;
};

export type ReplayPackage = {
  lectureId: string;
  topic: string;
  sourceType: HistoryItem["sourceType"];
  mode?: LectureMode;
  beats: Beat[];
  /** A video lecture's source: its key points and transcript, for the chat (lib/lectureArchive.ts). */
  sourceDocument?: unknown;
};

const SOURCE_LABELS: Record<HistoryItem["sourceType"], string> = {
  prompt: "Lesson",
  pdf: "PDF",
  pptx: "Slides",
  suprnotes: "Notes",
  "task-folder": "Folder",
  youtube: "Video",
};

/** The kind of lecture at a glance, before a word is read. */
export const SOURCE_ICONS: Record<HistoryItem["sourceType"], typeof FileText> = {
  prompt: MessageSquare,
  pdf: FileText,
  pptx: PresentationIcon,
  suprnotes: Layers,
  "task-folder": Layers,
  youtube: Video,
};

/** What each row icon means, said on hover (display only). */
const SOURCE_HINTS: Record<HistoryItem["sourceType"], string> = {
  prompt: "Lesson from a typed topic",
  pdf: "Lecture from a PDF",
  pptx: "Lecture from slides",
  suprnotes: "Lecture from notes",
  "task-folder": "Lecture from a folder",
  youtube: "Lecture from a video",
};

/** A title written entirely in capitals ("SPREAD OF ISLAM") shown in title case; others untouched. Display only. */
export function displayTitle(title: string): string {
  if (!/[A-Z]/.test(title) || title !== title.toUpperCase()) return title;
  const small = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs"]);
  // Acronyms stay as they are ("DNA", "IGCSE"), and so do words with no vowel ("HCF", "LCM").
  const acronyms = new Set(["DNA", "RNA", "ATP", "ADP", "AI", "UK", "USA", "UN", "EU", "GDP", "CPU", "GPU", "RAM", "OS", "SQL", "HTML", "CSS", "API", "IGCSE", "GCSE", "AQA", "ALU", "TCP", "IP", "HTTP", "UAE", "NATO", "WWI", "WWII", "BCE", "CE", "AD", "BC", "PH"]);
  return title
    .split(/(\s+)/)
    .map((raw, i) => {
      const core = raw.replace(/[^A-Za-z]/g, "");
      if (/^\d+(ST|ND|RD|TH)\W*$/.test(raw)) return raw.toLowerCase();
      if (core &&(acronyms.has(core) || !/[AEIOUY]/.test(core))) return raw;
      const word = raw.toLowerCase();
      return i > 0 && small.has(word) ? word : word.replace(/^(\W*)(\w)/, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
    })
    .join("");
}

/** "Today", "Yesterday", "This week", else the month — the shelves of the library. */
export function shelfFor(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = 24 * 60 * 60 * 1000;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return "Today";
  if (d.getTime() >= start - day) return "Yesterday";
  if (d.getTime() >= start - 6 * day) return "This week";
  return d.toLocaleDateString(undefined, { month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

/** Opens one saved lecture as a replay package; throws with a message the student can read. */
export async function fetchReplay(id: string): Promise<ReplayPackage> {
  const response = await fetch(`/api/lectures/${encodeURIComponent(id)}`, { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.beats)) throw new Error(data.error || "That lecture could not be loaded.");
  return data as ReplayPackage;
}

/** The student's lectures, newest first, and how many there are in all. */
export function useLectureHistory(refreshKey = 0) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch("/api/lectures", { cache: "no-store", signal: controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Could not load your lectures.");
        if (controller.signal.aborted) return;
        const lectures: HistoryItem[] = Array.isArray(data.lectures) ? data.lectures : [];
        setItems(lectures);
        setTotal(typeof data.total === "number" ? data.total : lectures.length);
      } catch (requestError) {
        if (controller.signal.aborted) return;
        setError(requestError instanceof Error ? requestError.message : "Could not load your lectures.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [refreshKey]);
  return { items, total, loading, error };
}

/**
 * THE LIBRARY: every saved lecture on shelves by day, one quiet row each — the kind as a small
 * icon, the title, and nothing else to read. Opened from the front page; the page itself shows only
 * the last lecture.
 */
export function LectureHistory({
  onReplay,
  refreshKey = 0,
}: {
  onReplay: (lecture: ReplayPackage) => void;
  /** Increment after a lecture is saved so an already-mounted history does not stay stale. */
  refreshKey?: number;
}) {
  const { items, total, loading, error: loadError } = useLectureHistory(refreshKey);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  async function openLecture(item: HistoryItem) {
    setOpeningId(item.id);
    setError(null);
    try {
      onReplay(await fetchReplay(item.id));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "That lecture could not be loaded.");
    } finally {
      setOpeningId(null);
    }
  }

  if (loading) {
    return (
      <ul className="flex flex-col gap-2 px-3 py-2" aria-label="Loading your lectures">
        {[0, 1, 2, 3].map((i) => <li key={i} className="h-9 animate-pulse rounded-[var(--radius)] bg-[var(--sidebar-hover)]" />)}
      </ul>
    );
  }
  const shown = error ?? loadError;
  // The search box only narrows the list already loaded, by title.
  const needle = query.trim().toLowerCase();
  const visible = needle ? items.filter((item) => item.topic.toLowerCase().includes(needle)) : items;
  const shelves: Array<{ name: string; items: HistoryItem[] }> = [];
  for (const item of visible) {
    const name = shelfFor(item.createdAt);
    const shelf = shelves[shelves.length - 1];
    if (shelf && shelf.name === name) shelf.items.push(item);
    else shelves.push({ name, items: [item] });
  }
  return (
    <section className="flex min-h-0 flex-col" aria-label="Your lectures">
      {shown && (
        <p role="alert" className="mx-2 flex items-start gap-2 rounded-[var(--radius)] bg-[var(--danger-dim)] px-3 py-2 text-[0.8125rem] text-[var(--hud-danger)]">
          <AlertCircle aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
          {shown}
        </p>
      )}
      {!shown && items.length === 0 && (
        <p className="px-3 py-2 text-[0.8125rem] text-[var(--hud-text-dim)]">Your lectures will appear here.</p>
      )}
      {items.length > 5 && (
        <label className="mx-2 mb-1 flex items-center gap-2 rounded-[var(--radius)] border border-[var(--hud-line)] px-2.5 py-1.5 text-[var(--hud-text-faint)] focus-within:border-[var(--hud-text-dim)]">
          <Search aria-hidden="true" size={14} className="shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your lectures"
            aria-label="Search your lectures by title"
            className="min-w-0 flex-1 bg-transparent text-[0.8125rem] text-[var(--hud-text)] outline-none placeholder:text-[var(--hud-text-faint)]"
          />
        </label>
      )}
      {needle && visible.length === 0 && (
        <p className="px-3 py-2 text-[0.8125rem] text-[var(--hud-text-dim)]">No lecture titles match &ldquo;{query.trim()}&rdquo;.</p>
      )}
      {shelves.map((shelf) => (
        <div key={shelf.name} className="pb-2">
          <p className="hud-label px-3 pb-1 pt-2 text-[0.6875rem] text-[var(--hud-text-faint)]">{shelf.name}</p>
          <ul className="flex flex-col gap-0.5 px-2">
            {shelf.items.map((item) => {
              const failed = item.status === "failed";
              const opening = openingId === item.id;
              const Icon = SOURCE_ICONS[item.sourceType];
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => void openLecture(item)}
                    disabled={failed || openingId !== null}
                    title={`${item.topic}\n${SOURCE_LABELS[item.sourceType]} · ${item.beatCount} board${item.beatCount === 1 ? "" : "s"}${failed ? " · could not be made" : ""}`}
                    className="group flex w-full items-start gap-2.5 rounded-[var(--radius)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--sidebar-hover)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
                  >
                    <span
                      title={opening ? "Opening…" : failed ? "This lecture could not be made" : SOURCE_HINTS[item.sourceType]}
                      className="mt-0.5 shrink-0 text-[var(--hud-text-faint)] group-hover:text-[var(--hud-text-dim)]"
                    >
                      {opening ? <Loader2 aria-hidden="true" size={15} className="animate-spin" /> : failed ? <AlertCircle aria-hidden="true" size={15} className="text-[var(--hud-danger)]" /> : <Icon aria-hidden="true" size={15} strokeWidth={1.8} />}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 break-words text-[0.875rem] leading-snug text-[var(--hud-text)]">{displayTitle(item.topic)}</span>
                    <span className="mt-0.5 shrink-0 whitespace-nowrap text-[0.6875rem] tabular-nums text-[var(--hud-text-faint)]">
                      {item.beatCount} board{item.beatCount === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {total > items.length && (
        <p className="px-3 pb-3 pt-1 text-[0.6875rem] text-[var(--hud-text-faint)]">{items.length} of {total}</p>
      )}
    </section>
  );
}
