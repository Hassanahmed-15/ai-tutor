"use client";

/**
 * THE CHATS SIDEBAR (owner, 2026-12-06: "there should be a better way chats are shown", like Claude): on a wide
 * screen the home page has a sidebar on its left, always there, with New lesson, Library, Courses and every saved
 * chat (components/chats/ChatList.tsx). It folds to a slim rail (remembered per browser). Under 1100 px it is hidden
 * and the header's "Chats" opens the same list in a drawer (globals.css .chats-side).
 */
import { useEffect, useState } from "react";
import { BookOpen, GraduationCap, PanelLeftClose, PanelLeftOpen, Plus, MessageSquare, Presentation } from "lucide-react";
import { AriaMark } from "@/components/brand/AriaMark";
import { ChatList, useChats } from "./ChatList";

export const SIDE_KEY = "aria.chatsSide";

export function ChatsSidebar({ open, onToggle, onOpen, onNew, onLibrary, activeId }: {
  open: boolean;
  activeId?: string | null;
  onToggle: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onLibrary: () => void;
}) {
  // Only where it is shown (≥ 1100 px): on a phone the drawer loads the list instead.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1100px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const { chats, error, remove } = useChats(wide);
  const rail = "grid size-10 place-items-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]";
  const row = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[0.9rem] text-[var(--text)] hover:bg-[var(--surface-2)]";
  if (!open) {
    return (
      <aside className="chats-side is-rail" aria-label="Chats" data-chats-side="rail">
        <button type="button" onClick={onToggle} className={rail} aria-label="Open the sidebar" title="Open the sidebar"><PanelLeftOpen size={18} aria-hidden="true" /></button>
        <button type="button" onClick={onNew} className={`${rail} mt-2 bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-on)]`} aria-label="New lesson" title="New lesson"><Plus size={18} aria-hidden="true" /></button>
        <button type="button" onClick={onToggle} className={rail} aria-label="Chats" title="Chats"><MessageSquare size={18} aria-hidden="true" /></button>
        <button type="button" onClick={onLibrary} className={rail} aria-label="Library" title="Library"><BookOpen size={18} aria-hidden="true" /></button>
        <a href="/courses" className={rail} aria-label="Courses" title="Courses"><GraduationCap size={18} aria-hidden="true" /></a>
        <a href="/teach" className={rail} aria-label="Teacher mode" title="Teacher mode"><Presentation size={18} aria-hidden="true" /></a>
      </aside>
    );
  }
  return (
    <aside className="chats-side" aria-label="Chats" data-chats-side="open">
      <div className="flex items-center justify-between px-2 pb-3">
        <AriaMark size={30} label="Aria" />
        <button type="button" onClick={onToggle} className={rail} aria-label="Close the sidebar" title="Close the sidebar"><PanelLeftClose size={18} aria-hidden="true" /></button>
      </div>
      <button type="button" onClick={onNew} className="mx-1 mb-2 flex items-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-[0.92rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-side-new="">
        <Plus size={16} aria-hidden="true" /> New lesson
      </button>
      <nav className="mb-2 flex flex-col gap-0.5 px-1" aria-label="Your lessons">
        <button type="button" onClick={onLibrary} className={row}><BookOpen size={16} aria-hidden="true" className="text-[var(--text-muted)]" /> Library</button>
        <a href="/courses" className={row}><GraduationCap size={16} aria-hidden="true" className="text-[var(--text-muted)]" /> Courses</a>
        <a href="/teach" className={row} data-side-teach=""><Presentation size={16} aria-hidden="true" className="text-[var(--text-muted)]" /> Teacher mode</a>
      </nav>
      <div className="mx-3 mb-1 mt-1 flex items-center gap-2 text-[0.78rem] font-semibold text-[var(--text-muted)]">
        <MessageSquare size={14} aria-hidden="true" /> Chats
      </div>
      <div className="chats-side-list min-h-0 flex-1 overflow-y-auto px-1 pb-4">
        <ChatList chats={chats} error={error} onOpen={onOpen} onRemove={(id) => void remove(id)} activeId={activeId} />
      </div>
    </aside>
  );
}
