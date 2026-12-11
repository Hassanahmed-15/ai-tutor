import { keepSearchedCells, narratedStructureMismatch, repairPositionalIds, structureStateMismatch } from "./structure";
import { missingStackProblem } from "./callStack";
import { isLabLookTopic } from "./subjectLook";
import { checkNumbers } from "./numberCheck";
import { boardWorkingLines, workingLineIssues } from "./wordingChecks";
import { asCodeLesson, asMathsOrCs, plannedSubject } from "./lessonSubject";
import { domainIsCs, domainIsLab, type SubjectDomain } from "./subjectDomain";
import { repairEquationOrder } from "./equationRepair";
import { SKETCH_GUIDE } from "./sketch";
import { SEQUENCE_GUIDE, takeSequenceProblem } from "./sequence";
import { GANTT_GUIDE, MAPPING_GUIDE, MEMORY_GUIDE, OS_SEQUENCE_HINT, STATES_GUIDE, takeOsProblem } from "./osDiagrams";
import "server-only";
import type { SuprnotesLessonInput } from "../suprnotes";
import { pdfFigurePicture } from "./pdfFigurePicture";
import { complexNumbersIn } from "../figures/components/argand";

import { createHash, randomBytes } from "node:crypto";
import OpenAI from "openai";
import type { Beat } from "../lessonContent";
import { costFor } from "../modelPricing";
import { ILLUSTRATION_STYLE_VERSION, illustrationImageModel, pictureSubject } from "../illustratedBoard";
import { isPlainTextbookPicture, pictureMotionFor, pictureTemplatesOn, ruleTemplate } from "./pictureMotion";
import { choosePictures, pictureAgentOn } from "./pictureAgent";
import { boardDirectorOn, directBoards } from "./boardDirector";
import { addIntroBoard, introBoardOn } from "./introBoard";
import { DRAWABLE_STAGES, boardTemplatesOn, finalizeTemplate } from "./boardTemplates";
import { inkCoverage, pictureInk } from "./pictureInk";
import { splitNarrationSentences } from "../narrationText";
import { checkVectorDiagram, textbookDiagram } from "./textbookDiagram";
import { partNameKey, withMandatoryLabels } from "./labelPolicy";
import { layoutPanel, takeLayoutDrops } from "./layout";
import { takeLabelMismatches } from "./labelMatch";
import { takeFigureCutItems } from "../figures/cuts";
import { dropCrossingArrows } from "./layoutQa";
import { recapTour, unifyConceptColours } from "./lessonPasses";
import { CANVAS_PLAN_PROMPT, CANVAS_SPEC_PROMPT } from "./prompts";
import { canvasSentences, validatePlan, withRefresherOnlyIfOffered } from "./plan";
import { type CanvasBoardOp, type CanvasBoardSpec, type CanvasPlanBeat, type FigureStage, type IllustrationStage } from "./types";
import { slug, trimToFit, validateCanvasSpec, validationCutItems } from "./validate";
import { fittedNote } from "../text/fit";
import { fallbackSpec } from "./fallback";
import { pictureFoundImage } from "./boardImages";
import { figureComponent, figureFor } from "../figures/registry";
import { classifyInstructionalTask } from "./instructionalTask";
import { foreignFigureWords } from "../figures/foreignText";
import { functionGraphProblem } from "../figures/components/functionGraph";
import { textCollisions } from "../diagrams/clutter";
import { compileDiagram } from "../diagrams/render";
import { vectorDiagram } from "../diagrams/grammarWrite";
import type { FigureDrawing } from "../figures/types";
import { DRAWN_GUIDE, drawnFigure } from "../figures/drawn";
import { findLibraryFigure, libraryAssetTitle, libraryStageAsset } from "../figures/library";
import type { FigureComponent } from "../figures/types";
import { loadSharedCanvasImage, loadSharedDiagramRecord, saveCanvasImage, saveCanvasLecture, saveSharedCanvasImage, saveSharedDiagramRecord, type CanvasLecture } from "./store";
import { boardStructureProblem, dsaTeachingProblem, heapRepairHint, isDataStructureTopic, rotationRepairHint, takeDroppedOps, withoutStructure } from "./structure";
import katex from "katex";
import { mathifyBoard } from "./mathNotes";
/** A LaTeX string KaTeX can typeset (a note that cannot stays as text). */
const rendersAsTex = (tex: string): boolean => { try { katex.renderToString(tex, { throwOnError: true }); return true; } catch { return false; } };
import { modPowProblem } from "./csLessons";
import { traceGate } from "./traceAgreement";
import { anchorTraceNotes, claimedLinksProblem, continuedCodeProblem, crowdedStepsProblem, csPictureRule, removeCutNodes, retargetLineReferences, exampleProblem, hardcodedResultProblem, isCodeNote, isTypedDsaTopic, isTypedOsTopic, parentForestProblem, placeholderProblem, pointerNameProblem, protocolStartProblem, repairFromExample, structureChangeProblem, syncProblem, type EarlierStructure } from "./csLessons";
import { dropBrokenRows, equationProblem, normalizeMath, orderNotesAsSaid, repeatsWorking, revealNotesWhenSaid, tidyNotes, withResultNotes } from "./equationCheck";
import { MATHS_CHECK_MODEL, mathsCheck, mathsFixes, patchNarration, type ExaminerSubject, type MathsProblem } from "./mathsCheck";
import { alignNotesWithStructure, applyExaminerFixes } from "./boardFacts";
import { isMissingLine, writeMissingLines } from "./writeMissing";
import { codeSyncIssues, fixLineReferences } from "./codeSync";
import { createOpenAI } from "../openaiClient";
import { visualContractIssues } from "../curriculum/visualContract";
import { applyLessonVisualPolicy, labelledFigureParts, LIFE_SCIENCE, photographic, PHYSICAL, pictureRequestProblem, VECTOR_FORM } from "./visualPolicy";
import { DIAGRAM_GUIDE, acceptDiagram } from "../diagrams/write";
import { diagramCacheKey } from "../diagrams/cache";
import { componentFitsSubject, hasVisualForm, isGeometryOrMechanics, isRealProcess, needsVectorDiagram } from "../diagrams/visualForm";
import { dropContradictingPoints } from "./graphCheck";
import { auditBoardForRelease, figureDataIssues } from "./releaseAudit";
import { applyReviewWording, BOARD_REVIEW_PROMPT, boardReviewRequest, clearWrongNotes, notesCalledWrong, parseBoardReview, wrongNoteKey, type BoardReview } from "./boardReview";
import { deferRevealLeaks, teachingCycleIssues } from "./predict";
import { alignToNarration, anchorNotes, releaseFirstSentence, unshownSentences } from "./narrationSync";
import { coursePicture, coursePicturesOn, CoursePictureError } from "./coursePicture";
import { withBoardWriting, withCoursePicture, type CourseBoardContext } from "./coursePicturePrompt";
import { mathsPicture, MathsPictureError, mathsPicturesOn, withMathsPicture } from "./mathsPicture";
import { mathsBoardContext, withMathsBoardWriting, type MathsBoardContext } from "./mathsPicturePrompt";
import { labVisualsOn } from "./labVisuals";
import { isCourseMaths, MATHS_STEP_FIELDS, mathsLikeCoursesOn } from "./mathsCourse";
import { withLabDrawing } from "./labDrawing";
import { courseCodeDiagramsOff, offInCourses } from "./courseFigures";


export type { CanvasLecture };

/**
 * A CANVAS LECTURE, end to end: topic → plan (scripts + stages) → one spec per board, in parallel →
 * pictures for illustration boards → Beat[] the ordinary LessonPlayer plays.
 *
 * Measured shape of the cost: the plan is one call; every board is one small JSON call (seconds, not
 * the minutes a generated React board takes); an illustration adds a picture (~20 s) and a locate
 * pass. Lectures and pictures are saved per student (lib/canvas/store.ts), so a replay costs nothing.
 *
 * THE TIME BUDGET. Azure Container Apps ends any request at ~240 s, and the whole lecture is made in
 * one streamed request. Measured runs took 64-154 s; the budget below keeps the slow tail inside the
 * limit by dropping OPTIONAL work as it runs short — a spec retry, a redrawn picture, the second
 * look at a picture's points — never a board.
 */

export const PLAN_MODEL = process.env.CANVAS_PLAN_MODEL ?? "gpt-5.6-luna";
const SPEC_MODEL = process.env.CANVAS_SPEC_MODEL ?? "gpt-5.6-luna";
const BUDGET_MS = Number(process.env.CANVAS_BUDGET_MS) || 195_000;

/**
 * HOW A DATA-STRUCTURES BOARD TEACHES (typed-prompt lessons; owner, 2026-10-23: "a bipartite lecture
 * without a single bipartite graph", "the linked-list board made no sense"). Taken from how DSA is
 * taught well: VisuAlgo (states in colour with a legend, the code lit beside the structure), Python
 * Tutor (one executed line per step; variables on one side, the structure with its arrows — null
 * included — on the other) and textbook figures (one small example, the same one throughout).
 */
export const TYPED_DSA_RULES = [
  `THIS BOARD TEACHES A DATA STRUCTURE OR ALGORITHM. Draw the structure itself in "structure" — a graph for BFS/DFS/bipartite/shortest paths, a list for linked lists, a tree for BST/heap — and change it step by step as Aria speaks:`,
  `- ONE SMALL EXAMPLE: 4 to 7 nodes with short values (letters A–G or small numbers, at most 4 characters — never city or person names), the same example the earlier boards used (it is named in this board's brief).`,
  `- A graph is undirected unless the lesson is about directed graphs (then "variant": "directed").`,
  // Dijkstra's weights were said aloud and never drawn (CS rating run, 2026-10-24).
  `- A WEIGHTED graph shows every weight on its edge: each edge carries "label" with its weight ({"from": "a", "to": "b", "label": "4"}), and a link added later does too ({"op": "link", "from", "to", "label": "4"}). The weights are the same on every board.`,
  `- ONE CHANGE PER STEP: one vertex coloured, one pointer moved, or one link turned — and each step's "lines" are only the 1–2 lines that just did it. Never put a whole loop body in one step.`,
  `- TWO-COLOURING / SETS: {"op": "group", "id", "group": 0 or 1} puts a vertex in Set A (0, drawn blue) or Set B (1, drawn orange) with a legend — use it on the sentence that colours the vertex. A same-set edge found is {"op": "edge", "from", "to", "as": "conflict"} (drawn red); a BFS/DFS tree edge is {"op": "edge", "from", "to", "as": "tree"} (drawn bold).`,
  `- NULL IS DRAWN: a pointer set to None/null is {"op": "point", "name", "to": null} — shown as "prev → null". In a list, {"op": "link", "from", "to"} replaces the node's next link, so the student watches each arrow turn.`,
  `- THE STRUCTURE CHANGES AS ARIA SAYS IT: a deletion removes the node ({"op": "remove", "id"}) or unlinks it on the sentence that deletes it; a child taking its parent's place is {"op": "link", "from": grandparent, "to": child, "side"}; an insertion is {"op": "add", "id", "value", "parent", "side"}. Colouring a node is not deleting it.`,
  `- A TRAVERSAL IS SHOWN, never listed: real code (recursive or with a stack/queue), one node visited per step ({"op": "mark", "as": "visit"}, then "done"), the output list growing in the variables panel ("out": "[1, 3, 4]"). Never write the answer as a list in the code.`,
  `- POINTER NAMES at most 9 characters ("curr", "parent", "succ", "succ_par"), so the tag never covers the next node.`,
  // A heap's nodes named after their values ("n10") were read as values after a swap had moved them (max-heap
  // lecture, 2026-10-25): the writer and the review both lost track, and correct sift-downs were rejected.
  `- A HEAP is a "tree" with "variant": "heap" whose node ids are POSITIONS — "p0" the root, "p1" and "p2" its children, "p3"… in level order — never values. {"op": "swap", "a": "p0", "b": "p1"} exchanges the VALUES at two positions; the nodes stay. Sift down until the parent is ≥ both children (max-heap): every swap, each on its own step. In heap sort, the root swaps with the last heap position and that position is then marked "done" (sorted).`,
  `- THE VARIABLES PANEL ("state") holds at most 4 variables over the WHOLE board — only scalars and the queue/stack, each value at most 28 characters ("[B, C]"). Colours, sets, visited marks and links are shown ON the structure — never written there as a dictionary; a distance table goes on its own board or into the narration, never as a long dict in the panel.`,
  `- CODE: Python unless another language was asked for; lines at most 56 characters (break a longer statement inside its brackets); "reveal": "build".`,
  `The stage looks like this (fill it with THIS board's structure, values and lines):`,
  `{"kind": "code", "language": "python", "reveal": "build", "lines": ["color[start] = 0", "queue = [start]", "while queue:", "    v = queue.pop(0)", "    for w in graph[v]:", "        if w not in color:", "            color[w] = 1 - color[v]", "            queue.append(w)"], "structure": {"kind": "graph", "nodes": [{"id": "a", "value": "A"}, {"id": "b", "value": "B"}, {"id": "c", "value": "C"}, {"id": "d", "value": "D"}], "edges": [{"from": "a", "to": "b"}, {"from": "a", "to": "c"}, {"from": "b", "to": "d"}, {"from": "c", "to": "d"}]}, "steps": [{"s": 1, "lines": [1, 2], "state": {"queue": "[A]"}, "ops": [{"op": "group", "id": "a", "group": 0}]}, {"s": 2, "lines": [4], "state": {"queue": "[]", "v": "A"}, "ops": [{"op": "point", "name": "v", "to": "a"}, {"op": "mark", "id": "a", "as": "visit"}]}, {"s": 3, "lines": [7], "state": {"queue": "[B]", "v": "A"}, "ops": [{"op": "group", "id": "b", "group": 1}, {"op": "edge", "from": "a", "to": "b", "as": "tree"}]}]}`,
];

/**
 * The same rules for a CS PDF used as a reference (owner, 2026-10-27: its AVL lecture drew circles in a free
 * sketch where a typed lecture draws the tree): the document's example and its own code, and rotations shown
 * as the re-links they are.
 */
export const DOCUMENT_DSA_RULES = [
  ...TYPED_DSA_RULES.flatMap((line) =>
    line.startsWith("- ONE SMALL EXAMPLE")
      ? [`- THE DOCUMENT'S EXAMPLE: the values and links its figure uses (named in this board's brief), the same example the earlier boards used; values at most 4 characters.`]
      : line.startsWith("- CODE:")
      ? [`- CODE: the document's own listing, copied exactly in its own language ("language" is that language), as the lines about the document say — never rewritten in Python; "reveal": "build".`]
      : line.startsWith("The stage looks like this")
      ? [
          `- A ROTATION IS DRAWN AS IT HAPPENS, on the sentence that says it: {"op": "link", "from": child, "to": parent, "side"} moves the child up into its parent's place (the parent hangs below it on that side), and {"op": "link", "from": parent, "to": movedSubtree, "side"} gives the parent the child's inner subtree — both in the SAME step's "ops". A double rotation is two rotations, each on its own step. The node whose balance breaks is marked first ({"op": "mark", "id", "as": "compare"}), on a tree that really is out of balance.`,
          line,
        ]
      : [line],
  ),
];

/** Time left before the lecture must be finished, for this generation. */
export type Clock = { left: () => number };

export type { CanvasPlanBeat };
export { canvasSentences, validatePlan } from "./plan";

export type CanvasProgress = { step: string; detail?: string };


