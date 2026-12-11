import { checkNumbers, numberIssuesText } from "./numberCheck";
import { canvasBlocksOn, writeBoardBlocks } from "./blocksWriter";
import { timeCodeSteps } from "./codeSync";
import { pythonListingFault } from "./codeCheck";
import { choosePictures, pictureAgentOn } from "./pictureAgent";
import { pictureMotionFor } from "./pictureMotion";
import { boardDirectorOn, directBoards } from "./boardDirector";
import { addIntroBoard, introBoardOn } from "./introBoard";
import { withoutBannedWords } from "../teaching/styleCheck";
import { prepareNarration } from "../narrationAudio";
import { splitNarrationSentences } from "../narrationText";
import { CANVAS_OPENING_BOARDS } from "../progressiveWindow";
import { retimeLivingSteps } from "./livingTiming";
import { teachingOrdersOn } from "../teaching/courseOrders";
import "server-only";

import type { Beat } from "../lessonContent";
import type { ProgressiveBeatPlan, ProgressiveLectureInput } from "../progressiveLectureTypes";
import { chooseVisuals } from "./visualChoice";
import { bounded, canvasBeat, canvasSentences, client, fallbackSpec, generateSpec, illustrate, jsonCall, PLAN_MODEL, plainRebuild, validatePlan, withBoardTemplate, type Clock, type CoursePictureState } from "./generate";
import { withRefresherOnlyIfOffered } from "./plan";
import { gradeRules, readingGrade } from "../studentCard";
import { layoutPanel } from "./layout";
import { canvasBeatId, connectToEarlier } from "./connect";
import { repairCues } from "./cueRepair";
import { compactLadder, referenceCsLesson, withLearnerStatuses, canvasBoardCount, canvasBoardDurationMs, canvasPlanRequest, canvasPolicy, canvasRefresherAllowed, curriculumDocumentOf, documentExtraBoards, promptTaughtLikeCourse, referenceDocumentOf, typedBoardInHand, strictDocumentOf, videoDocumentOf } from "./lessonRequest";
import { codeSentenceBlocks, groundSourcePlan, strictBoardLines, ungroundedInPlan, videoBoardLines, videoParts } from "./sourceLessons";
import { dropEchoedSentences } from "./echoes";
import { assignListings, documentBoardLines, documentListings, documentSections, extraBoardsForListings, faithfulCodeLines, inPageOrder, listingGaps, listingsAsked, listingsLeftOut, listingText, overlongCodeBoards, splitListing, substantivePages, uncoveredKeyBlocks, uncoveredPages, type DocumentListing } from "./documentContext";
import type { SuprnotesLessonInput } from "../suprnotes";
import { policyForBoards } from "../teachingPolicy";
import { applyConceptColours, planConceptColours, recapTour } from "./lessonPasses";
import { CANVAS_PLAN_PROMPT } from "./prompts";
import type { CanvasBoardSpec, CanvasPlanBeat } from "./types";
import type { PlanningKnowledge } from "../knowledge/graph";
import { slug } from "./validate";
import { sourcesForText, type SourcePack } from "../webSources";
import { splitLongWorking } from "./splitWorking";
import { examinerFor, type ExaminerSubject } from "./mathsCheck";
import { isCsTopic, isLabLookTopic } from "./subjectLook";
import { asCs, asMathsOrCs, courseLessonSubject, type LessonSubject } from "./lessonSubject";
import { courseBoardContext, documentBoardContext, promptBoardContext } from "./coursePicturePrompt";
import { courseCodeDiagramsOff, offInCourses, readyFiguresOffForCourses } from "./courseFigures";
import { classifySubject, type SubjectEvidence } from "./subjectClassifier";
import { mentionLabels } from "./labelMentions";
import { boardLookOn, boardPhoto, lookAtBoard } from "./boardLook";
import { lookFeedback, removeNamedLines, type LookKind, type LookProblem } from "./boardLookCheck";
import { earlierStructures, isOtherCsLesson, isTypedDsaTopic, lessonSoFar } from "./csLessons";
import { applyBoardImage, boardImagesOn, boardTakesImage, explainPictureScript, findBoardImage, foundImageBrief } from "./boardImages";
import { matchDiagramsToBeats, readSourceDiagrams, sourceDiagramBrief } from "./sourceDiagrams";
import { mergeRepeatedBoards } from "./repeatBoards";
import { assignFigures, documentFigures, figureBoardLines, speakableFigureRefs } from "./pdfFigures";
import { coverBoard } from "./boardCoverage";
import { spokenBoardCheck, spokenBoardLog } from "./spokenBoardCheck";
import { absoluteClaim, applySentenceRewrite, lessonReadability, mixedCurrency, overusedTerms, scriptIssues, type WordingTarget } from "./wordingChecks";
import { closingFallback, withClosing, writeClosing } from "./closingWords";
import { alignToNarration } from "./narrationSync";
import { isMathsTopic } from "./predictCard";
import { domainIsCs, domainIsLab, type SubjectDomain } from "./subjectDomain";
import { applySplits, SQUEEZE_PROMPT, squeezedInPlan } from "./squeeze";
import { applyLessonVisualPolicy, labelledFigureParts, type VisualPolicyMode } from "./visualPolicy";
import { componentFitsSubject } from "../diagrams/visualForm";
import { figureFor } from "../figures/registry";
import { findLibraryFigure } from "../figures/library";
import { courseCoverageGaps, coverageMessage, requiredTermsOf, syllabusLost, type CoverageGap } from "./courseCoverage";
import { mathsPicturesOn } from "./mathsPicture";
import { mathsBoardContext, withMathsBoardWriting } from "./mathsPicturePrompt";
import { labVisualsOn } from "./labVisuals";
import { isCourseMaths, mathsLikeCoursesOn } from "./mathsCourse";
import { withLabDrawing } from "./labDrawing";
import { boardNotesOf, mathsEllipsis } from "./plan";
import { dropRowsWhere, formulaNotes, narrationArithmetic, saysNothing } from "./equationCheck";
import { chemSubscripts } from "./chemText";
import { partMentionCues } from "./pictureTalk";
import { prettyPowers } from "../text/fit";
import { examBoardSpec } from "./examBoard";
import { writeCheckCard } from "./checkCard";
import { checkCardBoards, tasksGiveWay } from "./checkCardPlan";
import { DIVE_PROMPT, diveCandidate, parseDives, withDives } from "./cardDives";
import { isLadder, ladderBoardBudget } from "./conceptLadder";
import { teacherStyleLine } from "../teachers";
import { traceVoiceGap, unsaidTraceKeys } from "./traceAgreement";

/** Boards whose unsaid traced keys were already sent to the script repair: once per board, whatever rewrite rounds follow. */
const traceVoiceTried = new WeakSet<CanvasPlanBeat>();

/**
 * THE LESSON CANVAS INSIDE THE PROGRESSIVE WORKER (lib/progressiveLectureWorker.ts).
 *
 * A typed-prompt lecture is planned and taught exactly as before — the planning conversation, the
 * worker's queue, the snapshot the player polls, history, Aria's voice — but its boards are canvas
 * boards. Two things differ from the ordinary boards, and both come from the canvas being ONE
 * lesson rather than independent slides:
 *
 *   - The plan writes every board's script at once (one call), so the boards build on each other
 *     and the recap can walk back over them. The worker then only writes each board's spec.
 *   - Boards are written in parallel, so a board cannot wait for the others: the lesson's concept
 *     colours are fixed from the plan, and a reference to an earlier board ("inside" it, "carry"
 *     from it) is checked against that board only if it is already written; the renderer ignores
 *     one that does not resolve.
 */

const BOARD_BUDGET_MS = Number(process.env.CANVAS_BOARD_BUDGET_MS) || 170_000;

export { canvasBeatId, connectToEarlier };

/** Faults of placement, not of content: what a checked library figure is still held to. */
const LAYOUT_FAULTS = new Set<LookKind>(["covers-writing", "overlap", "illegible", "broken-maths", "empty-shape"]);
/** A figure drawn by the code library (a component or a library asset) — not one the writer drew. */
function isLibraryFigure(spec: CanvasBoardSpec): boolean {
  const st = spec.stage as { kind: string; component?: string; asset?: unknown };
  return st.kind === "figure" && st.component !== undefined && st.component !== "drawn";
}

/**
 * THE LECTURE'S SUBJECT, DECIDED ONCE (lib/canvas/lessonSubject.ts): a course lesson's from its course;
 * any other lecture's by one small call that reads what it is about (lib/canvas/subjectClassifier.ts).
 * A failed call leaves it undecided, and every later step then guesses from words as it used to.
 */
async function lectureSubject(openai: ReturnType<typeof client>, input: ProgressiveLectureInput): Promise<{ subject?: LessonSubject; costUsd: number }> {
  const course = courseLessonSubject(curriculumDocumentOf(input), input.topic);
  if (course) return { subject: course, costUsd: 0 };
  // A typed lesson was asked its subject when it was created (lib/canvas/subjectDomainClassifier.ts): one
  // answer for every step, not a second call that might disagree.
  if (input.subjectDomain) return { subject: input.subjectDomain === "none" ? "other" : input.subjectDomain, costUsd: 0 };
  if (process.env.CANVAS_SUBJECT_CHECK === "off") return { costUsd: 0 };
  const doc = referenceDocumentOf(input) ?? strictDocumentOf(input) ?? videoDocumentOf(input);
  const evidence: SubjectEvidence = {
    topic: input.topic,
    request: input.focus,
    parts: input.outline?.subtopics.map((s) => s.title),
    documentTitle: doc?.lesson?.title,
    headings: doc ? documentSections(doc) : undefined,
    excerpt: doc ? (doc.contentBlocks ?? []).map((b) => b.text ?? "").join(" ").slice(0, 900) : undefined,
  };
  const judged = await bounded(classifySubject((system, user, max) => jsonCall(openai, PLAN_MODEL, system, user, max), evidence), 15_000, "lesson subject").catch(() => ({ subject: null, costUsd: 0 }));
  console.log(`[canvas] lesson subject: ${judged.subject ?? "undecided (words guess)"} — "${input.topic.slice(0, 60)}"`);
  return { subject: judged.subject ?? undefined, costUsd: judged.costUsd };
}

