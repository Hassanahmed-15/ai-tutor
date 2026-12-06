/**
 * A PLANNER REPLY, CHECKED BEFORE THE PAGE USES IT (QA 2026-11-30: seven out-of-shape replies — options not a list,
 * a null option, a ready card with no summary, `slots: null`… — replaced the whole app with "This page couldn't
 * load"). The server already validates what it sends; this is the page's own guard, for a proxy's or an old server's
 * reply, and for a chat kept in sessionStorage by an older version. Pure: relative imports, so node --test loads it.
 */
import { cleanCard, cleanPartChecks } from "../../lib/planner/card";
import { cleanSlots } from "../../lib/planner/worksheet";
import { CHIP_ABOUTS, type Attachment, type ChipAbout, type PlannerMode, type PlannerOption, type PlannerSlots, type PlannerTurnResponse, type PlannerUi } from "../../lib/planner/types";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** At most this many chips (QA: 17 rendered); the card's own longest question (topics) has 12. */
export const MAX_CHIPS = 12;
export const CHIP_LABEL_MAX = 120;
export const CHIP_DESCRIPTION_MAX = 240;

export class PlannerReplyError extends Error {}

function cleanOptions(v: unknown): PlannerOption[] {
  const out: PlannerOption[] = [];
  for (const o of Array.isArray(v) ? v : []) {
    if (!isRec(o)) continue;
    // A chip with no label is dropped (QA: an empty, clickable chip).
    const label = str(o.label, CHIP_LABEL_MAX);
    if (!label) continue;
    const description = str(o.description, CHIP_DESCRIPTION_MAX);
    const value = str(o.value, 200);
    out.push({ label, ...(description ? { description } : {}), ...(value ? { value } : {}) });
    if (out.length >= MAX_CHIPS) break;
  }
  return out;
}

/** Her one interactive piece, or nothing when it cannot be drawn. */
export function cleanUi(v: unknown): PlannerUi | undefined {
  if (!isRec(v)) return undefined;
  if (v.kind === "options") {
    const options = cleanOptions(v.options);
    if (!options.length) return undefined;
    const about = (CHIP_ABOUTS as string[]).includes(String(v.about)) ? (v.about as ChipAbout) : undefined;
    return { kind: "options", question: str(v.question, 200), options, ...(v.multi === true ? { multi: true } : {}), allowOther: v.allowOther !== false, ...(about ? { about } : {}) };
  }
  if (v.kind === "upload") {
    const accept = (Array.isArray(v.accept) ? v.accept : []).filter((x): x is "file" | "phone" => x === "file" || x === "phone");
    const purpose = (["teach-from", "example-questions", "answers"] as const).find((p) => p === v.purpose) ?? "teach-from";
    return { kind: "upload", prompt: str(v.prompt, 200) || "Add your pages", accept: accept.length ? [...new Set(accept)] : ["file", "phone"], purpose };
  }
  if (v.kind === "ready") return { kind: "ready", summary: str(v.summary, 1200) || "Your plan is ready." };
  return undefined;
}

function cleanAttachment(v: unknown): Attachment | null {
  if (!isRec(v)) return null;
  const id = str(v.id, 80);
  const kind = (["pdf", "pptx", "photos", "notes"] as const).find((k) => k === v.kind);
  if (!id || !kind) return null;
  const purpose = (["teach-from", "example-questions", "answers"] as const).find((p) => p === v.purpose);
  const sections = Array.isArray(v.sections) ? v.sections.filter((s): s is string => typeof s === "string").slice(0, 24) : [];
  const pageCount = typeof v.pageCount === "number" && v.pageCount > 0 ? Math.round(v.pageCount) : undefined;
  return {
    id,
    kind,
    name: str(v.name, 160) || "Your file",
    ...(str(v.documentId, 80) ? { documentId: str(v.documentId, 80) } : {}),
    ...(pageCount ? { pageCount } : {}),
    ...(str(v.title, 200) ? { title: str(v.title, 200) } : {}),
    ...(sections.length ? { sections } : {}),
    ...(str(v.digest, 3000) ? { digest: str(v.digest, 3000) } : {}),
    ...(str(v.excerpt, 8000) ? { excerpt: str(v.excerpt, 8000) } : {}),
    ...(purpose ? { purpose } : {}),
  };
}

/** The plan as the page keeps it: the server's validator, run again (it is pure), with the card's queue. */
export function cleanPlannerSlots(v: unknown, mode: PlannerMode, fallback?: PlannerSlots): PlannerSlots {
  if (!isRec(v)) return fallback ?? { mode };
  const slots = cleanSlots(v, { mode });
  const card = cleanCard(v.card);
  // The parts' checks Aria offered as chips (code-set) travel with the plan, so a ticked part is checked next turn.
  const partChecks = cleanPartChecks(v.partChecks);
  return { ...slots, ...(card ? { card } : {}), ...(partChecks.length ? { partChecks } : {}) };
}

/**
 * The reply, made safe to draw. Throws PlannerReplyError when there is nothing usable at all (no words and no piece),
 * so the page shows "Try again" instead of a blank turn.
 */
export function cleanPlannerResponse(raw: unknown, mode: PlannerMode, prev: PlannerSlots): PlannerTurnResponse {
  if (!isRec(raw)) throw new PlannerReplyError("Aria's reply didn't come through. Please try again.");
  const reply = str(raw.reply, 2000);
  const ui = cleanUi(raw.ui);
  if (!reply && !ui) throw new PlannerReplyError("Aria's reply didn't come through. Please try again.");
  const attachments = Array.isArray(raw.attachments) ? raw.attachments.map(cleanAttachment).filter((a): a is Attachment => Boolean(a)) : undefined;
  return {
    reply,
    ...(ui ? { ui } : {}),
    slots: cleanPlannerSlots(raw.slots, mode, prev),
    missing: Array.isArray(raw.missing) ? raw.missing.filter((m): m is string => typeof m === "string") : [],
    costUsd: typeof raw.costUsd === "number" && Number.isFinite(raw.costUsd) ? raw.costUsd : 0,
    ...(attachments?.length ? { attachments } : {}),
  };
}
