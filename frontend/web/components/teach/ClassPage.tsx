"use client";

/**
 * ONE CLASS (/teach/classes/[code]; owner 2026-12-10). Its join code and how to send it; then three tabs:
 * Assignments — each lesson given to the class with its due date, how many finished, who is late, a WhatsApp reminder;
 * Students — who joined, how each is doing, a private report link for their parents;
 * Marks — the whole marks book, exported as a CSV for Excel or Google Sheets.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BarChart3, CalendarClock, CalendarPlus, Download, FileText, Loader2, MoreHorizontal, Pencil, Trash2, UserMinus, Users } from "lucide-react";
import { PageBody, TeacherShell } from "./TeacherShell";
import { AssignDialog, endOfLocalDay } from "./AssignDialog";
import { Bar, Button, Card, Chip, Empty, Initials, Modal, ShareRow, WhatsAppIcon, cx, fieldClass, shortDate } from "./ui";
import { reminderText, whatsappUrl, type BookRow } from "@/lib/teach/classRules";

type Summary = { total: number; done: number; late: number; notOpened: number; handedIn: number; averageScore: number | null };
type AssignmentRow = { lessonId: string; shareId: string; title: string; dueAt?: string; assignedAt: string; url: string; dueLabel: string; summary: Summary };
type Student = { studentId: string; name: string; email: string; joinedAt: string; hasReport: boolean };
type Data = { class: { code: string; name: string; subject: string | null; createdAt: string; joinUrl: string }; teacherName: string; assignments: AssignmentRow[]; students: Student[]; book: BookRow[] };

export function ClassPage({ code }: { code: string }) {
  return <TeacherShell active="classes"><Body code={code} /></TeacherShell>;
}

function Body({ code }: { code: string }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"assignments" | "students" | "marks">("assignments");
  const [assigning, setAssigning] = useState(false);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/teach/classes/${encodeURIComponent(code)}`, { cache: "no-store" });
    const d = await r.json().catch(() => null);
    if (!r.ok) { setError(d?.error || "This class could not be loaded."); return; }
    setData(d);
  }, [code]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  if (error) return <PageBody><Empty icon={<Users size={24} aria-hidden="true" />} title={error}><Link href="/teach/classes" className="font-semibold text-[var(--accent)]">Back to your classes</Link></Empty></PageBody>;
  if (!data) return <div className="grid h-[60vh] place-items-center"><Loader2 className="animate-spin text-[var(--text-muted)]" aria-label="Loading" /></div>;
  const c = data.class;
  const lateTotal = data.book.reduce((t, r) => t + r.late, 0);
  const del = async () => {
    if (!window.confirm(`Delete the class "${c.name}"? Its students leave it; your lessons and links stay.`)) return;
    await fetch(`/api/teach/classes/${c.code}`, { method: "DELETE" });
    router.push("/teach/classes");
  };

  return (
    <PageBody wide>
      <Link href="/teach/classes" className="mb-4 inline-flex items-center gap-1 text-[0.85rem] text-[var(--text-muted)] hover:text-[var(--text)]"><ArrowLeft size={14} aria-hidden="true" /> Classes</Link>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h1 className="text-[1.9rem] font-bold leading-tight tracking-[-0.02em] sm:text-[2.2rem]" data-class-name="">{c.name}</h1>
          <p className="mt-1 text-[0.95rem] text-[var(--text-muted)]">{c.subject ? `${c.subject} · ` : ""}{data.students.length} {data.students.length === 1 ? "student" : "students"} · {data.assignments.length} assigned{lateTotal ? ` · ` : ""}{lateTotal ? <span className="text-[var(--danger)]">{lateTotal} late</span> : null}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => setAssigning(true)} data-class-assign=""><CalendarPlus size={16} aria-hidden="true" /> Assign a lesson</Button>
          <div className="relative">
            <button type="button" onClick={() => setMenu((m) => !m)} className="grid size-10 place-items-center rounded-full border border-[var(--border-strong)] hover:bg-[var(--surface-2)]" aria-label="More" aria-expanded={menu}><MoreHorizontal size={17} aria-hidden="true" /></button>
            {menu && (
              <div className="absolute right-0 top-12 z-20 w-[180px] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--elev-2)]">
                <button type="button" onClick={() => { setMenu(false); setRenaming(true); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[0.88rem] hover:bg-[var(--surface-2)]"><Pencil size={14} aria-hidden="true" /> Rename</button>
                <button type="button" onClick={() => { setMenu(false); void del(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[0.88rem] text-[var(--danger)] hover:bg-[var(--danger-soft)]"><Trash2 size={14} aria-hidden="true" /> Delete class</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <Card className="mt-6 overflow-hidden" data-class-invite="">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 px-5 py-4">
          <div>
            <p className="text-[0.75rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">Join code</p>
            <p className="mt-0.5 font-mono text-[2rem] font-bold leading-none tracking-[0.18em] text-[var(--accent)]" data-class-code="">{c.code}</p>
          </div>
          <div className="min-w-0 flex-1 basis-[260px]">
            <p className="text-[0.88rem]">Students open <b className="break-all">{c.joinUrl.replace(/^https?:\/\//, "")}</b> and sign in once.</p>
            <div className="mt-2"><ShareRow url={c.joinUrl} title={`Join ${c.name} on Aria`} message={`Join my class "${c.name}" on Aria (code ${c.code}):\n${c.joinUrl}`} /></div>
          </div>
        </div>
      </Card>

      <div className="mt-8 flex gap-1 border-b border-[var(--border)]" role="tablist">
        {([["assignments", "Assignments", data.assignments.length], ["students", "Students", data.students.length], ["marks", "Marks", null]] as const).map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx("-mb-px border-b-2 px-4 py-2.5 text-[0.92rem] font-semibold transition", tab === k ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]")} data-class-tab={k}>
            {label}{n !== null && <span className="ml-1.5 rounded-full bg-[var(--surface-2)] px-1.5 py-0.5 text-[0.72rem] tabular-nums">{n}</span>}
          </button>
        ))}
      </div>

      <div className="mt-5">
        {tab === "assignments" && <Assignments data={data} onAssign={() => setAssigning(true)} reload={load} />}
        {tab === "students" && <Students data={data} reload={load} />}
        {tab === "marks" && <Marks data={data} />}
      </div>

      {assigning && <AssignDialog classCode={c.code} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); void load(); }} />}
      {renaming && <RenameDialog code={c.code} name={c.name} subject={c.subject ?? ""} onClose={() => setRenaming(false)} onDone={() => { setRenaming(false); void load(); }} />}
    </PageBody>
  );
}

function Assignments({ data, onAssign, reload }: { data: Data; onAssign: () => void; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [due, setDue] = useState("");
  if (!data.assignments.length) return (
    <Empty icon={<CalendarClock size={24} aria-hidden="true" />} title="Nothing assigned yet" text="Give the class a lesson with a due date. You will see who finished it, who is late, and their marks.">
      <Button onClick={onAssign}><CalendarPlus size={16} aria-hidden="true" /> Assign a lesson</Button>
    </Empty>
  );
  const saveDue = async (shareId: string, value: string | null) => {
    await fetch(`/api/teach/classes/${data.class.code}/assign`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ shareId, dueAt: value ? endOfLocalDay(value) : null }) });
    setEditing(null);
    await reload();
  };
  const remove = async (a: AssignmentRow) => {
    if (!window.confirm(`Take "${a.title}" off this class? The lesson and its link stay.`)) return;
    await fetch(`/api/teach/classes/${data.class.code}/assign`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ shareId: a.shareId }) });
    await reload();
  };
  return (
    <ul className="flex flex-col gap-3" data-class-assignments="">
      {data.assignments.map((a) => {
        const s = a.summary;
        const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
        const late = a.dueLabel.includes("late") || a.dueLabel.includes("passed");
        return (
          <Card as="li" key={a.shareId} className="px-5 py-4" data-class-assignment={a.shareId}>
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1 basis-[240px]">
                <a href={`/teach/lesson/${encodeURIComponent(a.lessonId)}`} className="text-[1.02rem] font-semibold hover:underline">{a.title}</a>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Chip tone={!a.dueAt ? "plain" : late ? "danger" : a.dueLabel.match(/today|tomorrow/) ? "warn" : "accent"}><CalendarClock size={11} aria-hidden="true" /> {a.dueLabel}</Chip>
                  {s.late > 0 && <Chip tone="danger">{s.late} late</Chip>}
                  {s.notOpened > 0 && <Chip>{s.notOpened} not opened</Chip>}
                  {s.averageScore !== null && <Chip tone={s.averageScore >= 70 ? "ok" : s.averageScore >= 45 ? "warn" : "danger"}>Avg {s.averageScore}%</Chip>}
                  {s.handedIn > 0 && <Chip>{s.handedIn} handed in</Chip>}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <a href={whatsappUrl(reminderText(a, a.url, data.teacherName))} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.8rem] font-semibold text-[#1fa855] hover:bg-[var(--surface-2)]" data-assignment-remind=""><WhatsAppIcon size={14} /> Remind</a>
                <a href={`/teach/lesson/${encodeURIComponent(a.lessonId)}?tab=insights`} className="grid size-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Insights" title="What they found hard"><BarChart3 size={15} aria-hidden="true" /></a>
                <button type="button" onClick={() => { setEditing(a.shareId); setDue(a.dueAt ? toDay(a.dueAt) : ""); }} className="grid size-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]" aria-label="Change the due date" title="Change the due date"><Pencil size={14} aria-hidden="true" /></button>
                <button type="button" onClick={() => void remove(a)} className="grid size-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]" aria-label="Take it off the class" title="Take it off the class"><Trash2 size={14} aria-hidden="true" /></button>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Bar value={pct} className="flex-1" label="Finished" />
              <span className="shrink-0 text-[0.8rem] tabular-nums text-[var(--text-muted)]"><b className="text-[var(--text)]">{s.done}</b> of {s.total} finished</span>
            </div>
            {editing === a.shareId && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={cx(fieldClass, "w-auto")} aria-label="New due date" />
                <Button size="sm" onClick={() => void saveDue(a.shareId, due || null)} disabled={!due}>Save</Button>
                {a.dueAt && <Button size="sm" variant="ghost" onClick={() => void saveDue(a.shareId, null)}>No due date</Button>}
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            )}
          </Card>
        );
      })}
    </ul>
  );
}

const toDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function Students({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [report, setReport] = useState<{ name: string; url: string; studentId: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!data.students.length) return (
    <Empty icon={<Users size={24} aria-hidden="true" />} title="No students yet" text={`Send your students the code ${data.class.code}. They appear here as soon as they join.`}>
      <ShareRow url={data.class.joinUrl} title={`Join ${data.class.name} on Aria`} message={`Join my class "${data.class.name}" on Aria (code ${data.class.code}):\n${data.class.joinUrl}`} />
    </Empty>
  );
  const rowOf = (id: string) => data.book.find((b) => b.studentId === id);
  const openReport = async (s: Student) => {
    setBusy(s.studentId);
    try {
      const r = await fetch(`/api/teach/classes/${data.class.code}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ studentId: s.studentId }) });
      const d = await r.json();
      if (r.ok) setReport({ name: s.name, url: d.url, studentId: s.studentId });
    } finally { setBusy(null); }
  };
  const closeReport = async (studentId: string) => {
    await fetch(`/api/teach/classes/${data.class.code}/report`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ studentId }) });
    setReport(null);
    await reload();
  };
  const remove = async (s: Student) => {
    if (!window.confirm(`Take ${s.name} out of ${data.class.name}?`)) return;
    await fetch(`/api/teach/classes/${data.class.code}/members/${encodeURIComponent(s.studentId)}`, { method: "DELETE" });
    await reload();
  };
  return (
    <>
      <Card className="divide-y divide-[var(--border)]" data-class-students="">
        {data.students.map((s) => {
          const r = rowOf(s.studentId);
          return (
            <div key={s.studentId} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap" data-class-student={s.studentId}>
              <Initials name={s.name} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{s.name}</p>
                <p className="truncate text-[0.78rem] text-[var(--text-muted)]">{s.email} · joined {shortDate(s.joinedAt)}</p>
              </div>
              <div className="hidden w-[150px] sm:block">
                <div className="flex justify-between text-[0.74rem] text-[var(--text-muted)]"><span>Watched</span><span className="tabular-nums">{r?.average.watched ?? 0}%</span></div>
                <Bar value={r?.average.watched ?? 0} className="mt-1" label="Average watched" />
              </div>
              <div className="w-[64px] text-right">
                <p className="text-[1.05rem] font-bold tabular-nums">{r?.average.score ?? "–"}{r?.average.score != null && <span className="text-[0.75rem]">%</span>}</p>
                <p className="text-[0.7rem] text-[var(--text-muted)]">avg score</p>
              </div>
              {r && r.late > 0 ? <Chip tone="danger">{r.late} late</Chip> : <span className="w-[52px]" />}
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => void openReport(s)} disabled={busy === s.studentId} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3 py-1.5 text-[0.78rem] font-semibold hover:border-[var(--accent)]" data-student-report="">{busy === s.studentId ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />} Parent report</button>
                <button type="button" onClick={() => void remove(s)} className="grid size-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]" aria-label={`Take ${s.name} out of the class`} title="Take out of the class"><UserMinus size={15} aria-hidden="true" /></button>
              </div>
            </div>
          );
        })}
      </Card>
      {report && (
        <Modal title={`${report.name}'s report for parents`} onClose={() => setReport(null)}>
          <p className="text-[0.9rem] text-[var(--text-muted)]">A private page with {report.name}&apos;s lessons, how much they watched and their released marks. Anyone with the link can open it without signing in. You can close it at any time.</p>
          <p className="mt-3 truncate rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[0.85rem]" data-report-url="">{report.url}</p>
          <div className="mt-3"><ShareRow url={report.url} title={`${report.name}'s progress`} message={`Hello! Here is ${report.name}'s progress in ${data.class.name} this week:`} /></div>
          <div className="mt-4 flex justify-between gap-2">
            <a href={report.url} target="_blank" rel="noreferrer" className="text-[0.85rem] font-semibold text-[var(--accent)] hover:underline">Open it</a>
            <button type="button" onClick={() => void closeReport(report.studentId)} className="text-[0.85rem] text-[var(--danger)] hover:underline">Close this link</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Marks({ data }: { data: Data }) {
  if (!data.students.length || !data.assignments.length) return <p className="py-8 text-center text-[0.92rem] text-[var(--text-muted)]">The marks book fills in once students join and lessons are assigned.</p>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[0.86rem] text-[var(--text-muted)]">Watched % · score % (released marks only)</p>
        <a href={`/api/teach/classes/${data.class.code}/export`} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-[0.85rem] font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)]" data-class-export=""><Download size={15} aria-hidden="true" /> Export for Excel</a>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-[0.86rem]" data-class-marks="">
          <thead>
            <tr className="border-b border-[var(--border)] text-left text-[0.78rem] text-[var(--text-muted)]">
              <th className="sticky left-0 bg-[var(--surface)] px-4 py-3 font-semibold">Student</th>
              {data.assignments.map((a) => <th key={a.shareId} className="max-w-[160px] px-3 py-3 font-semibold"><span className="line-clamp-2">{a.title}</span></th>)}
              <th className="px-4 py-3 text-right font-semibold">Average</th>
            </tr>
          </thead>
          <tbody>
            {data.book.map((r) => (
              <tr key={r.studentId} className="border-b border-[var(--border)] last:border-0">
                <td className="sticky left-0 bg-[var(--surface)] px-4 py-2.5"><span className="flex items-center gap-2"><Initials name={r.name} size={26} /><span className="truncate font-medium">{r.name}</span></span></td>
                {r.marks.map((m, i) => (
                  <td key={i} className="px-3 py-2.5">
                    <span className={cx("inline-flex items-center gap-1.5 rounded-lg px-2 py-1 tabular-nums", m.state === "late" ? "bg-[var(--danger-soft)]" : m.completed ? "bg-[var(--success-soft)]" : "")}>
                      <span>{m.watched}%</span>
                      {m.score !== null && <b className={m.score >= 70 ? "text-[var(--success)]" : m.score >= 45 ? "text-[var(--warning)]" : "text-[var(--danger)]"}>{m.score}%</b>}
                      {m.exercise === "handed-in" && <span className="text-[0.72rem] text-[var(--text-muted)]">to mark</span>}
                    </span>
                  </td>
                ))}
                <td className="px-4 py-2.5 text-right tabular-nums"><span className="text-[var(--text-muted)]">{r.average.watched}%</span>{r.average.score !== null && <b className="ml-2">{r.average.score}%</b>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function RenameDialog({ code, name, subject, onClose, onDone }: { code: string; name: string; subject: string; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(name);
  const [s, setS] = useState(subject);
  const save = async () => {
    await fetch(`/api/teach/classes/${code}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: n, subject: s }) });
    onDone();
  };
  return (
    <Modal title="Rename the class" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (n.trim()) void save(); }} className="flex flex-col gap-3">
        <label className="text-[0.85rem] font-semibold">Name<input autoFocus value={n} onChange={(e) => setN(e.target.value)} maxLength={60} className={`${fieldClass} mt-1`} /></label>
        <label className="text-[0.85rem] font-semibold">Subject<input value={s} onChange={(e) => setS(e.target.value)} maxLength={40} className={`${fieldClass} mt-1`} /></label>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!n.trim()}>Save</Button></div>
      </form>
    </Modal>
  );
}
