"use client";

/**
 * The saved chats as a list (lib/chats), shared by the home page's sidebar (ChatsSidebar) and the phone's drawer
 * (ChatsDrawer): grouped Today / Yesterday / Previous 7 days / Earlier, newest first; a tap opens, the bin deletes
 * after a second tap. `useChats` loads them, and again when the tab comes back into view.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { deleteChatById, fetchChats } from "@/lib/chats/client";
import { chatGroup, type ChatListItem } from "@/lib/chats/types";

export function useChats(enabled = true) {
  const [chats, setChats] = useState<ChatListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetchChats().then((c) => { setChats(c); setError(null); }).catch((e) => setError(e instanceof Error ? e.message : "Your chats could not be loaded."));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    load();
    const onShow = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [enabled, load]);
  const remove = useCallback(async (id: string) => {
    let before: ChatListItem[] | null = null;
    setChats((c) => { before = c; return c?.filter((x) => x.id !== id) ?? c; });
    try { await deleteChatById(id); } catch { setChats(before); setError("That chat could not be deleted."); }
  }, []);
  return { chats, error, remove, reload: load };
}

export function ChatList({ chats, error, onOpen, onRemove, activeId, emptyText }: {
  chats: ChatListItem[] | null;
  error: string | null;
  onOpen: (id: string) => void;
  onRemove: (id: string) => void;
  activeId?: string | null;
  emptyText?: string;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const groups = new Map<string, ChatListItem[]>();
  for (const c of chats ?? []) {
    const g = chatGroup(c.updatedAt);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  return (
    <div className="flex flex-col">
      {error && <p role="alert" className="px-3 py-2 text-[0.85rem] text-[var(--danger)]">{error}</p>}
      {!chats && !error && <div className="grid place-items-center py-8 text-[var(--text-muted)]"><Loader2 size={18} className="animate-spin" aria-label="Loading your chats" /></div>}
      {chats && !chats.length && (
        <p className="px-3 py-4 text-[0.85rem] leading-relaxed text-[var(--text-muted)]">{emptyText ?? "No chats yet. Every lesson you plan or take is kept here, with everything you and Aria said."}</p>
      )}
      {[...groups.entries()].map(([group, list]) => (
        <section key={group} className="mb-2">
          <h3 className="px-3 pb-1 pt-2 text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--text-faint)]">{group}</h3>
          <ul className="flex flex-col gap-0.5">
            {list.map((c) => {
              const active = c.id === activeId;
              const asking = confirming === c.id;
              return (
                <li key={c.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    aria-current={active ? "page" : undefined}
                    title={c.preview ? `${c.title}\n${c.preview}` : c.title}
                    className={`block w-full rounded-lg px-3 py-2 pr-9 text-left transition-colors ${active ? "bg-[var(--surface-2)]" : "hover:bg-[var(--surface-2)]"}`}
                    data-chat-row={c.id}
                  >
                    <span className="block truncate text-[0.88rem] text-[var(--text)]">{c.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { if (asking) { setConfirming(null); onRemove(c.id); } else setConfirming(c.id); }}
                    onBlur={() => setConfirming((x) => (x === c.id ? null : x))}
                    aria-label={asking ? `Really delete "${c.title}"?` : `Delete "${c.title}"`}
                    title={asking ? "Tap again to delete" : "Delete"}
                    className={`absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md transition-opacity ${asking ? "bg-[var(--danger)] text-white opacity-100" : "text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-70"}`}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
