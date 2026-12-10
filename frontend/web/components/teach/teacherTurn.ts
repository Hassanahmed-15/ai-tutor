"use client";

import { PlannerCallError } from "@/components/planner/api";
import type { PlannerTurnRequest, PlannerTurnResponse, TurnFn } from "@/components/planner/types";

/**
 * The planning chat's turn in TEACHER MODE: the shared ChatPlanner's `turn` prop pointed at the teacher-only route
 * (app/api/teach/planner/turn), so Aria plans with a teacher for their class. The student app keeps its default turn.
 */
export const teacherTurn: TurnFn = async (request: PlannerTurnRequest, opts): Promise<PlannerTurnResponse> => {
  let res: Response;
  try {
    res = await fetch("/api/teach/planner/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request), signal: opts?.signal });
  } catch (e) {
    if (opts?.signal?.aborted) throw e;
    throw new PlannerCallError("I can't reach Aria right now. Check your internet connection and try again.");
  }
  if (res.status === 401) throw new PlannerCallError("Please sign in again to keep planning.", false);
  if (!res.ok) {
    const said = await res.json().then((d: { error?: unknown }) => (typeof d?.error === "string" ? d.error : "")).catch(() => "");
    throw new PlannerCallError(said || "Aria couldn't answer just now. Please try again.");
  }
  try {
    return (await res.json()) as PlannerTurnResponse;
  } catch {
    throw new PlannerCallError("Aria's reply didn't come through. Please try again.");
  }
};