export async function planCanvasLecture(asked: ProgressiveLectureInput, knowledge?: PlanningKnowledge): Promise<{ plan: ProgressiveBeatPlan[]; costUsd: number }> {
  // A reference PDF's outline carries the student's marks from planning, whatever dropped them on the way.
  const input = withLearnerStatuses(asked);
  const openai = client();
  // The subject is decided before the plan, whose rules depend on it — except for a lesson taught strictly
  // from a source, whose plan has no subject rules: there it is decided alongside the plan (no added wait).
  const subjectWork = lectureSubject(openai, input);
  const sourceOnly = Boolean(strictDocumentOf(input) || videoDocumentOf(input));
  const early = sourceOnly ? null : await subjectWork;
  const request = canvasPlanRequest(input, knowledge, early?.subject);
  // The approved outline sized the lecture; the plan may not grow it (only a refresher may be added).
  const outlined = canvasBoardCount(input);
  const ladder = isLadder(input.outline?.subtopics) ? ladderBoardBudget(input.outline!.subtopics, compactLadder(input)) : null;
  // A document's long code listings may each take consecutive boards (lib/canvas/documentContext.ts).
  // A strict lecture on the whole selection may add a board per page its outline missed (up to 14):
  // capped at the outline's count, the page check could never be met (pages 3-10 of 10; 2026-10-18).
  const strictWhole = strictDocumentOf(input) && input.sourceScope?.breadth.kind === "whole" ? Math.min(14, substantivePages(strictDocumentOf(input)!).length) : 0;
  const allowed = outlined > 0 ? Math.max(outlined + documentExtraBoards(input) + (canvasRefresherAllowed(input, knowledge) ? 1 : 0), strictWhole) : 0;
  // The whole document travels in the request: more to read, and code boards with longer scripts.
  const reference = referenceDocumentOf(input);
  // Taught strictly from a source (lib/canvas/sourceLessons.ts): a strict-mode PDF or a video.
  const strictDoc = strictDocumentOf(input);
  const video = videoDocumentOf(input);
  const sourceMode = strictDoc ? "strict" as const : video ? "video" as const : null;
  const videoBoards = video ? videoParts(video).length : 0;
  // The document whose code listings the boards copy: a reference or strict PDF.
  const document = reference ?? strictDoc;
  // The listings this lecture must show when it teaches code: the ones a question asks for, or all of them.
  const codeAsk = input.sourceScope && input.sourceScope.breadth.kind !== "whole" ? input.sourceScope.breadth.focus : null;
  const wantedListings = document ? (codeAsk ? listingsAsked(codeAsk, documentListings(document)) : documentListings(document)) : [];
  const fromDocument = Boolean(reference || strictDoc || video);
  let costUsd = 0;
  // The subject call's cost, counted once whichever attempt's plan is kept.
  void subjectWork.then((d) => { costUsd += d.costUsd; });
  let lastError = "";
  // A strict lecture on the selected pages (no question) must teach every one of them: a plan that
  // leaves a page out is sent back, naming it — one more try than other lectures get.
  // So must a REFERENCE lecture on the whole PDF: its outline fixed the boards, so a page left out is
  // folded into the board it belongs to (AVL chapter: 1 of 6 sections taught; PDF bench, 2026-10-18).
  const covering = Boolean(strictDoc || reference) && input.sourceScope?.breadth.kind === "whole";
  let maxAttempts = covering ? 3 : 2;
  // The planner's room: a document lecture reads more and writes longer code-board scripts.
  let planTokens = fromDocument ? 16_000 : 9000;
  let roomAdded = false;
  // A typed CS lesson that is not DSA redraws its reference pages' diagrams (lib/canvas/sourceDiagrams.ts):
  // they are read while the plan is written, so nobody waits for them.
  const lessonWords = [input.topic, input.focus ?? "", ...(input.outline?.subtopics ?? []).map((s) => s.title)].join(" ");
  // …except a lesson outside DSA, OS and networking, whose boards search for their own images instead (lib/canvas/boardImages.ts).
  const pageDiagrams = !fromDocument && !curriculumDocumentOf(input) && input.subjectDomain === "cs" && input.webSources?.sources.length && !isTypedDsaTopic(lessonWords) && !(boardImagesOn() && isOtherCsLesson(input.topic)) && process.env.CANVAS_SOURCE_DIAGRAMS !== "off"
    ? readSourceDiagrams(openai, `${input.topic}${input.focus ? ` — ${input.focus}` : ""}`, input.webSources)
    : null;
  let diagramsUsed = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const startedCall = Date.now();
      const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, CANVAS_PLAN_PROMPT, attempt > 1 && lastError ? `${request}\n\nYour previous plan could not be used: ${lastError}` : request, planTokens), (fromDocument ? 180_000 : 120_000) * Math.max(1, planTokens / (fromDocument ? 16_000 : 9000)), "canvas plan");
      console.log(`[timing] kind=plan-call session=- ms=${Date.now() - startedCall} attempt=${attempt}`);
      costUsd += c;
      const valid = validatePlan(json);
      // Only a refresher the student's knowledge offered — the planner may not add its own (lib/canvas/plan.ts).
      let plan = valid && withRefresherOnlyIfOffered(valid, canvasRefresherAllowed(input, knowledge));
      const courseDoc = curriculumDocumentOf(input);
      // The lesson plan's exam-practice block is drawn as the exam board, whatever stage the planner wrote.
      const examAt = courseDoc?.contentBlocks?.findIndex((b) => b.exam) ?? -1;
      if (plan && examAt >= 0) {
        const lessonBeats = plan.beats.filter((b) => !b.refresher);
        const examBeat = lessonBeats[examAt];
        if (examBeat && examBeat.stage !== "exam") {
          examBeat.stage = "exam";
          examBeat.interaction = null;
          delete examBeat.teachingCycle;
          examBeat.objects = [];
        }
      }
      // What the planner chose to SHOW on each board (its stage and catalogue diagram), before any routing.
      if (plan) console.log(`[canvas] planner visuals: ${plan.beats.map((b) => `${b.id} ${b.stage}${b.plannedFigure ? `:${b.plannedFigure}` : ""}`).join(" | ")}; raw diagram fields: ${JSON.stringify(((json as { beats?: Array<{ diagram?: unknown }> }).beats ?? []).map((b) => b.diagram ?? null)).slice(0, 300)}`);
      // A course lesson must teach what its syllabus plan lists: a plan that leaves out key points or
      // required terms goes back once, naming each one (lib/canvas/courseCoverage.ts).
      if (plan && courseDoc?.contentBlocks?.length) {
        const gaps = courseCoverageGaps(plan.beats, courseDoc.contentBlocks, requiredTermsOf(courseDoc.contentBlocks[0].teachingHints));
        if (gaps.boards.length || gaps.terms.length > 2) {
          lastError = `it leaves out parts of the syllabus lesson: ${coverageMessage(gaps)}`;
          // A FEW BOARDS SHORT: those boards are rewritten, not the whole lesson planned again, which cost a
          // minute of the student's wait (2026-11-09). Still short afterwards: the plan goes back, as it always did.
          if (attempt < maxAttempts && gaps.boards.length && gaps.boards.length <= 3 && gaps.terms.length <= 2) {
            const repaired = await repairBoardScripts(openai, plan.beats, gaps.boards);
            costUsd += repaired.costUsd;
            const after = courseCoverageGaps(repaired.beats, courseDoc.contentBlocks, requiredTermsOf(courseDoc.contentBlocks[0].teachingHints));
            if (!after.boards.length && after.terms.length <= 2) {
              plan = { ...plan, beats: repaired.beats };
              console.log(`[canvas] plan's ${repaired.count} short board(s) rewritten in place; it now covers every key point`);
              lastError = "";
            }
          }
          if (lastError && attempt < maxAttempts) { console.log(`[canvas] plan sent back for coverage: ${lastError.slice(0, 600)}`); continue; }
          if (lastError) {
            console.warn(`[canvas] plan kept with coverage gaps: ${lastError.slice(0, 600)}`);
            // The gaps are repaired board by board instead of shipped: each board that left out key
            // points has its own script rewritten to add them, everything else kept (a history lesson
            // shipped without the 1960s dollar crisis this way, audit 2026-10-17).
            const repaired = await repairBoardScripts(openai, plan.beats, gaps.boards);
            costUsd += repaired.costUsd;
            if (repaired.count) { plan = { ...plan, beats: repaired.beats }; console.log(`[canvas] ${repaired.count} board script(s) rewritten to teach their missing key points`); }
          }
        } else console.log(`[canvas] plan covers every key point${gaps.terms.length ? ` (terms not used: ${gaps.terms.join(", ")})` : ""}`);
      }
      // THE CONCEPT LADDER (lib/canvas/conceptLadder.ts): each new part climbs its rungs over several
      // boards, so a plan of one board per part goes back once, saying why.
      if (plan && ladder && plan.beats.length < ladder.min && attempt < maxAttempts) {
        lastError = `it had ${plan.beats.length} boards; the concept ladder needs at least ${ladder.min}: each NEW part climbs its rungs over 2 to 4 boards, each SHAKY part over 1 to 2, and a KNOWN part is only a recap sentence`;
        console.log(`[canvas] plan sent back: ${lastError}`);
        continue;
      }
      if (plan && allowed > 0 && plan.beats.length > allowed) {
        lastError = ladder
          ? `it had ${plan.beats.length} boards; the concept ladder allows at most ${allowed}`
          : `it had ${plan.beats.length} boards; the outline has exactly ${outlined}${allowed > outlined ? ` (at most ${allowed} with the extra boards allowed)` : ""}`;
        if (attempt < maxAttempts) continue;
        // Still over: keep the refresher (if first) and the outline's boards, drop the extras.
        const keep = plan.beats.filter((b, i) => (b.refresher && i === 0) || !b.refresher).slice(0, allowed);
        plan = { ...plan, beats: keep };
      }
      // A document's code board must be able to show its code: one that names more lines than a
      // board holds (or no listing) sends the plan back once with exactly what to split.
      // A code board the plan left without its listing is given the one it is about first.
      if (plan && document) {
        const given = assignListings(document, plan.beats);
        if (given.assigned) console.log(`[canvas] ${given.assigned} code board(s) given their listing from what they say`);
        plan = { ...plan, beats: given.beats };
      }
      // A video lesson is one board per part of the video, exactly.
      if (plan && video && plan.beats.length !== videoBoards) {
        lastError = `it had ${plan.beats.length} boards; the video has exactly ${videoBoards} parts, one board each`;
        if (attempt < maxAttempts) continue;
        plan = { ...plan, beats: plan.beats.slice(0, videoBoards) };
      }
      const overlong = plan && document ? [...overlongCodeBoards(document, plan.beats), ...listingGaps(document, plan.beats), ...listingsLeftOut(document, plan.beats, wantedListings)] : [];
      if (overlong.length && attempt < maxAttempts) {
        lastError = overlong.join("; ");
        console.log(`[canvas] plan sent back: ${lastError}`);
        continue;
      }
      // Still cut off on the last try: the listing is split by code and each piece narrated (splitCodeBoards).
      if (overlong.length && plan && document) {
        const split = await splitCodeBoards(openai, document, plan.beats, Boolean(strictDoc), wantedListings);
        costUsd += split.costUsd;
        if (split.count) { plan = { ...plan, beats: split.beats }; console.log(`[canvas] ${split.count} code listing(s) split over consecutive boards by code: ${split.beats.length} board(s) now`); }
        else console.warn(`[canvas] code plan kept with gaps: ${overlong.join("; ").slice(0, 400)}`);
      }
      const coveredDoc = strictDoc ?? reference;
      const missing = plan && covering && coveredDoc ? uncoveredPages(coveredDoc, plan.beats) : [];
      if (missing.length && attempt < maxAttempts) {
        lastError = strictDoc
          ? `page${missing.length === 1 ? "" : "s"} ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not taught by any board — this lecture covers EVERY selected page: keep the boards you have and add the ones these pages need, in page order, each naming its pages in "source.pages"`
          : `page${missing.length === 1 ? "" : "s"} ${missing.join(", ")} of the student's PDF ${missing.length === 1 ? "is" : "are"} taught by no board — this lecture teaches the WHOLE document: keep the same boards, and fold each missing page's points (its examples, activities, figures and numbers) into the board whose part it belongs to, naming the page in that board's "source.pages"${ladder ? ". A page of a part the student already KNOWS is only its recap sentence there, never taught again" : ""}`;
        console.log(`[canvas] plan sent back: ${lastError}`);
        continue;
      }
      if (missing.length) console.warn(`[canvas] ${strictDoc ? "strict" : "reference"} plan still leaves out page(s) ${missing.join(", ")}`);
      // Strict, whole selection: every table and worked example is taught, not only every page (lib/canvas/documentContext.ts).
      const keyMissing = plan && covering && strictDoc ? uncoveredKeyBlocks(strictDoc, plan.beats) : [];
      if (keyMissing.length && attempt < maxAttempts) {
        lastError = `${keyMissing.map((k) => `${k.label}${k.page ? ` on page ${k.page}` : ""} (block ${k.id})`).join("; ")} ${keyMissing.length === 1 ? "is" : "are"} taught by no board — this lecture covers EVERYTHING on the selected pages: keep the boards you have, and teach each of these on the board its page's part belongs to (a worked example step by step with its own numbers; a table row by row), naming its block id in that board's "source.blocks"`;
        console.log(`[canvas] plan sent back: ${lastError}`);
        continue;
      }
      if (keyMissing.length) console.warn(`[canvas] strict plan still leaves out ${keyMissing.map((k) => k.label).join("; ")}`);
      if (plan) {
        // WORKED NUMBERS ARE CHECKED BY CODE (lib/canvas/numberCheck.ts): a script that says
        // "−(8π)²(0.060) = −121" goes back with the right value named (it is −37.9).
        const arithmetic = plan.beats.flatMap((beat) => narrationArithmetic(beat.script));
        if (arithmetic.length && attempt < maxAttempts) {
          lastError = `worked calculations are wrong: ${numberIssuesText(arithmetic)}. Recompute every number, fix those sentences and anything that depends on them (later steps, the quiz answer)`;
          console.log(`[canvas] plan sent back: ${lastError}`);
          continue;
        }
        if (arithmetic.length) console.warn(`[canvas] plan still has ${arithmetic.length} wrong calculation(s): ${numberIssuesText(arithmetic)}`);
        // Curriculum visual contracts are deterministic; attach them to the model's beats so the
        // board-spec retry gate can reject a decorative stage that cannot show the required evidence.
        const curriculum = curriculumDocumentOf(input);
        if (curriculum) {
          const contractBeats = ((curriculum.lessonPlan as { beats?: Array<{ title?: string; visualRequirement?: Array<{ preferredStages?: string[]; mustShow?: string[] }> }> } | undefined)?.beats ?? []);
          plan = {
            ...plan,
            beats: plan.beats.map((beat, i) => {
              // By title first, then by position counted without refresher boards: a refresher
              // added at the front shifted every contract onto the wrong board.
              if (beat.refresher) return beat;
              const position = plan!.beats.slice(0, i).filter((b) => !b.refresher).length;
              const match = contractBeats.find((candidate) => candidate.title?.trim().toLowerCase() === beat.title.trim().toLowerCase()) ?? contractBeats[position];
              const reqs = match?.visualRequirement ?? [];
              const stages = [...new Set(reqs.flatMap((r) => r.preferredStages ?? []))];
              const mustShow = [...new Set(reqs.flatMap((r) => r.mustShow ?? []))];
              return stages.length || mustShow.length ? { ...beat, requiredVisual: { stages, mustShow } } : beat;
            }),
          };
        }
        const visualMode: VisualPolicyMode = sourceMode ? "strict" : reference ? "reference" : curriculum ? "course" : "prompt";
        // A COURSE LESSON IS TAUGHT AS ITS COURSE'S SUBJECT (lib/canvas/lessonSubject.ts), stamped on every
        // board so every later step reads it instead of guessing from words.
        const decided = early ?? (await subjectWork);
        const subject = decided.subject;
        if (subject) plan = { ...plan, beats: plan.beats.map((b) => ({ ...b, subject })) };
        // A TYPED PROMPT TAUGHT LIKE A COURSE LESSON (lib/canvas/lessonRequest.ts promptTaughtLikeCourse): from
        // here its boards are chosen, drawn and shown as a course lesson's; its plan stays its own.
        const likeCourse = visualMode === "prompt" && promptTaughtLikeCourse(input, subject);
        const planWords = [input.topic, ...plan.beats.map((b) => b.title)].join(" ");
        // A PDF LESSON IN THE COURSE LOOK (owner, 2026-11-25): a reference or strict PDF that is not maths or CS
        // gets the course board types — pictures only where something must be seen, Aria's notes written as she
        // says them otherwise — and the marker. Maths and CS PDFs keep their own boards (code-drawn trees, working).
        const pdfCourseLook = Boolean(reference || strictDoc) && courseCodeDiagramsOff() && process.env.CANVAS_PDF_COURSE_BOARDS !== "off"
          && !asMathsOrCs(subject, () => isLabLookTopic(planWords));
        if (reference || strictDoc) console.log(`[canvas] pdf boards: ${pdfCourseLook ? "course board types" : "own boards (maths/CS or off)"} — subject ${subject ?? "undecided"}`);
        // A CS sentence that packs several lines or steps is split into one per line or step, in the plan,
        // so each board is written once for the narration it plays with (lib/canvas/squeeze.ts).
        // A typed lesson's subject was asked when it was created (lib/canvas/subjectDomain.ts); others keep the keywords.
        // The lecture's judged subject decides first (lib/canvas/lessonSubject.ts).
        // A CS PDF used as a reference is planned with the typed CS rules (lib/canvas/lessonRequest.ts referenceCsLesson).
        const referenceCs = referenceCsLesson(input);
        const domain = visualMode === "prompt" || referenceCs ? input.subjectDomain : undefined;
        const lessonTitles = [input.topic, ...plan.beats.map((b) => b.title)].join(" ");
        if (visualMode !== "strict" && asCs(subject, () => (visualMode === "prompt" ? domainIsCs(domain, lessonTitles) : isCsTopic(planWords)))) {
          // A typed prompt splits only the boards that trace something (code, a structure): an application
          // board split one-step-a-sentence read "They also use inserting 5." (BST review, 2026-10-23).
          const squeezed = squeezedInPlan(visualMode === "prompt" || referenceCs ? plan.beats.filter((b) => b.stage === "code" || b.stage === "structure") : plan.beats).slice(0, 24);
          if (squeezed.length) {
            try {
              const user = squeezed.map((x, i) => `[${i}] ${x.text}`).join("\n");
              const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, SQUEEZE_PROMPT, user, 3000), 30_000, "split squeezed sentences");
              costUsd += c;
              const raw = Array.isArray((json as { splits?: unknown }).splits) ? (json as { splits: Array<{ id?: unknown; sentences?: unknown }> }).splits : [];
              const splits = raw.flatMap((r) => {
                const at = squeezed[Number(r.id)];
                return at && Array.isArray(r.sentences) ? [{ beat: at.beat, sentence: at.sentence, sentences: r.sentences.map(String) }] : [];
              });
              const n = applySplits(plan.beats, splits);
              console.log(`[canvas] ${n} of ${squeezed.length} squeezed sentence(s) split into one per line or step`);
            } catch (error) {
              console.warn(`[canvas] squeezed sentences left as they are: ${(error as Error).message}`);
            }
          }
        }
        // A typed maths lesson never spends a board saying again what earlier boards said (lib/canvas/repeatBoards.ts):
        // "The Proof of Prime Numbers" recited the whole proof on its last board, 2026-10-25.
        if (visualMode === "prompt" && !domainIsCs(domain, lessonTitles) && isMathsTopic(lessonTitles)) {
          const merged = mergeRepeatedBoards(plan.beats);
          if (merged.log.length) { plan = { ...plan, beats: merged.beats }; console.log(`[canvas] repeated board(s) merged: ${merged.log.join(" | ")}`); }
        }
        // A REFERENCE PDF'S BOARDS: in the document's order, and never two boards saying the same thing (tester,
        // 2026-11-25: three frequency/amplitude boards; parts out of the PDF's order). A strict lesson is not merged:
        // each of its sentences is tied to its passage. Its order is kept by page too.
        if (reference || strictDoc) {
          if (reference) {
            const merged = mergeRepeatedBoards(plan.beats);
            if (merged.log.length) { plan = { ...plan, beats: merged.beats }; console.log(`[canvas] repeated board(s) merged: ${merged.log.join(" | ")}`); }
          }
          if (input.sourceScope?.breadth.kind === "whole") {
            const ordered = inPageOrder(plan.beats);
            // A board that dived inside an earlier one keeps that only when the earlier one still comes first.
            if (ordered.moved) ordered.beats.forEach((b, i) => { if (b.inside && !ordered.beats.slice(0, i).some((e) => e.id === b.inside!.beat)) b.inside = null; });
            if (ordered.moved) { plan = { ...plan, beats: ordered.beats }; console.log(`[canvas] boards put in the document's page order: ${ordered.beats.map((b) => `${b.id}(p${b.source?.pages?.[0] ?? "?"})`).join(" ")}`); }
          }
        }
        // A maths or CS board says every step of its working; one longer than a board continues on the next.
        if (visualMode !== "strict" && asMathsOrCs(subject, () => (visualMode === "prompt" ? domainIsLab(domain, lessonTitles) : isLabLookTopic(planWords)))) {
          // A lesson's opening plan and closing quiz (lib/curriculum/lessonSpec.ts) are not working to continue.
          const framing = (curriculum?.contentBlocks ?? []).flatMap((block, i) => (block.type === "lesson-plan" || block.type === "lesson-recap" ? [plan!.beats.filter((b) => !b.refresher)[i]?.id].filter(Boolean) as string[] : []));
          const split = splitLongWorking(plan.beats, new Set(framing));
          if (split.count) { plan = { ...plan, beats: split.beats }; console.log(`[canvas] ${split.count} long piece(s) of working continued on a second board: ${split.beats.length} board(s) now`); }
        }
        // What each board shows is chosen by one focused call (lib/canvas/visualChoice.ts), not by the
        // long planning prompt, which reached for tables (owner, 2026-10-17: "fix the weak link").
        // A PDF lesson draws no picture of its own (only its figures, as cropped), so it is never asked which boards
        // need one: the ordinary visual choice for a reference PDF, none for a strict one.
        if (visualMode !== "strict" && process.env.CANVAS_VISUAL_CHOICE !== "off") {
          const chosen = await bounded(chooseVisuals((system, user, max) => jsonCall(openai, PLAN_MODEL, system, user, max), input.topic, plan.beats, { course: (visualMode === "course" || likeCourse) && courseCodeDiagramsOff() }), 30_000, "visual choice").catch((error: Error) => { console.warn(`[canvas] visual choice skipped: ${error.message}`); return null; });
          if (chosen) { plan = { ...plan, beats: chosen.beats }; costUsd += chosen.costUsd; console.log(`[canvas] visual choice: ${chosen.log}`); }
        }
        // The reference pages' diagrams go to the boards they fit, which redraw them (once, on the first plan that gets here).
        if (pageDiagrams && !diagramsUsed) {
          diagramsUsed = true;
          const read = await pageDiagrams;
          costUsd += read.costUsd;
          console.log(`[canvas] source diagrams: ${read.log}`);
          for (const line of matchDiagramsToBeats(plan.beats, read.diagrams)) console.log(`[canvas] ${line}`);
        }
        // A maths lecture from a typed prompt or a PDF (never a course or a video) draws what no code figure
        // fits with gpt-image-2, white on black (owner, 2026-10-25; lib/canvas/mathsPicture.ts).
        // Every maths drawing, no code figures (owner, 2026-10-26: "remove code library from maths completely").
        // A REFERENCE PDF'S OWN FIGURES go up on the boards that teach them, as cropped from its pages
        // (lib/canvas/pdfFigures.ts; owner, 2026-11-25). Never in strict mode: its PDF is beside the board.
        if (reference) {
          const figures = documentFigures(reference);
          if (figures.length) {
            // The planner's figure ids are never spoken: "Figure F2" becomes the figure's printed name.
            const docText = (reference.contentBlocks ?? []).map((b) => `${b.heading ?? ""} ${b.text ?? ""}`).join(" ");
            const spoken = (t: string) => speakableFigureRefs(t, figures, docText);
            const shown = assignFigures(plan.beats.map((b) => ({ ...b, script: spoken(b.script), title: spoken(b.title), brief: spoken(b.brief) })), figures);
            plan = { ...plan, beats: shown.beats };
            console.log(`[canvas] document figures (${figures.length}): ${shown.log.length ? shown.log.join(" | ") : "none matched a board"}`);
          }
        }
        // A PDF LESSON SHOWS ONLY ITS OWN FIGURES (owner, 2026-11-25): no generated picture, no maths picture, no
        // library image — everything else is drawn natively. Its course look keeps the marker and the course text.
        const pdfLessonPlan = Boolean(reference || strictDoc);
        const mathsPictures = !pdfLessonPlan && visualMode !== "course" && !likeCourse && sourceMode !== "video" && mathsPicturesOn();
        // A typed prompt taught like a course (lessonRequest.ts promptTaughtLikeCourse) gets the course visual policy.
        const policyMode: VisualPolicyMode = likeCourse ? "course" : visualMode;
        // Each board's own drawing before the rules below: the picture agent can send a board back to it.
        const plannedStages = new Map(plan.beats.map((b) => [b.id, b.stage]));
        const visualPolicy = applyLessonVisualPolicy(plan.beats, {
          mode: policyMode,
          findAsset: pdfLessonPlan || ((policyMode === "course" || pdfCourseLook) && readyFiguresOffForCourses()) ? undefined : findLibraryFigure,
          topic: input.topic,
          domain,
          mathsPictures,
          courseBoards: pdfCourseLook,
          ...(pdfLessonPlan ? { aiPictures: false, noPictures: true } : {}),
        });
        plan = { ...plan, beats: visualPolicy.beats };
        // Not for a course lesson drawn by gpt-image-2: there only a board that needs a picture gets one
        // (owner, 2026-10-24), and a lesson of written boards with one picture is not sent back for more.
        if (((visualMode === "prompt" && !(likeCourse && courseCodeDiagramsOff())) || (visualMode === "course" && !courseCodeDiagramsOff())) && visualPolicy.audit.meaningfulVisuals < visualPolicy.audit.targetMeaningfulVisuals && attempt < maxAttempts) {
          lastError = `only ${visualPolicy.audit.meaningfulVisuals} of ${plan.beats.length} boards used purpose-built visuals; use at least ${visualPolicy.audit.targetMeaningfulVisuals} appropriate stages such as illustration, flow, graph, equation, compare, molecule, atom-map or code instead of generic scenes`;
          console.log(`[canvas] plan sent back: ${lastError}`);
          continue;
        }
        console.log(`[canvas] visual policy (${likeCourse ? "prompt taught like a course" : visualMode}): ${visualPolicy.audit.illustrations} generated picture(s), ${visualPolicy.audit.meaningfulVisuals}/${plan.beats.length} purpose-built visual board(s)${visualPolicy.audit.changes.length ? ` — ${visualPolicy.audit.changes.join(" | ")}` : ""}`);
        // A TYPED LECTURE'S PICTURES ARE CHOSEN BY AN AGENT (lib/canvas/pictureAgent.ts; owner, 2026-11-26): it reads
        // every board and gives a gpt-image-2 picture to the ones a real picture teaches best, at most four.
        // A prompt taught like a course already has the course picture policy: no second picture pass on top of it.
        if (visualMode === "prompt" && !likeCourse && pictureAgentOn()) {
          const startedAgent = Date.now();
          const pictures = await choosePictures(openai, input.topic, plan.beats, plannedStages);
          costUsd += pictures.costUsd;
          plan = { ...plan, beats: pictures.beats };
          console.log(`[canvas] picture agent (${Math.round((Date.now() - startedAgent) / 1000)}s, $${pictures.costUsd.toFixed(4)}): ${pictures.log}`);
        }
        // HOW EACH WHOLE BOARD IS COMPOSED (lib/canvas/boardDirector.ts; owner, 2026-12-10): drawn as spoken, a picture
        // drawn on, a full-screen opener, callouts, a key idea, a timeline, a big number or a quote — or as planned.
        if (visualMode === "prompt" && !likeCourse && boardDirectorOn()) {
          const startedDirector = Date.now();
          const directed = await directBoards(openai, input.topic, plan.beats);
          costUsd += directed.costUsd;
          plan = { ...plan, beats: directed.beats };
          console.log(`[canvas] board director (${Math.round((Date.now() - startedDirector) / 1000)}s, $${directed.costUsd.toFixed(4)}): ${directed.log}`);
        }
        // EVERY LECTURE OPENS ON AN INTRODUCTION (lib/canvas/introBoard.ts; owner, 2026-12-10): a typed lecture in the
        // standard look gets a first board of its own — a picture filling the board, its title and a subtitle in her
        // words — in front of the planned boards. The accessible looks keep their lectures as they are.
        if (visualMode === "prompt" && input.mode === "standard" && introBoardOn()) {
          const startedIntro = Date.now();
          const intro = await addIntroBoard(openai, input.topic, plan.beats);
          const added = intro.beats.length > plan.beats.length;
          costUsd += intro.costUsd;
          // The board after it never opens too (two openers in a row).
          const beats = intro.beats.map((b, i) => (i === 1 && added && b.boardTemplate?.kind === "opener" ? { ...b, boardTemplate: undefined } : b));
          plan = { ...plan, beats };
          console.log(`[canvas] introduction (${Math.round((Date.now() - startedIntro) / 1000)}s, $${intro.costUsd.toFixed(4)}): ${intro.log}`);
        }
        // Every sentence Aria says has at least its key words on the board (lib/canvas/generate.ts keyWordsForBareSentences).
        if (visualMode === "prompt" && !likeCourse && input.mode === "standard") for (const b of plan.beats) b.keyWordsEverySentence = true;
        // THE WORDING IS POLISHED (polishBoards below). A COURSE LESSON polishes only the boards it waits for
        // before it starts; each later board is polished when it is written, while earlier ones play
        // (owner, 2026-11-09: planning took 2¼ minutes of a 5-minute wait). The same checks run on every board.
        const policy = canvasPolicy(input);
        // EASY WORDS IN A COURSE LESSON (owner, 2026-10-24: "simpler doesn't mean the text will be small, it
        // means easy wording"): its sentences are rewritten to grade 7 at most — everyday words, each
        // syllabus term kept and explained — whatever the student's level; the ideas stay at their level.
        // Course lessons came out at grade 10–11 (13.8–17.6 words a sentence, 3–5 unexplained terms).
        // A typed prompt taught like a course gets the same easy words, never above the student's own pitch.
        const pitch = curriculum || likeCourse ? Math.min(policy?.readingGrade ?? COURSE_READING_GRADE, COURSE_READING_GRADE) : policy?.readingGrade;
        if (policy) {
          // Each board is written later, from its plan beat alone: it carries the policy's board brief.
          const audience = policyForBoards(policy);
          for (const beat of plan.beats) beat.audience = audience;
        }
        const factCheck = !sourceMode && !referenceDocumentOf(input);
        const polishNow = curriculum ? plan.beats.slice(0, CANVAS_OPENING_BOARDS) : plan.beats;
        const startedPolish = Date.now();
        // A student new to the whole topic gets short sentences as well as easy words (lib/teachingPolicy.ts novice).
        costUsd += await polishBoards(openai, input.topic, plan.beats, polishNow, { grade: pitch, course: curriculum, factCheck, typed: visualMode === "prompt", teacher: teacherStyleLine(input.voice), sentenceWords: policy?.language.sentenceWords, shortSentences: Boolean(policy?.novice || policy?.language.plainEnglish), facts: input.webSources?.points.map((p) => p.text) });
        console.log(`[timing] kind=plan-polish session=- ms=${Date.now() - startedPolish} boards=${polishNow.length}/${plan.beats.length}`);
        if (curriculum) for (const beat of plan.beats.slice(CANVAS_OPENING_BOARDS)) beat.polishLater = { grade: pitch, factCheck };
        // STRICT: every sentence checked against its passages before any board is drawn, and each
        // sentence given the passage the PDF panel boxes while it is spoken.
        const source = strictDoc ?? video;
        if (sourceMode && source) {
          // A sentence that strays is first rewritten from its passages, so a point the source does
          // make is kept in the source's terms; only what still strays is then deleted.
          const flagged = ungroundedInPlan(source, plan.beats, sourceMode);
          if (flagged.length) {
            const repaired = await repairSentences(openai, flagged, plan.beats);
            costUsd += repaired.costUsd;
            console.log(`[canvas] ${sourceMode}: ${repaired.fixed}/${flagged.length} straying sentence(s) rewritten from the source`);
          }
          const grounded = groundSourcePlan(source, plan.beats, sourceMode);
          plan = { ...plan, beats: grounded.beats };
          console.log(`[canvas] ${sourceMode} grounding: ${grounded.removed} sentence(s) dropped${grounded.log.length ? ` — ${grounded.log.slice(0, 6).join(" | ")}` : ""}`);
        }
        // No sentence said twice in a row (lib/canvas/echoes.ts): checked on the plan, before any board is drawn.
        if (plan) {
          let echoed = 0;
          const beats = plan.beats.map((beat) => {
            const out = dropEchoedSentences(beat);
            echoed += out.dropped.length;
            return out.beat;
          });
          if (echoed) {
            plan = { ...plan, beats };
            console.log(`[canvas] ${echoed} sentence(s) dropped that repeated the one before them`);
          }
        }
        // CARD DIVES (lib/canvas/cardDives.ts): each board of cards becomes a tour and a close-up inside
        // every card. Off unless CANVAS_CARD_DIVES=1; never for a strict PDF or a video.
        if (process.env.CANVAS_CARD_DIVES === "1" && !sourceMode) {
          const dived = await addCardDives(openai, input.topic, plan.beats, Number(process.env.CANVAS_CARD_DIVES_MAX) || 12);
          costUsd += dived.costUsd;
          if (dived.boards) plan = { ...plan, beats: dived.beats };
          console.log(`[canvas] card dives: ${dived.boards} board(s) of cards, ${dived.dives} close-up(s) added`);
        }
        return {
          costUsd,
          plan: plan.beats.map((beat, sequence) => ({
            id: beat.id,
            sequence,
            title: beat.title,
            objective: beat.brief || beat.title,
            conceptId: slug(beat.title, beat.id),
            visualKind: "canvas",
            estimatedDurationMs: canvasBoardDurationMs(beat.script),
            canvas: beat,
          })),
        };
      }
      lastError = "the plan had fewer than three usable boards";
    } catch (error) {
      costUsd += (error as { costUsd?: number }).costUsd ?? 0;
      lastError = (error as Error).message;
      // OUT OF ROOM, NOT WRONG (2026-10-27): a reference AVL lecture's planner spent its whole budget thinking and
      // wrote nothing, twice, and the lecture failed. The next attempt gets more room — one more attempt if needed.
      if (/finish=length/.test(lastError)) {
        planTokens = Math.round(planTokens * 1.75);
        if (attempt === maxAttempts && !roomAdded) { roomAdded = true; maxAttempts++; }
        console.warn(`[canvas] plan ran out of room; trying again with ${planTokens} tokens`);
      }
    }
  }
  throw new Error(`The canvas lesson could not be planned: ${lastError}`);
}

