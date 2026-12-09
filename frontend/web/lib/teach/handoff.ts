/**
 * A teacher's planned lesson, carried from /teach (its planning chat) to the lesson builder on the main page, which
 * builds it as usual and then opens the Lesson Studio (components/pages/LearnPage.tsx, teacher build). sessionStorage:
 * this tab only, taken once, forgotten after 30 minutes.
 */
import type { PlannerResult } from "@/lib/planner/types";

const KEY = "aria.teach.build";

/** `voice`: the voice key the lesson is made in (the teacher's own voice, or a teacher's), lib/teach/types.ts lessonVoiceKey. */
export function setTeachBuild(result: PlannerResult, voice?: string | null): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ result, voice: voice ?? null, at: Date.now() })); } catch { /* not carried */ }
}

export function takeTeachBuild(): { planned: PlannerResult; voice: string | null } | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { result?: PlannerResult; voice?: string | null; at?: number };
    return v.result?.slots && typeof v.at === "number" && Date.now() - v.at < 30 * 60_000 ? { planned: v.result, voice: typeof v.voice === "string" ? v.voice : null } : null;
  } catch {
    return null;
  }
}
