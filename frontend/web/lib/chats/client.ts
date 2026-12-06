/**
 * The page's side of saved chats (lib/chats/types.ts): one write at a time per chat, items sent once each (the
 * server keeps each id once anyway), a failed write retried with the next one. Fire and forget: a lesson never
 * waits on its chat being saved.
 */
import type { WrapUpPart } from "../wrapup/wrapup";
import type { ChatDoc, ChatItem, ChatListItem, ChatPatch } from "./types";

type Pending = { patch: ChatPatch; create?: { title: string; topic: string } };

type Queue = { sending: boolean; pending: Pending | null; sent: Set<string>; retries?: number };
const queues = new Map<string, Queue>();

function merge(a: Pending | null, b: Pending): Pending {
  if (!a) return b;
  const items = [...(a.patch.items ?? []), ...(b.patch.items ?? []).filter((i) => !(a.patch.items ?? []).some((x) => x.id === i.id))];
  return { patch: { ...a.patch, ...b.patch, ...(items.length ? { items } : {}) }, create: a.create ?? b.create };
}

/** Saves to the chat: new items (each once) and fields; `create` makes the chat on its first write. */
export function saveToChat(id: string, patch: ChatPatch, create?: { title: string; topic: string }): void {
  if (typeof window === "undefined") return;
  const q: Queue = queues.get(id) ?? { sending: false, pending: null, sent: new Set<string>() };
  queues.set(id, q);
  const items = (patch.items ?? []).filter((i) => !q.sent.has(i.id));
  if (!items.length && !patch.parts && !patch.lectureId && !patch.title && !patch.topic && !create) return;
  const { items: _all, ...fields } = patch;
  void _all;
  q.pending = merge(q.pending, { patch: { ...fields, ...(items.length ? { items } : {}) }, create });
  void flush(id);
}

async function flush(id: string): Promise<void> {
  const q = queues.get(id);
  if (!q || q.sending || !q.pending) return;
  const job = q.pending;
  q.pending = null;
  q.sending = true;
  let ok = false;
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...job.patch, ...(job.create ? { create: job.create } : {}) }),
      keepalive: true,
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  q.sending = false;
  if (!ok) {
    // Kept, and tried again a little later (5 tries, then with the next thing said).
    q.pending = merge(job, q.pending ?? { patch: {} });
    q.retries = (q.retries ?? 0) + 1;
    if (q.retries <= 5) window.setTimeout(() => void flush(id), 1500 * q.retries);
    return;
  }
  q.retries = 0;
  for (const i of job.patch.items ?? []) q.sent.add(i.id);
  if (q.pending) void flush(id);
}

export async function fetchChats(): Promise<ChatListItem[]> {
  const res = await fetch("/api/chats", { cache: "no-store" });
  const data = (await res.json().catch(() => null)) as { chats?: ChatListItem[]; error?: string } | null;
  if (!res.ok) throw new Error(data?.error || "Your chats could not be loaded.");
  return data?.chats ?? [];
}

export async function fetchChat(id: string): Promise<ChatDoc> {
  const res = await fetch(`/api/chats/${encodeURIComponent(id)}`, { cache: "no-store" });
  const data = (await res.json().catch(() => null)) as { chat?: ChatDoc; error?: string } | null;
  if (!res.ok || !data?.chat) throw new Error(data?.error || "That chat could not be loaded.");
  for (const i of data.chat.items) sentSet(id).add(i.id);
  return data.chat;
}

export async function chatOfLecture(lectureId: string): Promise<ChatDoc | null> {
  try {
    const res = await fetch(`/api/chats?lectureId=${encodeURIComponent(lectureId)}`, { cache: "no-store" });
    const data = (await res.json().catch(() => null)) as { chat?: ChatDoc | null } | null;
    if (data?.chat) for (const i of data.chat.items) sentSet(data.chat.id).add(i.id);
    return res.ok ? data?.chat ?? null : null;
  } catch {
    return null;
  }
}

export async function deleteChatById(id: string): Promise<void> {
  const res = await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw new Error("That chat could not be deleted.");
  queues.delete(id);
}

function sentSet(id: string): Set<string> {
  const q: Queue = queues.get(id) ?? { sending: false, pending: null, sent: new Set<string>() };
  queues.set(id, q);
  return q.sent;
}

/* ── items from the chats the page already has ─────────────────────────────────────────────────────────── */

let seq = 0;
export const itemId = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The planning chat's messages (components/planner/ChatPlanner.tsx SavedChat) as saved items. */
export function planningItems(messages: Array<{ id: string; role: "student" | "aria"; text: string; ui?: unknown; speaker?: string }>): ChatItem[] {
  const now = new Date().toISOString();
  return messages.flatMap((m): ChatItem[] => {
    const ui = m.ui as { kind?: string; question?: string; options?: Array<{ label?: string }>; summary?: string } | undefined;
    const text = m.text?.trim() || (ui?.kind === "ready" ? ui.summary ?? "" : ui?.question ?? "");
    if (!text) return [];
    const options = ui?.kind === "options" ? (ui.options ?? []).map((o) => o.label ?? "").filter(Boolean) : [];
    return [{ id: safeId(`p-${m.id}`), kind: "message", role: m.role, text, stage: "planning", at: now, ...(options.length ? { options } : {}), ...(m.speaker ? { speaker: m.speaker } : {}) }];
  });
}

/** The after-the-lecture chat's messages as saved items. */
export function afterItems(messages: Array<{ id: string; role: "student" | "aria"; text: string; ui?: { options?: Array<{ label: string }> } }>): ChatItem[] {
  const now = new Date().toISOString();
  return messages.filter((m) => m.text.trim()).map((m) => ({
    id: safeId(`w-${m.id}`), kind: "message" as const, role: m.role, text: m.text, stage: "after" as const, at: now,
    ...(m.ui?.options?.length ? { options: m.ui.options.map((o) => o.label) } : {}),
  }));
}

export function lectureItem(event: "started" | "finished" | "stopped", topic: string, lectureId?: string | null, at?: { part: number; of: number } | null): ChatItem {
  return { id: itemId("lec"), kind: "lecture", event, at: new Date().toISOString(), topic, ...(lectureId ? { lectureId } : {}), ...(at ? { part: at.part, of: at.of } : {}) };
}

export type { WrapUpPart };

function safeId(s: string): string {
  return s.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80);
}