/**
 * One board, written whole: its spec, its picture when it is an illustration, its lesson colours,
 * and its references to other boards resolved. Never throws — a board that cannot be written falls
 * back to a simple scene, so the lesson never loses a board.
 */
/** A board that continues the last one (lib/canvas/splitWorking.ts) keeps that board's code exactly. */
function continuedCodeOf(beat: CanvasPlanBeat, previous: CanvasBoardSpec | undefined): string[] | undefined {
  return beat.id.endsWith("-continued") && previous?.stage.kind === "code" ? previous.stage.lines : undefined;
}

export async function writeCanvasBoard(args: {
  userId: string;
  sessionId: string;
  topic: string;
  plan: CanvasPlanBeat[];
  index: number;
  /** Specs of the earlier boards already written, by plan index; undefined = not written yet. */
  earlier: Array<CanvasBoardSpec | undefined>;
  /** What the student has done so far that the board should take into account. */
  notes: string[];
  /** A reference-mode lesson's PDF: the board reads its pages and copies its code. */
  document?: SuprnotesLessonInput | null;
  /**
   * A lesson taught strictly from a source (lib/canvas/sourceLessons.ts): the board reads its own
   * passages, and its Beat carries their ids so the PDF panel boxes what is being said.
   */
  strictSource?: { mode: "strict" | "video"; doc: SuprnotesLessonInput } | null;
  /** What Aria read up on (lib/webResearch.ts): the board's Beat cites the pages its material came from. */
  webSources?: SourcePack | null;
  /** The maths examiner reads this board before it ships (lib/canvas/mathsCheck.ts). */
  mathsCheck?: boolean;
  /** Which examiner reads the board when mathsCheck is on (lib/canvas/mathsCheck.ts examinerFor). */
  examiner?: ExaminerSubject;
  /** Faults a later read found on an earlier version of this board, for the writer to correct. */
  feedback?: string[];
  /** True while the student is about to reach this board: polish passes are skipped (generateSpec). */
  hurry?: () => boolean;
  /** One of the opening boards the lesson waits for before it starts: reviewed once, notes not tidied (generateSpec). */
  opening?: boolean;
  /** A lesson from a typed prompt; when left out, a lesson with no document or source behind it. */
  typedPrompt?: boolean;
  /** A typed lesson's asked subject (lib/canvas/subjectDomain.ts): CS and maths boards follow their own rules. */
  subjectDomain?: SubjectDomain;
  /** A CS PDF used as a reference (lib/canvas/lessonRequest.ts referenceCsLesson): typed CS boards, the document's own code. */
  referenceCs?: boolean;
  /** How many check questions the student asked for on the question card (lib/teachingQuestions.ts). */
  practice?: "none" | "some" | "lots";
  /** The student's code choice on the question card: a language, or no code (lib/teachingQuestions.ts). */
  code?: { include: boolean; language?: string };
  /** No headless look at the finished board: a board for a question, wanted in about a minute (lib/canvas/questionBoard.ts). */
  skipLook?: boolean;
  /** Force (true) or forbid (false) the board's "Check it" card, whatever its place in the plan (a fix-up board's re-check). */
  checkCard?: boolean;
}): Promise<{ beat: Beat; costUsd: number; fallback: boolean; incomplete?: string[]; log: string[] }> {
  const { plan, index, sessionId } = args;
  // A CS reference PDF's boards are written as a typed CS lesson's, keeping the document's code (generateSpec documentCode).
  const typed = (args.typedPrompt ?? (!args.document && !args.strictSource)) || Boolean(args.referenceCs);
  const domain = typed ? args.subjectDomain : undefined;
  const beat = plan[index];
  let polishCost = 0;
  // A later board of a course lesson gets its wording checks now (planCanvasLecture). Once: a rewrite of the board reuses them.
  if (beat.polishLater) {
    const { grade, factCheck } = beat.polishLater;
    delete beat.polishLater;
    const t0 = Date.now();
    polishCost += await polishBoards(client(), args.topic, plan, [beat], { grade, course: args.document, factCheck }).catch((error: Error) => { console.warn(`[canvas] ${beat.id}: wording checks skipped — ${error.message}`); return 0; });
    console.log(`[timing] kind=board-polish session=${sessionId} ms=${Date.now() - t0} board=${index}`);
  }
  // A KEY THE BOARD TRACES IS A KEY ARIA SAYS (lib/canvas/traceAgreement.ts; hashing lecture, 2026-12-05: the notes
  // wrote "49: 9 → 0" and the narration never named 49). Checked free before the board is drawn; a board that
  // fails gets its script and notes rewritten once by the coverage repair (one small call), kept only if it fixes it.
  // The board writer cannot change the narration, so this is the one place it can be put right.
  // A CS PDF used as a reference counts (the hashing lecture was one); a strict PDF's words are never touched.
  if (typed && (!args.document || args.referenceCs) && !args.strictSource && (beat.stage === "structure" || beat.stage === "code") && domainIsCs(domain, args.topic) && !traceVoiceTried.has(beat) && !args.hurry?.() && process.env.CANVAS_TRACE_VOICE !== "off") {
    const unsaid = unsaidTraceKeys(beat.boardNotes ?? [], beat.script);
    if (unsaid.length) {
      traceVoiceTried.add(beat);
      const repaired = await repairBoardScripts(client(), [beat], [traceVoiceGap(beat.id, unsaid)]).catch(() => null);
      polishCost += repaired?.costUsd ?? 0;
      const fixed = repaired?.count ? repaired.beats[0] : null;
      // Kept only when the keys are now said and the new notes trace no other unsaid key (notes dropped do not count as a fix).
      if (fixed?.boardNotes?.length && !unsaidTraceKeys(beat.boardNotes ?? [], fixed.script).length && !unsaidTraceKeys(fixed.boardNotes, fixed.script).length) {
        beat.script = fixed.script;
        beat.boardNotes = fixed.boardNotes;
        console.log(`[canvas] ${beat.id}: narration now says the traced key(s) ${unsaid.map((u) => u.key).join(", ")} its notes wrote`);
      } else console.warn(`[canvas] ${beat.id}: traced key(s) ${unsaid.map((u) => u.key).join(", ")} still unsaid — the repair did not fix it`);
    }
  }
  // A COURSE BOARD'S VOICE IS MADE WHILE THE BOARD IS DRAWN: it needs only the words, and it used to wait for
  // the picture and then hold the board up. Clips are kept by their exact text, so a sentence changed later is simply made again.
  const voice = beat.course ? prepareNarration(splitNarrationSentences(beat.script), { concurrency: 3, deadlineMs: index < CANVAS_OPENING_BOARDS ? 20_000 : 60_000, board: { sentences: splitNarrationSentences(beat.script), keyTerms: [] } }).catch(() => []) : null;
  const started = Date.now();
  // AN IMAGE SEARCHED FOR THIS BOARD (lib/canvas/boardImages.ts): typed CS lessons outside DSA, OS and
  // networking only. Redrawn when it is a diagram the board can draw, otherwise shown with its credit.
  const imageLog: string[] = [];
  let imageCost = 0;
  if (typed && !args.document && !args.strictSource && domainIsCs(domain, args.topic) && boardImagesOn() && isOtherCsLesson(args.topic) && boardTakesImage(beat, index)) {
    const used = new Set(args.earlier.flatMap((s) => (s?.imageSource ? [s.imageSource.imageUrl, s.imageSource.pageUrl] : [])));
    const found = await findBoardImage(client(), args.topic, beat, used);
    imageCost = found.costUsd;
    imageLog.push(`${beat.id}: board image — ${found.log}`);
    console.log(`[canvas] board image ${beat.id}: ${found.log}`);
    console.log(`[canvas] board image trace ${JSON.stringify({ session: sessionId, ...found.trace })}`);
    if (found.choice) {
      applyBoardImage(beat, found.choice);
      // The narration was planned before the picture: it is rewritten to explain what the board now shows.
      const told = await explainPictureScript(client(), args.topic, beat, found.choice.verdict.shows, found.choice.verdict.englishLabels, found.choice.candidate.imageUrl);
      if (told) {
        beat.script = told.script;
        imageCost += told.costUsd;
        imageLog.push(`${beat.id}: narration rewritten to explain the picture`);
      }
    }
  }
  // An examined board may need one rewrite: it gets a minute more (boards 2+ are written while earlier ones play).
  // A course lesson's picture (gpt-image-2, checked, perhaps drawn twice) gets the time it needs: boards
  // 2+ are written while earlier ones play (lib/canvas/coursePicture.ts).
  // A board that shows the student's own PDF figure (lib/canvas/pdfFigures.ts) has nothing to draw.
  const pdfFigureDoc = beat.pdfFigure && args.document && !args.strictSource ? args.document : null;
  // A PDF lesson's course board (lib/canvas/coursePicturePrompt.ts documentBoardContext): its picture is drawn
  // from the board's own passage of the student's document — in strict mode, only from what that passage says.
  const strictPdf = args.strictSource?.mode === "strict" ? args.strictSource.doc : null;
  // A PDF lesson (reference or strict, not a course's syllabus document): it shows only its own figures, as cropped —
  // no picture is generated for any of its boards (owner, 2026-11-25), so no course picture is planned for one.
  const pdfLesson = Boolean((args.document && (args.document.lessonPlan as { sourceType?: string } | undefined)?.sourceType !== "curriculum") || strictPdf);
  const pdfCourse = () => (pdfLesson ? null : documentBoardContext(args.document ?? strictPdf, args.topic, beat, args.document ? documentBoardLines(args.document, beat) : strictPdf ? strictBoardLines(strictPdf, beat) : [], Boolean(strictPdf)));
  // A typed prompt taught like a course (no document behind it) gets the same picture context, its brief in place of a
  // syllabus block (lib/canvas/coursePicturePrompt.ts promptBoardContext).
  const course = pdfFigureDoc || pdfLesson ? null : beat.stage === "illustration" || beat.pictureBeside
    ? courseBoardContext(args.document, args.topic, beat) ?? pdfCourse() ?? (beat.course && !args.document && !args.strictSource ? promptBoardContext(args.topic, beat) : null)
    : null;
  // A found image redrawn by the image model (lib/canvas/boardImages.ts) gets a picture's time, as a course picture does.
  const budget = BOARD_BUDGET_MS + (args.mathsCheck ? 60_000 : 0) + (course || (beat.mathsPicture && !beat.course) || beat.foundImage ? 150_000 : 0);
  const clock: Clock = { left: () => budget - (Date.now() - started) };
  const log: string[] = [];
  const colours = planConceptColours(plan);

  const extra: string[] = [];
  const shared = beat.objects.filter((o) => colours[o]);
  if (shared.length) extra.push(`Lesson colours — these things appear on several boards, so give them exactly these colours: ${shared.map((o) => `${o} ${colours[o]}`).join(", ")}.`);
  if (beat.audience) extra.push(`How to pitch this board for the student (presentation only — never change what it depicts): ${beat.audience}`);
  if (args.notes.length) extra.push(`What the student has shown so far (pitch the notes, cues and any interaction to it): ${args.notes.slice(-3).join(" ")}`);
  // THE LANGUAGE THE STUDENT CHOSE (BFS lecture, 2026-10-25: Java was chosen, every board was Python — the choice
  // reached the planner only, and the board writer's rule is "Python unless another language was asked for").
  if (args.code?.include === false) extra.push("THE STUDENT ASKED FOR NO CODE: no code board and no code on this board — teach it with the structure, diagrams and words.");
  else if (args.code?.language && !/^python/i.test(args.code.language)) extra.push(`THE STUDENT ASKED FOR CODE IN ${args.code.language.toUpperCase() === "PSEUDOCODE" ? "pseudocode" : args.code.language}: write any code on this board in it ("language": "${args.code.language.toLowerCase()}"), with its own syntax — never Python.`);
  if (args.feedback?.length) extra.push(`CORRECT THESE — ${args.feedback.join(" ")}`);
  if (args.document) extra.push(...documentBoardLines(args.document, beat));
  if (pdfFigureDoc && beat.pdfFigure) extra.push(...figureBoardLines(beat.pdfFigure));
  // The reference page's diagram this board redraws (lib/canvas/sourceDiagrams.ts).
  if (typed && beat.sourceDiagram) extra.push(sourceDiagramBrief(beat.sourceDiagram, beat.stage));
  // The library image this board shows rather than redraws (lib/canvas/boardImages.ts).
  if (typed && beat.foundImage) extra.push(foundImageBrief(beat.foundImage));
  // One lesson, not separate boards: the example, program and facts the earlier boards set (lib/canvas/csLessons.ts).
  // CS only: maths keeps the parent branch's board prompts (owner, 2026-10-25).
  if (typed && domainIsCs(domain, args.topic) && index > 0) extra.push(...lessonSoFar(args.earlier.slice(0, index)));
  if (args.strictSource) extra.push(...(args.strictSource.mode === "video" ? videoBoardLines(args.strictSource.doc, beat) : strictBoardLines(args.strictSource.doc, beat)));
  const codeDoc = args.document ?? (args.strictSource?.mode === "strict" ? args.strictSource.doc : null);
  // A typed-prompt or PDF maths board drawn by gpt-image-2 (lib/canvas/mathsPicture.ts): the whole lecture —
  // its boards in order, what the earlier ones wrote and drew — the whole board, and for a PDF what the
  // student's document says for it.
  const mathsFor = (b: CanvasPlanBeat) => b.mathsPicture && !b.course && args.strictSource?.mode !== "video"
    ? mathsBoardContext(args.topic, b, { source: args.document ? documentBoardLines(args.document, b) : args.strictSource ? strictBoardLines(args.strictSource.doc, b) : [], strict: args.strictSource?.mode === "strict", plan, index, earlier: args.earlier.slice(0, index) })
    : null;

  let made: { spec: CanvasBoardSpec; costUsd: number; attempts: number; incomplete?: string[] };
  let pictured: { spec: CanvasBoardSpec; costUsd: number; picture?: CoursePictureState };
  // FIX 2 (owner, 2026-10-24): a course board's line of working that says nothing ("Na₂O = Na₂O") is
  // removed before anything is drawn from the board. Not maths, where "6 = 6" checks an answer.
  const dropEmptyRows = (board: CanvasBoardSpec) => {
    // Formulas in a course board's notes are written as in print ("CH₂", not "CH2"; lib/canvas/chemText.ts).
    // …and powers as in print ("N kg⁻¹", "4.0 × 10⁷ m" — a gravitation board showed "N kg^-1" and "10^7").
    if (beat.course) board.notes = board.notes.map((n) => ({ ...n, text: beat.subject === "maths" ? prettyPowers(n.text) : chemSubscripts(prettyPowers(n.text)) }));
    if (!beat.course || beat.subject === "maths" || board.stage.kind !== "equation") return;
    const gone = dropRowsWhere(board.stage, saysNothing);
    if (gone.length) log.push(`${beat.id}: removed ${gone.length} line(s) of working that say nothing — ${gone.join(" | ").slice(0, 200)}`);
  };
  // The exam-practice board is the lesson's mark scheme, built by code (lib/canvas/examBoard.ts).
  const exam = beat.stage === "exam" ? args.document?.contentBlocks?.find((b) => b.exam)?.exam : undefined;
  try {
    const openai = client();
    if (exam) made = { spec: examBoardSpec(beat, exam), costUsd: 0, attempts: 1 };
    else if (beat.stage === "exam") throw new Error("an exam board needs the lesson's mark scheme");
    // A course board with nothing to see is Aria's notes, written as she says them (owner, 2026-10-24:
    // "only those which are necessary get a diagram").
    else if (beat.written && beat.course) made = { spec: fallbackSpec(beat), costUsd: 0, attempts: 1 };
    // `typed`: a lesson from a typed prompt (no PDF, video or course behind it) gets the DSA teaching rules.
    // `earlier`: the structures the earlier boards drew, so a typed CS board stays on the lesson's one example.
    else made = await generateSpec(openai, args.topic, plan, beat, clock, extra, false, { mathsCheck: args.mathsCheck, examiner: args.examiner, hurry: args.hurry, opening: args.opening, typed, domain, documentCode: Boolean(args.referenceCs), earlier: typed ? earlierStructures(args.earlier.slice(0, index)) : undefined, continueCode: typed && !args.referenceCs ? continuedCodeOf(beat, args.earlier[index - 1]) : undefined });
    dropEmptyRows(made.spec);
    pictured = await illustrate(openai, args.userId, sessionId, beat, made.spec, log, clock, plainRebuild(openai, args.topic, plan, beat, clock, extra), course, { maths: mathsFor(beat), pdfDoc: pdfFigureDoc, noImages: pdfLesson });
  } catch (error) {
    log.push(`${beat.id}: ${(error as Error).message}`);
    made = { spec: fallbackSpec(beat), costUsd: 0, attempts: -1 };
    pictured = { spec: made.spec, costUsd: 0 };
  }
  let spec: CanvasBoardSpec = { ...pictured.spec };
  if (beat.imageSource) spec.imageSource = beat.imageSource;
  if (imageLog.length) log.unshift(...imageLog);
  made = { ...made, costUsd: made.costUsd + imageCost };
  let labCost = 0;
  // A maths lecture's board: its examiner is the maths one, it was asked as maths, its boards are maths
  // pictures, or — a strict PDF lesson, which has no examiner — its words are maths.
  const mathsLesson = args.examiner === "maths" || domain === "maths" || beat.subject === "maths" || plan.some((b) => b.mathsPicture) || (!args.examiner && examinerFor(args.topic, plan, typed, domain) === "maths");
  let picture = pictured.picture;
  // EYES ON THE BOARD BEFORE A STUDENT SEES IT (lib/canvas/boardLook.ts; owner, 2026-10-23: "100 percent
  // accurate diagrams … I don't want to reduce the amount of visuals"). The finished board is drawn by the
  // real board code in a headless browser and a vision model checks it against what Aria says — a course
  // lesson's gpt-image-2 picture boards included (owner, 2026-10-24: "the board itself should have a visual
  // check of what it contains"). Never a lecture held up: a board that could not be photographed or judged
  // ships as it is.
  let lookCost = 0;
  // null: not looked at (no photo, no verdict, the look off); true: passed; false: refused and shipped as settled.
  let lookPassed: boolean | null = null;
  const courseBoard = Boolean(beat.course && courseCodeDiagramsOff());
  // A lab drawing (lib/canvas/labDrawing.ts) was checked by its engine; the board photo cannot draw it yet.
  if (spec.lab) log.push(`${beat.id}: not looked at (lab ${spec.lab.kind} drawing, checked by its engine)`);
  if (made.attempts >= 0 && boardLookOn() && !args.skipLook && beat.stage !== "exam" && !beat.overview && !spec.lab) {
    const openai = client();
    const opts = { mathsCheck: args.mathsCheck, examiner: args.examiner, hurry: args.hurry };
    // LOOSENED (owner, 2026-10-24: "please loosen its check, it always rejects things"): a board is refused
    // only for a serious fault (lib/canvas/boardLookCheck.ts) and redrawn ONCE. Refused again, the better of
    // its drawings ships — in a course lesson with every line the look named as false taken off it (fix 1);
    // elsewhere an exact code-drawn figure replaces it when one fits. Never a plain board of boxes.
    let best: { spec: CanvasBoardSpec; serious: number; problems: LookProblem[]; picture?: CoursePictureState } | null = null;
    let current: LookProblem[] = [];
    const settle = (why: string) => {
      let problems = current;
      // A drawing the pencil engine made is computed from the scene's numbers and was checked by its engine:
      // it is never swapped back for a generated picture the look preferred (2026-11-11: a correct pencil
      // drawing lost to a wrong gpt-image-2 one).
      if (best && best.spec !== spec && !(spec.lab && !best.spec.lab)) {
        spec = best.spec;
        picture = best.picture;
        problems = best.problems;
        log.push(`${beat.id}: kept the better drawing (${why})`);
      } else log.push(`${beat.id}: shipped as drawn (${why})`);
      if (!courseBoard) return;
      const cleaned = removeNamedLines(spec, problems);
      if (cleaned.removed.length) {
        spec = cleaned.spec;
        log.push(`${beat.id}: took off ${cleaned.removed.length} line(s) the look named as wrong — ${cleaned.removed.join(" | ").slice(0, 300)}`);
      }
    };
    for (let round = 0; round < 3; round++) {
      const photo = await boardPhoto(spec, { userId: args.userId, topic: args.topic, withoutCues: courseBoard });
      if (!photo) { log.push(`${beat.id}: not looked at (no photo)`); break; }
      // A written board is read by the cheaper model, as a board of working is.
      const verdict = await bounded(lookAtBoard(openai, photo, { topic: args.topic, title: beat.title, script: beat.script, stageKind: beat.written ? "written" : spec.stage.kind }), 60_000, "board look").catch(() => null);
      lookCost += verdict?.costUsd ?? 0;
      if (!verdict) { log.push(`${beat.id}: not looked at (no verdict)`); break; }
      // A checked library figure is not second-guessed on its own drawing (calibration: "elastic tissue"
      // pointed at the layer textbooks put elastic fibres in): only what lands on it, over it or beside it.
      // THE STUDENT'S OWN PDF FIGURE IS NEVER REDRAWN (owner, 2026-11-25: "no redraw for pdf pictures, just crop
      // precisely"): the look may only correct the board's writing — a false line is taken off — never the figure.
      // A refused crop used to be replaced by a generated picture (hearing lecture, boards 4 and 8).
      if (spec.stage.kind === "illustration" && spec.stage.fromDocument) {
        verdict.problems = verdict.problems.filter((p) => p.where === "writing");
        if (!verdict.problems.some((p) => p.serious)) { lookPassed = true; log.push(`${beat.id}: looked at — the document's own figure, kept as cropped`); break; }
        const cleaned = removeNamedLines(spec, verdict.problems);
        if (cleaned.removed.length) {
          spec = cleaned.spec;
          log.push(`${beat.id}: took off ${cleaned.removed.length} line(s) the look named as wrong beside the document's figure — ${cleaned.removed.join(" | ").slice(0, 300)}`);
        }
        lookPassed = false;
        break;
      }
      if (isLibraryFigure(spec)) {
        verdict.problems = verdict.problems.filter((p) => LAYOUT_FAULTS.has(p.kind));
        verdict.ok = !verdict.problems.some((p) => p.serious);
      }
      const serious = verdict.problems.filter((p) => p.serious);
      const minor = verdict.problems.length - serious.length;
      if (verdict.ok) { lookPassed = true; log.push(`${beat.id}: looked at${round ? " after a redraw" : ""} — fine${minor ? ` (${minor} minor note(s) let through)` : ""}`); break; }
      lookPassed = false;
      current = verdict.problems;
      log.push(`${beat.id}: looked at — refused: ${serious.map((p) => `${p.kind}${p.where ? ` (${p.where})` : ""}: ${p.detail}`).join(" | ").slice(0, 400)}`);
      if (!best || serious.length < best.serious) best = { spec, serious: serious.length, problems: verdict.problems, picture };
      if (round === 2 || clock.left() < 40_000) { settle("no time for more"); break; }
      try {
        if (courseBoard) {
          // A COURSE BOARD: one redraw in all (owner, 2026-10-24: "redraw it one time only"). A fault in its
          // picture redraws the picture with the faults named — unless the picture's own check already used
          // the redraw; a fault only in the writing of a picture board takes those lines off rather than
          // pay for the picture again; a board with no picture is written again.
          const hasPicture = spec.stage.kind === "illustration" ? Boolean(spec.stage.coursePicture) : spec.stage.kind === "equation" && Boolean(spec.stage.picture);
          const pictureFault = serious.some((p) => p.where !== "writing");
          // A STRICT PDF NEVER SHOWS A PICTURE THAT CONTRADICTS ITS PAGE (owner, 2026-11-25: strict pictures show
          // the page's facts only): refused for its picture with no redraw left, the board is Aria's notes instead.
          const writtenInstead = (why: string) => {
            spec = { ...fallbackSpec(beat), course: true, ...(spec.interaction ? { interaction: spec.interaction } : {}), visualFallback: { from: "illustration", reason: "validation", message: "This board is written because its picture did not match the page." } };
            picture = undefined;
            log.push(`${beat.id}: written instead of its picture (${why}; strict lesson)`);
          };
          const strictPicture = Boolean(strictPdf) && hasPicture && pictureFault;
          if (round > 0) { if (strictPicture) writtenInstead("its one redraw was refused too"); else settle("its one redraw was refused too"); break; }
          // A written board is Aria's notes: a false line is taken off, never redrawn as a sketch.
          if (beat.written) { settle("a written board keeps its true lines"); break; }
          if (hasPicture && !pictureFault) { settle("the fault is in its writing"); break; }
          if (hasPicture && picture?.redrawn) { if (strictPicture) writtenInstead("its picture already had its one redraw"); else settle("its picture already had its one redraw"); break; }
          if (args.hurry?.() || clock.left() < (hasPicture ? 130_000 : 80_000)) { if (strictPicture) writtenInstead("no time for a redraw"); else settle("no time for a redraw"); break; }
          const again = await generateSpec(openai, args.topic, plan, beat, clock, [...extra, lookFeedback(verdict.problems)], false, opts);
          dropEmptyRows(again.spec);
          const redraw = hasPicture ? serious.filter((p) => p.where !== "writing").map((p) => p.detail) : undefined;
          const pic = await illustrate(openai, args.userId, sessionId, beat, again.spec, log, clock, undefined, course, { redraw, pdfDoc: pdfFigureDoc, noImages: pdfLesson });
          lookCost += again.costUsd + pic.costUsd;
          if (again.attempts < 0) { settle("its redraw could not be written"); break; }
          spec = { ...pic.spec };
          picture = pic.picture;
          continue;
        }
        if (round === 0 && !args.hurry?.() && clock.left() > 80_000) {
          const again = await generateSpec(openai, args.topic, plan, beat, clock, [...extra, lookFeedback(verdict.problems)], false, opts);
          const pic = await illustrate(openai, args.userId, sessionId, beat, again.spec, log, clock, plainRebuild(openai, args.topic, plan, beat, clock, extra), course, { maths: mathsFor(beat), pdfDoc: pdfFigureDoc, noImages: pdfLesson });
          lookCost += again.costUsd + pic.costUsd;
          if (again.attempts >= 0) { spec = { ...pic.spec }; picture = pic.picture; continue; }
        }
        // A maths picture board never falls back to a code figure (owner, 2026-10-26: "remove code library
        // from maths completely"): the better of its pictures ships.
        if (beat.mathsPicture) { settle("a maths picture is never swapped for a code figure"); break; }
        // Refused after its one redraw: an exact figure drawn by code when one fits (a library diagram
        // outside course lessons) — else the better of the drawings it has, never a plain board.
        const about = `${beat.title} ${beat.brief} ${beat.script}`;
        const drawnNow = spec.stage.kind === "figure" ? spec.stage.component : undefined;
        const component = figureFor(`${beat.title} ${beat.brief} ${beat.script.split(/(?<=[.!?])\s+/)[0] ?? ""}`) ?? figureFor(about);
        const kit = component && component.name !== drawnNow && componentFitsSubject(component.name, about) && !(beat.course && offInCourses(component.name)) ? component : undefined;
        const asset = kit || (beat.course && offInCourses("library")) ? null : findLibraryFigure(`${beat.title} ${beat.brief} ${beat.objects.join(" ")}`, beat.requiredVisual?.mustShow ?? []);
        if (!kit && !asset) { settle("no exact figure fits"); break; }
        const refusedAs = `The first drawing of this board was refused (${serious.map((p) => p.kind).join(", ")}); it is taught on a checked figure instead.`;
        const rebuilt = kit
          ? await generateSpec(openai, args.topic, plan, { ...beat, stage: "figure", figure: kit.name, figureAsset: undefined, objects: labelledFigureParts(kit, beat.requiredVisual?.mustShow ?? []) }, clock, [...extra, refusedAs], true)
          : await generateSpec(openai, args.topic, plan, { ...beat, stage: "figure", figure: "library", figureAsset: asset! }, clock, [...extra, refusedAs], true);
        lookCost += rebuilt.costUsd;
        spec = { ...rebuilt.spec };
        log.push(`${beat.id}: ${kit ? `replaced by the code-drawn figure "${kit.name}"` : `replaced by the library figure "${asset!.id}"`} after the look refused it${round ? " twice" : ""}`);
        round = 1;
      } catch (error) {
        log.push(`${beat.id}: redraw after the look failed — ${(error as Error).message}`);
        settle("the redraw failed");
        break;
      }
    }
  }
  // A course picture that passed its own check is shared with other students only when the board's look
  // passed too (or could not be had) — never one the look refused.
  if (picture?.remember && lookPassed !== false) await picture.remember().catch(() => undefined);
  // EVERY PART DRAWN IS NAMED (lib/canvas/labelMentions.ts): a diagram label the narration never says is
  // named on the sentence it appears on. Same number of sentences, so the board's timing is untouched.
  let mentionCost = 0;
  // Not in a PDF lesson: its coverage step below names labels without splicing ("and this part here is the trough").
  if (made.attempts >= 0 && !beat.overview && !pdfLesson && process.env.CANVAS_LABEL_MENTIONS !== "off") {
    const named = await bounded(mentionLabels((system, user, max) => jsonCall(client(), PLAN_MODEL, system, user, max), spec, beat.script), 20_000, "label mentions").catch(() => null);
    if (named?.mentioned) {
      beat.script = named.script;
      log.push(`${beat.id}: ${named.mentioned} diagram label(s) Aria never said are now named as they are drawn`);
    }
    mentionCost = named?.costUsd ?? 0;
  }
  // A PDF LESSON'S BOARD IS SAID IN FULL (lib/canvas/boardCoverage.ts; owner, 2026-11-25: 80 to 90 percent of
  // the board said, strictly in sync): sentences rewritten to say what is on it, any note still unsaid taken
  // off, and every item re-timed to the sentence that names it. Not a course lesson's document.
  if (pdfLesson && made.attempts >= 0 && !beat.overview && process.env.CANVAS_PDF_COVERAGE !== "off") {
    const covered = await bounded(coverBoard((system, user, max) => jsonCall(client(), PLAN_MODEL, system, user, max), spec, beat.script), 25_000, "board coverage").catch(() => null);
    if (covered) {
      mentionCost += covered.costUsd;
      if (covered.script !== beat.script || covered.removed.length) {
        beat.script = covered.script;
        spec = covered.spec;
        alignToNarration(spec, beat);
      }
      const pct = (c: { share: number; said: number; items: number }) => `${Math.round(c.share * 100)}% (${c.said}/${c.items})`;
      log.push(`${beat.id}: board said aloud ${covered.after === covered.before ? pct(covered.before) : `${pct(covered.before)} → ${pct(covered.after)} — ${covered.rewritten} sentence(s) rewritten${covered.removed.length ? `, ${covered.removed.length} unsaid note(s) taken off` : ""}`}`);
    }
  }
  // A PDF LECTURE ENDS WITH TWO CLOSING SENTENCES on its last board (lib/canvas/closingWords.ts; owner, 2026-11-25:
  // it "ends very abruptly"). After the checks above, so grounding and coverage never touch them.
  if (pdfLesson && index === plan.length - 1 && process.env.CANVAS_PDF_CLOSING !== "off") {
    const closed = await bounded(writeClosing((system, user, max) => jsonCall(client(), PLAN_MODEL, system, user, max), {
      topic: args.topic,
      boards: plan.map((b) => ({ title: b.title, script: b.script })),
      strict: Boolean(strictPdf),
    }), 20_000, "closing words").catch(() => null);
    const closing = closed?.closing ?? closingFallback(args.topic);
    beat.script = withClosing(beat.script, closing);
    mentionCost += closed?.costUsd ?? 0;
    log.push(`${beat.id}: closing words added${closed && !closed.fallback ? "" : " (plain)"} — ${closing.join(" ").slice(0, 160)}`);
  }
  // THE "CHECK IT" CARD (lib/canvas/checkCard.ts): written and verified after the board, shown when
  // Aria finishes it. A card that cannot be verified is left off — it never fails or holds the board.
  // Only on about every third board, and never in a strict PDF lesson (lib/canvas/checkCardPlan.ts).
  let cardCost = 0;
  const cardHere = args.checkCard ?? checkCardBoards(plan, args.strictSource?.mode === "strict", args.practice).has(index);
  // In a lesson full of sliders the question takes this board's slider's place (the slider stays if
  // no card can be verified).
  const taskYields = Boolean(spec.interaction && (spec.interaction.kind === "try" || spec.interaction.kind === "draw") && tasksGiveWay(plan));
  if (cardHere && (!spec.interaction || taskYields) && spec.stage.kind !== "exam" && !beat.overview && !beat.refresher && process.env.CANVAS_CHECK_CARDS !== "off") {
    const block = args.document?.contentBlocks?.[plan.filter((b) => !b.refresher).indexOf(beat)];
    const made = await writeCheckCard(client(), beat, spec, { level: args.document?.lesson?.level, teachingHints: block?.teachingHints, typed: typed && domainIsCs(domain, args.topic) }).catch((error) => ({ card: null, costUsd: (error as { costUsd?: number }).costUsd ?? 0, log: `no check card — ${(error as Error).message}` }));
    cardCost = made.costUsd;
    log.push(`${beat.id}: ${made.log}`);
    if (made.card) spec.interaction = made.card;
  }
  // The student's own code, exactly: a token the board model changed while copying is put back.
  const listing = codeDoc && spec.stage.kind === "code" && beat.source?.listing ? documentListings(codeDoc).find((l) => l.n === beat.source!.listing) : undefined;
  if (listing && spec.stage.kind === "code") {
    const [from, to] = beat.source?.lines ?? [1, listing.lines.length];
    const faithful = faithfulCodeLines(spec.stage.lines, listing, from, to);
    if (faithful.fixed) {
      spec.stage = { ...spec.stage, lines: faithful.lines };
      log.push(`${beat.id}: ${faithful.fixed} code line(s) put back to the document's text`);
    }
  }
  applyConceptColours(spec, colours);

  connectToEarlier(spec, plan, index, args.earlier, sessionId);
  // The player reads the course lesson's subject from the board itself (lib/canvas/lessonSubject.ts), and
  // knows a course board by its own mark — a typed or PDF lecture's judged subject is on its boards too.
  if (beat.subject) spec.subject = beat.subject;
  spec.course = beat.course === true;
  // A typed lecture's board is written in the course hand, as it was while typed prompts ran as courses (lessonRequest.ts).
  if (!spec.course && (args.typedPrompt ?? (!args.document && !args.strictSource)) && !args.referenceCs && typedBoardInHand(args.topic, args.subjectDomain, beat.subject)) spec.hand = true;
  // The marker writes a typed CS lesson's boards (LessonCanvas), whatever words its headings use.
  if (domain === "cs") spec.subjectDomain = domain;

  // The recap's visits go back to boards the student has seen, by their deterministic ids.
  if (beat.overview) spec.overview = true;
  if (beat.refresher) spec.refresher = true;
  const earlierIds = new Set(plan.slice(0, index).map((b) => b.id));
  spec.cues = spec.cues.filter((c) => c.action !== "visit" || earlierIds.has(c.beat ?? ""));
  if (beat.overview && !spec.cues.some((c) => c.action === "visit")) spec.cues = [...spec.cues, ...recapTour(beat, plan.slice(0, index))];
  spec.cues = spec.cues.map((c) => (c.action === "visit" ? { ...c, beat: canvasBeatId(sessionId, c.beat!) } : c));

  // A course picture is talked through (lib/canvas/pictureTalk.ts): the pointer goes to each part of it
  // every time Aria names it, as she says it. So is a maths picture, by its printed labels.
  if (beat.course || beat.mathsPicture) {
    const before = spec.cues.length;
    spec.cues = partMentionCues(spec, beat.script);
    if (spec.cues.length !== before) log.push(`${beat.id}: picture talked through — ${spec.cues.filter((c) => c.action === "circle" || c.action === "point").length} pointer moves`);
  }
  // THE LAB ENGINES on a board with a code figure, or one the planner put in 3-D (lib/canvas/labVisuals.ts,
  // only with CANVAS_LAB_VISUALS=on). Boards drawn by gpt-image-2 got theirs in illustrate() already.
  // A course lesson only when it is a maths course (its boards got their drawing in illustrate()).
  const courseOk = !beat.course || (beat.subject === "maths" && !mathsLikeCoursesOn());
  // Working with no drawing whose board before had one: that figure is offered to it (the drawing writer
  // draws it again beside the working when the working is about it — multiplying along a tree's paths).
  const before = index > 0 ? args.earlier[index - 1] : undefined;
  const previousFigure = mathsLesson && spec.stage.kind === "equation" && !spec.stage.figure && !spec.stage.picture && before?.lab?.kind === "pencil" ? before.lab.scene : undefined;
  if (labVisualsOn() && !spec.lab && courseOk && args.strictSource?.mode !== "video" && (beat.view3d || previousFigure || (mathsLesson && (spec.stage.kind === "figure" || (spec.stage.kind === "equation" && (spec.stage.figure || (beat.course && beat.pictureBeside))))))) {
    // The same context a maths picture gets: the whole lecture, and for a PDF what the student's pages say (strict: only that).
    const ctx = withMathsBoardWriting(mathsFor(beat) ?? mathsBoardContext(args.topic, beat, { source: args.document ? documentBoardLines(args.document, beat) : args.strictSource ? strictBoardLines(args.strictSource.doc, beat) : [], strict: args.strictSource?.mode === "strict", plan, index, earlier: args.earlier.slice(0, index) }), spec);
    const lab = await withLabDrawing(client(), ctx, beat, spec, log, { previous: previousFigure }).catch((error) => {
      log.push(`${beat.id}: lab drawing failed — ${(error as Error).message}`);
      return null;
    });
    if (lab) {
      spec = lab.spec;
      labCost = lab.costUsd;
      spec.cues = spec.cues.filter((c) => c.action !== "circle" && c.action !== "point");
    }
  }
  // ONE LIVING EQUATION for a maths board's working (components/canvas/LivingEquationView.tsx): the
  // board's own steps, shown changing in place. Not where a term is written over another (a condition over an arrow).
  // A maths COURSE with CANVAS_MATHS_LIKE_COURSES=on: the working as the step-by-step builder — each line under the last,
  // the changed part lit and the operation beside it (components/canvas/StepBuilderView.tsx), on the same step timing.
  const stepBuilder = mathsLikeCoursesOn() && isCourseMaths(beat);
  if ((stepBuilder || (labVisualsOn() && mathsLesson && (!beat.course || beat.subject === "maths"))) && spec.stage.kind === "equation" && spec.stage.steps.length > 0 && !spec.stage.tokens.some((t) => t.on)) {
    spec.living = true;
    if (stepBuilder) spec.livingMode = "stack";
    spec.stage = retimeLivingSteps(spec.stage, canvasSentences(beat.script));
  }
  // A code board's steps when she says them, on the final script: the trace, the variables, the line she names
  // (lib/canvas/codeSync.ts timeCodeSteps; sync QA, 2026-11-26).
  if (spec.stage.kind === "code") {
    const timed = timeCodeSteps(spec, beat.script);
    if (timed.moved) log.push(`${beat.id}: code steps — ${timed.moved} moved to when they are said`);
  }
  // THE FULL BOARD (lib/canvas/blocks.ts, CANVAS_BLOCKS=on): every sentence written out, in typed blocks — course
  // lessons, and every maths lecture, typed or from a PDF (owner, 2026-11-11: "a little more text, like it is now for maths").
  // Typed lessons in every other subject too (owner, 2026-11-12) — not computer science, which keeps its own boards.
  if (canvasBlocksOn() && (beat.course || mathsLesson || (typed && !args.document && !args.strictSource && !domainIsCs(domain, args.topic))) && spec.stage.kind !== "exam") {
    const facts = spec.notes.map((n) => n.text).join("; ");
    const written = await writeBoardBlocks(client(), beat, facts);
    spec = { ...spec, blocks: written.blocks };
    labCost += written.costUsd;
    log.push(`${beat.id}: full board — ${written.log}`);
  }
  // The pen never points at nothing (lib/canvas/cueRepair.ts): checked on the board as it ships.
  for (const clip of (await voice) ?? []) labCost += clip.costUsd;
  labCost += polishCost;
  const shipped = layoutPanel(spec);
  const onBoard = new Set([...Object.keys(shipped.targets), ...shipped.marks.flatMap((m) => (m.type === "graph" ? (m.spec.markers ?? []).map((k) => k.id) : []))]);
  const pen = repairCues(spec, beat, onBoard);
  if (pen.moved || pen.dropped) log.push(`${beat.id}: pen cues — ${pen.moved} moved to what the sentence names, ${pen.dropped} dropped`);
  spec.cues = pen.cues;
  // THE PICTURE'S MOMENTS ON THE FINAL SCRIPT (lib/canvas/pictureMotion.ts): the script is reworded and closed after
  // the picture was made, so where each part is named is measured again here, on the words Aria will say.
  if (spec.stage.kind === "illustration" && spec.stage.motion) {
    const motion = pictureMotionFor(spec.stage, beat.script, spec.stage.motion.template, spec.stage.motion.why);
    spec.stage = motion ? { ...spec.stage, motion } : { ...spec.stage, motion: undefined };
  }
  // THE BOARD'S TEMPLATE ON THE FINAL SCRIPT (lib/canvas/boardTemplates.ts): its words, dates, numbers and quote checked
  // against what Aria will say, and each timed to where it is said.
  if (beat.boardTemplate) {
    const templated = withBoardTemplate(spec, beat, beat.script, log);
    spec.template = templated.template;
    if (templated.template) log.push(`${beat.id}: board template "${templated.template.kind}"`);
  }
  // WHAT IS WRITTEN IS SAID (lib/canvas/spokenBoardCheck.ts; owner QA brief 2026-11-28: keep it at 90% or more). Logged only.
  if (!beat.overview && spec.stage.kind !== "exam") {
    try {
      const said = spokenBoardLog(beat.id, spokenBoardCheck(spec, beat.script));
      if (said) { log.push(`[board-speech] ${said}`); console.log(`[board-speech] ${sessionId.slice(0, 8)} ${said}`); }
    } catch { /* a measurement never fails a board */ }
  }

  log.unshift(`${beat.id}: ${spec.stage.kind} in ${Math.round((Date.now() - started) / 1000)}s, ${made.attempts < 0 ? "FALLBACK board" : `${made.attempts} attempt(s)`}`);
  const written = canvasBeat(canvasBeatId(sessionId, beat.id), beat, index, spec);
  // The passages this board teaches, and the one each sentence is about: the PDF panel's box.
  if (args.strictSource && beat.source?.blocks?.length) {
    written.sourceBlockIds = beat.source.blocks;
    // On a code board the box follows the lit lines down the printed listing.
    const followCode = spec.stage.kind === "code" && args.strictSource.mode === "strict" ? codeSentenceBlocks(args.strictSource.doc, beat, spec.stage) : null;
    const sentenceBlocks = followCode ?? beat.sentenceBlocks;
    if (sentenceBlocks?.length) written.sentenceBlockIds = sentenceBlocks;
  }
  // The links at the foot of the slide: the pages behind what this board actually says.
  if (args.webSources) {
    const cited = sourcesForText(args.webSources, `${beat.title} ${beat.brief ?? ""} ${beat.script}`);
    // A board that redraws a page's diagram cites that page first.
    const d = beat.sourceDiagram;
    const drawnFrom = d ? args.webSources.sources.find((s) => s.url === d.url) ?? { id: "D", title: d.title, url: d.url, site: d.site } : undefined;
    const all = drawnFrom ? [drawnFrom, ...cited.filter((c) => c.url !== drawnFrom.url)].slice(0, 3) : cited;
    if (all.length) written.sources = all.map(({ title, url, site }) => ({ title, url, site }));
  }
  // A library diagram the board was made from is credited in the Sources line, not on the picture (owner,
  // 2026-11-11). Its licence (CC BY, CC BY-SA) asks for the credit; this is where the board's sources go.
  if (beat.imageSource) {
    const s = beat.imageSource;
    written.sources = [{ title: `Diagram adapted from ${s.creator.slice(0, 50)} (${s.license})`, url: s.pageUrl, site: s.provider }, ...(written.sources ?? []).filter((x) => x.url !== s.pageUrl)].slice(0, 3);
  }
  // `incomplete`: its animation could not be made right (the code shipped without its structure, or the backup) —
  // the faults each attempt was sent back for, which a rewrite is given (lib/progressiveLectureWorker.ts).
  // A Python listing Python itself cannot parse is one of those faults (lib/canvas/codeCheck.ts).
  const codeFault = spec.stage.kind === "code" ? await pythonListingFault(spec.stage.lines).catch(() => null) : null;
  if (codeFault) log.push(`${beat.id}: ${codeFault}`);
  const incomplete = [...(made.incomplete ?? []), ...(codeFault ? [codeFault] : [])];
  return { beat: written, costUsd: made.costUsd + pictured.costUsd + cardCost + mentionCost + lookCost + labCost, fallback: made.attempts < 0 || Boolean(spec.visualFallback), ...(incomplete.length || made.attempts < 0 ? { incomplete } : {}), log };
}

