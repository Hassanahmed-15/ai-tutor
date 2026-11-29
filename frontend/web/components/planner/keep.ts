/**
 * THE PLANNING CHAT IS KEPT (QA 2026-11-29: Back from the outline or the practice sheet went home and the plan was
 * gone; a reload wiped the chat). One chat in sessionStorage — this tab only, gone when the tab closes — for 3 hours.
 * It is forgotten when the student leaves the chat with Back, starts a new one, or the lesson/test it planned starts.
 */
import type { SavedChat } from "./ChatPlanner";

const KEY = "aria.planner.chat";
const TTL_MS = 3 * 60 * 60_000;

export function keepChat(mode: "lesson" | "practice", chat: SavedChat): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ mode, chat, at: Date.now() }));
  } catch {
    /* storage full or blocked: the chat simply is not kept */
  }
}

export function keptChat(): { mode: "lesson" | "practice"; chat: SavedChat } | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { mode?: string; chat?: SavedChat; at?: number };
    if (!v.chat?.messages?.length || typeof v.at !== "number" || Date.now() - v.at > TTL_MS) return null;
    return { mode: v.mode === "practice" ? "practice" : "lesson", chat: v.chat };
  } catch {
    return null;
  }
}

export function clearKeptChat(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
