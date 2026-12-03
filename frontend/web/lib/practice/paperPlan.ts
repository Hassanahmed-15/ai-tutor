import type { Slot } from "./rules";

/** The paper's plan (lib/practice/blueprint.ts writes it), pure so it is unit-tested (lib/anim/practicePaper.test.ts). */
export type Practice = "numerical" | "mixed" | "written";
export type Blueprint = { practice: Practice; tasks: Map<number, { task: string; calc: boolean }> };

const clip = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The model's plan, held to the rules by code: a known practice kind; one task per slot, none repeated; `numerical`
 * makes every slot a calculation and `written` none. A `mixed` slot keeps the plan's own choice: forcing "explain
 * why…" to be a calculation would contradict its own task.
 */
export function cleanBlueprint(raw: { practice?: unknown; slots?: Array<{ n?: unknown; task?: unknown; calc?: unknown }> }, slots: Slot[]): Blueprint | null {
  const practice: Practice | null = raw.practice === "numerical" || raw.practice === "mixed" || raw.practice === "written" ? raw.practice : null;
  if (!practice) return null;
  const tasks = new Map<number, { task: string; calc: boolean }>();
  const seen = new Set<string>();
  for (const s of slots) {
    const row = (raw.slots ?? []).find((r) => Number(r.n) === s.n);
    const task = clip(row?.task, 160);
    const key = task.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!task || seen.has(key)) continue;
    seen.add(key);
    tasks.set(s.n, { task, calc: practice === "numerical" ? true : practice === "written" ? false : row?.calc === true });
  }
  return { practice, tasks };
}

/** The slots with their planned skill. */
export function withTasks(slots: Slot[], blueprint: Blueprint | null): Slot[] {
  if (!blueprint) return slots;
  return slots.map((s) => {
    const t = blueprint.tasks.get(s.n);
    return t ? { ...s, task: t.task, calc: t.calc } : { ...s, calc: blueprint.practice === "numerical" };
  });
}