/**
 * Rewrites the scripts that read badly for this student — above their reading grade, sentences too long, a term said
 * again and again, a sentence that is not a natural sentence, another currency than the lesson's, a unit changing inside
 * a calculation (lib/canvas/wordingChecks.ts) — keeping every fact and the order. It answers with one entry per sentence
 * (each sentence is timed to its board's drawing); a sentence too long may become two short ones, and the board's notes
 * follow it (applySentenceRewrite). A rewrite that does not line up, or reads harder, or fixes nothing is not used.
 * Best effort: on any failure the plan stands.
 *
 * `sentenceWords` is the most words a sentence may have; a longer sentence alone sends a board back only when
 * `shortSentences` is set (a student new to the whole topic, owner QA brief 2026-11-28), else only one far over it.
 * `lesson` is the whole lesson, for the terms it repeats and its currency; `topic` its subject.
 */
export async function pitchScripts(openai: ReturnType<typeof client>, beats: CanvasPlanBeat[], grade: number, teacher = "", options: { sentenceWords?: number; shortSentences?: boolean; lesson?: CanvasPlanBeat[]; topic?: string } = {}): Promise<{ costUsd: number }> {
  const rules = gradeRules(grade);
  const sentenceWords = Math.min(options.sentenceWords ?? rules.sentenceWords, rules.sentenceWords);
  const target: WordingTarget = { grade, sentenceWords: options.shortSentences ? sentenceWords : sentenceWords + 8 };
  const lesson = options.lesson ?? beats;
  // A board's faults, with its script as it is or as a rewrite would make it (the lesson's counts follow).
  const issuesOf = (b: CanvasPlanBeat, script = b.script) => {
    const at = lesson.indexOf(b);
    const scripts = lesson.map((x) => (x === b ? script : x.script));
    if (at < 0) scripts.push(script);
    return scriptIssues(script, target, { heading: b.title, lessonText: scripts.join(" "), overused: overusedTerms(scripts, [...lesson.map((x) => x.title), ...(at < 0 ? [b.title] : [])], { topic: options.topic }), boardIndex: at < 0 ? scripts.length - 1 : at, currency: mixedCurrency(scripts) });
  };
  let costUsd = 0;
  // Two passes at most: a first rewrite often lands a grade short, and the second sees its own score.
  for (let pass = 1; pass <= 2; pass++) {
    // One grade over is already too hard (a teacher, 2026-10-23: "overcomplicated"); it was two.
    const tooHard = beats.map((b) => ({ b, issues: issuesOf(b) })).filter((x) => x.issues.length);
    if (tooHard.length === 0) break;
    const system = `You rewrite a teacher's spoken narration so a student reading at GRADE ${grade} follows every word. Each script comes as numbered sentences, with what to fix in it. For each script return an array with EXACTLY ONE ENTRY PER NUMBERED SENTENCE, in the same order — each sentence is timed to a drawing. An entry is that sentence rewritten; a sentence that is too long or holds two ideas may become TWO short sentences in its one entry, never more. Keep every fact and idea and the same order. Aim for grade ${Math.max(2, grade - 1)}: sentences of at most ${sentenceWords} words, one idea each, mostly short everyday words of one or two syllables ("main government", not "central authority"; "fights inside", not "internal conflicts"). Make it sound like a friendly tutor talking to the student ("you"), not a textbook: no "whereas", "hence", "thus". Say a thing in plain words first, then its technical term, which the lesson keeps; once a term is named, use the plain words for it most of the time instead of repeating the term. Every sentence is a whole, natural spoken sentence — never a fragment, never a heading or a label pasted in, no capital letter on an ordinary word. Keep the lesson's one currency and every unit: a rate keeps its unit through a calculation, and where a unit changes, say the step that changes it — never invent a new number. Never add new content. SIMPLER NEVER MEANS WRONG: a plainer sentence must stay exactly as true as the original — never turn "vaccine antigens come from a harmless or killed form of the germ" into "antigens cause no disease", or "Newton's laws describe objects at rest and in motion" into "motion includes staying still". Return JSON only: {"scripts": {"<id>": ["<sentence 1>", "<sentence 2>", ...]}}.`;
    // The chosen teacher's way of talking survives the rewrite (lib/teachers.ts).
    const systemFor = teacher ? `${system}\n\nKEEP THE TEACHER'S PERSONALITY while simplifying: ${teacher}` : system;
    const user = tooHard.map(({ b, issues }) => `${b.id} (${canvasSentences(b.script).length} sentences, reads at grade ${readingGrade(b.script)}). Fix: ${issues.join("; ")}\n${canvasSentences(b.script).map((x, i) => `${i + 1}. ${x}`).join("\n")}`).join("\n\n");
    try {
      const { json, costUsd: c } = await bounded(jsonCall(openai, PITCH_MODEL, systemFor, user, 6000), 45_000, "pitch");
      costUsd += c;
      const out = (json && typeof json === "object" ? (json as Record<string, unknown>).scripts : null) as Record<string, unknown> | null;
      for (const { b, issues } of tooHard) {
        const raw = out?.[b.id];
        // The old answer shape (one string, the same sentence count) is still taken.
        const entries = Array.isArray(raw) ? raw.map((e) => (typeof e === "string" ? mathsEllipsis(e) : e)) : typeof raw === "string" ? canvasSentences(mathsEllipsis(raw.replace(/\s+/g, " ").trim())) : null;
        const next = entries ? applySentenceRewrite(b, entries) : null;
        if (!next) continue;
        const before = readingGrade(b.script);
        const after = readingGrade(next.script);
        const left = issuesOf(b, next.script).length;
        // Easier to read, or as easy with fewer faults: never harder.
        if (after > before || (after === before && left >= issues.length)) continue;
        console.log(`[pitch] ${b.id} pass ${pass}: grade ${before} -> ${after} (target ${grade}), ${canvasSentences(b.script).length} -> ${canvasSentences(next.script).length} sentences, faults ${issues.length} -> ${left}`);
        Object.assign(b, next);
      }
    } catch (error) {
      console.warn(`[pitch] could not rewrite for grade ${grade}: ${(error as Error).message}`);
      break;
    }
  }
  return { costUsd };
}

