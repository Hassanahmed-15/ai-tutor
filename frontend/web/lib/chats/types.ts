/**
 * SAVED CHATS (owner, 2026-12-06: "the chat should be saved, the way ChatGPT and Claude save it"). One chat per
 * lesson: the planning chat's questions and answers, a card where the lecture started (and where it ended or
 * stopped), and the after-the-lecture chat (components/wrapup/WrapUpChat.tsx). Kept in Cosmos (lib/chats/store.ts),
 * listed under "Chats" on the home page, reopened days later with the lecture's digest, so the student can ask
 * about it, watch it again, or carry on where they stopped.
 *
 * Pure: the shapes, and the checks every write goes through. Tested in lib/anim/chats.test.ts.
 */
import type { WrapUpPart } from "../wrapup/wrapup";

export type ChatStage = "planning" | "after";

export type ChatMessageItem = {
  id: string;
  kind: "message";
  role: "student" | "aria";
  text: string;
  stage: ChatStage;
  at: string;
  /** Aria: the chips she offered, shown (not tappable) when the chat is read back. */
  options?: string[];
  speaker?: string;
};

export type ChatLectureItem = {
  id: string;
  kind: "lecture";
  event: "started" | "finished" | "stopped";
  at: string;
  topic: string;
  lectureId?: string;
  /** Stopped: at which board (1-based) of how many. */
  part?: number;
  of?: number;
};

export type ChatItem = ChatMessageItem | ChatLectureItem;

export type ChatDoc = {
  id: string;
  userId: string;
  title: string;
  topic: string;
  /** The lecture this chat belongs to (its progressive session id = its Library id). */
  lectureId?: string;
  /** The lecture as the after-chat's model reads it (lib/wrapup/wrapup.ts lectureParts), kept for later visits. */
  parts?: WrapUpPart[];
  items: ChatItem[];
  createdAt: string;
  updatedAt: string;
};

export type ChatListItem = Pick<ChatDoc, "id" | "title" | "topic" | "lectureId" | "createdAt" | "updatedAt"> & { preview: string; count: number };

/** A write: new items (appended once each, by id), and fields to set. */
export type ChatPatch = { items?: ChatItem[]; lectureId?: string; parts?: WrapUpPart[]; title?: string; topic?: string };

export const MAX_ITEMS = 400;
const TEXT_MAX = 4000;
const ID = /^[A-Za-z0-9_-]{6,80}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{3,80}$/;

export const isChatId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

export function newChatId(): string {
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `chat-${rnd}`;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const iso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : new Date().toISOString());

/** One item as the server keeps it, or null. */
export function cleanItem(raw: unknown): ChatItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !ITEM_ID.test(r.id)) return null;
  if (r.kind === "lecture") {
    if (r.event !== "started" && r.event !== "finished" && r.event !== "stopped") return null;
    const part = typeof r.part === "number" && Number.isInteger(r.part) && r.part > 0 ? r.part : undefined;
    const of = typeof r.of === "number" && Number.isInteger(r.of) && r.of > 0 ? r.of : undefined;
    return {
      id: r.id, kind: "lecture", event: r.event, at: iso(r.at), topic: str(r.topic, 200),
      ...(isChatId(r.lectureId) ? { lectureId: r.lectureId } : {}),
      ...(part ? { part } : {}), ...(of ? { of } : {}),
    };
  }
  const text = str(r.text, TEXT_MAX);
  if ((r.role !== "student" && r.role !== "aria") || !text) return null;
  const options = (Array.isArray(r.options) ? r.options : []).map((o) => str(o, 160)).filter(Boolean).slice(0, 10);
  return {
    id: r.id, kind: "message", role: r.role, text, stage: r.stage === "planning" ? "planning" : "after", at: iso(r.at),
    ...(options.length ? { options } : {}),
    ...(str(r.speaker, 20) ? { speaker: str(r.speaker, 20) } : {}),
  };
}

export function cleanParts(raw: unknown): WrapUpPart[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parts = raw.slice(0, 40).flatMap((p): WrapUpPart[] => {
    if (!p || typeof p !== "object") return [];
    const x = p as Record<string, unknown>;
    const title = str(x.title, 80);
    if (!title) return [];
    return [{
      title,
      index: typeof x.index === "number" && Number.isFinite(x.index) ? Math.max(0, Math.floor(x.index)) : 0,
      claims: (Array.isArray(x.claims) ? x.claims : []).map((c) => str(c, 240)).filter(Boolean).slice(0, 8),
      said: str(x.said, 420),
    }];
  });
  return parts.length ? parts : undefined;
}

export function cleanPatch(raw: unknown): ChatPatch {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, MAX_ITEMS).map(cleanItem).filter((x): x is ChatItem => Boolean(x));
  const parts = cleanParts(r.parts);
  return {
    ...(items.length ? { items } : {}),
    ...(isChatId(r.lectureId) ? { lectureId: r.lectureId } : {}),
    ...(parts ? { parts } : {}),
    ...(str(r.title, 160) ? { title: str(r.title, 160) } : {}),
    ...(str(r.topic, 200) ? { topic: str(r.topic, 200) } : {}),
  };
}

/** A patch applied: new items appended in order, each id once; the newest MAX_ITEMS kept. */
export function applyPatch(doc: ChatDoc, patch: ChatPatch, now = new Date().toISOString()): ChatDoc {
  const seen = new Set(doc.items.map((i) => i.id));
  const added = (patch.items ?? []).filter((i) => !seen.has(i.id) && (seen.add(i.id), true));
  const items = [...doc.items, ...added].slice(-MAX_ITEMS);
  return {
    ...doc,
    items,
    ...(patch.lectureId ? { lectureId: patch.lectureId } : {}),
    ...(patch.parts ? { parts: patch.parts } : {}),
    ...(patch.title ? { title: patch.title } : {}),
    ...(patch.topic ? { topic: patch.topic } : {}),
    updatedAt: added.length || patch.parts || patch.lectureId || patch.title ? now : doc.updatedAt,
  };
}

/** The list row: the last thing said, short. */
export function listItemOf(doc: ChatDoc): ChatListItem {
  const last = [...doc.items].reverse().find((i): i is ChatMessageItem => i.kind === "message");
  return {
    id: doc.id, title: doc.title, topic: doc.topic, lectureId: doc.lectureId, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
    preview: last ? last.text.replace(/\s+/g, " ").slice(0, 120) : "",
    count: doc.items.length,
  };
}

/** Where a stopped lecture stopped (the last lecture card says), for "carry on from board N". */
export function stoppedAtOf(items: ChatItem[]): { part: number; of: number } | null {
  const last = [...items].reverse().find((i): i is ChatLectureItem => i.kind === "lecture");
  return last?.event === "stopped" && last.part && last.of ? { part: last.part, of: last.of } : null;
}

/** "Today", "Yesterday", "Previous 7 days", "Earlier": the list's groups, newest first. */
export function chatGroup(updatedAt: string, now = new Date()): "Today" | "Yesterday" | "Previous 7 days" | "Earlier" {
  const d = new Date(updatedAt);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Previous 7 days";
  return "Earlier";
}
