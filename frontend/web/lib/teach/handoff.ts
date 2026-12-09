/**
 * A teacher's planned lesson, carried from /teach (its planning chat) to the lesson builder on the main page, which
 * builds it as usual and then opens the Lesson Studio (components/pages/LearnPage.tsx, teacher build). sessionStorage:
 * this tab only, taken once, forgotten after 30 minutes.
 */
import type { PlannerResult } from "@/lib/planner/types";

const KEY = "aria.teach.build";

export function setTeachBuild(result: PlannerResult): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ result, at: Date.now() })); } catch { /* not carried */ }
}

export function takeTeachBuild(): PlannerResult | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { result?: PlannerResult; at?: number };
    return v.result?.slots && typeof v.at === "number" && Date.now() - v.at < 30 * 60_000 ? v.result : null;
  } catch {
    return null;
  }
}