/**
 * The wording of `boards` made right: pitched to the student's reading grade, Aria's banned filler words taken
 * out of a course lesson, every sentence fact-checked. `all` is the whole lesson, for finding each board's syllabus block.
 */
async function polishBoards(openai: ReturnType<typeof client>, topic: string, all: CanvasPlanBeat[], boards: CanvasPlanBeat[], options: { grade?: number; course?: SuprnotesLessonInput | null; factCheck: boolean; typed?: boolean; teacher?: string; /** The policy's longest sentence, and whether a longer one alone needs a rewrite (a student new to the topic). */ sentenceWords?: number; shortSentences?: boolean; /** The research the lesson was taught from, for the fact-check. */ facts?: string[] }): Promise<number> {
  let costUsd = 0;
  const { grade, course } = options;
  if (grade !== undefined) {
    // A rewrite may split sentences, so what points at them by number goes back with the script.
    const scriptsBefore = new Map(boards.map((beat) => [beat, { script: beat.script, boardNotes: beat.boardNotes, teachingCycle: beat.teachingCycle, sentenceBlocks: beat.sentenceBlocks }]));
    const restore = (beat: CanvasPlanBeat) => Object.assign(beat, scriptsBefore.get(beat)!);
    const fixed = await pitchScripts(openai, boards.filter((beat) => beat.stage !== "exam"), grade, options.teacher, { sentenceWords: options.sentenceWords, shortSentences: options.shortSentences, lesson: all.filter((beat) => beat.stage !== "exam"), topic });
    costUsd += fixed.costUsd;
    // A simpler rewrite must not break a number: a script whose calculations got worse goes back.
    // Nor drop the syllabus (owner, 2026-10-25: "does it still check all the outcomes?"): a board
    // that no longer teaches a key point or required term it taught before keeps its old script.
    const blocks = course?.contentBlocks ?? [];
    const terms = blocks.length ? requiredTermsOf(blocks[0].teachingHints) : [];
    const lessonBeats = all.filter((beat) => !beat.refresher);
    for (const beat of boards) {
      const before = scriptsBefore.get(beat)!.script;
      if (beat.script === before) continue;
      if (checkNumbers(beat.script).length > checkNumbers(before).length) {
        restore(beat);
        continue;
      }
      const lost = syllabusLost(before, beat.script, blocks[lessonBeats.indexOf(beat)], terms);
      if (lost.length) {
        console.log(`[pitch] ${beat.id}: simpler script kept out — it dropped ${lost.map((x) => `"${x.slice(0, 60)}"`).join(", ")}`);
        restore(beat);
      }
    }
    // The lesson's wording numbers, for the QA log (lib/canvas/wordingChecks.ts): what the student will hear.
    if (boards.length > 1) {
      const taught = all.filter((beat) => beat.stage !== "exam");
      const r = lessonReadability(taught.map((b) => b.script), taught.map((b) => b.title), options.sentenceWords ?? gradeRules(grade).sentenceWords, topic);
      console.log(`[wording] grade ${r.grade} (target ${grade}), longest sentence ${r.maxSentenceWords} words, ${r.longSentences} over ${options.sentenceWords ?? gradeRules(grade).sentenceWords}, terms said most: ${r.overused.slice(0, 3).map((t) => `${t.term}×${t.count}`).join(", ") || "none over"}, ${r.currency ? `currency mixed (${r.currency.main} + ${r.currency.others.join(", ")})` : "one currency"}, ${r.fragments} fragment(s), ${r.unitClashes} unit clash(es)`);
    }
  }
  // WORDS ARIA NEVER SAYS ("basically", "obviously", "just do…"; lib/teaching/styleCheck.ts), taken out
  // of a course lesson taught in teaching order after every rewrite. Sentences stay where they are.
  if ((course || options.typed) && teachingOrdersOn()) {
    let scrubbed = 0;
    for (const beat of boards) {
      const clean = withoutBannedWords(beat.script);
      if (clean !== beat.script) { beat.script = clean; scrubbed++; }
    }
    if (scrubbed) console.log(`[teaching] banned filler words taken out of ${scrubbed} script(s)`);
  }
  // CHECK THE FACTS (prompt bench, 2026-10-18: "motion includes stillness", "antigens cause no
  // disease" reached students). One call reads every sentence; a wrong one is corrected in place.
  // Not on a PDF lesson: there the document is the authority, not a model's general knowledge.
  if (options.factCheck) costUsd += (await factCheckScripts(openai, topic, boards, options.facts)).costUsd;
  return costUsd;
}

