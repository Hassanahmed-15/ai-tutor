"use client";

/**
 * The saved chats on a phone or a narrow window (the home header's "Chats"): the same list as the sidebar
 * (components/chats/ChatsSidebar.tsx), in a panel from the left.
 */
import { useEffect } from "react";
import { MessageSquare, Plus, Presentation, X } from "lucide-react";
import { ChatList, useChats } from "./ChatList";

export function ChatsDrawer({ onClose, onOpen, onNew }: { onClose: () => void; onOpen: (id: string) => void; onNew: () => void }) {
  const { chats, error, remove } = useChats();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <button type="button" aria-label="Close your chats" onClick={onClose} className="fixed inset-0 z-40 bg-[var(--scrim)]" />
      <aside role="dialog" aria-label="Your chats" className="fixed inset-y-0 left-0 z-50 flex w-[min(320px,88vw)] flex-col border-r border-[var(--border)] bg-[var(--page)] text-[var(--text)] shadow-2xl" data-chats-drawer="">
        <div className="flex items-center gap-2 px-4 pb-2 pt-4">
          <MessageSquare size={18} aria-hidden="true" className="text-[var(--accent)]" />
          <h2 className="flex-1 text-[1.05rem] font-semibold">Chats</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="px-3 pb-2">
          <button type="button" onClick={onNew} className="flex w-full items-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-[0.92rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]">
            <Plus size={16} aria-hidden="true" /> New lesson
          </button>
          <a href="/teach" className="mt-2 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[0.9rem] hover:bg-[var(--surface-2)]"><Presentation size={16} aria-hidden="true" className="text-[var(--text-muted)]" /> Teacher mode</a>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <ChatList chats={chats} error={error} onOpen={onOpen} onRemove={(id) => void remove(id)} />
        </div>
      </aside>
    </>
  );
}
