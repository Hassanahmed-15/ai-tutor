import "server-only";
import { client as canvasClient, jsonCall, PLAN_MODEL } from "@/lib/canvas/generate";
import { INTAKE_PROMPT, sanitizeIntake, type IntakePart } from "@/lib/intake";
import { buildTeachingPolicy, policyForQuestions } from "@/lib/teachingPolicy";
import type { StudentCard } from "@/lib/studentCard";

/**
 * THE INTAKE'S PARTS, written once for whoever asks: /api/plan-lesson mode "intake" (the planning card) and the
 * chat planner's topic_parts tool (lib/planner/server.ts). Moved here unchanged from the route (2026-11-29), so the
 * two can never drift. lib/intake.ts has why the parts exist and how the answers become the profile.
 */
export type IntakePartsInput = {
  topic: string;
  /** The student's own words, when they differ from the topic. */
  request?: string;
  card: StudentCard | null;
  /** A document's own parts (headings, syllabus points), in order. */
  given?: string[];
  /** The planning-sized summary of the uploaded document, when there is one (plan-lesson summarizeSourceDocumentForPlanning). */
  documentSummary?: string | null;
  /** The lesson sticks strictly to the document. */
  strict?: boolean;
  /** The student asked ONE question about the document. */
  question?: boolean;
  /** The level or exam the student named for THIS lesson (the chat planner); it wins over the profile's level. */
  level?: string;
};

export async function writeIntakeParts(input: IntakePartsInput): Promise<{ parts: IntakePart[]; costUsd: number }> {
  const { topic, card } = input;
  const request = input.request ?? "";
  const given = input.given ?? [];
  const hasDocument = Boolean(input.documentSummary);
  // A level named for this lesson that is not the profile's: the parts are written for it, not for the profile's.
  const namedLevel = input.level?.trim() && input.level.trim().toLowerCase() !== (card?.level ?? "").toLowerCase() ? input.level.trim() : "";
  const wording = namedLevel
    ? `\nWord the parts and checks for a student at ${namedLevel} level: only what that level's syllabus covers, in words such a student uses, keeping the topic's real key terms.`
    : card ? policyForQuestions(buildTeachingPolicy(card)) : "\nThe student's level is not known: word the parts and checks so a 13-year-old could follow them, keeping the topic's real key terms where they are needed.";
  const level = namedLevel ? `\nThe student: ${namedLevel}.` : card?.level ? `\nThe student: ${card.level}.` : "";
  // A document's sections are the parts. More than six are grouped HERE, in order, into at most
  // six runs of neighbours: asked to group 20 sections itself, the model dropped half the
  // document (water, flowers, pollination; probe 2026-10-20). The model only names each group.
  const groups = groupSections(given, 6);
  const fromSource = !groups.length
    ? ""
    : `\nUSE EXACTLY THESE ${groups.length} PARTS, in this order (each is what that part of the lesson will teach; name each with a short label in the student's words that covers ALL of its sections, never add, drop or merge one): ${groups.map((g, i) => `${i + 1}. ${g.join("; ")}`).join(" | ")}`;
  const strict = input.strict === true && hasDocument ? "\nEvery check must be answerable from the document's own words: ask only what it says." : "";
  // A QUESTION asked of a reference PDF (owner, 2026-10-27): its parts are what the answer needs, never the
  // document's other sections — the lecture answers only the question, and is built from these marks.
  const asked = input.question === true && hasDocument && !given.length;
  const questionParts = asked ? "\nThe student asked ONE QUESTION about their document (\"What the student asked\" above). The parts are ONLY what the answer to it needs, 2 to 5 of them, in learning order: the ideas it stands on first, then the answer's own steps. Never a part for the document's other sections." : "";
  // A check is read WITHOUT the document in front of the student ("Which two roles are named?" made
  // no sense; probe 2026-10-20): it asks about the subject itself, plainly, and every option is true to it.
  const standalone = hasDocument ? "\nEach check must make sense on its own, without the document in front of the student: about the subject itself, never \"named\", \"shown\", \"listed\", \"in the text\" or \"the activity\". Every right option must be exactly true (you look at pollen grains WITH a microscope; you do not collect a microscope)." : "";
  // A TYPED PROMPT'S CARD READS LIKE CLAUDE'S (owner, 2026-10-23): every part has a one-line "about"
  // shown under it, and a check names its subject — "Which item comes out first?" left the student
  // asking "first out of what?" (professor's review, 2026-10-20). Document lessons keep their prompt.
  const typedCard = hasDocument ? "" : "\nEVERY PART ALSO HAS AN \"about\" — so each part is {\"label\": string, \"about\": string, \"check\": {...}}, where \"about\" is at most 9 plain words saying what that part is (it is shown under the label: \"BFS traversal\" → \"visiting vertices level by level with a queue\"). Never leave \"about\" out. Every check question NAMES WHAT IT IS ABOUT, so it reads on its own: \"In BFS, which vertex leaves the queue first?\", never \"Which item comes out first?\"; \"In a bipartite graph, where can an edge go?\", never \"Where can it go?\".";
  // The planning model, not the small one: a "right" answer that is wrong tells a student who
  // knows the part that they do not (the small model said electrolysis breaks down "water";
  // probe 2026-10-20). Started early by the page, so its few seconds are mostly hidden.
  const { json, costUsd } = await jsonCall(canvasClient(), PLAN_MODEL, INTAKE_PROMPT, `Topic: "${topic}"${request && request.toLowerCase() !== topic.toLowerCase() ? `\nWhat the student asked: "${request}"` : ""}${level}${wording}${fromSource}${questionParts}${strict}${standalone}${typedCard}${hasDocument && (given.length || asked) ? `\n\nThe document (for the checks):\n${(input.documentSummary ?? "").slice(0, 6000)}` : ""}`, 1800);
  const named = sanitizeIntake(json);
  // A document's parts are exactly its groups: if the model named fewer, the missing ones keep
  // their first section's heading (unchecked) so no page is left out of what the student is asked.
  const parts = groups.length && named.length !== groups.length
    ? groups.map((g, i) => named[i] ?? { id: `part-${i + 1}`, label: g[0].slice(0, 48), check: null })
    : named;
  return { parts, costUsd };
}

/** Sections into at most `max` runs of neighbours, in order, as even as possible (lib/intake.ts). */
export function groupSections(sections: string[], max: number): string[][] {
  if (sections.length <= max) return sections.map((s) => [s]);
  const size = sections.length / max;
  return Array.from({ length: max }, (_, i) => sections.slice(Math.round(i * size), Math.round((i + 1) * size))).filter((g) => g.length);
}