const PITCH_MODEL = process.env.CANVAS_PITCH_MODEL ?? "gpt-5.6-luna";
/** The reading grade a course lesson's sentences are written at, at most (easy wording, owner 2026-10-24). */
const COURSE_READING_GRADE = 7;

/**
 * Every sentence of the lesson read once by a careful subject teacher; a sentence that is false, or
 * misleading enough that a student would learn something wrong, is replaced by ONE corrected sentence
 * making the same point (each sentence is timed to a drawing, so the count never changes). Best
 * effort: on any failure the plan stands.
 */
async function factCheckScripts(openai: ReturnType<typeof client>, topic: string, beats: CanvasPlanBeat[], facts: string[] = []): Promise<{ costUsd: number }> {
  const sentences = beats.flatMap((b) => canvasSentences(b.script).map((text, i) => ({ key: `${b.id}.${i}`, text })));
  if (!sentences.length) return { costUsd: 0 };
  // The planner's board notes are written beside the sentences: a note can carry the same wrong claim ("Pay none").
  const notes = beats.flatMap((b) => (b.boardNotes ?? []).map((n, k) => ({ key: `${b.id}.n${k}`, s: n.s, text: n.text })));
  // ALL OR NOTHING (owner QA brief, 2026-11-28: a history board said two groups "paid none" in taxes; they paid far
  // less and were exempt from most direct taxes). Code marks every sentence and note that leans on a word with no
  // exceptions; the checker keeps it only when the facts support it without exception.
  const flag = (text: string) => { const w = absoluteClaim(text); return w ? ` [ABSOLUTE: "${w}"]` : ""; };
  const lessonWords = new Set((beats.map((b) => b.script).join(" ").toLowerCase().match(/[a-z]{5,}/g) ?? []));
  const relevant = facts.filter((f) => (f.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => lessonWords.has(w)).length >= 2).slice(0, 40);
  const system = `You are a careful subject teacher checking a lesson's narration for factual errors before students hear it. Lesson: "${topic}". Flag ONLY a sentence that is false, or misleading enough that a student would learn something wrong (a wrong definition, a wrong cause, an example that shows a different law, a number or unit that is wrong). Never flag simplification, style, missing detail or a debatable emphasis. A line marked [ABSOLUTE] makes an all-or-nothing claim (none, never, always, no one…): keep it when it is true without exception; when the facts below or the subject's established record show exceptions or degrees, it is wrong — correct it to the size the evidence supports ("far less", "most", "rarely", "exempt from most"). Where FACTS FROM THE LESSON'S SOURCES are given, a sentence that contradicts them is wrong. Board notes (keys with "n") are short phrases written beside a sentence: correct a wrong note as an equally short phrase. For each flagged sentence give ONE corrected sentence that makes the same teaching point, as plainly worded as the original and about as long. Return JSON only: {"fixes": {"<key>": "<corrected sentence or note>"}} — an empty object when every line is right.`;
  const user = [
    relevant.length ? `FACTS FROM THE LESSON'S SOURCES:\n${relevant.map((f) => `- ${f}`).join("\n")}` : "",
    `NARRATION:\n${sentences.map((x) => `${x.key}: ${x.text}${flag(x.text)}`).join("\n")}`,
    notes.length ? `BOARD NOTES (beside sentence s):\n${notes.map((n) => `${n.key} (s ${n.s}): ${n.text}${flag(n.text)}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  try {
    const { json, costUsd } = await bounded(jsonCall(openai, PITCH_MODEL, system, user, 3500), 40_000, "fact-check");
    const fixes = (json && typeof json === "object" ? (json as Record<string, unknown>).fixes : null) as Record<string, unknown> | null;
    for (const b of beats) {
      const said = canvasSentences(b.script);
      let changed = false;
      said.forEach((text, i) => {
        const next = fixes?.[`${b.id}.${i}`];
        if (typeof next !== "string" || !next.trim() || canvasSentences(next.trim()).length !== 1) return;
        console.log(`[fact-check] ${b.id}.${i}: "${text}" -> "${next.trim()}"`);
        said[i] = mathsEllipsis(next.trim());
        changed = true;
      });
      if (changed) b.script = said.join(" ");
      b.boardNotes?.forEach((n, k) => {
        const next = fixes?.[`${b.id}.n${k}`];
        if (typeof next !== "string" || !next.trim() || next.length > Math.max(48, n.text.length + 16)) return;
        console.log(`[fact-check] ${b.id} note "${n.text}" -> "${next.trim()}"`);
        n.text = next.trim();
      });
    }
    return { costUsd };
  } catch (error) {
    console.warn(`[fact-check] skipped: ${(error as Error).message}`);
    return { costUsd: 0 };
  }
}

/**
 * Rewrites, in place, the sentences of a strict lesson that bring in material their passages lack:
 * each becomes ONE sentence making the same point from the passages alone. A rewrite that is not
 * exactly one sentence is not used (each sentence is timed to its board), and nothing is deleted
 * here — groundSourcePlan deletes whatever still strays. Best effort: on failure the plan stands.
 */
async function repairSentences(
  openai: ReturnType<typeof client>,
  flagged: Array<{ beat: string; index: number; sentence: string; passages: string }>,
  beats: CanvasPlanBeat[],
): Promise<{ costUsd: number; fixed: number }> {
  const system = `You correct a lesson that must be taught STRICTLY from the student's source. Each sentence below says something its passages do not. Rewrite it as ONE spoken sentence that makes the same teaching point using only what its passages state — their facts, terms, numbers and code (reading code aloud in plain words is fine: "when x is smaller", "it returns"). Never add a fact, example, analogy or application the passages do not state. If the passages do not support the point at all, return "". Never use abbreviations with full stops. Return JSON only: {"fixes": {"<key>": "<one sentence, or empty>"}}.`;
  const user = flagged.slice(0, 40).map((f) => `KEY ${f.beat}#${f.index}\nSENTENCE: ${f.sentence}\nITS PASSAGES:\n${f.passages}`).join("\n\n");
  try {
    const { json, costUsd } = await bounded(jsonCall(openai, PITCH_MODEL, system, user, 6000), 60_000, "strict repair");
    const fixes = (json && typeof json === "object" ? (json as Record<string, unknown>).fixes : null) as Record<string, unknown> | null;
    let fixed = 0;
    for (const f of flagged) {
      const next = typeof fixes?.[`${f.beat}#${f.index}`] === "string" ? (fixes[`${f.beat}#${f.index}`] as string).replace(/\s+/g, " ").trim() : "";
      if (!next || canvasSentences(next).length !== 1) continue;
      const beat = beats.find((b) => b.id === f.beat);
      if (!beat) continue;
      const sentences = canvasSentences(beat.script);
      if (sentences[f.index] !== f.sentence) continue;
      sentences[f.index] = mathsEllipsis(next);
      beat.script = sentences.join(" ");
      fixed++;
    }
    return { costUsd, fixed };
  } catch (error) {
    console.warn(`[canvas] strict repair failed: ${(error as Error).message}`);
    return { costUsd: (error as { costUsd?: number }).costUsd ?? 0, fixed: 0 };
  }
}

/** The spec a written canvas Beat carries, if it is one. */
export function canvasSpecOf(beat: Beat | null | undefined): CanvasBoardSpec | undefined {
  const op = beat?.draw?.ops.find((o) => (o as { kind: string }).kind === "canvasBoard") as { spec?: CanvasBoardSpec } | undefined;
  return op?.spec;
}

/**
 * Every board of cards (up to `max` close-ups in all) becomes a tour plus close-ups. One small call per
 * board; a board whose answer does not check out is kept exactly as it was.
 */
async function addCardDives(openai: ReturnType<typeof client>, topic: string, beats: CanvasPlanBeat[], max = 12): Promise<{ beats: CanvasPlanBeat[]; boards: number; dives: number; costUsd: number }> {
  let room = max;
  const chosen = beats.filter((b) => diveCandidate(b) && (room -= b.objects.length) >= 0);
  let costUsd = 0;
  const answers = new Map<string, NonNullable<ReturnType<typeof parseDives>>>();
  await Promise.all(chosen.map(async (beat) => {
    try {
      const user = `Lesson: ${topic}${beat.audience ? `\nThe student: ${beat.audience}` : ""}\n\nBoard: ${beat.title}\nWhat it shows: ${beat.brief}\nIts cards, in order (objects): ${beat.objects.join(", ")}\n\nWhat Aria says over it now:\n${beat.script}`;
      const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, DIVE_PROMPT, user, 5000), 60_000, `dives ${beat.id}`);
      costUsd += c;
      const parsed = parseDives(beat, json);
      if (parsed) answers.set(beat.id, parsed);
    } catch (error) {
      costUsd += (error as { costUsd?: number }).costUsd ?? 0;
    }
  }));
  const dives = [...answers.values()].reduce((n, a) => n + a.dives.length, 0);
  return { beats: answers.size ? withDives(beats, answers) : beats, boards: answers.size, dives, costUsd };
}

