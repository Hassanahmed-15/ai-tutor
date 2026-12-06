"use client";

/**
 * "CHATS" ON THE HOME PAGE (owner, 2026-12-06: "an option where they can see all their chats, like Claude"): every
 * saved lesson chat (lib/chats), newest first, grouped Today / Yesterday / Previous 7 days / Earlier. A tap reopens it
 * (components/chats/ChatThread.tsx); the bin deletes it after a second tap.
 */
import { useEffect, useState } from "react";
import { Loader2, MessageSquare, Plus, Trash2, X } from "lucide-react";
import { deleteChatById, fetchChats } from "@/lib/chats/client";
import { chatGroup, type ChatListItem } from "@/lib/chats/types";

export function ChatsDrawer({ onClose, onOpen, onNew }: { onClose: () => void; onOpen: (id: string) => void; onNew: () => void }) {
  const [chats, setChats] = useState<ChatListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchChats().then((c) => live && setChats(c)).catch((e) => live && setError(e instanceof Error ? e.message : "Your chats could not be loaded."));
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function remove(id: string) {
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    const before = chats;
    setChats((c) => c?.filter((x) => x.id !== id) ?? c);
    try { await deleteChatById(id); } catch { setChats(before); setError("That chat could not be deleted."); }
  }

  const groups = new Map<string, ChatListItem[]>();
  for (const c of chats ?? []) {
    const g = chatGroup(c.updatedAt);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }

  return (
    <>
      <button type="button" aria-label="Close your chats" onClick={onClose} className="fixed inset-0 z-40 bg-[var(--scrim)]" />
      <aside role="dialog" aria-label="Your chats" className="fixed inset-y-0 left-0 z-50 flex w-[min(360px,92vw)] flex-col border-r border-[var(--border)] bg-[var(--page)] text-[var(--text)] shadow-2xl" data-chats-drawer="">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <MessageSquare size={18} aria-hidden="true" className="text-[var(--accent)]" />
          <h2 className="flex-1 text-[1.05rem] font-semibold">Chats</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="px-3 pt-3">
          <button type="button" onClick={onNew} className="flex w-full items-center gap-2 rounded-xl border border-[var(--border-strong)] px-3 py-2.5 text-[0.92rem] font-medium hover:border-[var(--accent)]">
            <Plus size={16} aria-hidden="true" /> New lesson
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
          {error && <p role="alert" className="px-3 py-2 text-[0.88rem] text-[var(--danger)]">{error}</p>}
          {!chats && !error && <div className="grid place-items-center py-10 text-[var(--text-muted)]"><Loader2 className="animate-spin" aria-label="Loading your chats" /></div>}
          {chats && !chats.length && (
            <p className="px-3 py-6 text-center text-[0.9rem] leading-relaxed text-[var(--text-muted)]">No chats yet. Every lesson you plan or take is kept here, with everything you and Aria said.</p>
          )}
          {[...groups.entries()].map(([group, list]) => (
            <section key={group} className="mb-3">
              <h3 className="px-3 pb-1 pt-2 text-[0.72rem] font-semibold uppercase tracking-wide text-[var(--text-faint)]">{group}</h3>
              <ul>
                {list.map((c) => (
                  <li key={c.id} className="group relative">
                    <button type="button" onClick={() => onOpen(c.id)} className="block w-full rounded-xl px-3 py-2 pr-10 text-left hover:bg-[var(--surface-2)]" data-chat-row={c.id}>
                      <span className="block truncate text-[0.92rem] font-medium">{c.title}</span>
                      {c.preview && <span className="block truncate text-[0.8rem] text-[var(--text-muted)]">{c.preview}</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(c.id)}
                      onBlur={() => setConfirming((x) => (x === c.id ? null : x))}
                      aria-label={confirming === c.id ? `Really delete "${c.title}"?` : `Delete "${c.title}"`}
                      title={confirming === c.id ? "Tap again to delete" : "Delete"}
                      className={`absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full ${confirming === c.id ? "bg-[var(--danger)] text-white" : "text-[var(--text-faint)] opacity-60 hover:bg-[var(--surface)] hover:text-[var(--text)] group-hover:opacity-100"}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </aside>
    </>
  );
}
