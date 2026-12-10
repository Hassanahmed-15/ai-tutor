"use client";

/**
 * THE VISUAL-TEMPLATES LAB (owner, 2026-12-09): a picture board should move with the narration instead of standing
 * still, and the right motion depends on the board. Write a board (or pick a preset), let the agent choose a template
 * and plan the picture, draw the same picture with many image models side by side, then play any template on any of
 * them. Planning costs ~$0.002, each picture what its model charges; replaying and switching templates is free.
 * Everything is kept on disk, so a run reopened from "Recent" costs nothing.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Eye, ImageIcon, Loader2, Sparkles, Star, Wand2 } from "lucide-react";
import { TEMPLATES, buildTimeline, estimateTimings, templateSpec, type TemplateId } from "@/lib/anim/visualTemplates";
import { GROUNDING_EST_USD, LAB_IMAGE_MODELS, LECTURE_PICTURE_BUDGET_USD, PICTURES_PER_LECTURE, PLAN_EST_USD } from "@/lib/visualTemplates/models";
import type { LabImage, LabRun } from "@/lib/visualTemplates/server";
import { TemplatePlayer } from "@/components/visualTemplates/TemplatePlayer";

const PRESETS: Array<{ name: string; title: string; narration: string }> = [
  {
    name: "Heart: blood flow",
    title: "How blood flows through the heart",
    narration: `The heart is a muscular pump with four chambers.
Blood returning from the body enters the right atrium.
It passes down into the right ventricle, which pumps it to the lungs through the pulmonary artery.
Fresh blood from the lungs fills the left atrium and then the left ventricle.
The thick-walled left ventricle pushes it out through the aorta to the whole body.`,
  },
  {
    name: "Animal cell: parts",
    title: "The parts of an animal cell",
    narration: `Every animal cell is built from a few key parts.
The cell membrane wraps the whole cell and controls what goes in and out.
In the centre sits the nucleus, which holds the cell's DNA.
Around it, mitochondria release energy from food.
Ribosomes build proteins, and all of these float in the cytoplasm.`,
  },
  {
    name: "WW1: trench life",
    title: "Life in the trenches",
    narration: `Look at the mud on this soldier's boots.
On the Western Front, millions of men lived for months in long, narrow trenches like this one.
Duckboards were laid along the floor to keep them out of the water.
Sandbags piled along the top protected them from bullets.
Beyond the barbed wire lay no man's land, the deadly ground between the two armies.`,
  },
  {
    name: "Volcano: eruption",
    title: "How a volcano erupts",
    narration: `Deep under a volcano lies a magma chamber full of molten rock.
As pressure builds, magma forces its way up the main vent.
It bursts out of the crater at the top.
Lava pours down the slopes while an ash cloud rises high into the sky.`,
  },
  {
    name: "Ventricle walls: compare",
    title: "Why the left ventricle wall is thicker",
    narration: `Look at the two lower chambers of the heart side by side.
The left ventricle has a thick, muscular wall.
The right ventricle's wall is much thinner.
The left side must pump blood around the whole body, while the right only sends it to the nearby lungs.`,
  },
  {
    name: "Arms race: harbour",
    title: "The naval arms race",
    narration: `Before 1914, Britain and Germany raced to build the biggest navy.
Harbours filled with rows of huge new battleships called dreadnoughts.
Each new ship was faster and carried bigger guns than the last.
Newspapers in both countries cheered every launch, and fear of the rival grew.`,
  },
];

type Listed = { id: string; title: string; createdAt: string; template: string };

const money = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? "?" : `$${v.toFixed(digits)}`);

export default function VisualTemplatesLab() {
  const [title, setTitle] = useState(PRESETS[0].title);
  const [narration, setNarration] = useState(PRESETS[0].narration);
  const [run, setRun] = useState<LabRun | null>(null);
  const [recent, setRecent] = useState<Listed[]>([]);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(LAB_IMAGE_MODELS.filter((m) => m.onByDefault).map((m) => m.key)));
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [template, setTemplate] = useState<TemplateId | null>(null);
  const [showBoxes, setShowBoxes] = useState(false);
  const [prompt, setPrompt] = useState("");

  const loadRecent = useCallback(async () => {
    const res = await fetch("/api/visual-templates-lab");
    if (res.ok) setRecent(((await res.json()) as { runs: Listed[] }).runs);
  }, []);
  useEffect(() => {
    fetch("/api/visual-templates-lab")
      .then((res) => (res.ok ? (res.json() as Promise<{ runs: Listed[] }>) : null))
      .then((json) => { if (json) setRecent(json.runs); })
      .catch(() => {});
  }, []);

  const openRun = useCallback(async (id: string) => {
    setError(null);
    const res = await fetch(`/api/visual-templates-lab?run=${encodeURIComponent(id)}`);
    if (!res.ok) return setError("Could not open that run.");
    const r = (await res.json()) as LabRun;
    setRun(r);
    setTitle(r.title);
    setNarration(r.sentences.join("\n"));
    setPrompt(r.prompt);
    setTemplate(null);
    setSelectedKey(r.images.find((i) => i.file)?.key ?? null);
  }, []);

  const plan = async () => {
    setPlanning(true);
    setError(null);
    try {
      const res = await fetch("/api/visual-templates-lab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "plan", title, narration }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Planning failed");
      setRun(json as LabRun);
      setPrompt((json as LabRun).prompt);
      setTemplate(null);
      setSelectedKey(null);
      void loadRecent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPlanning(false);
    }
  };

  const savePrompt = async () => {
    if (!run || prompt === run.prompt) return;
    const res = await fetch("/api/visual-templates-lab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prompt", runId: run.id, prompt }) });
    if (res.ok) setRun((await res.json()) as LabRun);
  };

  const generate = async (keys: string[]) => {
    if (!run) return;
    await savePrompt();
    setBusy((b) => new Set([...b, ...keys]));
    await Promise.all(keys.map(async (key) => {
      try {
        const res = await fetch("/api/visual-templates-lab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "generate", runId: run.id, model: key }) });
        const image = (await res.json()) as LabImage & { error?: string };
        setRun((r) => (r ? { ...r, images: [...r.images.filter((i) => i.key !== key), image] } : r));
        if (image.file) setSelectedKey((k) => k ?? key);
      } finally {
        setBusy((b) => { const n = new Set(b); n.delete(key); return n; });
      }
    }));
  };

  const pending = LAB_IMAGE_MODELS.filter((m) => chosen.has(m.key));
  const estimate = pending.reduce((sum, m) => sum + m.estUsd + GROUNDING_EST_USD, 0);
  const spent = run ? run.planCostUsd + run.images.reduce((s, i) => s + (i.costUsd ?? 0) + (i.groundCostUsd ?? 0), 0) : 0;
  const selected = run?.images.find((i) => i.key === selectedKey && i.file);
  const activeTemplate: TemplateId = template ?? run?.plan.template ?? "tour";

  const timeline = useMemo(() => {
    if (!run || !selected) return null;
    return buildTimeline({
      template: activeTemplate,
      keyframes: run.plan.keyframes,
      parts: selected.parts,
      timings: estimateTimings(run.sentences),
      frameAspect: 1.5,
      imageAspect: selected.width && selected.height ? selected.width / selected.height : 1.5,
    });
  }, [run, selected, activeTemplate]);

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="flex items-center gap-3 border-b border-white/10 px-6 py-4">
        <Link href="/" className="rounded-full p-1.5 hover:bg-white/10" aria-label="Home"><ArrowLeft className="h-5 w-5" /></Link>
        <Wand2 className="h-5 w-5 text-amber-300" />
        <h1 className="text-lg font-semibold">Visual templates lab</h1>
        <span className="text-sm text-white/50">one picture, moving with the narration</span>
        {run && <span className="ml-auto rounded-full bg-white/10 px-3 py-1 text-sm">spent on this run: <b>{money(spent)}</b></span>}
      </header>

      <div className="grid gap-6 p-6 xl:grid-cols-[400px_1fr]">
        {/* ── left: the board ── */}
        <aside className="space-y-5">
          <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.name} type="button" onClick={() => { setTitle(p.title); setNarration(p.narration); setRun(null); }} className="rounded-full border border-white/15 px-2.5 py-1 text-xs hover:border-amber-300/70 hover:bg-white/5">
                  {p.name}
                </button>
              ))}
            </div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-white/50">Board title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-amber-300" />
            <label className="block text-xs font-semibold uppercase tracking-wide text-white/50">Narration (one sentence per line)</label>
            <textarea value={narration} onChange={(e) => setNarration(e.target.value)} rows={8} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm leading-relaxed outline-none focus:border-amber-300" />
            <button type="button" onClick={plan} disabled={planning} className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-amber-300 disabled:opacity-60">
              {planning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Let the agent plan this board (~{money(PLAN_EST_USD)})
            </button>
            {error && <p className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-200">{error}</p>}
          </section>

          {run && (
            <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-center gap-2 text-sm">
                <Star className="h-4 w-4 text-amber-300" />
                <span>Agent chose <b>{templateSpec(run.plan.template).name}</b></span>
                <span className="ml-auto text-xs text-white/40">{run.plan.style} · {money(run.planCostUsd, 4)}</span>
              </div>
              <p className="text-sm text-white/70">{run.plan.why}</p>
              {run.plan.alternates.length > 0 && <p className="text-xs text-white/50">Also fits: {run.plan.alternates.map((t) => templateSpec(t).name).join(", ")}</p>}
              <table className="w-full text-xs">
                <tbody>
                  {run.sentences.map((s, i) => {
                    const kf = run.plan.keyframes[i];
                    return (
                      <tr key={i} className="border-t border-white/5 align-top">
                        <td className="py-1 pr-2 text-white/40">{i + 1}</td>
                        <td className="py-1 pr-2 text-white/70">{s.length > 70 ? `${s.slice(0, 70)}…` : s}</td>
                        <td className="whitespace-nowrap py-1 font-medium text-amber-200">{kf?.target ?? "whole"}{kf?.target && kf.label === false ? " (no label)" : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <label className="block text-xs font-semibold uppercase tracking-wide text-white/50">Picture prompt (sent to every model; editable)</label>
              <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={savePrompt} rows={7} className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs leading-relaxed outline-none focus:border-amber-300" />
            </section>
          )}

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">Recent runs (free to reopen)</h2>
            <ul className="space-y-1 text-sm">
              {recent.slice(0, 12).map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => openRun(r.id)} className={`w-full truncate rounded px-2 py-1 text-left hover:bg-white/5 ${run?.id === r.id ? "bg-white/10" : ""}`}>
                    {r.title} <span className="text-xs text-white/40">· {templateSpec(r.template as TemplateId).name}</span>
                  </button>
                </li>
              ))}
              {!recent.length && <li className="text-white/40">None yet.</li>}
            </ul>
          </section>
        </aside>

        {/* ── right: models and the player ── */}
        <main className="min-w-0 space-y-6">
          {run && (
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <h2 className="text-sm font-semibold">Image models</h2>
                <button type="button" onClick={() => setChosen(new Set(LAB_IMAGE_MODELS.map((m) => m.key)))} className="text-xs text-white/50 hover:text-white">all</button>
                <button type="button" onClick={() => setChosen(new Set())} className="text-xs text-white/50 hover:text-white">none</button>
                <button
                  type="button"
                  disabled={!pending.length || busy.size > 0}
                  onClick={() => generate(pending.map((m) => m.key))}
                  className="ml-auto flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-amber-300 disabled:opacity-50"
                >
                  {busy.size > 0 ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
                  Draw {pending.length} picture{pending.length === 1 ? "" : "s"} (~{money(estimate, 2)})
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {LAB_IMAGE_MODELS.map((m) => {
                  const img = run.images.find((i) => i.key === m.key);
                  const isBusy = busy.has(m.key);
                  const perLecture = img?.costUsd != null ? PICTURES_PER_LECTURE * (img.costUsd + (img.groundCostUsd ?? GROUNDING_EST_USD)) + PICTURES_PER_LECTURE * PLAN_EST_USD : null;
                  return (
                    <div key={m.key} className={`overflow-hidden rounded-xl border ${selectedKey === m.key ? "border-amber-300" : "border-white/10"} bg-black/30`}>
                      <button type="button" disabled={!img?.file} onClick={() => setSelectedKey(m.key)} className="relative block aspect-[3/2] w-full bg-white/5">
                        {img?.file ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/api/visual-templates-lab?run=${run.id}&file=${img.file}`} alt={m.label} className="h-full w-full object-cover" />
                        ) : isBusy ? (
                          <span className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-white/50" /></span>
                        ) : img?.error ? (
                          <span className="absolute inset-0 overflow-hidden p-3 text-left text-[11px] text-red-300">{img.error}</span>
                        ) : (
                          <span className="absolute inset-0 flex items-center justify-center text-xs text-white/30">not drawn</span>
                        )}
                      </button>
                      <div className="space-y-1 p-2.5 text-xs">
                        <label className="flex items-center gap-2 font-medium">
                          <input type="checkbox" checked={chosen.has(m.key)} onChange={(e) => setChosen((c) => { const n = new Set(c); if (e.target.checked) n.add(m.key); else n.delete(m.key); return n; })} className="accent-amber-400" />
                          <span className="truncate">{m.label}</span>
                        </label>
                        <div className="flex flex-wrap gap-x-3 text-white/50">
                          {img?.file ? (
                            <>
                              <span>{money(img.costUsd, 4)}</span>
                              <span>{(img.ms / 1000).toFixed(0)} s</span>
                              <span className={img.missing.length ? "text-amber-300" : "text-emerald-300"}>parts {img.parts.length}/{img.parts.length + img.missing.length}</span>
                              {perLecture !== null && <span className={perLecture <= LECTURE_PICTURE_BUDGET_USD ? "text-emerald-300" : "text-red-300"}>lecture ≈ {money(perLecture, 2)}</span>}
                            </>
                          ) : (
                            <span>est. {money(m.estUsd)}{m.note ? ` · ${m.note}` : ""}</span>
                          )}
                        </div>
                        {img?.file && <button type="button" disabled={isBusy} onClick={() => generate([m.key])} className="text-white/40 hover:text-white">redraw</button>}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-white/40">
                &ldquo;lecture ≈&rdquo; ={PICTURES_PER_LECTURE} picture boards × (picture + finding its parts) + planning, against the ${LECTURE_PICTURE_BUDGET_USD.toFixed(2)} budget.
              </p>
            </section>
          )}

          {run && selected && timeline && (
            <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex flex-wrap items-center gap-2">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    title={t.look}
                    onClick={() => setTemplate(t.id)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ${activeTemplate === t.id ? "bg-amber-400 font-semibold text-slate-900" : "bg-white/10 hover:bg-white/15"}`}
                  >
                    {run.plan.template === t.id && <Star className="h-3.5 w-3.5" />}
                    {t.name}
                  </button>
                ))}
                <button type="button" onClick={() => setShowBoxes((s) => !s)} className={`ml-auto flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs ${showBoxes ? "bg-cyan-400/20 text-cyan-200" : "bg-white/5 text-white/60"}`}>
                  <Eye className="h-3.5 w-3.5" /> found parts
                </button>
              </div>
              {timeline.fallbackReason && (
                <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                  Playing <b>{templateSpec(timeline.template).name}</b> instead: {timeline.fallbackReason}. Missing: {selected.missing.join(", ") || "none"}.
                </p>
              )}
              <TemplatePlayer
                src={`/api/visual-templates-lab?run=${run.id}&file=${selected.file}`}
                timeline={timeline}
                sentences={run.sentences}
                showBoxes={showBoxes}
                allParts={selected.parts}
                key={`${run.id}|${selected.key}|${timeline.template}`}
              />
              <p className="flex items-center gap-2 text-xs text-white/50">
                <Check className="h-3.5 w-3.5" /> {selected.label} · {templateSpec(timeline.template).look}
              </p>
            </section>
          )}

          {!run && (
            <div className="flex h-80 items-center justify-center rounded-2xl border border-dashed border-white/10 text-sm text-white/40">
              Pick a preset or write a board, then let the agent plan it.
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