const SPLIT_PROMPT = `You split what Aria says about ONE code listing over CONSECUTIVE code boards of a lesson, one board per piece of the listing. Return JSON only: {"boards": [{"title": string, "script": string, "board": [{"s": number, "text": string}]}]} with exactly one entry per piece, in order.
- Each board's script walks through ITS piece's lines in order (what each part does and why), 4 to 8 spoken sentences ending in . ! or ?, one idea each, at most about 25 words. Keep what the existing narration says about those lines, in its words where it can; explain any line it never explained. Say only what the code and the existing narration say: no outside facts.
- NEVER say a line number aloud; name the code instead ("the null check", "the call to balance").
- "title": what that piece does, at most 6 words ("The balance routine"), no two alike.
- "board": for at least 7 in 10 sentences, the short phrase written on the board as that sentence is said (s = 0-based sentence number, at most 34 characters).`;

/**
 * A LISTING NO PLAN COULD SPLIT IS SPLIT BY CODE. "explain me AVL tree coding" (strict) planned the
 * 37-line insert listing on one board three times over; the board showed its first 18 lines and
 * balance() stopped mid-function (PDF bench, 2026-10-19). Each listing whose boards still show more
 * lines than a board holds, or leave lines on no board, is cut into pieces where statements end
 * (splitListing), and one small call narrates each piece from what the boards said about it.
 */