export function client(): OpenAI {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  return createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

export function bounded<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export async function jsonCall(openai: OpenAI, model: string, system: string, user: string, maxTokens: number): Promise<{ json: unknown; costUsd: number }> {
  const res = await openai.chat.completions.create({
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_object" },
    max_completion_tokens: maxTokens,
    reasoning_effort: "low",
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  const costUsd = costFor(model, res.usage);
  const text = res.choices[0]?.message?.content ?? "";
  try {
    return { json: JSON.parse(text), costUsd };
  } catch {
    throw Object.assign(new Error(`model returned invalid JSON (${text.length} chars, finish=${res.choices[0]?.finish_reason})`), { costUsd });
  }
}

/* ── one board ────────────────────────────────────────────────────────────────────────────── */

/** Words that mean "this turns into that" — a board where a morph IS the explanation. */
const CHANGE_OF_STATE = /\b(melt|boil|freez|evaporat|condens|sublimat|becom|turn(?:s|ed|ing)? into|transform|convert|chang(?:e|es|ed|ing) into|grow(?:s|n)? into|split(?:s)? into|break(?:s)? down into)/i;

function specUserPrompt(topic: string, plan: CanvasPlanBeat[], beat: CanvasPlanBeat, lastError?: string, extra: string[] = [], vector?: FigureDrawing): string {
  const index = plan.indexOf(beat);
  const sentences = canvasSentences(beat.script);
  const outline = plan.map((b) => `${b.id}. ${b.title} (${b.stage})${b.id === beat.id ? "   ← THIS BOARD" : ""}`).join("\n");
  const previous = plan[index - 1];
  const parent = beat.inside ? plan.find((b) => b.id === beat.inside!.beat) : undefined;
  const lines = [
    `Lesson: ${topic}`,
    `Outline:\n${outline}`,
    "",
    `THIS BOARD: ${beat.id} — ${beat.title}`,
    `Stage: ${beat.stage}`,
    `What it shows: ${beat.brief}`,
    `Its objects (use these as element ids, and on a figure board label every one as a part): ${beat.objects.join(", ") || "(none named)"}`,
    ...(beat.stage === "figure" && beat.figure && figureComponent(beat.figure) ? [figureBrief(figureComponent(beat.figure)!)] : []),
    ...(beat.stage === "equation" && beat.figure && figureComponent(beat.figure) ? [workingFigureBrief(figureComponent(beat.figure)!)] : []),
    ...(beat.figure === "electromagnetism" && /\btransformers?\b|\bturns ratio\b|\bstep[- ](up|down)\b/i.test(`${beat.title} ${beat.brief} ${beat.script}`) ? [`This board is a TRANSFORMER: params.device MUST be "transformer" (never solenoid). Set np, ns and vp; code computes Vs = Vp × Ns / Np. Label primary-coil, secondary-coil and core.`] : []),
    ...(beat.figure === "coordinateGrid" && /\btransform/i.test(`${beat.title} ${beat.brief}`) ? [`This board is a GEOMETRIC TRANSFORMATION: give shape vertices and transform (reflection, rotation, translation or enlargement). Code computes A′B′C′.`] : []),
    ...(beat.stage === "figure" && beat.figure === "library" && beat.figureAsset ? [libraryBrief(libraryStageAsset(beat.figureAsset.id) ?? beat.figureAsset)] : []),
    ...(beat.stage === "figure" && beat.figure === "drawn" && vector ? [vectorBrief(vector)] : []),
    ...(beat.stage === "figure" && beat.figure === "drawn" && !vector ? [`FIGURE BOARD — draw the textbook diagram of what this board teaches (${beat.brief || beat.title}). ${DRAWN_GUIDE} Label 3-6 parts the narration names, each revealed ("s") on the sentence that first names it; cues point at part ids.`] : []),
    ...(beat.stage === "diagram" ? [DIAGRAM_GUIDE, `Draw the standard textbook diagram for: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "sketch" ? [SKETCH_GUIDE, `Draw this board as a sketch: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "sequence" ? [SEQUENCE_GUIDE, `Draw this board as a message sequence: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "sequence" && isTypedOsTopic([topic, ...plan.map((b) => b.title)].join(" ")) ? [OS_SEQUENCE_HINT] : []),
    ...(beat.stage === "states" ? [STATES_GUIDE, `Draw this board as a state diagram: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "memory" ? [MEMORY_GUIDE, `Draw this board as a memory layout: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "gantt" ? [GANTT_GUIDE, `Draw this board as a Gantt chart: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "mapping" ? [MAPPING_GUIDE, `Draw this board as a mapping: ${beat.brief || beat.title}.`] : []),
    ...(beat.stage === "flow" && /\bcycle\b/i.test(`${beat.title} ${beat.brief}`) ? [`This board is a CYCLE: use "arrangement": "cycle", with an arrow from the last stage back to the first.`] : []),
    ...(beat.requiredVisual?.mustShow.length ? [`The syllabus requires this board to visibly show: ${beat.requiredVisual.mustShow.join("; ")}. Each must be a drawn, labelled element, not only spoken.`] : []),
    `Narration, numbered (${sentences.length} sentences, s = 0 to ${sentences.length - 1}):`,
    ...sentences.map((s, i) => `[${i}] ${s}`),
    "",
    previous ? `The previous board (${previous.id}, "${previous.title}") drew: ${previous.objects.join(", ") || "nothing named"}.` : "This is the first board.",
    beat.carry.length ? `"carry": ${JSON.stringify(beat.carry)} — these fly across from the previous board; draw them on this board with exactly these ids.` : `"carry": [].`,
    parent ? `"inside": {"beat": "${parent.id}", "id": "${beat.inside!.object}"} — this board is a close-up inside the ${beat.inside!.object} on board ${parent.id}.` : `"inside": null.`,
    beat.interaction === "try"
      ? `"interaction": a "try" interaction is REQUIRED on this board, and the stage must react to its variables.`
      : beat.interaction
        ? `"interaction": a "${beat.interaction}" interaction is REQUIRED on this board.`
        : `"interaction": null.`,
    ...(mathsLikeCoursesOn() && isCourseMaths(beat) && beat.stage === "equation" ? [MATHS_STEP_FIELDS] : []),
    `"overview": ${beat.overview}.`,
    ...(beat.boardNotes?.length && beat.stage !== "exam" ? [`"notes": [] — the notes column is written for you from what Aria says, sentence by sentence; put everything else in the stage.`] : []),
    ...(CHANGE_OF_STATE.test(`${beat.title} ${beat.brief} ${beat.script}`) && (beat.stage === "flow" || beat.stage === "scene")
      ? [`This board is about something TURNING INTO something else: the element that changes MUST carry "becomes" on the sentence where it changes.`]
      : []),
    ...(beat.overview ? [`This is the recap. Earlier boards you can "visit": ${plan.slice(0, index).map((b) => `${b.id} "${b.title}"`).join(", ")}.`] : []),
    ...extra,
  ];
  if (lastError) lines.push("", `Your previous answer could not be used: ${lastError}. Return a complete, valid board.`);
  return lines.join("\n");
}

/**
 * The board writer's instructions for a library diagram (lib/figures/library.ts): a real textbook
 * diagram with its own words taken off. The model chooses which parts to label and how to name them;
 * the anchors are the diagram's own, filled in by the server.
 */
function libraryBrief(asset: NonNullable<CanvasPlanBeat["figureAsset"]>): string {
  const title = libraryAssetTitle(asset.id) ?? asset.id;
  return `FIGURE BOARD: the stage is a real textbook diagram ("${title}") shown exactly; its parts are already located, so a label always lands on its part. Return "stage": {"kind": "figure", "component": "library", "parts": [{"id", "name", "s", "say"}]} (no params, no asset — the server adds the diagram). Label 3 to 8 of these parts — every one the narration names — the ones the narration talks about (ids exactly as given): ${asset.parts.map((p) => `${p.id} ("${p.name}")`).join(", ")}. Give each the "name" the narration uses (at most 34 characters; keep the textbook term) and reveal it ("s") on the sentence that first names it, with a short "say". Never label a part this list does not have. Cues point at part ids.`;
}

/** The board writer's instructions for a vector diagram the server has already drawn and checked. */
function vectorBrief(drawing: FigureDrawing): string {
  return `FIGURE BOARD: the stage is a textbook diagram already drawn and checked for this board; its parts are located, so a label always lands on its part. Return "stage": {"kind": "figure", "component": "drawn", "parts": [{"id", "name", "s", "say"}]} (no drawing — the server adds it). Label every one of these parts the narration names (ids exactly as given): ${drawing.parts.map((p) => `${p.id} ("${p.name}")`).join(", ")}. Keep each "name" (at most 34 characters) and reveal it ("s") on the sentence that first names it, with a short "say". Cues point at part ids.`;
}

/** The board writer's instructions for a code-drawn figure, written from the component itself. */
/** A board's code-drawn figure: the stage itself, or the one its working is written beside. */
export function figureOf(spec: CanvasBoardSpec | null | undefined): FigureStage | undefined {
  if (!spec) return undefined;
  return spec.stage.kind === "figure" ? spec.stage : spec.stage.kind === "equation" ? spec.stage.figure : undefined;
}

/** WORKING BESIDE ITS FIGURE (owner, 2026-10-22): the lines of working on the right, the figure on the left. */
function workingFigureBrief(c: FigureComponent): string {
  return `WORKING BESIDE A FIGURE: this board writes its working line by line on the RIGHT while the "${c.name}" figure — ${c.title} — is drawn exactly by code on the LEFT. Return "stage": {"kind": "equation", "tokens": […], "steps": […], "figure": {"component": "${c.name}", "params": {…}, "parts": [{"id", "name", "s", "say"}]}}. The steps: one line per sentence of working, every step the narration says (see the equation rules). The figure's params (all optional): ${c.params}. Choose params that show exactly this board's example (the same numbers as the working). Label 2 to 6 parts the narration names (ids exactly as given): ${c.parts.map((p) => `${p.id} ("${p.name}")`).join(", ")}, each revealed ("s") on the sentence that first names it. Cues point at figure part ids when Aria talks about the picture and at equation tokens when she talks about a line. No notes: the working IS the board's writing.`;
}

function figureBrief(c: FigureComponent): string {
  return `FIGURE BOARD: the stage is the "${c.name}" figure, drawn exactly by code — ${c.title}. Return "stage": {"kind": "figure", "component": "${c.name}", "params": {…}, "parts": [{"id", "name", "s", "say"}]}. params (all optional): ${c.params}. Label 3 to 8 of these parts — every one the narration names (ids exactly as given): ${c.parts.map((p) => `${p.id} ("${p.name}")`).join(", ")}. Give each the "name" the narration uses (e.g. "Burette (hydrochloric acid)", at most 34 characters) and reveal it ("s") on the sentence that first names it. Choose params that match what this board teaches (an end-point board shows the end-point colour). Cues point at part ids.`;
}

/** Faults a board may still ship with when nothing better arrives in time; never meaning, numbers or answer timing. */

/** Described diagrams are drawn by the vector pipeline unless CANVAS_VECTOR_DIAGRAMS=off. */
const VECTOR_DIAGRAMS = process.env.CANVAS_VECTOR_DIAGRAMS !== "off";
/** The board review runs unless CANVAS_BOARD_REVIEW=off. */
const BOARD_REVIEW = process.env.CANVAS_BOARD_REVIEW !== "off";
/** Problems that mean the VISUAL itself is wrong for the board — rewriting the same visual will not cure them. */
const VISUAL_FAULTS = new Set(["wrong-visual", "invented-data", "off-topic"]);

/**
 * The last check before release (lib/canvas/boardReview.ts): what the board draws, judged against
 * what Aria says. A reviewer that errors or times out never holds a board back.
 */
async function reviewBoard(openai: OpenAI, topic: string, spec: CanvasBoardSpec, beat: CanvasPlanBeat, budget?: { used: number }): Promise<BoardReview & { costUsd: number }> {
  if (!BOARD_REVIEW || (budget && budget.used >= 2)) return { ship: true, problems: [], costUsd: 0 };
  if (budget) budget.used++;
  try {
    const { json, costUsd } = await bounded(jsonCall(openai, SPEC_MODEL, BOARD_REVIEW_PROMPT, boardReviewRequest(spec, beat, topic), 1200), 25_000, `review ${beat.id}`);
    return { ...parseBoardReview(json), costUsd };
  } catch (error) {
    return { ship: true, problems: [], costUsd: (error as { costUsd?: number }).costUsd ?? 0 };
  }
}

/** The diagrams this board has had rejected, including the one it has now. */
const rejected = (beat: CanvasPlanBeat) => [...new Set([...(beat.rejectedFigures ?? []), ...(beat.figure && beat.figure !== "drawn" && beat.figure !== "library" ? [beat.figure] : [])])];

/** The same board without its visual: a worked equation for a calculation, else a step-by-step flow. */
/**
 * A maths or computer-science lecture (lib/canvas/subjectLook.ts): its judged subject (lib/canvas/lessonSubject.ts),
 * else read from its topic and its boards — or, for a typed lesson whose subject was asked
 * (lib/canvas/subjectDomain.ts), that answer.
 */
function labLecture(topic: string, plan: CanvasPlanBeat[], domain?: SubjectDomain): boolean {
  return asMathsOrCs(plannedSubject(plan), () => domainIsLab(domain, [topic, ...plan.map((b) => `${b.title} ${b.brief}`)].join(" ")));
}

/** `codeLaid`: a typed CS board — never a free sketch or a free-hand vector diagram, only boards code lays out. */
function plainBeat(beat: CanvasPlanBeat, allowFigure = true, lab = false, codeLaid = false): CanvasPlanBeat {
  // A calculation is numbers being worked: an operation between numbers, or "calculate"/"work out"
  // with numbers. "This means…" and the notation "n = 23" made a sociology board and a genetics board
  // into equation boards of cut-off words (audit 2026-10-17).
  const worked = (beat.script.match(/\d[\d,.]*\s*[×x*÷/+−-]\s*\(?\d/g) ?? []).length;
  const calculation = worked >= 1 && (worked >= 2 || /\b(calculat\w*|substitut\w*|work(ed)? out|the mean|standard deviation|variance)\b/i.test(beat.script));
  const base = { ...beat, figure: undefined, figureAsset: undefined, objects: [], requiredVisual: undefined, rejectedFigures: rejected(beat) };
  // A course lesson has no code diagrams (owner, 2026-10-24): its board is rebuilt as a gpt-image-2
  // picture board (or its working), never a figure, sketch, flow or boxes.
  // Nor has a typed-prompt or PDF maths lecture's picture board (owner, 2026-10-26: "remove code library from maths completely").
  if ((beat.course && courseCodeDiagramsOff()) || beat.mathsPicture) return { ...base, objects: beat.objects, stage: calculation && beat.stage === "equation" ? "equation" : "illustration" };
  // Maths and CS never fall back to cards: the board is drawn live as a sketch (owner, 2026-10-20) —
  // a rejected graph of two lines became a scene of boxes with no graph (QA batch 1, 2026-10-21).
  if (lab) return { ...base, stage: calculation && beat.stage === "equation" ? "equation" : "sketch" };
  // A diagram drawn by code that fits the board comes first: a failed picture of chromosome sets fell
  // back to a flow of icons ("Haploid nucleus → twice the number → Diploid nucleus"), which teaches
  // nothing (owner, 2026-10-17).
  const text = `${beat.title} ${beat.brief} ${beat.script}`;
  const fitting = !allowFigure ? undefined : [classifyInstructionalTask(beat).figure, figureFor(`${beat.title} ${beat.brief}`)?.name, figureFor(`${beat.title} ${beat.brief} ${beat.script}`)?.name]
    .find((name): name is string => Boolean(name) && !base.rejectedFigures.includes(name!) && Boolean(figureComponent(name!)) && componentFitsSubject(name!, text) && !(beat.course && offInCourses(name!)));
  // A failed vector diagram must not loop back into another vector attempt — it ships as a plain board.
  const alreadyTriedDiagram = beat.stage === "diagram" || beat.figure === "drawn";
  if (fitting && !calculation && !alreadyTriedDiagram) {
    const component = figureComponent(fitting)!;
    return { ...base, stage: "figure", figure: fitting, objects: labelledFigureParts(component, classifyInstructionalTask(beat).requiredParts ?? []) };
  }
  if (calculation) return { ...base, stage: "equation" };
  // Scene-grammar diagrams are retired (lib/canvas/visualPolicy.ts): a visual form is the coordinate
  // vector diagram, whose own failure falls back here as a plain board.
  // Free-form vector diagrams are retired: only exact geometry (a map, data, a construction, mechanics)
  // named by the board itself is drawn as one; anything else is a plain board.
  const tb = `${beat.title} ${beat.brief}`;
  if (!codeLaid && !alreadyTriedDiagram && VECTOR_DIAGRAMS && (VECTOR_FORM.test(tb) || isGeometryOrMechanics(tb))) return { ...base, stage: "figure", figure: "drawn" };
  // A flow for a real process — steps, causes, a cycle — or a board the visual choice called a
  // diagram or a sequence; anything else is labelled boxes.
  const processLike = isRealProcess(text) || beat.visualType === "diagram" || beat.visualType === "sequence" || /\bcycle\b/i.test(`${beat.title} ${beat.brief}`);
  return { ...base, stage: processLike ? "flow" : "scene" };
}

/**
 * The same board as the diagram the reviewer said it should show: generated as a checked textbook
 * diagram (lib/canvas/textbookDiagram.ts) when pictures are on, else described line art.
 */
// Only real charts and tables (owner, 2026-10-17): words such as "values", "scale", "data" or
// "evidence" in a subject refused pictures of organs and landscapes that merely mentioned them.
export const CHART_LIKE = /\b(graphs?|charts?|bar charts?|axis|axes|legend|tables?|plots?|histograms?|pie charts?|timelines?)\b|%/i;

/** Is this something a generated textbook picture can show? A real physical thing, not a chart. */
export function pictureable(text: string): boolean {
  return PHYSICAL.test(text) && !CHART_LIKE.test(text) && !pictureRequestProblem(text, []);
}

function drawnBeat(beat: CanvasPlanBeat, why = ""): CanvasPlanBeat {
  // A picture only for a physical thing the review described; a chart or argument is a vector diagram.
  // Any board that is not maths, a chart or a map can be a checked picture (free-form diagrams retired).
  const pictures = process.env.CANVAS_AI_PICTURES !== "off" && !CHART_LIKE.test(`${why} ${beat.title}`) && [null, "not a physical thing"].includes(pictureRequestProblem(`${beat.title} ${beat.brief}`, [])) && !/\b(equation|formula|calculat\w*|solve|graph)\b/i.test(beat.title);
  // A sequence the review asks for ("HIV infection → possible later AIDS") is a clean flow of cards:
  // the scene-grammar diagram drew it as overlapping blobs with labels on empty space (live test,
  // 2026-10-17). Maps, data, apparatus and structures stay diagrams.
  const text = `${beat.title} ${beat.brief} ${why}`;
  const flow = !pictures && isRealProcess(text) && !needsVectorDiagram(text);
  // A life-science board never falls back to the coordinate vector diagram (owner, 2026-10-17).
  const tb = `${beat.title} ${beat.brief}`;
  const exact = VECTOR_FORM.test(tb) || isGeometryOrMechanics(tb);
  const stage = pictures ? "illustration" : flow ? "flow" : VECTOR_DIAGRAMS && exact ? "figure" : "scene";
  return { ...beat, stage, figure: stage === "figure" ? "drawn" : undefined, figureAsset: undefined, objects: [], requiredVisual: undefined, rejectedFigures: rejected(beat) };
}

function diagramKeyFor(beat: CanvasPlanBeat): string {
  const nums = (beat.script.match(/-?\d+(?:\.\d+)?/g) ?? []).slice(0, 12);
  return diagramCacheKey(`${beat.title} ${beat.brief}`, [...(beat.objects ?? []), ...(beat.requiredVisual?.mustShow ?? [])], nums);
}

export async function generateSpec(openai: OpenAI, topic: string, plan: CanvasPlanBeat[], beat: CanvasPlanBeat, clock: Clock, extra: string[] = [], plain = false, opts: { mathsCheck?: boolean; examiner?: ExaminerSubject; hurry?: () => boolean; /** One of the opening boards the student waits for before the lesson starts: one review, no round to tidy notes. */ opening?: boolean; typed?: boolean; domain?: SubjectDomain; earlier?: EarlierStructure[]; continueCode?: string[]; /** A CS PDF used as a reference: the code is the document's own listing (DOCUMENT_DSA_RULES). */ documentCode?: boolean } = {}): Promise<{ spec: CanvasBoardSpec; costUsd: number; attempts: number; /** Its animation could not be made right: the faults each attempt was sent back for. */ incomplete?: string[] }> {
  if (beat.stage === "diagram") {
    const cached = await loadSharedDiagramRecord<{ spec: CanvasBoardSpec }>(diagramKeyFor(beat)).catch(() => null);
    if (cached?.spec?.stage?.kind === "diagram") return { spec: cached.spec, costUsd: 0, attempts: 1 };
  }
  // Counted on every attempt: the maths/CS examiner can grow the narration (a squeezed trace becomes one
  // sentence per pass), and a board checked against the old count had its later steps cut (CS round, 2026-10-22).
  const sentenceCount = () => canvasSentences(beat.script).length;
  // Each board remembers the narration it was written for: a board that ships without being written
  // again after the narration grew takes its own narration back, so voice and board stay in step.
  const writtenFor = new WeakMap<CanvasBoardSpec, string>();
  const inStep = (shipped: CanvasBoardSpec): CanvasBoardSpec => {
    const own = writtenFor.get(shipped);
    if (own !== undefined && own !== beat.script) {
      console.log(`[canvas] ${beat.id}: narration change undone — the board was not written again for it`);
      beat.script = own;
    }
    // A typed CS trace's notes go up on the sentences of the narration that ships: the examiner can
    // rewrite the narration after they were placed (BST review: four notes on one sentence).
    if (typedCs && (shipped.stage.kind === "code" || shipped.stage.kind === "structure")) shipped.notes = anchorTraceNotes(shipped.notes, beat.script);
    // No variables panel except on a DSA lesson's code board (see panelHere above).
    if ((shipped.stage.kind === "code" || shipped.stage.kind === "structure") && !panelHere(shipped.stage.kind)) {
      const steps = shipped.stage.steps as Array<{ state?: unknown }>;
      if (steps.some((st) => st.state)) {
        for (const st of steps) delete st.state;
        console.log(`[canvas] ${beat.id}: variables panel removed (only a DSA lesson's code board has one)`);
      }
    }
    // A note naming a vertex's colour or a set's members says what the drawing shows (lib/canvas/boardFacts.ts).
    if (typedCs) {
      const aligned = alignNotesWithStructure(shipped, beat.script);
      if (aligned.fixed) console.log(`[canvas] ${beat.id}: ${aligned.fixed} note(s) corrected to match the drawing — ${aligned.log.join("; ").slice(0, 300)}`);
    }
    // A typed CS lesson's equations are typeset, and never squeezed into a box (lib/canvas/mathNotes.ts).
    // Maths keeps the parent branch's notes (owner, 2026-10-25).
    if (typedCs) {
      const { typeset, cleared } = mathifyBoard(shipped, rendersAsTex, { acronyms: typedCs });
      if (typeset || cleared) console.log(`[canvas] ${beat.id}: ${typeset} equation note(s) typeset${cleared ? `, ${cleared} equation(s) taken out of boxes` : ""}`);
    }
    return shipped;
  };
  /*
   * WHAT ARIA SAYS IS WRITTEN (owner's manager, 2026-10-23: "whatever it was saying was not being written
   * down"). The planner writes a short phrase for nearly every sentence ("H₂ N₂ O₂ F₂ Cl₂ Br₂ I₂"); it goes
   * on the board on that sentence, on every board that ships — a working board that kept its closest
   * attempt used to ship the writer's one note instead (only 28% of working boards' planned notes reached
   * the board). Only a note that exactly repeats a written line of working is left off.
   */
  let spokenOnce: Promise<{ notes: CanvasBoardSpec["notes"]; costUsd: number }> | null = null;
  const writeAsSaid = async (target: CanvasBoardSpec): Promise<void> => {
    if (!spokenOnce) {
      spokenOnce = spokenNotes(openai, beat, clock);
      costUsd += (await spokenOnce).costUsd;
    }
    const spoken = await spokenOnce;
    if (spoken.notes.length && target.stage.kind !== "exam") {
      target.notes = anchorNotes(spoken.notes, beat.script);
      // The notes now fill the first sentence: a diagram item pulled onto it goes back to where it is said.
      releaseFirstSentence(target, beat);
    }
    // A note that only repeats a row of the working is the same answer twice (maths benchmark R6).
    if (target.stage.kind === "equation") {
      const eq = target.stage;
      const text = new Map(eq.tokens.map((t) => [t.id, t.text]));
      const rows = eq.steps.map((st) => normalizeMath(st.order.map((id) => text.get(id) ?? "").join("")).replace(/÷/g, "/"));
      target.notes = target.notes.filter((n) => !repeatsWorking(n.text, rows));
    }
    // On a figure, sketch or scene the notes are the only writing: the answer Aria reaches is one of them.
    if (target.stage.kind !== "equation" && target.stage.kind !== "exam" && target.stage.kind !== "code") {
      target.notes = orderNotesAsSaid(tidyNotes(withResultNotes(target.notes, beat.script, (text, s, k) => ({ id: `answer-${k + 1}`, text, s }))), beat.script);
    }
  };
  // A code board in a data-structures lesson draws the structure beside the code (lib/canvas/structure.ts).
  // A typed-prompt lesson also counts graph algorithms the shared list misses (bipartite, BFT, MST…).
  // A lesson asked to be neither CS nor maths (lib/canvas/subjectDomain.ts) is never a data-structures one.
  const notCs = opts.domain === "none" || opts.domain === "maths";
  // A typed lesson that is about a data structure makes EVERY code board a data-structure board (BST deletion
  // lecture, 2026-10-25: its topic was stored as "Deleting a Node", so boards titled "Deleting a Node With One
  // Child" or "In-Order Successor Identification" named no structure, were never asked to draw the tree, and
  // shipped as bare code while Aria recited "8→3, 8→10…"). The lesson is read from all its boards' titles.
  // A course or judged lecture's subject decides first (lib/canvas/lessonSubject.ts): only a CS lesson is taught through code.
  const dsaTopic = !notCs && asCodeLesson(plannedSubject(plan), () => (opts.typed ? isTypedDsaTopic : isDataStructureTopic)(`${topic} ${beat.title} ${beat.brief}`)
    || (Boolean(opts.typed) && isTypedDsaTopic([topic, ...plan.map((b) => b.title)].join(" "))));
  const needsStructure = beat.stage === "structure" || (beat.stage === "code" && dsaTopic);
  const typedDsa = Boolean(opts.typed) && !notCs && needsStructure;
  // A typed-prompt computer-science lesson (lib/canvas/csLessons.ts): its boards are checked for real
  // values, one example and keeping pace with Aria, and each kind of topic draws its own picture.
  const typedCs = Boolean(opts.typed) && domainIsCs(opts.domain, [topic, ...plan.map((b) => b.title)].join(" "));
  // A typed CS lesson: its boards must be readable or they do not ship (below). Maths keeps the parent
  // branch's gates (owner, 2026-10-25: "i want prev math lec pipeline as in the parent branch").
  const labTyped = typedCs;
  // NO FREE SKETCHES IN COMPUTER SCIENCE (owner, 2026-10-25: "there should not be free sketches for CS").
  // A sketch is placed by the model, shape by shape, and was the first cause of boards failing every attempt
  // (crowded parts, labels with no room, arrows from nowhere). A typed CS board that loses its picture is
  // rebuilt as a flow or labelled cards, which code lays out; maths keeps its sketches.
  const labPlain = labLecture(topic, plan, opts.domain) && !typedCs;
  const picture = typedCs && needsStructure ? csPictureRule(`${topic} ${beat.title} ${beat.brief}`) ?? csPictureRule(topic) : null;
  // A board that continues the last one's code keeps it exactly (BST review: insertion taught twice, two codes).
  const continuing = typedCs && beat.stage === "code" && opts.continueCode?.length ? [continuedCodeProblem([], opts.continueCode)!] : [];
  const askedBase = typedDsa
    ? [...extra, ...(opts.documentCode ? DOCUMENT_DSA_RULES : TYPED_DSA_RULES), ...(picture ? [picture] : []), ...continuing]
    : needsStructure && beat.stage === "code"
    ? [
        ...extra,
        `This board runs an operation on a DATA STRUCTURE: draw it in "structure" beside the code (pseudocode unless a language was asked for), and give every step the "ops" its lines perform, so the structure changes as each line is read. The stage looks like this (fill it with THIS board's structure and values):`,
        `{"kind": "code", "language": "pseudocode", "reveal": "all", "lines": ["...", "..."], "structure": {"kind": "tree", "variant": "bst", "nodes": [{"id": "n50", "value": "50"}, {"id": "n30", "value": "30"}], "edges": [{"from": "n50", "to": "n30", "side": "left"}], "pointers": [{"name": "root", "to": "n50"}]}, "steps": [{"s": 0, "lines": [1], "ops": [{"op": "point", "name": "curr", "to": "n50"}]}, {"s": 1, "lines": [2, 3], "note": "30 < 50: go left", "ops": [{"op": "mark", "id": "n50", "as": "compare"}, {"op": "point", "name": "curr", "to": "n30"}]}]}`,
      ]
    : extra;
  /*
   * THE VARIABLES PANEL ONLY WHERE A PROGRAM IS TRACED (owner, 2026-10-25: "these variable boxes only in a
   * DSA lecture, and only with code" — a threads board showed "work: shared process memory" in one). On a
   * typed lesson it is kept for a code board of a data-structures lesson; anywhere else the writer is told
   * there is none, and inStep removes any that is written anyway.
   */
  const dsaLesson = Boolean(opts.typed) && !notCs && isTypedDsaTopic([topic, ...plan.map((b) => b.title)].join(" "));
  const panelHere = (kind: string) => !opts.typed || (dsaLesson && kind === "code");
  const asked = panelHere(beat.stage)
    ? askedBase
    : [...askedBase.filter((line) => !line.startsWith("- THE VARIABLES PANEL")), 'NO VARIABLES PANEL ON THIS BOARD: give no "state" in any step, whatever any rule above says. A value Aria names (a queue, a term, a table row, a list) is shown on the drawing itself or as a short note.'];
  let costUsd = 0;
  let lastError: string | undefined;
  // Every fault an attempt at this board was sent back for, in order (passed to each retry, and to a rewrite).
  const failures: string[] = [];
  // A heap board's correct trace, computed from its last attempt's starting heap (lib/canvas/structure.ts).
  let heapHint: string | null = null;
  let softest: { spec: CanvasBoardSpec; faults: number } | undefined;
  let visualRejections = 0;
  // The maths examiner (lib/canvas/mathsCheck.ts): at most two reads of a board — the first, and the
  // rewrite it asked for.
  let mathsChecks = 0;
  // An array trace whose drawing disagrees with its notes or narration (lib/canvas/traceAgreement.ts) is sent back ONCE.
  let traceSentBack = false;
  // The last board that passed every code gate and the review, with the examiner's faults on it: shipped
  // rather than replaced by a free-hand sketch or a plain board when its rewrite runs out of time — a
  // Venn figure missing one count became a wrong sketch that way (maths benchmark R5).
  let examined: { spec: CanvasBoardSpec; faults: string[]; problems: MathsProblem[]; script: string } | null = null;
  // At most two reviews a board: the review must not turn a 2-minute lecture into a 6-minute one.
  const reviews = { used: 0 };
  // Notes a review called wrong (their words → its rewording, if it gave one): never shipped (boardReview.ts).
  const wrongNotes = new Map<string, string | undefined>();
  // Builds the same board again without its visual when the review rejected the visual itself.
  const rebuildPlain = async (why: string) => {
    // A course lesson's board is written again as a gpt-image-2 picture board with the fault named — never
    // a sketch, a vector diagram or plain boxes (owner, 2026-10-24: no code diagrams).
    if ((beat.course && courseCodeDiagramsOff()) || beat.mathsPicture) {
      console.log(`[canvas] ${beat.id}: its ${beat.stage} board was rejected — written again (${why.slice(0, 200)})`);
      const again = await generateSpec(openai, topic, plan, plainBeat(beat), clock, [...extra, `An earlier version of this board was rejected because ${why}. Correct exactly that.`], true);
      return { ...again, costUsd: again.costUsd + costUsd };
    }
    // First the diagram the reviewer said the board needs, drawn from its description (and reviewed
    // like any board); only if that fails, the board without a diagram.
    // Only a physical thing is redrawn from the review's description: with pictures on, anything else
    // (a chart, a framework) became a picture request the image model could never satisfy.
    // A message sequence stays a sequence: the review's fault is fixed on it, never turned into a crowded sketch.
    if (beat.stage === "sequence") {
      console.log(`[canvas] ${beat.id}: its sequence was rejected — drawn again as a sequence (${why.slice(0, 200)})`);
      const again = await generateSpec(openai, topic, plan, beat, clock, [...extra, `An earlier version of this sequence was rejected: ${why}. Draw the sequence again, fixing exactly that; keep only messages that are really sent.`], true, { domain: opts.domain, typed: opts.typed });
      if (again.attempts !== -1) return { ...again, costUsd: again.costUsd + costUsd };
      costUsd += again.costUsd;
    }
    // An operating-systems picture stays that picture too (lib/canvas/osDiagrams.ts): drawn again once with the fault named.
    const osPicture = beat.stage === "states" || beat.stage === "memory" || beat.stage === "gantt" || beat.stage === "mapping";
    if (osPicture) {
      console.log(`[canvas] ${beat.id}: its ${beat.stage} visual was rejected — drawn again as ${beat.stage} (${why.slice(0, 200)})`);
      const again = await generateSpec(openai, topic, plan, beat, clock, [...extra, `An earlier version of this board was rejected: ${why}. Draw it again as the same kind of picture, fixing exactly that.`], true, { domain: opts.domain, typed: opts.typed });
      if (again.attempts !== -1) return { ...again, costUsd: again.costUsd + costUsd };
      costUsd += again.costUsd;
    }
    if (labLecture(topic, plan, opts.domain) && !typedCs && beat.stage !== "sketch" && beat.stage !== "sequence") {
      console.log(`[canvas] ${beat.id}: its ${beat.figure ?? beat.stage} visual was rejected — drawn live as a sketch (${why.slice(0, 200)})`);
      const sketched = await generateSpec(openai, topic, plan, plainBeat(beat, false, true), clock, [...extra, `An earlier visual on this board was rejected: ${why}. Draw instead exactly what this describes.`], true, { domain: opts.domain, typed: opts.typed });
      if (sketched.attempts !== -1) return { ...sketched, costUsd: sketched.costUsd + costUsd };
      costUsd += sketched.costUsd;
    }
    // A CS board is never redrawn as a free-hand diagram either: its shapes would be placed by the model too.
    const suggested = !typedCs && /\bshould (instead )?(show|depict|identify|be)\b/i.test(why) && beat.figure !== "drawn" && beat.stage !== "illustration" && clock.left() > 70_000
      && (VECTOR_DIAGRAMS || process.env.CANVAS_AI_PICTURES === "off" || pictureable(why));
    if (suggested) {
      console.log(`[canvas] ${beat.id}: the board review rejected its ${beat.figure ?? beat.stage} visual twice — redrawn as the diagram the review describes (${why.slice(0, 200)})`);
      const drawn = await generateSpec(openai, topic, plan, drawnBeat(beat, why), clock, [...extra, `An earlier diagram on this board was rejected: ${why}. Draw the diagram this describes, labelling exactly what the narration teaches.`], true);
      if (drawn.attempts !== -1) return { ...drawn, costUsd: drawn.costUsd + costUsd };
      costUsd += drawn.costUsd;
    }
    console.log(`[canvas] ${beat.id}: the board review rejected its ${beat.stage} visual twice — rebuilt as a plain board (${why.slice(0, 200)})`);
    const rebuilt = await generateSpec(openai, topic, plan, plainBeat(beat, true, labPlain, typedCs), clock, [...extra, `An earlier version of this board was rejected because ${why}. Teach it without that visual.`], true, { domain: opts.domain, typed: opts.typed });
    // A computer-science board that was to show its data structure and is now plain words has lost its
    // animation (max-heap lecture, 2026-10-25: two heap boards shipped as flows): INCOMPLETE, so the worker
    // writes it again with every fault — and the computed heap trace — rather than ship it as done.
    if (typedCs && needsStructure) {
      const faults = [...failures, ...(lastError && !failures.includes(lastError) ? [lastError] : []), why, ...(heapHint ? [heapHint] : [])];
      return { ...rebuilt, costUsd: rebuilt.costUsd + costUsd, incomplete: [...new Set(faults)] };
    }
    return { ...rebuilt, costUsd: rebuilt.costUsd + costUsd };
  };
  // The code alone, kept when its structure could not be made right: plainer, never wrong.
  let plainCode: CanvasBoardSpec | null = null;
  // A typed CS board that passed the review and the examiner but was sent back for placeholder values,
  // another example or a silent run (lib/canvas/csLessons.ts): it ships when no rewrite passes in time.
  let csFallback: CanvasBoardSpec | null = null;
  // An equation board that still misses something after its retries: kept rather than replaced by
  // a placeholder scene (its terms are whole now; only the check's last complaint is left).
  let closestEquation: CanvasBoardSpec | null = null;
  // A described diagram is drawn by the vector pipeline first (lib/diagrams/write.ts): real
  // coastlines, plotted data, exact counts, checked by code and by eye. One that cannot pass is not
  // drawn at all — the board is taught plainly, which beats a wrong diagram (owner, 2026-10-17).
  let vector: FigureDrawing | undefined;
  if (beat.stage === "figure" && beat.figure === "drawn" && VECTOR_DIAGRAMS && clock.left() > 60_000) {
    const made = await vectorDiagram(openai, { title: beat.title, brief: beat.brief, narration: beat.script, mustShow: beat.requiredVisual?.mustShow, topic }, { share: !beat.source, timeLeft: () => clock.left() });
    costUsd += made.costUsd;
    console.log(`[canvas] ${beat.id}: ${made.log}`);
    if (made.diagram) vector = made.diagram.drawing;
    else {
      const rebuilt = await generateSpec(openai, topic, plan, plainBeat(beat, true, labPlain, typedCs), clock, extra, true, { domain: opts.domain, typed: opts.typed });
      return { ...rebuilt, costUsd: rebuilt.costUsd + costUsd };
    }
  } else if (beat.stage === "figure" && beat.figure === "drawn") {
    // No time (or no switch) for the checked vector pipeline: free-hand line art is never the
    // stand-in. Its labels were checked only against its own shapes, and a label check of saved
    // lectures found its parts wrong ("Mitochondria" in a sperm's head, "Prostate gland" on a bare
    // oval; 2026-10-17). A code-drawn figure that fits, else a plain board, is taught instead.
    const rebuilt = await generateSpec(openai, topic, plan, plainBeat(beat, true, labPlain, typedCs), clock, extra, true, { domain: opts.domain, typed: opts.typed });
    return { ...rebuilt, costUsd: rebuilt.costUsd + costUsd };
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    // A retry is optional work: with too little time left the board falls back instead.
    // A second attempt still runs with 30 s left (one bounded call): with a 75 s floor most slow
    // boards skipped every retry and shipped the fallback.
    if (attempt > 1 && clock.left() < (attempt === 2 ? 30_000 : 75_000)) break;
    // EVERY RETRY HEARS EVERYTHING THE EARLIER ATTEMPTS GOT WRONG (owner, 2026-10-25: "in each animation retry,
    // next call should contain what the prev animation lacked") — not only the last fault, which let a third
    // attempt repeat the first one's mistake.
    if (lastError && !failures.includes(lastError)) failures.push(lastError);
    const toFixBase = typedCs && failures.length > 1 ? `earlier attempts at this board failed — fix ALL of these:\n${failures.map((f, i) => `${i + 1}. ${f}`).join("\n")}` : lastError;
    // A heap board that went wrong is given the exact trace its starting heap needs (a repair, not only a retry).
    const toFix = typedCs && heapHint && toFixBase ? `${toFixBase}\n${heapHint}` : toFixBase;
    try {
      const { json, costUsd: c } = await bounded(jsonCall(openai, SPEC_MODEL, CANVAS_SPEC_PROMPT, specUserPrompt(topic, plan, beat, toFix, asked, vector), needsStructure ? 9000 : 6000), Math.min(needsStructure ? 60_000 : 45_000, Math.max(10_000, clock.left() - 60_000)), `board ${beat.id}`);
      costUsd += c;
      const raw = json as Record<string, unknown>;
      // The plan decides the stage; a model that drifted to another one is corrected, not trusted.
      if (raw.stage && typeof raw.stage === "object" && (raw.stage as Record<string, unknown>).kind !== beat.stage) {
        lastError = `the stage must be "${beat.stage}", not "${String((raw.stage as Record<string, unknown>).kind)}"`;
        continue;
      }
      // A library diagram's art and anchors come from the server's index, never from the model.
      if (beat.figure === "library" && raw.stage && typeof raw.stage === "object") {
        const stage = raw.stage as Record<string, unknown>;
        stage.component = "library";
        stage.asset = libraryStageAsset(beat.figureAsset?.id) ?? beat.figureAsset;
      }
      // An equation step naming an id with no token ("equals-6", "thirty-six") is repaired, not retried.
      if (beat.stage === "equation" && raw.stage && typeof raw.stage === "object") {
        const fixed = repairEquationOrder(raw.stage);
        if (fixed) console.log(`[canvas] board ${beat.id}: ${fixed} equation step id(s) repaired`);
      }
      // A vector diagram: repair layout; only invented numbers come back for one retry.
      if (beat.stage === "diagram" && raw.stage && typeof raw.stage === "object") {
        const accepted = acceptDiagram(raw, beat.script, beat.requiredVisual?.mustShow ?? []);
        if (!accepted) {
          lastError = `the diagram spec was empty — return a textbook diagram with regions, arrows or a series`;
          continue;
        }
        (raw.stage as Record<string, unknown>).kind = "diagram";
        (raw.stage as Record<string, unknown>).spec = accepted.spec;
        (raw.stage as Record<string, unknown>).parts = accepted.parts;
        if (accepted.factIssues.length && attempt === 1) {
          lastError = `wrong facts or numbers: ${accepted.factIssues.join("; ")}. Use only numbers the narration states.`;
          continue;
        }
      }
      // A described diagram that fails its checks is sent back with what to fix, not a generic error.
      // The vector diagram is the server's; whatever drawing the model wrote is replaced by it.
      if (vector && raw.stage && typeof raw.stage === "object") Object.assign(raw.stage as Record<string, unknown>, { component: "drawn", drawing: vector });
      if (!vector && beat.figure === "drawn" && raw.stage && typeof raw.stage === "object") {
        const { issues } = drawnFigure((raw.stage as Record<string, unknown>).drawing);
        // A box diagram is a flow board drawn badly: build the flow instead of retrying the drawing.
        if (!plain && issues.some((i) => i.startsWith("BOX DIAGRAM"))) return rebuildPlain("its drawn diagram was only empty boxes and rings");
        if (issues.length) {
          lastError = `the drawing needs fixing: ${issues.join("; ")}`;
          continue;
        }
      }
      takeDroppedOps();
      let spec = validateCanvasSpec(raw, sentenceCount(), [], beat.script);
      // Step operations the parser could not understand: named in the retry, never dropped in silence.
      const droppedSteps = takeDroppedOps();
      const heapStart = spec && (spec.stage.kind === "structure" || spec.stage.kind === "code") ? spec.stage.structure : undefined;
      // A heap's exact swaps, or an AVL tree's exact rotations, for the retry (lib/canvas/structure.ts).
      if (typedCs && heapStart) heapHint = heapRepairHint(heapStart, `${beat.title} ${beat.brief} ${beat.script}`) ?? rotationRepairHint(heapStart, `${beat.title} ${beat.brief} ${beat.script}`) ?? heapHint;
      if (spec) writtenFor.set(spec, beat.script);
      // TEXT THAT DOES NOT FIT IS REWRITTEN TO FIT, never cut (owner, 2026-10-17): every over-long
      // piece goes to one small call that rewrites it within its exact room, and the board is checked
      // again with the rewritten text.
      // The layout's own room too: a card's detail can fit its character limit and still not fit its
      // card (seven "…" on one geography board, QA 2026-10-17). Laying the board out records those.
      const layoutCuts = (s: CanvasBoardSpec | null) => { takeFigureCutItems(); if (s) layoutPanel(s); return takeFigureCutItems(); };
      const overlong = [...validationCutItems(), ...layoutCuts(spec)];
      if (spec && overlong.length && clock.left() > 15_000) {
        const fitted = await shortenToFit(openai, overlong).catch((error) => { costUsd += (error as { costUsd?: number }).costUsd ?? 0; return null; });
        if (fitted) {
          costUsd += fitted.costUsd;
          replaceStrings(raw, fitted.replacements);
          spec = validateCanvasSpec(raw, sentenceCount(), [], beat.script);
          if (spec) writtenFor.set(spec, beat.script);
          const still = validationCutItems().length + layoutCuts(spec).length;
          console.log(`[canvas] ${beat.id}: ${fitted.replacements.size} text(s) rewritten to fit${still ? `, ${still} still ended at a break` : ""}`);
        }
      }
      // A function graph labels the features the lesson is about: "Root x = 0" on a direct-proportion
      // graph taught nothing (live test, 2026-10-17). A feature the narration never mentions is unlabelled.
      const graphFig = figureOf(spec);
      if (graphFig && graphFig.component === "functionGraph") {
        const said: Record<string, RegExp> = { root: /\b(roots?|x-intercepts?|zeros?|solutions?|crosses the x-axis|cuts the x-axis)\b/i, "y-intercept": /\b(y-intercepts?|intercepts? (on|with) the y|crosses the y-axis|cuts the y-axis)\b/i, "turning-point": /\b(turning points?|maximum|minimum|stationary points?|vertex)\b/i, intersection: /\b(intersect\w*|meet|cross each other|solutions? of)\b/i };
        const keep = graphFig.parts.filter((p) => !said[p.id] || said[p.id].test(beat.script));
        if (keep.length && keep.length < graphFig.parts.length) graphFig.parts = keep;
      }
      // A label written on a part it does not name was replaced by the part's own name (lib/canvas/labelMatch.ts).
      const relabelled = takeLabelMismatches();
      if (relabelled.length) console.log(`[canvas] ${beat.id}: ${relabelled.length} label(s) corrected — ${relabelled.join(" | ").slice(0, 300)}`);
      // An arrow that would cut through another box is dropped rather than drawn across it (the
      // first board of an economics lesson shipped with arrows slicing through three boxes, 2026-10-17).
      if (spec && (spec.stage.kind === "scene" || spec.stage.kind === "flow")) {
        const tidy = dropCrossingArrows(spec, layoutPanel(spec));
        if (tidy !== spec) Object.assign(spec, tidy);
      }
      // An Argand board written without its numbers drew the default 3 + 4i while Aria spoke about
      // −3 + 4i (audit 2026-10-17): the numbers come from the board's own narration.
      const argandFig = figureOf(spec);
      if (argandFig && argandFig.component === "argand") {
        const params = (argandFig.params ??= {});
        if (!params.points && !params.loci) {
          const found = complexNumbersIn(beat.script);
          if (found) params.points = found;
        }
      }
      if (spec?.stage.kind === "graph") {
        spec.stage = dropContradictingPoints(spec.stage);
      }
      // A note goes up when Aria says it, never sentences before (maths and CS boards).
      if (spec && (opts.domain === "cs" || asMathsOrCs(plannedSubject(plan), () => isLabLookTopic(topic)))) spec.notes = orderNotesAsSaid(revealNotesWhenSaid(spec.notes, beat.script), beat.script);
      // NOTHING BEFORE IT IS SAID (owner, 2026-10-22): code writes itself line by line as Aria reaches each
      // line; a listing shown whole from the start put lines on the board she had not yet said a word about.
      // Every code board, whatever the lecture is called — a PDF named "Lecture 7" is still code.
      if (spec?.stage.kind === "code") {
        spec.stage.reveal = "build";
        // The line Aria names is the line she means, and the line lit (lib/canvas/codeSync.ts).
        const lines = fixLineReferences(spec, beat.script);
        if (lines.fixed) {
          console.log(`[canvas] ${beat.id}: ${lines.fixed} line number(s) in the narration corrected to the line that does it`);
          beat.script = lines.script;
          writtenFor.set(spec, beat.script);
        }
        // A typed CS lesson also corrects "line 10 copies…" over a line that cannot copy (more verbs, ties broken).
        if (typedCs) {
          const more = retargetLineReferences(spec.stage.lines, spec.stage.steps, beat.script);
          if (more.fixed) {
            console.log(`[canvas] ${beat.id}: ${more.fixed} more line number(s) corrected to the line that does it`);
            beat.script = more.script;
            writtenFor.set(spec, beat.script);
          }
        }
      }
      if (spec?.stage.kind === "figure" && spec.stage.component === "library") {
        // Filled again after validation from the index itself (the authoritative copy).
        const asset = libraryStageAsset(spec.stage.asset?.id);
        if (asset) spec.stage.asset = asset;
      }
      if (!spec) {
        // A sequence says why it was refused (lib/canvas/sequence.ts): "check the schema" sent the TLS board to a sketch.
        const why = beat.stage === "sequence" ? takeSequenceProblem() : beat.stage === "states" || beat.stage === "memory" || beat.stage === "gantt" || beat.stage === "mapping" ? takeOsProblem() : "";
        lastError = why ? `the ${beat.stage === "states" ? "state diagram" : beat.stage === "memory" ? "memory layout" : beat.stage === "gantt" ? "Gantt chart" : beat.stage === "mapping" ? "mapping" : "sequence"} could not be drawn: ${why}` : `the ${beat.stage} stage was missing what it needs to draw (check the schema)`;
        continue;
      }
      // Only the mandatory labels are written: what the syllabus requires and what Aria names
      // (lib/canvas/labelPolicy.ts) — a diagram is not a labelling exercise.
      Object.assign(spec, withMandatoryLabels(spec, beat));
      // NEVER FAIL ON WHAT CODE CAN FIX (owner, 2026-10-17: "I don't want it to fail in any way"). 26% of
      // boards failed every attempt and shipped the crude backup, mostly for things the writer could
      // not change (the board type the plan fixed) or code could fix itself (a missing label).
      addRequiredParts(spec, beat);
      if (beat.requiredVisual?.stages.length && !beat.requiredVisual.stages.includes(spec.stage.kind)) console.log(`[canvas] ${beat.id}: kept as ${spec.stage.kind} (the contract asked for ${beat.requiredVisual.stages.join("/")}; the plan's stage wins)`);
      const contractNotes = beat.requiredVisual ? visualContractIssues(spec, beat.requiredVisual).filter((i) => !/requires|stage/i.test(i)) : [];
      // No quiz written inside a board: the check card is written separately, after the board.
      // No drawing task either (owner, 2026-10-17: "they are annoying"), even one the board model adds.
      if (spec.interaction?.kind === "quiz" || spec.interaction?.kind === "draw") delete spec.interaction;
      // A try-it task without enough reactions is left off, not a reason to fail the board.
      if (spec.interaction?.kind === "try" && spec.interaction.reactions.length < 2) delete spec.interaction;
      // A typed CS tree that forgot one of the example's links (a node left floating) gets it back by code.
      if (typedCs && opts.earlier?.length && (spec.stage.kind === "code" || spec.stage.kind === "structure") && spec.stage.structure) {
        const repaired = repairFromExample(spec.stage.structure, opts.earlier);
        if (repaired) {
          spec.stage.structure = repaired;
          console.log(`[canvas] board ${beat.id}: a node's link to its parent was missing — put back from the lesson's example`);
        }
      }
      // A node a step cuts out of the tree (re-linked around, never removed) is removed on that step, by code.
      if (typedCs && (spec.stage.kind === "code" || spec.stage.kind === "structure") && spec.stage.structure) {
        const cut = removeCutNodes(spec.stage.structure, spec.stage.steps);
        if (cut) {
          spec.stage.steps = cut;
          console.log(`[canvas] board ${beat.id}: a node cut out of the tree was left hanging — removed on its step`);
        }
      }
      const drawnStructure = spec.stage.kind === "code" ? spec.stage.structure : spec.stage.kind === "structure" ? spec.stage.structure : undefined;
      if (drawnStructure && (spec.stage.kind === "code" || spec.stage.kind === "structure") && keepSearchedCells(drawnStructure, spec.stage.steps)) console.log(`[canvas] board ${beat.id}: a search's removed cells are crossed out instead`);
      if (drawnStructure && (spec.stage.kind === "code" || spec.stage.kind === "structure") && repairPositionalIds(drawnStructure, spec.stage.steps, canvasSentences(beat.script))) console.log(`[canvas] board ${beat.id}: array ops read by position, rewritten to the cells' ids`);
      if (drawnStructure && attempt < 3) {
        const problem = narratedStructureMismatch(drawnStructure, spec.stage.kind === "code" || spec.stage.kind === "structure" ? spec.stage.steps : [], canvasSentences(beat.script));
        if (problem) {
          lastError = problem;
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
          continue;
        }
      }
      if (spec.stage.kind === "code" && spec.stage.structure && attempt < 3) {
        const problem = structureStateMismatch(spec.stage.structure, spec.stage.steps);
        if (problem) {
          lastError = problem;
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
          continue;
        }
      }
      // A typed DSA board draws what Aria says: the sets she colours, the links she flips.
      if (typedDsa && drawnStructure && (spec.stage.kind === "code" || spec.stage.kind === "structure") && attempt < 3) {
        const problem = dsaTeachingProblem(drawnStructure, spec.stage.steps, canvasSentences(beat.script));
        if (problem) {
          lastError = problem;
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
          continue;
        }
      }
      if (spec.stage.kind === "code" && attempt < 3) {
        const problem = missingStackProblem(spec.stage, spec.heading, beat.script);
        if (problem) {
          lastError = problem;
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
          continue;
        }
      }
      if (spec.stage.kind === "equation") {
        const problem = equationProblem((raw as { stage?: unknown }).stage, spec.stage, beat.script);
        if (problem) {
          // Kept in case no attempt passes: it ships with what Aria says written, like every other board
          // (it shipped the writer's one note instead: 1 of 9 planned notes on a Chemistry board, 2026-10-23).
          alignToNarration(spec, beat);
          deferRevealLeaks(spec, beat);
          await writeAsSaid(spec);
          closestEquation = spec;
          lastError = problem;
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
          continue;
        }
      }
      const structureProblem = boardStructureProblem(spec, needsStructure);
      if (structureProblem) {
        const plain = withoutStructure(spec);
        if (plain) await writeAsSaid(plain);
        plainCode = plain ?? plainCode;
        lastError = droppedSteps.length
          ? `${structureProblem}. ${droppedSteps.length} step operation(s) were NOT understood and were ignored: ${droppedSteps.join("; ")}. Use only these ops: {"op": "add", "id", "value", "parent", "side"}, {"op": "remove", "id"}, {"op": "link", "from", "to", "side"}, {"op": "unlink", "from", "to"}, {"op": "set", "id", "value"}, {"op": "swap", "a", "b"}, {"op": "point", "name", "to"}, {"op": "mark", "id", "as": "visit" | "compare" | "found" | "remove" | "done"}`
          : structureProblem;
        console.warn(`[canvas] board ${beat.id}: ${lastError}`);
        continue;
      }
      // Everything appears on the sentence that first says it (lib/canvas/narrationSync.ts).
      alignToNarration(spec, beat);
      deferRevealLeaks(spec, beat);
      await writeAsSaid(spec);
      // Beside code, a note that is itself a line of code only repeats it, often with other names.
      if (typedCs && spec.stage.kind === "code") spec.notes = spec.notes.filter((n) => !isCodeNote(n.text));
      // On a trace, each note goes up on the sentence that says it, however far the splitter moved it.
      if (typedCs && (spec.stage.kind === "code" || spec.stage.kind === "structure")) spec.notes = anchorTraceNotes(spec.notes, beat.script);
      // Vision pass, on by default since 2026-10-17 (DIAGRAM_VISION=off disables it): an editor looks
      // at the rendered diagram, labels included — the main diagram route was the one visual nobody
      // saw before a student did. The attempt that ships is the one checked: the repair used to go out
      // unseen, and three messy diagrams of one lecture were second attempts (live test, 2026-10-17).
      // A repair the editor still rejects is rebuilt — as a checked picture for a cell, organ or plant.
      if (spec.stage.kind === "diagram" && process.env.DIAGRAM_VISION !== "off" && attempt <= 2 && clock.left() > 45_000) {
        try {
          const { boardPng } = await import("../bench/renderSvg");
          const png = boardPng(spec);
          const verdict = await checkVectorDiagram(openai, png, beat.title, spec.stage.parts.map((p) => p.name), beat.script);
          costUsd += verdict.costUsd;
          const notes = [...verdict.problems, ...verdict.misspellings];
          if (!verdict.accurate && notes.length) {
            lastError = `textbook editor: ${notes.join("; ")}. Keep every number the narration states; spell every label as the narration spells it.`;
            if (attempt === 2 && !plain) return rebuildPlain(`the diagram is still wrong: ${notes.join("; ")}. It should show ${beat.title.toLowerCase()} correctly`);
            continue;
          }
        } catch (error) {
          console.log(`[canvas] ${beat.id}: vector vision skipped — ${(error as Error).message}`);
        }
      }
      const findings: Finding[] = [
        // A board-type rule the writer cannot satisfy ("requires the heart renderer, not illustration")
        // is the plan's business, not this board's: it never fails a board.
        ...auditBoardForRelease(spec, beat).filter((f) => !(f.gate === "semantic" && /requires (the |figure component )/.test(f.message)) && f.gate !== "quiz"),
        ...contractNotes.map((message) => ({ gate: "visual-contract", message })),
        // Words the layout had to leave off (an arrow's label, a callout, a step's second line): a note,
        // so the first attempt is rewritten shorter instead of shipping with words silently missing.
        ...(() => { takeLayoutDrops(); layoutPanel(spec); return takeLayoutDrops(); })().slice(0, 4).map((message) => ({ gate: "text-dropped", message: `${message} — write it shorter or with fewer items` })),
        ...figureDataIssues(spec, beat.script).map((message) => ({ gate: "figure-data", message })),
        // EVERY LINE OF WORKING SAYS WHAT IT IS, in one currency and steady units (lib/canvas/wordingChecks.ts;
        // owner QA brief, 2026-11-28: "50 − 40 = 10" with no label, "4 hours of pay" called "40 dollars per day"). A note.
        ...workingLineIssues(boardWorkingLines(spec)).slice(0, 3).map((message) => ({ gate: "working-label", message })),
        // Every line of code lit by the sentence that explains it (lib/canvas/codeSync.ts).
        ...codeSyncIssues(spec, beat.script),
        // A figure whose fixed design contradicts the board (a time axis where Aria never mentions time).
        ...(figureOf(spec) && !componentFitsSubject(figureOf(spec)!.component, `${beat.title} ${beat.brief} ${beat.script}`)
          ? [{ gate: "figure-content", message: `the ${figureOf(spec)!.component} figure does not fit this board (its axes or kind contradict what Aria says): draw what the narration describes instead — for a quantity against another quantity, a "graph" with those axes` }]
          : []),
        // A data figure given no data draws its built-in example: "−2 < x ≤ 3" on a rounding-bounds
        // board, twice, in a saved lecture (label check, 2026-10-17). Never shipped; the writer fills it.
        ...(figureOf(spec) && DEMO_DATA.has(figureOf(spec)!.component) && !Object.keys(figureOf(spec)!.params ?? {}).length
          ? [{ gate: "figure-content", message: `the ${figureOf(spec)!.component} figure has no params, so it would draw its built-in example: give it this board's own data from the narration` }]
          : []),
        // A graph shows how one quantity changes with another. Two flat lines of single numbers on a
        // "Comparison" axis from 0 to 1 (the speeds of light and sound, bench 2026-10-18) teach nothing.
        ...(spec.stage.kind === "graph" && spec.stage.curves.length > 0 && spec.stage.curves.every((c) => !/(?<![a-z])x(?![a-z])/i.test(c.expr))
          ? [{ gate: "figure-content", message: "every curve on this graph is a flat line of one number, so it shows no relationship: plot how one quantity changes with another, or — when the board only compares two values — draw the thing they describe instead of a graph" }]
          : []),
        // Words a line runs through, or printed over each other, cannot be read: "Longer wavelength"
        // across two boxes and an arrow through "absorbed energy" shipped on a light board (owner
        // screenshot, 2026-10-18). Two or more such collisions send the drawing back.
        ...(() => {
          const st = spec.stage;
          const drawing = st.kind === "figure" && st.component === "drawn" ? st.drawing : st.kind === "diagram" ? st.drawing ?? compileDiagram(st.spec) : undefined;
          const issues = drawing ? textCollisions(drawing) : [];
          return issues.length >= 2 ? [{ gate: "figure-content", message: `words on the diagram cannot be read — ${issues.slice(0, 3).join("; ")}: keep every word clear of lines, arrows and other words (inside a box, or beside what it names)` }]
            : issues.length ? [{ gate: "figure-data", message: `on the diagram, ${issues[0]}: move it clear` }] : [];
        })(),
        // A function graph draws the board's own curve or nothing: an unreadable "x^n" or "sin(x + h)"
        // drew the built-in x² − 2x − 3 on three calculus boards (bench, 2026-10-18).
        ...(figureOf(spec)?.component === "functionGraph" && functionGraphProblem(figureOf(spec)!.params ?? {})
          ? [{ gate: "figure-content", message: functionGraphProblem(figureOf(spec)!.params ?? {})! }]
          : []),
        ...(figureOf(spec) && figureOf(spec)!.component !== "drawn" && figureOf(spec)!.component !== "library"
          ? (() => {
              const fig = figureOf(spec)!;
              const foreign = foreignFigureWords(fig.component, fig.params ?? {}, `${beat.title} ${beat.brief} ${beat.script}`, fig.parts.map((p) => p.name));
              const message = `the figure shows words this board never teaches (${foreign.slice(0, 6).join(", ")}): fill its params with this board's own content from the narration`;
              return foreign.length >= 5 ? [{ gate: "figure-content", message }] : foreign.length ? [{ gate: "figure-data", message }] : [];
            })()
          : []),
      ];
      // A code line left unexplained is sent back once; after that the board ships with the note.
      let fatal = findings.filter((f) => FATAL_GATES.has(f.gate) || (f.gate === "code-sync" && attempt === 1));
      // READABLE OR NOTHING (owner, 2026-10-25: "I don't wanna see such petty issues again"). On a typed maths
      // or CS lesson, words with no room, writing too small to read, a drawing moved off its place and parts
      // that overlap are faults, never notes: the board is written again, and if it never comes out clean the
      // plain written backup ships — never the crowded board (TLS, bipartite and paging lectures).
      // A flow's arrow label left off for want of room is not shown at all, so it never overlaps: only a sketch's
      // words, overlapping parts and arrows through cards count (31 of 56 saved boards flagged otherwise).
      const unreadable = findings.filter((f) => f.gate === "layout" || (f.gate === "text-dropped" && (spec.stage.kind === "sketch" || /no path clear|too small/.test(f.message))));
      if (labTyped && unreadable.length && !fatal.length) fatal = unreadable.map((f) => ({ ...f, message: `${f.message}. Draw fewer, bigger parts with short labels, spaced across the whole board` }));
      // THE STUDENT IS ABOUT TO REACH THIS BOARD (opts.hurry, lib/progressiveLectureWorker.ts): the polish
      // passes are skipped — a second review, a second examiner read unless the first found false maths or
      // wrong code, a rewrite for minor faults, growing the narration, tidying notes. A student waiting
      // on a board loses more than a small blemish costs; fixes for real faults still run.
      const hurried = opts.hurry?.() ?? false;
      // The review judges what the student will see; only its serious findings count as fatal. An opening board
      // is reviewed once: the student is waiting for it before the lesson can start (owner, 2026-10-27).
      if (!fatal.length && !((hurried || opts.opening) && reviews.used >= 1)) {
        const review = await reviewBoard(openai, topic, spec, beat, reviews);
        costUsd += review.costUsd;
        // A label on the WRONG part misleads a student (owner, 2026-10-17: labels "very very very
        // accurate"); a label merely missing does not, and stays a note.
        // A GRAPH SHIPS UNLESS SOMETHING IS SERIOUSLY WRONG (owner, 2026-10-18: "in 95 percent it should
        // show the graph"). "Invented data" on a graph means numbers Aria never said: the graph becomes a
        // shape graph — the same curve with no numbers — and ships, where three enzyme curves and the
        // photoelectric line were rejected twice and became cards. Wrong shape, topic or axes still block.
        if (spec.stage.kind === "graph" && review.problems.some((p) => p.kind === "invented-data")) {
          spec.stage.qualitative = true;
          if (spec.interaction?.kind === "try" && spec.interaction.readouts?.length) spec.interaction = { ...spec.interaction, readouts: [] };
          review.problems = review.problems.map((p) => (p.kind === "invented-data" ? { ...p, kind: "graph-numbers-hidden" } : p));
          console.log(`[canvas] ${beat.id}: graph numbers Aria never says — shown as a shape graph`);
        }
        // A try-it readout ("Temperature = 50 gives rate = 1") is a number the student reads off a
        // slider, not the graph: a fault in it takes the readouts away, never the graph.
        if (spec.stage.kind === "graph" && spec.interaction?.kind === "try" && review.problems.some((p) => /\bread-?outs?\b/i.test(p.detail))) {
          spec.interaction = { ...spec.interaction, readouts: [] };
          review.problems = review.problems.filter((p) => !/\bread-?outs?\b/i.test(p.detail));
        }
        // "There is no "White blood cell" label. Add the label" is a label missing, not a wrong one (blood lesson, 2026-10-27).
        let serious = review.problems.filter((p) => FATAL_REVIEW.has(p.kind) || (p.kind === "mislabelled" && !/\b(missing|not (?:visibly )?labell?ed|unlabell?ed|no label|lacks? (?:a |its )?label)|\bno\s+["“'][^"”']{1,60}["”']\s+label|\badd (?:the |a |an )?label\b/i.test(p.detail)));
        // A note's wording the review rewords itself is corrected here, with no rewrite (boardReview.ts).
        const reworded = serious.filter((p) => p.from && p.to && applyReviewWording(spec, p.from, p.to));
        if (reworded.length) {
          console.log(`[canvas] ${beat.id}: the review's wording applied, no rewrite — ${reworded.map((p) => `"${p.from}" → "${p.to}"`).join(", ")}`);
          serious = serious.filter((p) => !reworded.includes(p));
          review.problems = review.problems.filter((p) => !reworded.includes(p));
        }
        for (const p of serious) for (const words of notesCalledWrong(spec, p)) wrongNotes.set(wrongNoteKey(words), p.to);
        if (serious.length) {
          fatal = serious.map((p) => ({ gate: "review", message: `${p.kind}: ${p.detail}` }));
          if (serious.some((p) => VISUAL_FAULTS.has(p.kind))) visualRejections++;
          console.log(`[canvas] ${beat.id}: board review sent it back — ${fatal.map((f) => f.message).join(" | ").slice(0, 400)}`);
        } else findings.push(...review.problems.map((p) => ({ gate: "review-note", message: `${p.kind}: ${p.detail}` })));
      }
      if (visualRejections >= 2 && !plain && (beat.stage === "figure" || beat.stage === "graph" || beat.stage === "illustration" || beat.stage === "diagram")) return rebuildPlain(fatal.map((f) => f.message).join("; "));
      // A visual the review rejected twice is never shipped by an unreviewed third attempt: an already
      // plain board drops its diagram altogether (the blood-vessel figure shipped this way, 2026-10-17).
      if (visualRejections >= 2 && plain && beat.stage === "figure" && clock.left() > 25_000) {
        console.log(`[canvas] ${beat.id}: the review rejected its ${beat.figure} twice — rebuilt without a diagram`);
        const bare = await generateSpec(openai, topic, plan, plainBeat(beat, false, labPlain, typedCs), clock, [...extra, `An earlier diagram on this board was rejected: ${fatal.map((f) => f.message).join("; ").slice(0, 300)}. Teach it without a diagram.`], true, { domain: opts.domain, typed: opts.typed });
        return { ...bare, costUsd: bare.costUsd + costUsd };
      }
      // THE MATHS EXAMINER reads a board the code checks and the review passed (maths lectures only).
      // A third read only after a rewrite that still has false maths, a broken line or a contradicting
      // figure: those never ship while there is time to fix them.
      const serious = (kinds: string[]) => kinds.some((k) => /false-maths|garbled|figure-contradicts|wrong-code|wrong-trace/.test(k));
      const examine = hurried ? mathsChecks < 1 || (mathsChecks < 2 && examined && serious(examined.faults)) : mathsChecks < 2 || (mathsChecks < 3 && examined && serious(examined.faults));
      if (!fatal.length && opts.mathsCheck && examine && clock.left() > 45_000) {
        mathsChecks++;
        const verdict = await mathsCheck(openai, topic, spec, beat, Math.min(60_000, clock.left() - 30_000), opts.examiner ?? "maths");
        costUsd += verdict.costUsd;
        // Working Aria says that the board does not show is written in by code, at its sentence
        // (lib/canvas/writeMissing.ts); only a line that could not be written goes back to the writer.
        const missing = verdict.problems.filter((p) => isMissingLine(p.kind));
        const wrote = missing.length ? writeMissingLines(spec, missing, beat.script, canvasSentences(beat.script).length) : { written: 0, left: [] };
        if (wrote.written) console.log(`[canvas] ${beat.id}: wrote ${wrote.written} line(s) of working Aria says that the board did not show`);
        verdict.problems = verdict.problems.filter((p) => !missing.includes(p) || wrote.left.includes(p));
        const said = verdict.problems.filter((p) => p.where === "narration" && !isMissingLine(p.kind));
        let narrationChanged = 0;
        if (said.length) {
          // A squeezed trace may grow the narration only while a rewrite of the board will surely follow
          // (the plan already splits most of them: lib/canvas/squeeze.ts); a rewrite that ran out of time
          // was paid for and then undone (CS round 4, 7 times).
          const patched = patchNarration(beat.script, said, { grow: !hurried && mathsChecks < 2 && clock.left() > 150_000 });
          narrationChanged = patched.changed;
          if (patched.changed) {
            beat.script = patched.script;
            console.log(`[canvas] ${beat.id}: maths examiner corrected ${patched.changed} sentence(s) of the narration`);
          }
        }
        const drawn = verdict.problems.filter((p) => p.where === "board" || isMissingLine(p.kind));
        console.log(`[canvas] ${beat.id}: maths examiner (${MATHS_CHECK_MODEL}, ${Math.round(verdict.ms / 1000)}s, $${verdict.costUsd.toFixed(4)})${verdict.checked ? "" : " skipped"} — ${verdict.problems.length ? verdict.problems.map((p) => `${p.where}/${p.kind}: ${p.detail}`).join(" | ").slice(0, 500) : "ships"}`);
        const rewrite = (!hurried && mathsChecks < 2) || (mathsChecks < 3 && serious(drawn.map((p) => p.kind)));
        if (drawn.length && rewrite) {
          examined = { spec, faults: drawn.map((p) => `${p.kind}: ${p.detail}`), problems: drawn, script: beat.script };
          fatal = [{ gate: "maths", message: mathsFixes(drawn) }];
        } else if (drawn.length || (said.length && mathsChecks >= 2)) {
          // No rewrite will follow: on a CS board the examiner's corrections are applied on the board itself
          // (lib/canvas/boardFacts.ts); maths keeps the parent branch's behaviour (owner, 2026-10-25).
          const applied = typedCs ? applyExaminerFixes(spec, drawn) : { fixed: 0, left: drawn };
          if (applied.fixed) console.log(`[canvas] ${beat.id}: applied ${applied.fixed} of the examiner's corrections on the board`);
          findings.push(...applied.left.map((p) => ({ gate: "maths-note", message: `${p.kind}: ${p.detail}` })));
        } else if (narrationChanged && mathsChecks < 2) {
          // The narration changed under a board written for it: the board is written once more for the new
          // words — only when it really changed (a refused fix used to cost a rewrite for nothing).
          fatal = [{ gate: "maths", message: `the narration was corrected (${said.map((p) => p.fix).join(" ")}): write the board for it` }];
        }
      }
      // A TYPED CS BOARD that passed every other check (lib/canvas/csLessons.ts): real values in the variables
      // panel, the lesson's one example, one parent per node, messages that arrive as arrows, and a board that
      // keeps pace with Aria. Checked last, so a board sent back for these has been reviewed and examined —
      // it is kept and ships if no rewrite passes. Sent back at most twice.
      // A board the student is about to reach still gets ONE rewrite for what would teach wrongly (a deletion
      // only said, words for values, the answer hard-coded, the same code rewritten); the finer checks wait.
      if (!fatal.length && typedCs && attempt < 3 && (!hurried || attempt === 1) && clock.left() > 40_000) {
        const st = spec.stage;
        const steps = st.kind === "code" || st.kind === "structure" ? st.steps : null;
        const sentences = canvasSentences(beat.script);
        // ONE TRACE ON THE BOARD (hashing lecture, 2026-12-05: "49: 9 → 0" written, never drawn or said; 69 passed an
        // empty cell and was never put in cell 3). Free: only what the writer's ops can fix is sent back, once;
        // what Aria says or when a note goes up is logged (lib/canvas/traceAgreement.ts).
        const traced = steps ? traceGate(spec, beat.script) : null;
        if (traced?.logged.length) console.warn(`[canvas] board ${beat.id}: trace disagrees with the narration — ${traced.logged.join(" | ").slice(0, 500)}`);
        if (traced?.sendBack && traceSentBack) console.warn(`[canvas] board ${beat.id}: trace still disagrees after its one rewrite — ${traced.sendBack.slice(0, 400)}`);
        const trace = traceSentBack ? null : traced;
        const serious = (steps && panelHere(st.kind) ? placeholderProblem(steps) : null)
          // A reference PDF's code is the document's own listing: it is not judged as code the writer chose.
          ?? (st.kind === "code" && !opts.documentCode ? continuedCodeProblem(st.lines, opts.continueCode) ?? hardcodedResultProblem(st.lines) : null)
          ?? (drawnStructure && steps ? structureChangeProblem(drawnStructure, steps, sentences) ?? pointerNameProblem(drawnStructure, steps) : null)
          ?? (drawnStructure ? claimedLinksProblem(drawnStructure, sentences) : null)
          ?? (steps && st.kind === "code" ? crowdedStepsProblem(steps) : null)
          // "a^b mod n = r" is computed: a wrong value teaches wrongly (lib/canvas/csLessons.ts).
          ?? modPowProblem([...spec.notes.map((n) => n.text), beat.script])
          ?? trace?.sendBack ?? null;
        if (serious && serious === trace?.sendBack) traceSentBack = true;
        const problem = serious ?? (hurried ? null
          : (drawnStructure && opts.earlier?.length ? exampleProblem(drawnStructure, opts.earlier, beat.script) : null)
          ?? (drawnStructure && steps ? parentForestProblem(topic, drawnStructure, steps) ?? protocolStartProblem(topic, drawnStructure, steps) : null)
          ?? (!beat.overview && !beat.refresher ? syncProblem(spec, beat.script) : null));
        if (problem) {
          csFallback ??= spec;
          fatal = [{ gate: "cs-board", message: problem }];
          console.warn(`[canvas] board ${beat.id}: ${problem}`);
        }
      }
      if (fatal.length) {
        // The writer is told the serious faults only — a long list of notes made it fix one thing and break another.
        lastError = fatal.map((f) => `${f.gate}: ${f.message}`).join("; ");
        continue;
      }
      // No serious fault. The first attempt with notes gets one more try to tidy them; after that the
      // best board ships — notes never send a lecture to the backup.
      if (findings.length && attempt === 1 && !hurried && !opts.opening && clock.left() > 60_000) {
        if (!softest || findings.length < softest.faults) softest = { spec, faults: findings.length };
        lastError = findings.slice(0, 3).map((f) => `${f.gate}: ${f.message}`).join("; ");
        continue;
      }
      const best = softest && softest.faults < findings.length ? softest.spec : spec;
      const cleared = clearWrongNotes(best, wrongNotes);
      if (cleared.length) console.log(`[canvas] ${beat.id}: a note the review called wrong was kept by the rewrite — ${cleared.join(", ")}`);
      if (findings.length) console.log(`[canvas] ${beat.id}: shipped with ${findings.length} note(s) — ${findings.map((f) => f.gate).join(", ")}`);
      if (best.stage.kind === "diagram") await saveSharedDiagramRecord(diagramKeyFor(beat), { spec: best }).catch(() => undefined);
      return { spec: inStep(best), costUsd, attempts: attempt };
    } catch (error) {
      costUsd += (error as { costUsd?: number }).costUsd ?? 0;
      lastError = (error as Error).message;
    }
  }
  if (softest) {
    console.log(`[canvas] ${beat.id}: kept the best attempt (${softest.faults} note(s)) — ${lastError ?? ""}`);
    return { spec: inStep(softest.spec), costUsd, attempts: 3 };
  }
  if (csFallback) {
    console.log(`[canvas] ${beat.id}: shipped the reviewed board the CS checks sent back — no rewrite passed in time (${lastError ?? ""})`.slice(0, 400));
    // A data-structure board whose structure does not do what Aria says (BST lecture, 2026-10-25: "delete 8"
    // was said and nothing was removed — the rewrite timed out) is INCOMPLETE: the worker writes it again.
    if (typedCs && needsStructure) {
      const faults = [...new Set([...failures, ...(lastError ? [lastError] : []), ...(heapHint ? [heapHint] : [])])];
      return { spec: inStep(csFallback), costUsd, attempts: 3, incomplete: faults };
    }
    return { spec: inStep(csFallback), costUsd, attempts: 3 };
  }
  if (closestEquation) {
    // No attempt passed: the closest one ships without any incomplete or false line of working.
    if (closestEquation.stage.kind === "equation") {
      const dropped = dropBrokenRows(closestEquation.stage, checkNumbers);
      if (dropped) console.log(`[canvas] ${beat.id}: ${dropped} broken or false line(s) of working taken off the kept board`);
    }
    return { spec: inStep(closestEquation), costUsd, attempts: 3 };
  }
  if (plainCode) {
    console.warn(`[canvas] board ${beat.id}: kept as code without its structure`);
    // INCOMPLETE, not done: the worker writes it again with these faults rather than ship the code alone.
    if (lastError && !failures.includes(lastError)) failures.push(lastError);
    return { spec: inStep(plainCode), costUsd, attempts: 3, incomplete: failures };
  }
  if (examined && !typedCs) {
    // Maths ships the examined board as on the parent branch (owner, 2026-10-25).
    console.log(`[canvas] ${beat.id}: shipped the examined board — its rewrite did not pass in time (${examined.faults.join(" | ").slice(0, 300)})`);
    return { spec: inStep(examined.spec), costUsd, attempts: 3 };
  }
  if (examined) {
    // Its rewrite ran out of time: the examiner's own corrections are applied on it instead of shipping the
    // faults (bipartite check lecture: "E = blue" while Aria said red). Aria's corrected sentences stay with
    // it when the narration kept its length, so the board and her words still match.
    const applied = applyExaminerFixes(examined.spec, examined.problems);
    if (canvasSentences(beat.script).length === canvasSentences(examined.script).length) writtenFor.set(examined.spec, beat.script);
    console.log(`[canvas] ${beat.id}: shipped the examined board with ${applied.fixed} of its ${examined.problems.length} correction(s) applied — its rewrite did not pass in time (${examined.faults.join(" | ").slice(0, 300)})`);
    return { spec: inStep(examined.spec), costUsd, attempts: 3 };
  }
  // Serious faults on every attempt: the writer builds the same board plainly (a clear flow or a worked
  // equation) before anything is left to the code-built backup.
  if (!plain && clock.left() > 35_000) return rebuildPlain(lastError ?? "its visual did not fit the narration");
  console.log(`[canvas] ${beat.id}: every attempt failed — last reason: ${lastError ?? "time budget"}`);
  // The backup is built from what Aria says. It always ships: a lecture never stops for one board.
  const backupBeat = visualRejections ? plainBeat(beat, true, labPlain, typedCs) : beat;
  if (lastError && !failures.includes(lastError)) failures.push(lastError);
  return { spec: fallbackSpec(backupBeat), costUsd, attempts: -1, incomplete: failures };
}

const SHORTEN_PROMPT = `You rewrite pieces of text from a school lesson board so each fits its room. Return JSON only: {"items": [{"i": number, "text": string}]}. Each new text keeps the meaning, the key term, every number and unit, and the notation (CO₂, x², ≤), reads as a complete phrase, and has AT MOST the number of characters given — count them. Drop filler words first, then secondary detail; never end with "…".`;

/** One small call: every over-long text rewritten within its exact room. */
export async function shortenToFit(openai: OpenAI, items: Array<{ text: string; max: number }>): Promise<{ replacements: Map<string, string>; costUsd: number }> {
  // Every piece in one call (24 left the rest of a crowded board cut).
  const unique = [...new Map(items.map((item) => [item.text, item])).values()].slice(0, 48);
  const list = unique.map((item, i) => ({ i, max: item.max, text: item.text }));
  const { json, costUsd } = await bounded(jsonCall(openai, SPEC_MODEL, SHORTEN_PROMPT, JSON.stringify({ items: list }), Math.min(4000, 400 + list.length * 60)), 20_000, "shorten");
  const replacements = new Map<string, string>();
  for (const out of ((json as { items?: Array<{ i?: number; text?: string }> }).items ?? [])) {
    const item = typeof out.i === "number" ? list[out.i] : undefined;
    const text = typeof out.text === "string" ? out.text.replace(/\s+/g, " ").trim().replace(/…$/, "") : "";
    if (!item || !text) continue;
    // Still too long: ended at a natural break, never cut mid-phrase with "…".
    replacements.set(item.text, text.length <= item.max ? text : trimToFit(text, item.max));
  }
  return { replacements, costUsd };
}

/** Every string in the model's board JSON equal to an over-long text is replaced by its rewrite. */
function replaceStrings(value: unknown, replacements: Map<string, string>): void {
  if (!value || typeof value !== "object") return;
  const entries = Array.isArray(value) ? value.map((v, i) => [i, v] as const) : Object.entries(value as Record<string, unknown>);
  for (const [key, child] of entries) {
    if (typeof child === "string") {
      const norm = child.replace(/\s+/g, " ").trim();
      if (replacements.has(norm)) (value as Record<string | number, unknown>)[key] = replacements.get(norm);
      // A diagram's list param ("for": "a; b; c") holds the over-long item inside a longer string.
      else for (const [from, to] of replacements) if (from.length >= 8 && norm.includes(from)) (value as Record<string | number, unknown>)[key] = norm.split(from).join(to);
    } else replaceStrings(child, replacements);
  }
}

/** The longest phrase the notes column writes (two lines of the column). */
export const SPOKEN_NOTE_MAX = 34;

const KEY_WORDS_PROMPT = `You make sure EVERY KEY WORD a teacher says is written on the board. You get one board's sentences, numbered from 0, each with what is already written for it. A key word is a term, name, number, quantity, example, formula or result the student should remember. For each sentence, find the key words it says that are NOT already written (in its notes, or anywhere on the board), and write notes that cover them: at most 2 notes per sentence, each at most ${SPOKEN_NOTE_MAX} characters, a phrase not a sentence, in the sentence's OWN words ("training data: model learns", "test error ≫ training error", "Lahore traffic photos"). Never a word the sentence does not say; never repeat what is written. Each note must mean on its own what the sentence means: keep its "not", "no" or "instead" ("not perfect words", "describe it, don't stop") — never a bare fragment that reads the other way ("perfect words", "stopping for a long time"). A question Aria asks the student gets no note that answers it (write its key words, never the answer); the answer goes on the sentence that gives it. A sentence whose key words are all written, or that has nothing to remember ("Let's look at this next.", "Pause and think.", "This part is new, so I will build it from scratch."), gets no note. Return JSON only: {"notes": [{"s": number, "text": string}]}.`;

/**
 * EVERY KEY WORD ARIA SAYS IS ON THE BOARD (owner, 2026-12-11: "what aria is speaking at least key words should be
 * there", then "every key word should be on the board"). The planner writes a phrase for about 7 in 10 sentences,
 * and the reading-level rewrite then splits sentences (6 became 9 or 12 on an overfitting lecture) while the phrases
 * stay on the first half, so a third of what she said had nothing written, and a written sentence often kept only
 * one of its terms. A typed lecture's board in the standard look (`keyWordsEverySentence`, set in
 * lib/canvas/progressive.ts) gets one small call adding notes for every key word said and not yet written.
 */
async function keyWordsForBareSentences(openai: OpenAI, beat: CanvasPlanBeat, clock: Clock): Promise<{ notes: Array<{ s: number; text: string }>; costUsd: number } | null> {
  if (!beat.keyWordsEverySentence || beat.course || beat.stage === "exam" || process.env.CANVAS_KEY_WORDS === "off") return null;
  // A board whose template writes its own words (the opener's title, a key idea, a quote…) keeps them.
  if (beat.boardTemplate && beat.boardTemplate.kind !== "drawn" && beat.boardTemplate.kind !== "drawn-on") return null;
  const sentences = canvasSentences(beat.script);
  if (!sentences.length || clock.left() < 25_000) return null;
  // Read where the notes will stand: anchorNotes moves a planned note to the sentence that says its words (an
  // overfitting test, 2026-12-11: 4 notes for 4 sentences, two of them left bare by the move).
  const anchored = anchorNotes((beat.boardNotes ?? []).map((n, i) => ({ id: `p${i}`, text: n.text, s: n.s })), beat.script);
  const drawn = [...new Set([...(beat.requiredVisual?.mustShow ?? []), ...(beat.objects ?? []).map((o) => (typeof o === "string" ? o : (o as { name?: string }).name ?? ""))].filter(Boolean))];
  const user = [
    `Board: ${beat.title}`,
    drawn.length ? `Also on the board (its diagram): ${drawn.join("; ")}` : "",
    ...sentences.map((x, i) => `${i}. ${x}\n   written: ${anchored.filter((n) => n.s === i).map((n) => `"${n.text}"`).join(", ") || "(nothing)"}`),
  ].filter(Boolean).join("\n");
  const { json, costUsd } = await bounded(jsonCall(openai, PLAN_MODEL, KEY_WORDS_PROMPT, user, 2500), 25_000, "key words");
  const raw = (json as { notes?: unknown }).notes;
  const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const written = new Set(anchored.map((n) => flat(n.text)));
  const perSentence = new Map<number, number>();
  const notes = (Array.isArray(raw) ? raw : []).flatMap((n) => {
    const s = (n as { s?: unknown }).s;
    const text = typeof (n as { text?: unknown }).text === "string" ? ((n as { text: string }).text).replace(/\s+/g, " ").trim() : "";
    if (typeof s !== "number" || !Number.isInteger(s) || s < 0 || s >= sentences.length || !text || written.has(flat(text))) return [];
    const count = perSentence.get(s) ?? 0;
    if (count >= 2) return [];
    perSentence.set(s, count + 1);
    written.add(flat(text));
    return [{ s, text: text.length <= SPOKEN_NOTE_MAX ? text : trimToFit(text, SPOKEN_NOTE_MAX) }];
  });
  return { notes, costUsd };
}
/**
 * The board's notes are what Aria says, sentence by sentence (lib/canvas/plan.ts boardNotes): each
 * appears on exactly its sentence, so the student reads what they hear. A phrase over the column's
 * room is rewritten to fit, never cut.
 */
async function spokenNotes(openai: OpenAI, beat: CanvasPlanBeat, clock: Clock): Promise<{ notes: CanvasBoardSpec["notes"]; costUsd: number }> {
  let costUsd = 0;
  const filled = await keyWordsForBareSentences(openai, beat, clock).catch((error: Error) => { console.warn(`[canvas] ${beat.id}: key words skipped — ${error.message}`); return null; });
  if (filled?.notes.length) console.log(`[canvas] ${beat.id}: key words written for ${filled.notes.length} sentence(s) that had none`);
  costUsd += filled?.costUsd ?? 0;
  const planned = [...(beat.boardNotes ?? []), ...(filled?.notes ?? [])].sort((a, b) => a.s - b.s);
  if (!planned.length) return { notes: [], costUsd };
  const long = planned.filter((n) => n.text.length > SPOKEN_NOTE_MAX).map((n) => ({ text: n.text, max: SPOKEN_NOTE_MAX }));
  let fitted = new Map<string, string>();
  if (long.length && clock.left() > 20_000) {
    const out = await shortenToFit(openai, long).catch(() => null);
    if (out) { fitted = out.replacements; costUsd += out.costUsd; }
  }
  const notes = planned.map((n, i) => {
    const text = n.text.length <= SPOKEN_NOTE_MAX ? n.text : fittedNote(n.text, fitted.get(n.text), SPOKEN_NOTE_MAX);
    return { id: `say-${i + 1}`, text, s: n.s };
  });
  return { notes, costUsd };
}

type Finding = { gate: string; message: string };


/** Figures that are only their data: with no params they draw a built-in example from another lesson. */
const DEMO_DATA = new Set(["numberLine", "dotPlot", "barChart", "pieChart", "histogram", "boxPlot", "scatterPlot", "cumulativeFrequency", "venn", "probabilityTree", "sankey", "sequences", "functionGraph", "coordinateGrid", "argand", "timeline", "causeConsequence", "conceptTable", "evaluationScale", "sourceCard"]);

/** Faults a board may never ship with: wrong numbers, unbalanced reactions, another lesson's content. */
const FATAL_GATES = new Set(["numbers", "atom-balance", "figure-content"]);
/** Review findings that mean the board would mislead a student. */
const FATAL_REVIEW = new Set(["factually-wrong", "contradicts-narration", "invented-data", "wrong-visual", "off-topic"]);

/**
 * The parts a figure must show — the task's own minimum and what the syllabus contract names — are
 * labelled by code when the writer left them off ("required part solution-set is not visibly labelled"
 * failed every attempt of several boards, audit 2026-10-17).
 */
function addRequiredParts(spec: CanvasBoardSpec, beat: CanvasPlanBeat): void {
  if (spec.stage.kind === "diagram") {
    const drawing = spec.stage.drawing;
    if (!drawing) return;
    const sentences = canvasSentences(beat.script);
    for (const id of beat.requiredVisual?.mustShow ?? []) {
      if (spec.stage.parts.some((p) => p.id === id || p.name.toLowerCase() === id.toLowerCase())) continue;
      const part = drawing.parts.find((p) => p.id === id || p.name.toLowerCase().includes(id.toLowerCase()));
      if (!part) continue;
      const said = sentences.findIndex((x) => x.toLowerCase().includes(part.name.toLowerCase().replace(/\s*\(.*\)$/, "")));
      spec.stage.parts.push({ id: part.id, name: part.name, s: Math.max(0, said) });
    }
    return;
  }
  if (spec.stage.kind !== "figure") return;
  const stage = spec.stage;
  const available = stage.asset?.parts ?? (stage.component === "drawn" ? [] : figureComponent(stage.component)?.build(stage.params ?? {}).parts ?? []);
  const want = new Set([...(classifyInstructionalTask(beat).figure === stage.component ? classifyInstructionalTask(beat).requiredParts ?? [] : []), ...(beat.requiredVisual?.mustShow ?? [])]);
  const sentences = canvasSentences(beat.script);
  for (const id of want) {
    if (stage.parts.some((p) => p.id === id)) continue;
    const part = available.find((p) => p.id === id);
    if (!part) continue;
    const said = sentences.findIndex((x) => x.toLowerCase().includes(part.name.toLowerCase().replace(/\s*\(.*\)$/, "")));
    stage.parts.push({ id: part.id, name: part.name, s: Math.max(0, said) });
  }
}

export { fallbackSpec, pictureRequestProblem };

/* ── pictures ─────────────────────────────────────────────────────────────────────────────── */

/**
 * A PICTURE'S INK for the "drawn-on" board template (lib/canvas/pictureInk.ts): traced once from the picture and kept
 * beside it (shared like the picture, or the student's own). A picture with no clear outlines (ink everywhere) gets
 * none, and the board is then drawn as it is.
 */
async function inkFor(userId: string, name: string, share: boolean, display: Buffer, beatId: string, log: string[]): Promise<string | undefined> {
  const inkName = `${name}-ink`;
  try {
    if (share && (await loadSharedCanvasImage(inkName))) return `/api/canvas-lecture/image/${inkName}`;
    const ink = await pictureInk(display);
    const covered = await inkCoverage(ink);
    if (covered > 0.32) {
      log.push(`${beatId}: picture ink too dense (${Math.round(covered * 100)}%) — drawn-on not used`);
      return undefined;
    }
    if (share) await saveSharedCanvasImage(inkName, ink);
    else await saveCanvasImage(userId, inkName, ink);
    log.push(`${beatId}: picture ink traced (${Math.round(covered * 100)}% inked)`);
    return `/api/canvas-lecture/image/${inkName}`;
  } catch (error) {
    log.push(`${beatId}: picture ink failed — ${(error as Error).message.slice(0, 80)}`);
    return undefined;
  }
}

/**
 * THE BOARD'S TEMPLATE, checked and timed on `script` (lib/canvas/boardTemplates.ts): every word, date, number and
 * quote it shows must be in what Aria says, or the board is drawn as its stage draws it. Called once the board is
 * written, and again on the final script by the lecture worker (the script is reworded after the board is made).
 */
export function withBoardTemplate(spec: CanvasBoardSpec, beat: CanvasPlanBeat, script: string, log: string[]): CanvasBoardSpec {
  const { template: _old, ...base } = spec;
  void _old;
  if (!boardTemplatesOn() || !beat.boardTemplate || beat.course) return base;
  const marksOf = () => layoutPanel(base).marks as unknown as Parameters<typeof finalizeTemplate>[0]["marks"];
  const result = finalizeTemplate({ choice: beat.boardTemplate, script, spec: base, marks: beat.boardTemplate.kind === "drawn" ? marksOf() : undefined });
  if ("reason" in result) {
    // The board changed after the choice (its picture refused or rebuilt as a diagram, its words not as planned): a
    // board the pen can draw is drawn as spoken rather than left as it is (browser test, 2026-12-10: three callouts lost
    // their pictures and fell back to plain boards).
    if (beat.boardTemplate.kind !== "drawn" && DRAWABLE_STAGES.has(base.stage.kind)) {
      const drawn = finalizeTemplate({ choice: { kind: "drawn", why: `in place of ${beat.boardTemplate.kind}` }, script, spec: base, marks: marksOf() });
      if ("template" in drawn) {
        log.push(`${beat.id}: board template "${beat.boardTemplate.kind}" not used — ${result.reason}; drawn as spoken instead`);
        return { ...base, template: drawn.template };
      }
    }
    log.push(`${beat.id}: board template "${beat.boardTemplate.kind}" not used — ${result.reason}`);
    return base;
  }
  return { ...base, template: result.template };
}

/**
 * THE PICTURE MOVES WITH THE NARRATION (owner, 2026-12-09; lib/canvas/pictureMotion.ts): a typed lecture's textbook
 * picture gets the template the picture agent chose (or the board's own best fit) and its moments, timed to where
 * Aria names each part. Played only in the standard lecture (components/canvas/LessonCanvas.tsx pictureMotion).
 */
function withPictureMotion(spec: CanvasBoardSpec, beat: CanvasPlanBeat, log: string[]): CanvasBoardSpec {
  if (!pictureTemplatesOn() || beat.course || spec.stage.kind !== "illustration" || !isPlainTextbookPicture(spec)) return spec;
  const stage = spec.stage;
  const template = beat.pictureTemplate ?? ruleTemplate(stage.parts, splitNarrationSentences(beat.script ?? ""));
  const motion = pictureMotionFor(stage, beat.script ?? "", template, beat.pictureTemplateWhy);
  if (!motion) return spec;
  const boxed = stage.parts.filter((p) => p.box).length;
  log.push(`${beat.id}: picture motion "${template}"${beat.pictureTemplate ? "" : " (by rule)"} — ${motion.keyframes.length} moment(s), ${boxed}/${stage.parts.length} part(s) boxed`);
  return { ...spec, stage: { ...stage, motion } };
}

export function sharedIllustrationName(subject: string, parts: string[]): string {
  const signature = JSON.stringify({ model: illustrationImageModel(), style: ILLUSTRATION_STYLE_VERSION, subject: subject.trim().toLowerCase(), parts: parts.map((part) => part.trim().toLowerCase()).sort() });
  return `asset-${createHash("sha256").update(signature).digest("hex").slice(0, 32)}`;
}

function fallbackReason(error: unknown): "budget" | "generation" | "validation" | "storage" {
  const message = error instanceof Error ? error.message : String(error);
  if (/no time|timed out|budget/i.test(message)) return "budget";
  if (/blob|container|storage|store|upload/i.test(message)) return "storage";
  if (/locat|verify|part|text in image|valid/i.test(message)) return "validation";
  return "generation";
}

/**
 * The same board rewritten without a picture by the board writer (a real flow or worked equation,
 * reviewed like any board) — used when no picture passed its check and there is time for one call.
 */
export function plainRebuild(openai: OpenAI, topic: string, plan: CanvasPlanBeat[], beat: CanvasPlanBeat, clock: Clock, extra: string[] = []): () => Promise<{ spec: CanvasBoardSpec; costUsd: number } | null> {
  return async () => {
    if (clock.left() < 35_000) return null;
    // A maths picture that could not be made: the board is WRITTEN — what Aria writes as she speaks — never a
    // code figure or a sketch (owner, 2026-10-26: "remove code library from maths completely").
    if (beat.mathsPicture) return { spec: fallbackSpec(beat), costUsd: 0 };
    // With time left, the vector diagram first (it falls back to the plain board itself).
    const vector = VECTOR_DIAGRAMS && clock.left() > 110_000 && beat.stage === "illustration";
    const made = vector
      ? await generateSpec(openai, topic, plan, { ...beat, stage: "figure", figure: "drawn", figureAsset: undefined, objects: [], requiredVisual: beat.requiredVisual ? { ...beat.requiredVisual, stages: ["figure"] } : undefined }, clock, [...extra, "A textbook picture of this board could not be made accurately; it is drawn as a diagram instead."], true)
      : await generateSpec(openai, topic, plan, plainBeat(beat), clock, [...extra, "A textbook picture of this board could not be made accurately. Teach the same idea without a picture, with every box and arrow carrying what the narration says."], true);
    return { spec: made.spec, costUsd: made.costUsd };
  };
}

/**
 * A typed-prompt or PDF maths board's figure drawn by gpt-image-2, white on black (lib/canvas/mathsPicture.ts).
 * A figure that cannot be made leaves the board the sketch it was before; with no time for that, written.
 */
async function mathsIllustration(openai: OpenAI, userId: string, lectureId: string, beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[], clock: Clock, rebuild: (() => Promise<{ spec: CanvasBoardSpec; costUsd: number } | null>) | undefined, ctx: MathsBoardContext): Promise<{ spec: CanvasBoardSpec; costUsd: number }> {
  const started = Date.now();
  // A student's own document's figure is theirs; a typed topic's figure is shared with the next student.
  const share = !beat.source;
  const own = `${lectureId}-${beat.id}`;
  let costUsd = 0;
  try {
    if (clock.left() < 90_000) throw new Error("no time left for a picture");
    const pic = await bounded(mathsPicture(openai, withMathsBoardWriting(ctx, spec), {
      share,
      budget: { left: () => clock.left() - 50_000 },
      save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
    }), Math.min(240_000, clock.left() - 45_000), "maths picture");
    log.push(`${beat.id}: maths picture ${Math.round((Date.now() - started) / 1000)}s — ${pic.log}`);
    return { spec: withMathsPicture(spec, pic, `/api/canvas-lecture/image/${share ? pic.key : own}`), costUsd: pic.costUsd };
  } catch (error) {
    costUsd += error instanceof MathsPictureError ? error.costUsd : 0;
    log.push(`${beat.id}: maths picture failed — ${(error as Error).message}; drawn as a sketch`);
    const rebuilt = rebuild ? await rebuild().catch(() => null) : null;
    if (rebuilt) return { spec: rebuilt.spec, costUsd: costUsd + rebuilt.costUsd };
    return { spec: fallbackSpec(beat), costUsd };
  }
}

/** A typed-prompt or PDF maths working board with its gpt-image-2 picture beside the lines (white on black). */
async function mathsPictureBesideWorking(openai: OpenAI, userId: string, lectureId: string, beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[], clock: Clock, ctx: MathsBoardContext): Promise<{ spec: CanvasBoardSpec; costUsd: number }> {
  if (spec.stage.kind !== "equation") return { spec, costUsd: 0 };
  const share = !beat.source;
  const own = `${lectureId}-${beat.id}`;
  const started = Date.now();
  try {
    if (clock.left() < 70_000) throw new Error("no time left for a picture");
    const pic = await bounded(mathsPicture(openai, withMathsBoardWriting(ctx, spec), {
      share,
      budget: { left: () => clock.left() - 20_000 },
      save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
    }), Math.min(240_000, clock.left() - 15_000), "maths picture");
    const placed = withMathsPicture({ ...spec, stage: { kind: "illustration", subject: pic.fields.diagramType, parts: [], labels: [] } }, pic, `/api/canvas-lecture/image/${share ? pic.key : own}`);
    log.push(`${beat.id}: maths picture beside the working ${Math.round((Date.now() - started) / 1000)}s — ${pic.log}`);
    return { spec: { ...spec, stage: { ...spec.stage, picture: placed.stage as IllustrationStage }, cues: placed.cues }, costUsd: pic.costUsd };
  } catch (error) {
    log.push(`${beat.id}: maths picture beside the working failed — ${(error as Error).message}; the working stands alone`);
    return { spec, costUsd: error instanceof MathsPictureError ? error.costUsd : 0 };
  }
}

/**
 * WHEN NO TEMPLATE CAN DRAW A MATHS BOARD (owner, 2026-11-11: "if it doesn't have anything from the template,
 * generate it with gpt-image-2 — mathematically correct, black background, 100 percent correct, simply
 * labelled"; courses, typed topics and PDFs). The pencil engine and the 3-D templates go first; only a board
 * they could not draw gets a gpt-image-2 figure, white on black, and only one that passes the examiner's
 * check, redraw included (lib/canvas/mathsPicture.ts). A figure still wrong after its one redraw is not shown:
 * the board is written, or its working stands alone. A board with nothing to draw gets no picture.
 */
async function checkedMathsPicture(openai: OpenAI, userId: string, lectureId: string, beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[], clock: Clock, ctx: MathsBoardContext): Promise<{ spec: CanvasBoardSpec; costUsd: number }> {
  if (!mathsPicturesOn()) return withoutPicture(beat, spec, log);
  if (spec.stage.kind === "equation") return mathsPictureBesideWorking(openai, userId, lectureId, beat, spec, log, clock, ctx);
  if (spec.stage.kind !== "illustration") return withoutPicture(beat, spec, log);
  return mathsIllustration(openai, userId, lectureId, beat, spec, log, clock, async () => withoutPicture(beat, spec, log), ctx);
}

/**
 * A board with no drawing: it is WRITTEN (Aria's notes as she says them); working simply stands alone.
 */
function withoutPicture(beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[]): { spec: CanvasBoardSpec; costUsd: number } {
  if (spec.stage.kind === "equation") {
    log.push(`${beat.id}: no drawing — the working stands alone`);
    return { spec: { ...spec, stage: { ...spec.stage, picture: undefined } }, costUsd: 0 };
  }
  log.push(`${beat.id}: no drawing — written board`);
  // The notes the board's writer already wrote, each on its sentence — written large, nothing beside them.
  if (spec.notes.length) return { spec: { ...spec, notes: [], stage: { kind: "sketch", items: spec.notes.map((n, i) => ({ id: `line-${i + 1}`, type: "text" as const, text: n.text, s: n.s, col: "full" as const })) }, cues: [] }, costUsd: 0 };
  return { spec: { ...fallbackSpec({ ...beat, mathsPicture: true }), ...(spec.course ? { course: spec.course, subject: spec.subject } : {}) }, costUsd: 0 };
}

/** A course picture's own state, for the board's vision check (lib/canvas/progressive.ts). */
export type CoursePictureState = { redrawn: boolean; remember?: () => Promise<void> };

export async function illustrate(openai: OpenAI, userId: string, lectureId: string, beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[], clock: Clock, rebuild?: () => Promise<{ spec: CanvasBoardSpec; costUsd: number } | null>, course?: CourseBoardContext | null, options: { redraw?: string[]; maths?: MathsBoardContext | null; /** A reference PDF whose own figure this board shows (lib/canvas/pdfFigurePicture.ts). */ pdfDoc?: SuprnotesLessonInput | null; /** A PDF lesson: no image model is ever called for this board. */ noImages?: boolean } = {}): Promise<{ spec: CanvasBoardSpec; costUsd: number; picture?: CoursePictureState }> {
  // THE STUDENT'S OWN FIGURE (owner, 2026-11-25): a reference PDF board that shows its document's figure puts
  // up the crop as printed. Should that fail, the board is drawn as any other picture board below.
  if (beat.pdfFigure && options.pdfDoc && spec.stage.kind === "illustration") {
    const shown = await pdfFigurePicture(openai, userId, lectureId, beat, spec, options.pdfDoc, log).catch((error: Error) => {
      log.push(`${beat.id}: the document's ${beat.pdfFigure!.id} could not be put up — ${error.message}`);
      return null;
    });
    if (shown) return shown;
  }
  // A PDF LESSON GENERATES NO PICTURE (owner, 2026-11-25): only its own figures, as cropped. A picture board with
  // no crop behind it (the visual policy already turned the planned ones native) is rebuilt as a drawn board.
  if (options.noImages) {
    if (spec.stage.kind !== "illustration") return { spec, costUsd: 0 };
    log.push(`${beat.id}: no picture is generated in a PDF lesson — drawn instead`);
    const rebuilt = rebuild ? await rebuild().catch(() => null) : null;
    if (rebuilt && rebuilt.spec.stage.kind !== "illustration") return { spec: rebuilt.spec, costUsd: rebuilt.costUsd };
    return { spec: fallbackSpec(plainBeat(beat)), costUsd: rebuilt?.costUsd ?? 0 };
  }
  // THE LAB ENGINES FIRST (lib/canvas/labVisuals.ts, only with CANVAS_LAB_VISUALS=on): a maths board's
  // drawing is the pencil engine's checked scene or a 3-D template; gpt-image-2 only when neither could be made.
  // A MATHS COURSE lesson's board (owner, 2026-11-08: "for only maths in courses"): the same engines in
  // place of its gpt-image-2 picture, told the syllabus block the board teaches. Other course subjects keep
  // their pictures.
  // With CANVAS_MATHS_LIKE_COURSES=on a maths course draws like every course: its gpt-image-2 picture below (lib/canvas/mathsCourse.ts).
  if (labVisualsOn() && !mathsLikeCoursesOn() && beat.course && beat.subject === "maths" && course && (spec.stage.kind === "illustration" || (spec.stage.kind === "equation" && beat.pictureBeside))) {
    const ctx: MathsBoardContext = { ...mathsBoardContext(course.lesson, beat), source: [course.syllabus, ...course.hints].filter(Boolean), mustShow: course.mustShow };
    const outcome: { nothing?: boolean } = {};
    const lab = await withLabDrawing(openai, withMathsBoardWriting(ctx, spec), beat, spec, log, { outcome }).catch((error) => {
      log.push(`${beat.id}: lab drawing failed — ${(error as Error).message}`);
      return null;
    });
    return lab ?? (outcome.nothing ? withoutPicture(beat, spec, log) : checkedMathsPicture(openai, userId, lectureId, beat, spec, log, clock, ctx));
  }
  if (labVisualsOn() && beat.mathsPicture && !beat.course && options.maths) {
    const outcome: { nothing?: boolean } = {};
    const lab = await withLabDrawing(openai, withMathsBoardWriting(options.maths, spec), beat, spec, log, { outcome }).catch((error) => {
      log.push(`${beat.id}: lab drawing failed — ${(error as Error).message}`);
      return null;
    });
    return lab ?? (outcome.nothing ? withoutPicture(beat, spec, log) : checkedMathsPicture(openai, userId, lectureId, beat, spec, log, clock, options.maths));
  }
  if (spec.stage.kind === "equation" && beat.pictureBeside && course) return pictureBesideWorking(openai, userId, lectureId, beat, spec, log, clock, course, options);
  if (spec.stage.kind === "equation" && beat.mathsPicture && !beat.course && options.maths) return mathsPictureBesideWorking(openai, userId, lectureId, beat, spec, log, clock, options.maths);
  if (spec.stage.kind !== "illustration") return { spec, costUsd: 0 };
  // A library image found for this board (lib/canvas/boardImages.ts): put up as found, never drawn again.
  if (beat.foundImage) {
    const stage = spec.stage;
    try {
      const placed = await bounded(pictureFoundImage(openai, stage, beat.foundImage), Math.max(60_000, Math.min(260_000, clock.left() - 20_000)), "found image");
      const kept = new Set(placed.stage.parts.map((p) => p.id));
      log.push(`${beat.id}: found image redrawn — ${placed.log}; ${placed.located} of ${stage.parts.length} label(s) located (${beat.foundImage.provider}: ${beat.foundImage.title})`);
      return { spec: { ...spec, stage: placed.stage, cues: spec.cues.filter((c) => !c.target || !stage.parts.some((p) => p.id === c.target) || kept.has(c.target)) }, costUsd: placed.costUsd };
    } catch (error) {
      log.push(`${beat.id}: found image not used — ${(error as Error).message}`);
      beat.foundImage = undefined;
      beat.imageSource = undefined;
      console.log(`[canvas] board image ${beat.id}: redraw failed — ${(error as Error).message}`);
      const rebuilt = rebuild ? await rebuild().catch(() => null) : null;
      if (rebuilt) return { spec: rebuilt.spec, costUsd: rebuilt.costUsd };
      return { spec: fallbackSpec(plainBeat(beat)), costUsd: 0 };
    }
  }
  if (beat.mathsPicture && !beat.course && options.maths) return mathsIllustration(openai, userId, lectureId, beat, spec, log, clock, rebuild, options.maths);
  const stage = spec.stage;
  const started = Date.now();
  let costUsd = 0;
  // EVERY COURSE VISUAL IS gpt-image-2 (owner, 2026-10-24: "relying on gpt-image-2 for everything"): no
  // guard against charts or formulas (it draws them as exact diagrams), no earlier picture path, and no
  // code-drawn rebuild — a picture that cannot be made leaves the board written (lib/canvas/fallback.ts).
  if (course && beat.course && courseCodeDiagramsOff()) {
    const share = !beat.source;
    const own = `${lectureId}-${beat.id}`;
    try {
      if (clock.left() < 70_000) throw new Error("no time left for a picture");
      const pic = await bounded(coursePicture(openai, withBoardWriting(course, spec), {
        share,
        redraw: options.redraw,
        budget: { left: () => clock.left() - 20_000 },
        save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
      }), Math.min(280_000, clock.left() - 15_000), "course picture");
      log.push(`${beat.id}: course picture ${Math.round((Date.now() - started) / 1000)}s — ${pic.log}`);
      return { spec: withCoursePicture(spec, pic, `/api/canvas-lecture/image/${share ? pic.key : own}`), costUsd: pic.costUsd, picture: { redrawn: pic.redrawn, remember: pic.remember } };
    } catch (error) {
      log.push(`${beat.id}: course picture failed — ${(error as Error).message}; the board is written`);
      const written = fallbackSpec(beat);
      return { spec: { ...written, ...(spec.interaction ? { interaction: spec.interaction } : {}), visualFallback: { from: "illustration", reason: fallbackReason(error), message: "This board is written because its picture could not be drawn." } }, costUsd: error instanceof CoursePictureError ? error.costUsd : 0 };
    }
  }
  try {
    // Too little time for a picture AND its rebuild: the rebuild comes straight away.
    if (clock.left() < (rebuild ? 95_000 : 50_000)) throw new Error("no time left for a picture");
    const subject = pictureSubject(stage.subject);
    const names = stage.parts.map((p) => p.name);
    // The last guard before money is spent: a picture has no words, so a chart, table or argument
    // asked of it can only fail its check.
    const unfit = pictureRequestProblem(subject, names);
    // "Not on the physical-word list" no longer refuses a picture (free-form diagrams retired; the
    // textbook check decides what can be drawn). Maps, charts, counts, formulas and arguments still are.
    // When the planner said the board shows a THING, only words-and-symbols boards are refused: a
    // number in its text ("one parent, 2 offspring") is not a reason to give up the picture.
    const plannerThing = beat.visualType === "thing" && !/^(a chart|words, symbols|working or units|a map)/.test(unfit ?? "");
    // The lecture's opening picture is a scene asked for with no words, charts or labels (lib/canvas/introBoard.ts): the
    // word list read the exam room's "table" as a chart and refused the IELTS introduction (2026-12-11). Its picture is
    // still checked for text once drawn.
    const opening = beat.boardTemplate?.kind === "opener";
    if (unfit && unfit !== "not a physical thing" && !plannerThing && !opening) throw new Error(`not a picture — ${unfit} (not sent to the image model)`);
    // A diagram is shared across students unless it comes from a student's own document.
    const share = !beat.source;
    const own = `${lectureId}-${beat.id}`;
    // A COURSE LESSON'S PICTURE is drawn with its labels by gpt-image-2 from the board's own context —
    // what Aria says, the syllabus block it teaches (owner, 2026-10-24) — and comes back with where each
    // label points and what the picture shows (lib/canvas/coursePicture.ts). Not passed: the earlier path.
    if (course && coursePicturesOn() && clock.left() > (rebuild ? 150_000 : 115_000)) {
      try {
        const pic = await bounded(coursePicture(openai, course, {
          share,
          budget: { left: () => clock.left() - (rebuild ? 55_000 : 20_000) },
          save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
        }), Math.min(280_000, clock.left() - (rebuild ? 55_000 : 20_000)), "course picture");
        costUsd += pic.costUsd;
        log.push(`${beat.id}: course picture ${Math.round((Date.now() - started) / 1000)}s — ${pic.log}`);
        return { spec: withCoursePicture(spec, pic, `/api/canvas-lecture/image/${share ? pic.key : own}`), costUsd };
      } catch (error) {
        costUsd += error instanceof CoursePictureError ? error.costUsd : 0;
        log.push(`${beat.id}: course picture not used — ${(error as Error).message}`);
      }
    }
    // Generated, checked by a textbook editor, located, and remembered (lib/canvas/textbookDiagram.ts).
    const diagram = await bounded(textbookDiagram(openai, subject, names, {
      share,
      budget: { left: () => clock.left() },
      save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
    // With a rebuild to fall back on, the picture leaves it time: a picture that took two and a half
    // minutes to fail left none, and four Krebs boards became static text cards (bench, 2026-10-18).
    }), Math.min(170_000, clock.left() - (rebuild ? 55_000 : 20_000)), "textbook diagram");
    costUsd += diagram.costUsd;
    // Matched by the part's name in a normal form ("The left ventricle" = "left ventricles"): an exact
    // match dropped located parts over a capital or a plural.
    const byName = new Map(diagram.parts.map((p) => [partNameKey(p.name), p]));
    const parts = stage.parts
      .map((p) => {
        const at = byName.get(partNameKey(p.name));
        return at ? { ...p, x: Math.round(at.x * 1000) / 1000, y: Math.round(at.y * 1000) / 1000, ...(at.box ? { box: at.box } : {}) } : null;
      })
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    const kept = new Set(parts.map((p) => p.id));
    log.push(`${beat.id}: textbook diagram ${Math.round((Date.now() - started) / 1000)}s — ${diagram.log}`);
    const inkSrc = beat.boardTemplate?.kind === "drawn-on" ? await inkFor(userId, share ? diagram.key : own, share, diagram.display, beat.id, log) : undefined;
    const pictured: CanvasBoardSpec = {
      ...spec,
      stage: { ...stage, parts, labels: stage.labels.filter((l) => kept.has(l)), src: `/api/canvas-lecture/image/${share ? diagram.key : own}`, paper: diagram.paper, ...(inkSrc ? { inkSrc } : {}) },
      cues: spec.cues.filter((c) => !c.target || !stage.parts.some((p) => p.id === c.target) || kept.has(c.target)),
    };
    // Labels are chosen again from the parts actually found on the picture (lib/canvas/labelPolicy.ts):
    // a part the picture lost can no longer hold a narration-named label another found part could take.
    const labelled = withMandatoryLabels(pictured, beat);
    return { spec: withPictureMotion(labelled, beat, log), costUsd };
  } catch (error) {
    log.push(`${beat.id}: picture failed — ${(error as Error).message}`);
    // No diagram passed: never a wrong picture. The board writer rebuilds it as a plain board when
    // there is time; otherwise it is built from what Aria says (lib/canvas/fallback.ts), keeping its card.
    const reason = fallbackReason(error);
    const rebuilt = rebuild ? await rebuild().catch(() => null) : null;
    if (rebuilt) {
      costUsd += rebuilt.costUsd;
      log.push(`${beat.id}: rebuilt as a ${rebuilt.spec.stage.kind} board`);
      return { spec: { ...rebuilt.spec, visualFallback: { from: "illustration", reason, message: "A plain board is shown because no textbook diagram passed its accuracy check." } }, costUsd };
    }
    const plain = fallbackSpec(plainBeat(beat));
    return {
      spec: {
        ...plain,
        ...(spec.interaction ? { interaction: spec.interaction } : {}),
        visualFallback: { from: "illustration", reason, message: "A plain board is shown because no textbook diagram passed its accuracy check." },
      },
      costUsd,
    };
  }
}

/**
 * A COURSE WORKING BOARD'S PICTURE BESIDE ITS LINES (owner, 2026-10-24: no code figures; "working beside
 * its figure", 2026-10-22): gpt-image-2 draws what the working is about — the triangle, the graph, the
 * apparatus — with the board's own values, and the lines are written beside it (lib/canvas/layout.ts).
 * A picture that cannot be made leaves the working on its own: never a code figure.
 */
async function pictureBesideWorking(openai: OpenAI, userId: string, lectureId: string, beat: CanvasPlanBeat, spec: CanvasBoardSpec, log: string[], clock: Clock, course: CourseBoardContext, options: { redraw?: string[] }): Promise<{ spec: CanvasBoardSpec; costUsd: number; picture?: CoursePictureState }> {
  if (spec.stage.kind !== "equation") return { spec, costUsd: 0 };
  const share = !beat.source;
  const own = `${lectureId}-${beat.id}`;
  const started = Date.now();
  try {
    if (clock.left() < 70_000) throw new Error("no time left for a picture");
    const pic = await bounded(coursePicture(openai, withBoardWriting(course, spec), {
      share,
      redraw: options.redraw,
      budget: { left: () => clock.left() - 20_000 },
      save: async (_key, display) => { if (!share) await saveCanvasImage(userId, own, display); },
    }), Math.min(280_000, clock.left() - 15_000), "course picture");
    // The picture is placed as a picture board would be, then set beside the working.
    const placed = withCoursePicture({ ...spec, stage: { kind: "illustration", subject: pic.fields.diagramType, parts: [], labels: [] } }, pic, `/api/canvas-lecture/image/${share ? pic.key : own}`);
    log.push(`${beat.id}: picture beside the working ${Math.round((Date.now() - started) / 1000)}s — ${pic.log}`);
    return { spec: { ...spec, stage: { ...spec.stage, picture: placed.stage as IllustrationStage }, cues: placed.cues }, costUsd: pic.costUsd, picture: { redrawn: pic.redrawn, remember: pic.remember } };
  } catch (error) {
    log.push(`${beat.id}: picture beside the working failed — ${(error as Error).message}; the working stands alone`);
    return { spec, costUsd: error instanceof CoursePictureError ? error.costUsd : 0 };
  }
}

/** The ordinary lesson Beat that carries one canvas board. */
export function canvasBeat(id: string, beat: CanvasPlanBeat, index: number, spec: CanvasBoardSpec): Beat {
  const op: CanvasBoardOp = { kind: "canvasBoard", spec, at: 0, endAt: 1 };
  return {
    id,
    title: beat.title,
    conceptId: slug(beat.title, beat.id),
    teacherMove: beat.brief,
    stepLabel: `${index + 1} · ${beat.title}`,
    slideKind: "intro",
    points: spec.notes.map((n) => n.text),
    keyClaims: spec.notes.map((n) => n.text),
    script: beat.script,
    draw: { caption: spec.heading, ops: [op as never] },
  };
}

/* ── the lecture ──────────────────────────────────────────────────────────────────────────── */

async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

export async function generateCanvasLecture(topic: string, userId: string, onProgress: (p: CanvasProgress) => void = () => {}): Promise<CanvasLecture> {
  const started = Date.now();
  const clock: Clock = { left: () => BUDGET_MS - (Date.now() - started) };
  const openai = client();
  const lectureId = `${slug(topic, "lesson").slice(0, 24)}-${randomBytes(3).toString("hex")}`;
  const log: string[] = [];
  let costUsd = 0;

  onProgress({ step: "plan", detail: "Planning the lesson" });
  let plan: { title: string; beats: CanvasPlanBeat[] } | null = null;
  for (let attempt = 1; attempt <= 2 && !plan && clock.left() > 110_000; attempt++) {
    const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, CANVAS_PLAN_PROMPT, `Topic: ${topic}`, 9000), Math.min(85_000, clock.left() - 100_000), "plan");
    costUsd += c;
    const valid = validatePlan(json);
    // No student knowledge here, so no refresher was offered (lib/canvas/plan.ts).
    plan = valid && withRefresherOnlyIfOffered(valid, false);
  }
  if (!plan) throw new Error("the lesson plan could not be made");
  const plannedStages = new Map(plan.beats.map((b) => [b.id, b.stage]));
  const visualPolicy = applyLessonVisualPolicy(plan.beats, { mode: "prompt", findAsset: findLibraryFigure, topic });
  plan = { ...plan, beats: visualPolicy.beats };
  if (visualPolicy.audit.changes.length) log.push(`visual policy: ${visualPolicy.audit.changes.join(" | ")}`);
  // The lab makes a typed lecture: its pictures, and how each moves, are chosen by the picture agent as in the
  // lecture worker (lib/canvas/progressive.ts).
  if (pictureAgentOn()) {
    const pictures = await choosePictures(openai, topic, plan.beats, plannedStages);
    costUsd += pictures.costUsd;
    plan = { ...plan, beats: pictures.beats };
    log.push(`picture agent: ${pictures.log}`);
  }
  // How each whole board is composed (lib/canvas/boardDirector.ts), as in the lecture worker.
  if (boardDirectorOn()) {
    const directed = await directBoards(openai, topic, plan.beats);
    costUsd += directed.costUsd;
    plan = { ...plan, beats: directed.beats };
    log.push(`board director: ${directed.log}`);
  }
  // Every lecture opens on its introduction (lib/canvas/introBoard.ts), as in the lecture worker.
  if (introBoardOn()) {
    const intro = await addIntroBoard(openai, topic, plan.beats);
    const added = intro.beats.length > plan.beats.length;
    costUsd += intro.costUsd;
    plan = { ...plan, beats: intro.beats.map((b, i) => (i === 1 && added && b.boardTemplate?.kind === "opener" ? { ...b, boardTemplate: undefined } : b)) };
    log.push(`introduction: ${intro.log}`);
  }
  log.push(`plan: ${plan.beats.map((b) => `${b.id}=${b.stage}${b.inside ? `(inside ${b.inside.beat}.${b.inside.object})` : ""}${b.interaction ? `[${b.interaction}]` : ""}`).join(" ")} in ${Math.round((Date.now() - started) / 1000)}s`);
  onProgress({ step: "boards", detail: `${plan.beats.length} boards: ${plan.beats.map((b) => b.title).join(" · ")}` });

  const boardsStarted = Date.now();
  const planBeats = plan.beats;
  let done = 0;
  const specs = await inBatches(planBeats, 8, async (beat) => {
    const t0 = Date.now();
    const made = await generateSpec(openai, topic, planBeats, beat, clock);
    costUsd += made.costUsd;
    log.push(`${beat.id}: ${made.spec.stage.kind} spec in ${Math.round((Date.now() - t0) / 1000)}s, ${made.attempts < 0 ? "FALLBACK board" : `${made.attempts} attempt(s)`}`);
    onProgress({ step: "board", detail: `Board ${++done}/${planBeats.length}: ${beat.title}` });
    const pictured = await illustrate(openai, userId, lectureId, beat, made.spec, log, clock, plainRebuild(openai, topic, planBeats, beat, clock));
    costUsd += pictured.costUsd;
    pictured.spec = withBoardTemplate(pictured.spec, beat, beat.script ?? "", log);
    if (made.spec.stage.kind === "illustration") onProgress({ step: "picture", detail: `Illustrated: ${beat.title}` });
    return pictured.spec;
  });
  log.push(`boards: ${Math.round((Date.now() - boardsStarted) / 1000)}s`);

  unifyConceptColours(specs);

  // Cross-board references are checked against what the boards actually drew.
  const beatIdOf = (planId: string) => `cv-${lectureId}-${planId}`;
  const targetsOf = specs.map((spec) => new Set(Object.keys(layoutPanel(spec).targets)));
  const markTypes = specs.map((spec) => new Map(layoutPanel(spec).marks.map((m) => [m.id, m.type])));
  const beats: Beat[] = planBeats.map((beat, i) => {
    let spec = specs[i];
    const parentIndex = beat.inside ? planBeats.findIndex((b) => b.id === beat.inside!.beat) : -1;
    const insideOk = parentIndex >= 0 && parentIndex < i && targetsOf[parentIndex].has(beat.inside!.object);
    spec = { ...spec };
    if (insideOk) spec.inside = { beat: beatIdOf(beat.inside!.beat), id: beat.inside!.object };
    else delete spec.inside;
    // Only a whole element of the same kind flies across (a node to a node) — never a token into a dot.
    const carry = (spec.carry ?? beat.carry).filter((id) => i > 0 && Boolean(markTypes[i - 1].get(id)) && markTypes[i - 1].get(id) === markTypes[i].get(id));
    if (carry.length) spec.carry = carry;
    else delete spec.carry;
    if (beat.overview) spec.overview = true;
    // A visit may only go back, to a board the student has already seen. The model sometimes names
    // boards by title rather than id; those visits are dropped here, BEFORE deciding whether the
    // recap needs the fallback tour — deciding first left recaps with no tour at all.
    const earlierIds = new Set(planBeats.slice(0, i).map((b) => b.id));
    spec.cues = spec.cues.filter((c) => c.action !== "visit" || earlierIds.has(c.beat ?? ""));
    if (beat.overview && !spec.cues.some((c) => c.action === "visit")) spec.cues = [...spec.cues, ...recapTour(beat, planBeats.slice(0, i))];
    spec.cues = spec.cues.map((c) => (c.action === "visit" ? { ...c, beat: beatIdOf(c.beat!) } : c));
    return canvasBeat(beatIdOf(beat.id), beat, i, spec);
  });

  const lecture: CanvasLecture = { id: lectureId, topic, title: plan.title, beats, costUsd: Math.round(costUsd * 1000) / 1000, createdAt: new Date().toISOString(), ms: Date.now() - started, log };
  await saveCanvasLecture(userId, lecture);
  onProgress({ step: "done", detail: `Ready in ${Math.round(lecture.ms / 1000)}s · $${lecture.costUsd.toFixed(2)}` });
  return lecture;
}
