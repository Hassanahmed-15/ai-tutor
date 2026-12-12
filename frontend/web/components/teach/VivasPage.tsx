"use client";

/** THE TEACHER'S VIVAS (/teach/vivas): one card per viva, and a new one in one tap (made in the viva studio). */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Mic, Plus, Users } from "lucide-react";
import { PageBody, TeacherShell } from "./TeacherShell";
import { Button, Chip, Empty, PageHead, shortDate } from "./ui";

type Row = { id: string; title: string; questions: number; code?: string; attempts: number; updatedAt: string };

export function VivasPage() {
  return <TeacherShell active="vivas"><Body /></TeacherShell>;
}

export function useNewViva() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/teach/vivas", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      router.push(`/teach/viva/${d.viva.id}`);
    } catch { setBusy(false); }
  };
  return { busy, make };
}

function Body() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const { busy, make } = useNewViva();
  const madeNew = useRef(false);
  useEffect(() => {
    // From the home page's "Viva" card: straight into a new one (once — the dev double effect would make two).
    try { if (new URLSearchParams(window.location.search).get("new") === "1") { if (!madeNew.current) { madeNew.current = true; void make(); } return; } } catch { /* no query */ }
    fetch("/api/teach/vivas", { cache: "no-store" }).then((r) => r.json()).then((d) => setRows(d.vivas ?? [])).catch(() => setRows([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <PageBody wide>
      <PageHead title="Vivas" sub="Aria asks your questions out loud, camera on, and marks every student — one page each.">
        <Button onClick={() => void make()} disabled={busy} data-vivas-new="">{busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />} New viva</Button>
      </PageHead>
      <div className="mt-6">
        {!rows ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[140px] animate-pulse rounded-[20px] bg-[var(--surface-2)]" />)}</div>
        ) : !rows.length ? (
          <Empty icon={<Mic size={24} aria-hidden="true" />} title="No vivas yet" text="Upload your notes, slides or your own questions (or just name a topic), and Aria makes the viva with you. Students sit it from a link or a code.">
            <Button onClick={() => void make()} disabled={busy}><Plus size={16} aria-hidden="true" /> Make a viva</Button>
          </Empty>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3" data-vivas-grid="">
            {rows.map((v) => (
              <a key={v.id} href={`/teach/viva/${v.id}`} className="group flex min-w-0 flex-col rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-5 transition hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-[var(--elev-1)]" data-viva-card={v.id}>
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Mic size={19} aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-[1rem] font-semibold leading-snug">{v.title}</p>
                    <p className="mt-0.5 text-[0.82rem] text-[var(--text-muted)]">Edited {shortDate(v.updatedAt)}</p>
                  </div>
                  {v.code ? <Chip tone="ok">Shared</Chip> : <Chip>Draft</Chip>}
                </div>
                <div className="mt-4 flex items-center gap-4 text-[0.85rem] text-[var(--text-muted)]">
                  <span>{v.questions} question{v.questions === 1 ? "" : "s"}</span>
                  <span className="inline-flex items-center gap-1"><Users size={14} aria-hidden="true" /> {v.attempts} sat it</span>
                  {v.code && <span className="ml-auto font-mono text-[0.82rem] tracking-wider">{v.code}</span>}
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </PageBody>
  );
}