async function splitCodeBoards(openai: ReturnType<typeof client>, doc: SuprnotesLessonInput, beats: CanvasPlanBeat[], strict = false, wanted: DocumentListing[] = []): Promise<{ beats: CanvasPlanBeat[]; count: number; costUsd: number }> {
  const listings = documentListings(doc);
  let costUsd = 0;
  let out = [...beats];
  let count = 0;
  const template = out.find((b) => b.stage === "code");
  if (!template) return { beats, count, costUsd };
  for (const listing of listings) {
    const showing = out.filter((b) => b.stage === "code" && b.source?.listing === listing.n);
    const leftOut = !showing.length && wanted.some((l) => l.n === listing.n);
    if (!leftOut && (!showing.length || (!overlongCodeBoards(doc, showing).length && !listingGaps(doc, showing).length))) continue;
    const pieces = splitListing(listing, extraBoardsForListings([listing]) + 1);
    if (!leftOut && pieces.length < 2 && !listingGaps(doc, showing).length) continue;
    try {
      // Strict: the narration says what the pages say about this code, and reads each line plainly — nothing more.
      const pageText = strict ? (doc.contentBlocks ?? []).filter((x) => x.pageNumber === listing.page || x.pageNumber === listing.page - 1).map((x) => [x.heading, x.text].filter(Boolean).join(" ")).join("\n").slice(0, 4000) : "";
      const strictLine = strict ? `\n\nSTRICT: the student is taught ONLY from their document. Every sentence either says what the DOCUMENT TEXT below says about this code, or reads a line in plain words (what it checks, assigns, calls or returns). Never a reason, purpose, example or fact the document text does not give.\n\nDOCUMENT TEXT:\n${pageText}` : "";
      const said = showing.length ? showing.map((b) => `${b.title}: ${b.script}`).join("\n") : "(nothing yet: this listing is new to the lesson)";
      const user = `Listing ${listing.n}${listing.caption ? ` (${listing.caption})` : ""}.${strictLine}\n\nWhat Aria says over it now:\n${said}\n\n${pieces.map(([a, z], k) => `PIECE ${k + 1} (lines ${a} to ${z}):\n${listingText(listing, a, z)}`).join("\n\n")}`;
      const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, SPLIT_PROMPT, user, 4000), 60_000, `split listing ${listing.n}`);
      costUsd += c;
      const boards = Array.isArray((json as { boards?: unknown }).boards) ? ((json as { boards: Array<Record<string, unknown>> }).boards) : [];
      const written = boards.map((b) => ({ title: typeof b.title === "string" ? b.title.trim() : "", script: typeof b.script === "string" ? mathsEllipsis(b.script.replace(/\s+/g, " ").trim()) : "", board: b.board }));
      if (written.length !== pieces.length || written.some((w) => !w.title || canvasSentences(w.script).length < 3)) continue;
      const first = showing[0] ?? { ...template, brief: listing.caption || `Listing ${listing.n}`, objects: [], inside: null, carry: [], interaction: null, source: { pages: [listing.page] } };
      const replaced = pieces.map(([a, z], k): CanvasPlanBeat => ({
        ...first,
        title: written[k].title,
        script: written[k].script,
        boardNotes: formulaNotes(boardNotesOf(written[k].board, canvasSentences(written[k].script).length).boardNotes, written[k].script),
        interaction: k === 0 ? first.interaction : null,
        teachingCycle: undefined,
        source: { pages: first.source?.pages ?? [listing.page], ...(first.source?.blocks ? { blocks: first.source.blocks } : {}), listing: listing.n, lines: [a, z] },
      }));
      // A listing left out goes after the last code board of an earlier listing (before the first code board otherwise).
      const after = out.reduce((last, b, i) => (b.stage === "code" && (b.source?.listing ?? 0) < listing.n ? i : last), -1);
      const at = showing.length ? out.indexOf(first) : after >= 0 ? after + 1 : out.indexOf(template);
      out = showing.length ? [...out.slice(0, at), ...replaced, ...out.slice(at + 1).filter((b) => !showing.includes(b))] : [...out.slice(0, at), ...replaced, ...out.slice(at)];
      count++;
    } catch (error) {
      costUsd += (error as { costUsd?: number }).costUsd ?? 0;
    }
  }
  // Boards are numbered again in order (b1, b2, …); a board "inside" another follows its new id.
  if (count) {
    const ids = new Map(beats.map((b) => [b.id, b.id]));
    out = out.map((b, i) => { ids.set(b.id, `b${i + 1}`); return { ...b, id: `b${i + 1}` }; });
    out = out.map((b) => (b.inside ? { ...b, inside: { ...b.inside, beat: ids.get(b.inside.beat) ?? b.inside.beat } } : b));
  }
  return { beats: out, count, costUsd };
}

const REPAIR_PROMPT = `You revise what Aria says over ONE board of a school lesson so it teaches every key point it is missing. Return JSON only: {"script": string, "board": [{"s": number, "text": string}]}.
- Keep every sentence already there, in its order and style; add the missing key points where they belong, one sentence each, with the reason or mechanism when the point is a how or why. Spoken sentences ending in . ! or ?, one idea each, at most about 25 words; at most 13 sentences in all.
- "board": for at least 7 in 10 sentences, the short phrase written on the board as that sentence is said (s = 0-based sentence number, at most 34 characters).`;

/** Each board that left out key points gets its own script rewritten to include them (one small call each, at most four). */
async function repairBoardScripts(openai: ReturnType<typeof client>, beats: CanvasPlanBeat[], gaps: CoverageGap[]): Promise<{ beats: CanvasPlanBeat[]; count: number; costUsd: number }> {
  let costUsd = 0;
  let count = 0;
  const out = [...beats];
  await Promise.all(gaps.slice(0, 4).map(async (gap) => {
    const id = /^(b\d+)/.exec(gap.board)?.[1];
    const at = out.findIndex((b) => b.id === id);
    if (at < 0 || (!gap.missing.length && !(gap.depth ?? []).length)) return;
    const beat = out[at];
    try {
      const user = `Board: ${beat.title}\nWhat Aria says now:\n${beat.script}\n\nMissing key points (teach each):\n${gap.missing.map((m) => `- ${m}`).join("\n") || "(none)"}${gap.depth?.length ? `\nAlso fix: ${gap.depth.join("; ")}` : ""}`;
      const { json, costUsd: c } = await bounded(jsonCall(openai, PLAN_MODEL, REPAIR_PROMPT, user, 2500), 40_000, `repair ${beat.id}`);
      costUsd += c;
      const r = json as { script?: unknown; board?: unknown };
      const script = typeof r.script === "string" ? mathsEllipsis(r.script.replace(/\s+/g, " ").trim()) : "";
      if (canvasSentences(script).length < canvasSentences(beat.script).length) return;
      // The rewrite's notes get the same formula notes as a planned board (a repaired board shipped
      // with no planned notes, and the writer's own left its answer out; maths benchmark round 1).
      const notes = formulaNotes(boardNotesOf(r.board, canvasSentences(script).length).boardNotes, script);
      out[at] = { ...beat, script, boardNotes: notes };
      count++;
    } catch (error) {
      costUsd += (error as { costUsd?: number }).costUsd ?? 0;
    }
  }));
  return { beats: out, count, costUsd };
}
