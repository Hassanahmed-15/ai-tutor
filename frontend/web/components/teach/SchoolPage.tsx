"use client";

/**
 * THE SCHOOL (/teach/school; owner 2026-12-10). Teachers of one school share lessons: one makes the school (an 8-letter
 * code) and the others join it. Each teacher can put their lessons in the school library; any colleague copies one into
 * their own lessons (their own link, so their class's numbers stay theirs) and assigns it to their classes.
 */
import { useCallback, useEffect, useState } from "react";
import { BookCopy, Check, Library, Loader2, LogOut, Plus, School, Users } from "lucide-react";
import { PageBody, TeacherShell, useTeacher } from "./TeacherShell";
import { Button, Card, Chip, Cover, Empty, Initials, Modal, PageHead, ShareRow, cx, fieldClass, shortDate } from "./ui";

type Data = {
  school: { code: string; name: string; mine: boolean } | null;
  teachers?: Array<{ name: string; subject: string | null; you: boolean }>;
  library?: Array<{ shareId: string; title: string; teacherName: string; subject: string | null; boards: number; hasExercise: boolean; addedAt: string; mine: boolean; copied: boolean }>;
  sharedByMe?: string[];
};

export function SchoolPage() {
  return <TeacherShell active="school"><Body /></TeacherShell>;
}

