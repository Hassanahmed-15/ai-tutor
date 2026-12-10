"use client";

/** THE TEACHER'S CLASSES (/teach/classes): one card per class, and a new class in one line (a code is made for it). */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Users } from "lucide-react";
import { PageBody, TeacherShell, useTeacher } from "./TeacherShell";
import { ClassCard, type ClassCardData } from "./TeacherHome";
import { Button, Empty, Modal, PageHead, fieldClass } from "./ui";

export function ClassesPage() {
  return <TeacherShell active="classes"><Body /></TeacherShell>;
}

function Body() {
  const { profile } = useTeacher();
  const [classes, setClasses] = useState<ClassCardData[] | null>(null);
  const [making, setMaking] = useState(false);
  useEffect(() => {
    fetch("/api/teach/classes", { cache: "no-store" }).then((r) => r.json()).then((d) => setClasses(d.classes ?? [])).catch(() => setClasses([]));
    try { if (new URLSearchParams(window.location.search).get("new") === "1") queueMicrotask(() => setMaking(true)); } catch { /* no query */ }
  }, []);
  const students = (classes ?? []).reduce((t, c) => t + c.students, 0);
  return (
    <PageBody wide>
      <PageHead title="Classes" sub={classes?.length ? `${classes.length} class${classes.length === 1 ? "" : "es"} · ${students} student${students === 1 ? "" : "s"}` : "Students join with a code. Then you assign lessons with due dates."}>
        <Button onClick={() => setMaking(true)} data-classes-new=""><Plus size={16} aria-hidden="true" /> New class</Button>
      </PageHead>
      <div className="mt-6">
        {!classes ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[150px] animate-pulse rounded-[20px] bg-[var(--surface-2)]" />)}</div>
        ) : !classes.length ? (
          <Empty icon={<Users size={24} aria-hidden="true" />} title="No classes yet" text="Make a class for each group you teach. Students join it once with a 6-letter code, from any phone.">
            <Button onClick={() => setMaking(true)}><Plus size={16} aria-hidden="true" /> Make a class</Button>
          </Empty>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3" data-classes-grid="">{classes.map((c) => <ClassCard key={c.code} c={c} />)}</div>
        )}
      </div>
      {making && <NewClassDialog subject={profile.subject} onClose={() => setMaking(false)} />}
    </PageBody>
  );
}

export function NewClassDialog({ subject, onClose }: { subject?: string; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [subj, setSubj] = useState(subject ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/teach/classes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, subject: subj }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "The class could not be made.");
      router.push(`/teach/classes/${d.class.code}`);
    } catch (e) { setError(e instanceof Error ? e.message : "The class could not be made."); setBusy(false); }
  };
  return (
    <Modal title="New class" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void make(); }} className="flex flex-col gap-3">
        <label className="text-[0.85rem] font-semibold">Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Grade 9 B" className={`${fieldClass} mt-1`} data-new-class-name="" /></label>
        <label className="text-[0.85rem] font-semibold">Subject <span className="font-normal text-[var(--text-muted)]">(optional)</span><input value={subj} onChange={(e) => setSubj(e.target.value)} maxLength={40} placeholder="e.g. Biology" className={`${fieldClass} mt-1`} /></label>
        <p className="text-[0.82rem] text-[var(--text-muted)]">You get a join code to send your students.</p>
        {error && <p role="alert" className="text-[0.86rem] text-[var(--danger)]">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim() || busy} data-new-class-go="">{busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} Make the class</Button></div>
      </form>
    </Modal>
  );
}