function Body() {
  const { lessons, reloadLessons } = useTeacher();
  const [data, setData] = useState<Data | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/teach/school", { cache: "no-store" });
    setData(await r.json().catch(() => ({ school: null })));
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  if (!data) return <div className="grid h-[60vh] place-items-center"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  if (!data.school) return <NoSchool onDone={load} />;
  const s = data.school;
  const joinText = `Join our school "${s.name}" on Aria for teachers to share lessons. In Aria, open School and enter the code ${s.code}.`;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const copy = async (shareId: string, title: string) => {
    setBusy(shareId);
    try {
      const r = await fetch("/api/teach/school/library", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ shareId }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "It could not be copied.");
      setNote(`“${title}” is now in your lessons.`);
      reloadLessons();
      await load();
    } catch (e) { setNote(e instanceof Error ? e.message : "It could not be copied."); } finally { setBusy(null); }
  };
  const takeOut = async (shareId: string) => {
    setBusy(shareId);
    await fetch("/api/teach/school/library", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ shareId }) });
    setBusy(null);
    await load();
  };
  const leave = async () => {
    if (!window.confirm(`Leave ${s.name}? Lessons you copied stay yours.`)) return;
    await fetch("/api/teach/school", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leave: true }) });
    await load();
  };
  const mineInLibrary = new Set((data.library ?? []).filter((l) => l.mine).map((l) => l.shareId));
  const addable = (lessons ?? []).filter((l) => !l.copiedFrom && !(l.shareId && mineInLibrary.has(l.shareId)));

  return (
    <PageBody wide>
      <PageHead eyebrow="School" title={s.name} sub={`${data.teachers?.length ?? 0} teacher${data.teachers?.length === 1 ? "" : "s"} · ${data.library?.length ?? 0} shared lesson${data.library?.length === 1 ? "" : "s"}`}>
        <Button onClick={() => setAdding(true)} data-school-add=""><Plus size={16} aria-hidden="true" /> Share a lesson</Button>
        <Button variant="ghost" onClick={() => void leave()}><LogOut size={15} aria-hidden="true" /> Leave</Button>
      </PageHead>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="School library">
          {note && <p className="mb-3 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2 text-[0.88rem]" role="status">{note}</p>}
          {!data.library?.length ? (
            <Empty icon={<Library size={24} aria-hidden="true" />} title="The library is empty" text="Share one of your lessons with your colleagues. They can copy it into their own lessons and give it to their classes.">
              <Button onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> Share a lesson</Button>
            </Empty>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2" data-school-library="">
              {data.library.map((l) => (
                <Card as="article" key={l.shareId} className="flex flex-col overflow-hidden" data-school-lesson={l.shareId}>
                  <Cover title={l.title} className="aspect-[16/7]"><div className="absolute left-3 top-3 flex gap-1.5">{l.subject && <Chip tone="accent">{l.subject}</Chip>}</div></Cover>
                  <div className="flex flex-1 flex-col px-4 pb-3.5 pt-3">
                    <p className="line-clamp-2 font-semibold leading-snug">{l.title}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-[0.78rem] text-[var(--text-muted)]"><Initials name={l.teacherName} size={18} /> {l.mine ? "You" : l.teacherName} · {l.boards} boards{l.hasExercise ? " · exercise" : ""} · {shortDate(l.addedAt)}</p>
                    <div className="mt-3 flex items-center gap-2">
                      <a href={`${origin}/l/${l.shareId}?preview=1`} target="_blank" rel="noreferrer" className="text-[0.82rem] font-semibold text-[var(--text-muted)] hover:text-[var(--text)]">Preview</a>
                      <span className="flex-1" />
                      {l.mine ? (
                        <Button size="sm" variant="ghost" onClick={() => void takeOut(l.shareId)} disabled={busy === l.shareId}>Take out</Button>
                      ) : l.copied ? (
                        <Chip tone="ok"><Check size={11} aria-hidden="true" /> In your lessons</Chip>
                      ) : (
                        <Button size="sm" onClick={() => void copy(l.shareId, l.title)} disabled={busy === l.shareId} data-school-copy="">{busy === l.shareId ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <BookCopy size={13} aria-hidden="true" />} Use it</Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
        <aside className="flex flex-col gap-3">
          <Card className="px-5 py-4" data-school-invite="">
            <p className="text-[0.75rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">School code</p>
            <p className="mt-0.5 font-mono text-[1.6rem] font-bold tracking-[0.16em] text-[var(--accent)]" data-school-code="">{s.code}</p>
            <p className="mt-2 text-[0.84rem] text-[var(--text-muted)]">Colleagues enter it under School to join.</p>
            <div className="mt-3"><ShareRow url={`${origin}/teach/school`} title={`Join ${s.name} on Aria`} message={joinText} /></div>
          </Card>
          <Card className="px-5 py-4">
            <p className="mb-2 flex items-center gap-1.5 text-[0.85rem] font-semibold"><Users size={15} aria-hidden="true" /> Teachers</p>
            <ul className="flex flex-col gap-2">
              {(data.teachers ?? []).map((t, i) => <li key={i} className="flex items-center gap-2.5"><Initials name={t.name} size={30} /><span className="min-w-0 flex-1"><span className="block truncate text-[0.9rem] font-medium">{t.name}{t.you && <span className="text-[var(--text-muted)]"> (you)</span>}</span>{t.subject && <span className="text-[0.76rem] text-[var(--text-muted)]">{t.subject}</span>}</span></li>)}
            </ul>
          </Card>
        </aside>
      </div>

      {adding && (
        <Modal title="Share a lesson with your school" onClose={() => setAdding(false)} wide>
          {!addable.length ? <p className="py-4 text-[0.9rem] text-[var(--text-muted)]">All your lessons are already in the library.</p> : (
            <ul className="flex max-h-[380px] flex-col gap-1 overflow-y-auto">
              {addable.map((l) => (
                <li key={l.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-[var(--surface-2)]">
                  <span className="min-w-0 flex-1 truncate font-medium">{l.title}</span>
                  {!l.shareId && <span className="text-[0.74rem] text-[var(--text-muted)]">shared on the way</span>}
                  <Button size="sm" disabled={busy === l.id} onClick={async () => {
                    setBusy(l.id);
                    const r = await fetch("/api/teach/school/library", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lessonId: l.id }) });
                    const d = await r.json().catch(() => null);
                    setBusy(null);
                    if (!r.ok) { setNote(d?.error || "It could not be shared."); setAdding(false); return; }
                    setAdding(false);
                    reloadLessons();
                    await load();
                  }} data-school-add-lesson={l.id}>{busy === l.id ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />} Share</Button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </PageBody>
  );
}

/** No school yet: make one (the teacher becomes its first member) or join one with its code. */
function NoSchool({ onDone }: { onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<"join" | "create">("join");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/teach/school", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mode === "join" ? { join: value } : { create: { name: value } }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "That did not work.");
      await onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "That did not work."); setBusy(false); }
  };
  return (
    <PageBody>
      <div className="mx-auto mt-6 max-w-[520px] text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-3xl bg-[var(--accent-soft)] text-[var(--accent)]"><School size={28} aria-hidden="true" /></span>
        <h1 className="mt-5 text-[1.9rem] font-bold tracking-[-0.02em]">Teach together</h1>
        <p className="mt-2 text-[0.98rem] text-[var(--text-muted)]">Join your school&apos;s space to share lessons with colleagues and use theirs with your classes.</p>
        <Card className="mt-6 px-5 py-5 text-left" data-school-setup="">
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-2)] p-1" role="tablist">
            {(["join", "create"] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setValue(""); setError(null); }} className={cx("rounded-full py-2 text-[0.88rem] font-semibold transition", mode === m ? "bg-[var(--surface)] shadow-[var(--elev-1)]" : "text-[var(--text-muted)]")}>{m === "join" ? "Join with a code" : "Make a school"}</button>)}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) void go(); }} className="flex flex-col gap-3">
            <input autoFocus value={value} onChange={(e) => setValue(mode === "join" ? e.target.value.toUpperCase() : e.target.value)} maxLength={mode === "join" ? 9 : 80} placeholder={mode === "join" ? "8-letter school code" : "Your school's name"} className={cx(fieldClass, mode === "join" && "text-center font-mono text-[1.2rem] tracking-[0.2em]")} aria-label={mode === "join" ? "School code" : "School name"} data-school-input="" />
            {error && <p role="alert" className="text-[0.86rem] text-[var(--danger)]">{error}</p>}
            <Button type="submit" disabled={!value.trim() || busy} data-school-go="">{busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : mode === "join" ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}{mode === "join" ? "Join" : "Make it"}</Button>
          </form>
        </Card>
      </div>
    </PageBody>
  );
}
