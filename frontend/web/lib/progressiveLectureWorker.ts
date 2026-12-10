import { withVoice } from "./voices";
import "server-only";

import OpenAI from "openai";
import { domainIsCs, type SubjectDomain } from "./canvas/subjectDomain";
import { teachingSettings } from "./teachingQuestions";
import type { DrawScript } from "@/components/sketch/LiveSketch";
import { fillBlackboardOps } from "./blackboardGen";
import { planBeatVisual, specToBrief, type BeatVisualSpec } from "./beatVisualSpec";
import { direct, type BoardKind, type VisualForm } from "./director";
import { archiveLecture } from "./lectureArchive";
import type { Beat, CheckpointSpec, SlideKind } from "./lessonContent";
import { openingSentence, repeatsOpening, transitionSentence, withoutRepeatedOpening } from "./beatPresentation";
import { boardBriefFor, pointsFromScript } from "./boardBrief";
import { hasUsableBoard, rescueEmptyBoards } from "./boardFallback";
import { fillManimSceneOps } from "./manimSceneGen";
import { costFor, isModernModel } from "./modelPricing";
import { dispatchProgressiveTasks } from "./progressiveLectureQueue";
import { dispatchDueBeats } from "./progressiveDispatch";
import { CANVAS_OPENING_BOARDS, STALE_GENERATION_MS } from "./progressiveWindow";
import { learnerBrief } from "./learnerBrief";
import { buildTeachingPolicy, policyForBoards, policyForWriter } from "./teachingPolicy";
import { learnerInstruction, resolveDepth } from "./learnerProfile";
import {
  progressiveBeat,
  progressiveBeats,
  progressiveInput,
  progressiveSession,
  replaceProgressiveSession,
  setProgressivePlan,
  upsertProgressiveBeat,
} from "./progressiveLectureStore";
import type {
  ProgressiveBeatDoc,
  ProgressiveBeatPlan,
  ProgressiveLectureInput,
  ProgressiveLectureSessionDoc,
  ProgressiveLectureTask,
  ProgressiveVisualKind,
} from "./progressiveLectureTypes";
import { fillReactAnimationOps, type ReactAnimationFillOptions, type ReactAnimationFillStats } from "./reactAnimationGen";
import type { LectureMemoryOption } from "./illustratedBoard";
import { picturesFromBoardCodes } from "./lecturePictures";
import { animationModelLabel, type AnimationModel } from "./animationModels";
import { animationTierRoutingEnabled, classifyAnimationTier, modelForTier, type TierDecision } from "./animationTier";
import { fillSpecBoardOps, repeatsCode } from "./specBoardGen";
import { looksQuantitative } from "./quantitativeBeat";
import { fillStructureSceneOps } from "./structureSceneGen";
import { compactSuprnotesForPrompt, isSuprnotesLessonInput, type SuprnotesLessonInput } from "./suprnotes";
import { scopedBlockText } from "./beatSourceScope";
import { isStrictSource, sourceScopeInstruction } from "./sourceScope";
import { asksForCode, isPlainlyNotCode, isProgrammingTopic } from "./codeSpec";
import { getDocumentImages } from "./pageImageStore";
import { buildImageParts, type ContentPart } from "./fullDocumentContext";
import { depthBudget, strictDepthBudget } from "./lectureDepth";
import { buildBeatScriptMessages, keyClaimsFrom, type GeneratedBeatPayload } from "./beatScriptPrompt";
import { auditBeat, claimsAllowedFor, describeFinding, repairScript, subjectTerms } from "./lessonRepetition";
import { buildProgressivePlan, clean, isReferenceLesson, questionScoped, sourceRoleFor } from "./progressivePlan";
import { canvasSpecOf, connectToEarlier, planCanvasLecture, writeCanvasBoard } from "./canvas/progressive";
import { examinerFor, mathsCheck, mathsFixes, type ExaminerSubject } from "./canvas/mathsCheck";
import { labVisualsOn } from "./canvas/labVisuals";
import { isMissingLine, writeMissingLines } from "./canvas/writeMissing";
import { canvasSentences } from "./canvas/plan";
import { curriculumDocumentOf, referenceCsLesson, referenceDocumentOf, strictDocumentOf, videoDocumentOf } from "./canvas/lessonRequest";
import { prepareNarration } from "./narrationAudio";
import { boardSpokenSentences, boardVoiceOf } from "./narrationText";
import { extractLectureKnowledge } from "./knowledge/extract";
import { knowledgeForPlanning, NO_PLANNING_KNOWLEDGE } from "./knowledge/planning";
import { loadLectureKnowledge, mergeLectureIntoGraph, saveLectureKnowledge } from "./knowledge/store";
import type { CanvasPlanBeat } from "./canvas/types";
import { scriptRoleFor, type TeachingRole } from "./lessonLadder";
import { splitSentences, type BeatSourceGrounding } from "./sourceGrounding";
import { VIDEO_SCRIPT_WORDS_PER_NOTE_WORD, isVideoSource, videoSourceInstruction, videoTranscriptStretch } from "./youtube/videoSource";
import { uncoveredKeyPoints, videoKeyPoints } from "./youtube/videoCoverage";
import {
  beatNeedsBoard,
  beatSourceGrounding,
  cleanSourceText,
  expandedCropRect,
  groundBeatToSource,
  isCheckpointBeat,
  questionAnswerBlockIds,
  sourceFigureRegion,
  sourceScriptFromBlocks,
  sourceWordCount,
  strictAdaptationNotes,
  strictRepetitionFindings,
  ungroundedScriptSentences,
  withoutSourcePointers,
} from "./strictSourceScript";
import { createOpenAI } from "./openaiClient";
import { withSpendScope } from "./spend/scope";

/** How many more times a board whose animation could not be made right is written before its best version ships. */
const REWRITE_ROUNDS = Number(process.env.CANVAS_REWRITE_ROUNDS ?? 2);

const MODEL = process.env.OPENAI_PROGRESSIVE_MODEL ?? process.env.OPENAI_LECTURE_MODEL ?? "gpt-4o-mini";


/**
 * Per-task timing, logged in one parseable line.
 *
 * WHY THIS EXISTS. There was no instrumentation anywhere in this pipeline, so "the lecture takes
 * about a minute" could not be attributed to anything: plan, script generation, premium rendering
 * and queue hops were indistinguishable in the logs. Optimising without this is guessing.
 *
 * The shape is deliberately greppable — `[timing] kind=... ms=...` — so a build's critical path can
 * be reconstructed from `az containerapp logs` without adding a tracing dependency.
 */
function logTiming(kind: string, sessionId: string, startedAt: number, extra = ""): void {
  const ms = Math.round(performance.now() - startedAt);
  console.log(`[timing] kind=${kind} session=${sessionId} ms=${ms}${extra ? ` ${extra}` : ""}`);
}

export async function processProgressiveLectureTask(task: ProgressiveLectureTask): Promise<void> {
  const startedAt = performance.now();
  /*
   * Queue latency, measured rather than assumed.
   *
   * Every task carries the time it was enqueued, so the gap between dispatch and pickup is visible
   * on its own. That gap is pure overhead — the worker polls on a 1s idle sleep and waits for a
   * whole batch to finish before dequeuing again — and the critical path for the first beat
   * crosses it three times (plan → generate-beat → enrich-beat).
   */
  const queuedFor = typeof task.enqueuedAt === "number" ? Date.now() - task.enqueuedAt : null;
  const seq = "sequence" in task ? `seq=${task.sequence}` : "";
  if (queuedFor !== null) {
    console.log(`[timing] kind=queue-wait session=${task.sessionId} ms=${queuedFor} type=${task.type} ${seq}`);
  }
  try {
    // Every board's voice is made in the voice the student chose when the lecture started (lib/voices.ts).
    const voice = await sessionVoice(task.userId, task.sessionId);
    // Every paid call this task makes is filed under the lecture (lib/spend, the cost badge).
    await withVoice(voice, () => withSpendScope({ tag: task.sessionId, kind: "generation", userId: task.userId }, async () => {
      if (task.type === "plan") await planLecture(task.userId, task.sessionId);
      else if (task.type === "generate-beat") await generateBeat(task.userId, task.sessionId, task.sequence, task.revision, queuedFor ?? undefined);
      else await enrichBeat(task.userId, task.sessionId, task.sequence, task.revision, queuedFor ?? undefined);
    }));
  } finally {
    logTiming(task.type, task.sessionId, startedAt, seq);
  }
}

/** A lecture's chosen voice, read once per lecture per process (it never changes after the lecture starts). */
const voices = new Map<string, string | null>();
async function sessionVoice(userId: string, sessionId: string): Promise<string | null> {
  if (voices.has(sessionId)) return voices.get(sessionId) ?? null;
  const voice = (await progressiveSession(userId, sessionId).catch(() => null))?.voice ?? null;
  if (voices.size > 500) voices.clear();
  voices.set(sessionId, voice);
  return voice;
}

async function planLecture(userId: string, sessionId: string): Promise<void> {
  const session = await requiredSession(userId, sessionId);
  if (session.plan.length > 0) return;
  try {
    const input = await progressiveInput(session);
    if (session.boardEngine === "canvas") {
      // What the student already knows about this topic, from the knowledge graph — bounded, so a
      // slow lookup only costs the plan its personal touches, never the lecture. Not read when the
      // intake ran (lib/intake.ts): what this lesson learned decides, and past lessons are not
      // carried over (owner, 2026-10-20: "past lesson memory is off").
      const fromIntake = Boolean(input.learner?.parts?.length) || Boolean(input.outline?.subtopics.some((s) => s.status));
      const known = fromIntake ? NO_PLANNING_KNOWLEDGE : await Promise.race([
        knowledgeForPlanning(userId, input).catch((error) => {
          console.warn(`[knowledge] planning lookup failed for ${sessionId}: ${messageFor(error)}`);
          return NO_PLANNING_KNOWLEDGE;
        }),
        new Promise<typeof NO_PLANNING_KNOWLEDGE>((resolve) => setTimeout(() => resolve(NO_PLANNING_KNOWLEDGE), 6_000)),
      ]);
      const canvas = await planCanvasLecture(input, known);
      const next = await setProgressivePlan({ ...session, costUsd: session.costUsd + canvas.costUsd }, canvas.plan);
      console.log(`[canvas] session=${sessionId} plan=${canvas.plan.map((b) => `${b.id}=${b.canvas?.stage}${b.canvas?.interaction ? `[${b.canvas.interaction}]` : ""}${b.canvas?.refresher ? "[refresher]" : ""}${b.canvas?.source?.listing ? `[L${b.canvas.source.listing}${b.canvas.source.lines ? `:${b.canvas.source.lines.join("-")}` : ""}]` : ""}`).join(" ")} known=${known.mastered.length}/${known.shaky.length}/${known.earlier.length}`);
      await dispatchDueBeats(next);
      await growKnowledge(next);
      return;
    }
    const plan = buildProgressivePlan(input);
    const next = await setProgressivePlan(session, plan);
    /*
     * Start only the beats within reach of the student (lib/progressiveWindow.ts): the opening two
     * or three. Later beats are written as the student approaches them, so what they ask and answer
     * along the way shapes the beats they have not reached yet.
     */
    await dispatchDueBeats(next);
    await growKnowledge(next);
  } catch (error) {
    await failSession(session, error);
    throw error;
  }
}

/**
 * THE KNOWLEDGE GRAPH GROWS BY ONE LECTURE (lib/knowledge). Runs after the boards are queued, so it
 * costs the student nothing; once per lecture (a retried task finds the record and stops); and it
 * can never fail the lecture — the graph is an extra, the lesson is the product.
 */
async function growKnowledge(session: ProgressiveLectureSessionDoc): Promise<void> {
  if (process.env.KNOWLEDGE_GRAPH === "0") return;
  const startedAt = performance.now();
  try {
    if (await loadLectureKnowledge(session.id, session.userId)) return;
    const { knowledge, costUsd } = await extractLectureKnowledge(session.topic, session.plan);
    if (!knowledge) return;
    const merged = await mergeLectureIntoGraph(session.id, knowledge);
    await saveLectureKnowledge({ ...merged, sessionId: session.id, userId: session.userId, topic: session.topic, createdAt: new Date().toISOString() });
    console.log(`[knowledge] session=${session.id} concepts=${merged.concepts.length} links=${merged.edges.length} boards=${merged.beats.length} cost=$${costUsd.toFixed(4)}`);
  } catch (error) {
    console.warn(`[knowledge] could not grow the graph from ${session.id}: ${messageFor(error)}`);
  } finally {
    logTiming("knowledge", session.id, startedAt);
  }
}

/**
 * A TYPED QUESTION IS ANSWERED, NOT SURVEYED.
 *
 * The planner already sizes a question to one or two slides, but each slide's writer was only handed
 * the student's words as background, and wrote a general explanation of the whole topic on each.
 * For a typed-prompt lecture planned as a question, every slide is told what it is for. Document
 * lectures are untouched.
 */
function promptQuestionSection(input: ProgressiveLectureInput): string {
  if (input.sourceType !== "prompt" || isSuprnotesLessonInput(input.suprnotes) || input.outline?.scope !== "question") return "";
  const question = (input.focus || input.topic || "").replace(/\s+/g, " ").trim();
  if (!question) return "";
  return `THIS LECTURE ANSWERS ONE QUESTION: "${question}". This slide is one part of that answer — the part its title names; together the slides answer it completely. Get straight to this part and give only what is needed to understand it. No history, no background the question did not ask for, no tangents, do not restate the question, and do not repeat what another slide of the answer covers.`;
}

/** The selection, stated as the lecture's subject — for every beat's context and its board. */
function selectionSection(input: ProgressiveLectureInput): string {
  const selection = input.selection;
  if (!selection?.transcript.trim()) return "";
  const where = selection.pages.length > 0 ? ` OF PAGE ${selection.pages.join(", ")}` : "";
  return `THE STUDENT SELECTED THIS PART${where} — it is the subject of the whole lecture. Teach it; the rest of the document is background, used only to explain it:\n${selection.transcript.trim()}`;
}

/**
 * What the student asked, in their own words: the topic they typed and the question they asked of
 * their document. Never `mood` — it carries the literal "code examples disabled".
 */
function codeRequestText(input: ProgressiveLectureInput): string {
  return `${input.topic ?? ""} ${input.focus ?? ""}`;
}

/** The student wants to see code: they said so, or their confirmed profile asks for code examples. */
function requestedCode(input: ProgressiveLectureInput): boolean {
  // A programming topic counts even when the student never typed "code" (see isProgrammingTopic).
  return input.learnerProfile.codeExamples || asksForCode(codeRequestText(input)) || isProgrammingTopic(codeRequestText(input));
}

async function generateBeat(userId: string, sessionId: string, sequence: number, revision: number, queuedMs?: number): Promise<void> {
  const textStartedAt = performance.now();
  const textStartedIso = new Date().toISOString();
  const session = await requiredSession(userId, sessionId);
  if (session.status === "failed") return;
  const planned = session.plan[sequence];
  if (!planned) return;
  const existing = await progressiveBeat(sessionId, sequence);
  if (existing && existing.revision > revision) return;
  if (existing?.beat && existing.revision === revision && ["playable", "ready"].includes(existing.state)) return;
  // Two boards finishing at the same moment can each queue the next one; the second copy finds the
  // first already writing it ("running", recently stamped) and stops, instead of paying twice.
  if (session.boardEngine === "canvas" && existing?.state === "generating" && existing.enrichmentState === "running" && Date.now() - Date.parse(existing.updatedAt) < STALE_GENERATION_MS) return;
  if (session.boardEngine === "canvas") return generateCanvasBoard(session, sequence, revision, existing, queuedMs);

  const now = new Date().toISOString();
  const baseDoc: ProgressiveBeatDoc = {
    id: `${sessionId}:${sequence}`,
    sessionId,
    userId,
    sequence,
    revision,
    state: "generating",
    enrichmentState: "pending",
    beat: existing?.beat ?? null,
    fallbackUsed: false,
    costUsd: existing?.costUsd ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    error: null,
  };
  await upsertProgressiveBeat(baseDoc);

  let beat: Beat;
  let costUsd = 0;
  let error: string | null = null;
  let scriptMs = 0;
  let source: BeatSource | null = null;
  try {
    const input = await progressiveInput(session);
    source = beatSourceFor(input, session, planned);
    const generated = await generateOneBeat(input, session, planned, source);
    beat = generated.beat;
    costUsd = generated.costUsd;
    scriptMs = generated.scriptMs;
  } catch (cause) {
    error = messageFor(cause);
    beat = deterministicFallbackBeat(planned, session, sequence, source);
  }

  const latest = await progressiveBeat(sessionId, sequence);
  if (latest && latest.revision > revision) return;
  const textMs = Math.round(performance.now() - textStartedAt);
  await upsertProgressiveBeat({
    ...baseDoc,
    state: "playable",
    beat,
    // The board step reads the beat's source from here rather than loading the input again.
    ...(source?.grounding ? { sourceGrounding: source.grounding } : {}),
    ...(source?.figure ? { sourceFigure: source.figure } : {}),
    fallbackUsed: Boolean(error),
    costUsd: baseDoc.costUsd + costUsd,
    error,
    timing: {
      queuedMs,
      textStartedAt: textStartedIso,
      textMs,
      scriptMs: Math.round(scriptMs),
      textOverheadMs: Math.max(0, textMs - Math.round(scriptMs)),
    },
  });
  await dispatchProgressiveTasks([
    { version: 1, type: "enrich-beat", sessionId, userId, sequence, revision },
  ]);
}

/**
 * A canvas lecture's board (lib/canvas/progressive.ts). Its script was fixed when the lesson was
 * planned, so the board is written whole here and goes straight to ready: there is no separate
 * enrich step. An adaptive revision does not rewrite a board that is already written — the script
 * it would be drawn for has not changed.
 */
async function generateCanvasBoard(
  session: ProgressiveLectureSessionDoc,
  sequence: number,
  revision: number,
  existing: ProgressiveBeatDoc | null,
  queuedMs?: number,
  /** A teacher's edit (rewriteCanvasBoard): written again even though it exists, with their instruction. */
  edit?: { feedback: string[] },
): Promise<void> {
  const startedAt = performance.now();
  const { id: sessionId, userId } = session;
  const plan = session.plan.map((p) => p.canvas).filter((b): b is CanvasPlanBeat => Boolean(b));
  const now = new Date().toISOString();
  const baseDoc: ProgressiveBeatDoc = {
    id: `${sessionId}:${sequence}`,
    sessionId,
    userId,
    sequence,
    revision,
    state: "generating",
    enrichmentState: "running",
    beat: existing?.beat ?? null,
    fallbackUsed: false,
    costUsd: existing?.costUsd ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    error: null,
  };

  let beat = canvasSpecOf(existing?.beat) && !edit ? existing!.beat! : null;
  let costUsd = 0;
  let fallbackUsed = existing?.fallbackUsed ?? false;
  // A lesson from a typed prompt (no PDF, course, or video behind it): set when the board is written below.
  let typedPrompt = false;
  // Its subject, asked when the lesson was created (lib/canvas/subjectDomain.ts): CS, maths or neither.
  let subjectDomain: SubjectDomain | undefined;
  // A CS PDF used as a reference (lib/canvas/lessonRequest.ts referenceCsLesson): written as a typed CS lesson.
  let referenceCs = false;
  // A reference PDF, for the first board's rewrite too (it used to be written again without its pages and code).
  let referenceDoc: SuprnotesLessonInput | null = null;
  // A course lesson's syllabus document: the first board's correction is written with it too when the lab
  // visuals are on (lib/canvas/labVisuals.ts) — without it the rewrite lost the board's drawing.
  let courseDoc: SuprnotesLessonInput | null = null;
  if (!beat) {
    await upsertProgressiveBeat(baseDoc);
    if (plan.length !== session.plan.length) throw new Error("The canvas lecture's plan is missing its boards.");
    const docs = await progressiveBeats(sessionId);
    const earlier = plan.map((_, i) => (i < sequence ? canvasSpecOf(docs.find((d) => d.sequence === i)?.beat) : undefined));
    // A PDF used as a reference: the board also reads its pages and copies its code.
    const input = await progressiveInput(session);
    // A course lesson's plan also gives each board its syllabus pages and key points.
    const document = referenceDocumentOf(input) ?? curriculumDocumentOf(input);
    // Strictly from a source (lib/canvas/sourceLessons.ts): a strict PDF, or a video.
    const strictDoc = strictDocumentOf(input);
    const video = videoDocumentOf(input);
    const strictSource = strictDoc ? { mode: "strict" as const, doc: strictDoc } : video ? { mode: "video" as const, doc: video } : null;
    // Taught from web research (lib/webResearch.ts): each slide cites the pages it drew on.
    typedPrompt = !document && !strictSource;
    referenceCs = referenceCsLesson(input);
    referenceDoc = referenceDocumentOf(input);
    courseDoc = curriculumDocumentOf(input) ?? null;
    subjectDomain = typedPrompt || referenceCs ? input.subjectDomain : undefined;
    const { practice, code } = teachingSettings(input.teachingChoices ?? []);
    const webSources = !document && !strictSource ? input.webSources ?? null : null;
    // The maths examiner reads boards 2 onwards before they ship (written while earlier ones play, so the
    // student never waits for it); the first board is read in the background once it is ready (below).
    // The maths or the CS examiner (lib/canvas/mathsCheck.ts) reads each board; never on a strict-source lesson.
    const examiner = strictSource ? null : examinerFor(session.topic, plan, typedPrompt || referenceCs, subjectDomain);
    const mathsOn = examiner !== null;
    /*
     * THE STUDENT IS CLOSE: once the lecture has started, a board whose student is already on the board
     * before it skips the polish passes (lib/canvas/generate.ts generateSpec `hurry`). The playhead is
     * read every 5 s while the board is written; a slow read just leaves the last answer in place.
     */
    const isNear = (playhead: number) => sequence >= CANVAS_OPENING_BOARDS && playhead >= 0 && playhead >= sequence - 1;
    let near = isNear(session.playhead);
    let reading = false;
    const watch = setInterval(() => {
      if (reading) return;
      reading = true;
      void requiredSession(userId, sessionId).then((s) => { near = isNear(s.playhead); }).catch(() => undefined).finally(() => { reading = false; });
    }, 5_000);
    watch.unref?.();
    let hurried = false;
    const hurry = () => { if (near) hurried = true; return near; };
    // The lesson starts once its opening boards are ready: those are reviewed once and their notes not tidied
    // (owner, 2026-10-27: a blood lesson's first board took 98 s, ~35 s of it two review rounds).
    const opening = sequence < CANVAS_OPENING_BOARDS;
    let written: Awaited<ReturnType<typeof writeCanvasBoard>>;
    try {
      written = await writeCanvasBoard({ userId, sessionId, topic: session.topic, plan, index: sequence, earlier, notes: session.adaptationNotes, document, strictSource, webSources, mathsCheck: mathsOn && sequence >= 1, examiner: examiner ?? undefined, hurry, opening, subjectDomain, referenceCs, practice, code, ...(edit ? { feedback: edit.feedback } : {}) });
      /*
       * NO COMPROMISE ON THE ANIMATION (owner, 2026-10-25: "no need to compromise on animation and keep on
       * retrying; meanwhile the user at the board before is told the next board is being generated"). A board
       * whose animation could not be made right — the code shipped without its structure, or the plain backup —
       * is written again instead of shipped as "ready", each round given every fault the earlier attempts were
       * sent back for. The student waits on the board before it (LessonPlayer holds Next). From the second board
       * on, so the start is never held up; at most REWRITE_ROUNDS rounds (three attempts each), then the best
       * version written ships, so a lecture never stops for one board. Computer-science lectures only (owner,
       * 2026-10-25); other lectures keep the single rewrite of a board that fell back.
       */
      const csLecture = (typedPrompt || referenceCs) && domainIsCs(subjectDomain, [session.topic, ...plan.map((b) => b.title)].join(" "));
      if (!csLecture && written.fallback && sequence >= 2) {
        const again = await writeCanvasBoard({ userId, sessionId, topic: session.topic, plan, index: sequence, earlier, notes: session.adaptationNotes, document, strictSource, webSources, mathsCheck: mathsOn, examiner: examiner ?? undefined, subjectDomain, referenceCs, practice, code }).catch(() => null);
        if (again) {
          console.log(`[canvas] session=${sessionId} board ${sequence} fell back; rewrite ${again.fallback ? "fell back too" : "succeeded"}`);
          written = again.fallback ? { ...written, costUsd: written.costUsd + again.costUsd } : { ...again, costUsd: written.costUsd + again.costUsd, log: [...written.log, ...again.log] };
        }
      }
      for (let round = 1; csLecture && written.incomplete && sequence >= 1 && round <= REWRITE_ROUNDS; round++) {
        const feedback = [
          `Earlier attempts at this board could not draw its animation correctly. This version must fix every one of these:`,
          ...written.incomplete.map((fault, i) => `${i + 1}. ${fault}`),
        ];
        const again = await writeCanvasBoard({ userId, sessionId, topic: session.topic, plan, index: sequence, earlier, notes: session.adaptationNotes, feedback, document, strictSource, webSources, mathsCheck: mathsOn, examiner: examiner ?? undefined, hurry, opening, subjectDomain, referenceCs, practice, code }).catch(() => null);
        if (!again) break;
        console.log(`[canvas] session=${sessionId} board ${sequence}: animation incomplete — rewrite ${round} ${again.incomplete ? "still incomplete" : "succeeded"} (${written.incomplete.length} fault(s) passed on)`);
        const cost = written.costUsd + again.costUsd;
        const faults = [...new Set([...written.incomplete, ...(again.incomplete ?? [])])];
        if (!again.incomplete) {
          written = { ...again, costUsd: cost, log: [...written.log, ...again.log] };
          break;
        }
        // Still incomplete: keep the better of the two (code without its structure beats the plain backup).
        written = written.fallback && !again.fallback ? { ...again, costUsd: cost, incomplete: faults, log: [...written.log, ...again.log] } : { ...written, costUsd: cost, incomplete: faults };
      }
    } finally {
      clearInterval(watch);
    }
    if (hurried) written.log.push(`board ${sequence}: written in a hurry — the student reached the board before it`);
    // Boards are written three at a time: an earlier board finished while this one was written is
    // read now, so this board connects to it (what carries across, a close-up inside it).
    const spec = canvasSpecOf(written.beat);
    if (spec && sequence > 0) {
      const docsNow = await progressiveBeats(sessionId).catch(() => null);
      if (docsNow) connectToEarlier(spec, plan, sequence, plan.map((_, i) => (i < sequence ? canvasSpecOf(docsNow.find((d) => d.sequence === i && d.state === "ready")?.beat) : undefined)), sessionId);
    }
    beat = written.beat;
    costUsd = written.costUsd;
    fallbackUsed = written.fallback;
    console.log(`[canvas] session=${sessionId} ${written.log.join(" | ")}`);
  }

  /*
   * THE BOARD'S VOICE IS MADE BEFORE THE BOARD IS READY (owner, 2026-11-07: "I want no delay"). Every
   * sentence it says on its own — script, check question, feedback, praise — is made now and stored
   * (lib/narrationAudio.ts), so playback loads stored clips instead of waiting on a live call that
   * sometimes never answered. Bounded: an opening board the lesson waits on gets a short deadline; a
   * sentence not made by then is made live when it is reached, as before.
   */
  const narration = beat ? await prepareNarration(boardSpokenSentences(beat), { concurrency: 3, deadlineMs: sequence < CANVAS_OPENING_BOARDS ? 20_000 : 60_000, board: boardVoiceOf(beat) }).catch(() => []) : [];
  const narrationCost = narration.reduce((sum, clip) => sum + clip.costUsd, 0);
  if (narration.length) console.log(`[tts] session=${sessionId} board ${sequence}: narration ${narration.filter((c) => c.source === "made").length} made, ${narration.filter((c) => c.source === "stored").length} already stored, ${narration.filter((c) => c.source === "later").length} still being made, ${narration.filter((c) => c.source === "failed").length} failed, of ${narration.length}`);
  const latest = await progressiveBeat(sessionId, sequence);
  if (latest && latest.revision > revision) return;
  const ms = Math.round(performance.now() - startedAt);
  await upsertProgressiveBeat({
    ...baseDoc,
    state: "ready",
    enrichmentState: "ready",
    beat,
    fallbackUsed,
    costUsd: baseDoc.costUsd + costUsd + narrationCost,
    timing: {
      queuedMs, textMs: ms, premiumMs: ms, enrichMs: ms, visualKind: "canvas", readyAt: new Date().toISOString(),
      ...(narration.length ? { narration: { sentences: narration.length, stored: narration.filter((c) => c.source === "stored").length, made: narration.filter((c) => c.source === "made").length, later: narration.filter((c) => c.source === "later").length, failed: narration.filter((c) => c.source === "failed").length, ms: narration.reduce((m, c) => Math.max(m, c.ms), 0), costUsd: narrationCost } } : {}),
    },
  });
  await reconnectLaterBoards(sessionId, plan, sequence).catch((error) => console.warn(`[canvas] session=${sessionId} reconnecting after board ${sequence} failed: ${(error as Error).message}`));
  await dispatchDueBeats(await requiredSession(userId, sessionId));
  await maybeFinalize(userId, sessionId);
  // The first board, read by the maths examiner AFTER it is ready: the student never waits for it. A board
  // with faults is written again with them named, and takes the first board's place only while the
  // student has not started — never under them mid-play.
  const firstExaminer = examinerFor(session.topic, plan, typedPrompt || referenceCs, subjectDomain);
  if (sequence === 0 && beat && !existing?.beat && firstExaminer) {
    void recheckFirstBoard(userId, sessionId, session.topic, plan, beat, revision, firstExaminer, typedPrompt, subjectDomain, { document: referenceDoc ?? (labVisualsOn() ? courseDoc : null), referenceCs }).catch((error) => console.warn(`[canvas] session=${sessionId} first-board maths check failed: ${(error as Error).message}`));
  }
}

/**
 * A board finished AFTER a later one (boards are written three at a time): the later boards that hang
 * on it — the next board, for what carries across, and any close-up inside it — are connected to it
 * now (lib/canvas/progressive.ts connectToEarlier). Code only; a board is saved again only if a tie
 * changed. The later board has not been played: the student is at most on the board just finished.
 */
async function reconnectLaterBoards(sessionId: string, plan: CanvasPlanBeat[], sequence: number): Promise<void> {
  const docs = await progressiveBeats(sessionId);
  const specs = plan.map((_, i) => canvasSpecOf(docs.find((d) => d.sequence === i && d.state === "ready")?.beat));
  for (const doc of docs) {
    const j = doc.sequence;
    if (j <= sequence || doc.state !== "ready" || !doc.beat) continue;
    if (j !== sequence + 1 && plan[j]?.inside?.beat !== plan[sequence]?.id) continue;
    const spec = canvasSpecOf(doc.beat);
    if (!spec || !connectToEarlier(spec, plan, j, specs.map((s, i) => (i < j ? s : undefined)), sessionId)) continue;
    await upsertProgressiveBeat({ ...doc, updatedAt: new Date().toISOString() });
    console.log(`[canvas] session=${sessionId} board ${j} reconnected to board ${sequence}, finished after it`);
  }
}

async function recheckFirstBoard(userId: string, sessionId: string, topic: string, plan: Parameters<typeof writeCanvasBoard>[0]["plan"], beat: Beat, revision: number, subject: ExaminerSubject = "maths", typedPrompt = false, subjectDomain?: SubjectDomain, reference: { document: SuprnotesLessonInput | null; referenceCs: boolean } = { document: null, referenceCs: false }): Promise<void> {
  const spec = canvasSpecOf(beat);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!spec || !apiKey) return;
  const openai = createOpenAI({ apiKey });
  const script = beat.script ?? plan[0].script;
  const verdict = await mathsCheck(openai, topic, spec, { title: plan[0].title, script }, 90_000, subject);
  // Working Aria says that the board does not show is written in by code (lib/canvas/writeMissing.ts);
  // only other faults need the board written again.
  const missing = verdict.problems.filter((p) => isMissingLine(p.kind));
  const drawn = verdict.problems.filter((p) => p.where === "board" && !isMissingLine(p.kind));
  console.log(`[canvas] session=${sessionId} first board: maths examiner (${Math.round(verdict.ms / 1000)}s, $${verdict.costUsd.toFixed(4)}) — ${verdict.problems.length ? verdict.problems.map((p) => `${p.where}/${p.kind}: ${p.detail}`).join(" | ").slice(0, 400) : "ships"}`);
  const record = async (extra: number) => {
    const doc = await progressiveBeat(sessionId, 0);
    if (doc) await upsertProgressiveBeat({ ...doc, costUsd: (doc.costUsd ?? 0) + extra, updatedAt: new Date().toISOString() });
  };
  if (!drawn.length && !missing.length) return record(verdict.costUsd);
  if ((await requiredSession(userId, sessionId)).playhead >= 0) {
    console.log(`[canvas] session=${sessionId} first board kept: playback had started`);
    return record(verdict.costUsd);
  }
  const docs = await progressiveBeats(sessionId);
  if (!drawn.length) {
    const latest = docs.find((d) => d.sequence === 0);
    if (!latest?.beat || latest.revision !== revision) return record(verdict.costUsd);
    const next = structuredClone(latest.beat);
    const target = canvasSpecOf(next);
    const wrote = target ? writeMissingLines(target, missing, script, canvasSentences(script).length) : { written: 0, left: missing };
    if (wrote.written) {
      await upsertProgressiveBeat({ ...latest, beat: next, revision: latest.revision + 1, costUsd: (latest.costUsd ?? 0) + verdict.costUsd, updatedAt: new Date().toISOString() });
      console.log(`[canvas] session=${sessionId} first board: wrote ${wrote.written} line(s) of working Aria says that the board did not show`);
      return;
    }
    if (!wrote.left.length) return record(verdict.costUsd);
  }
  const earlier = plan.map(() => undefined);
  const again = await writeCanvasBoard({ userId, sessionId, topic, plan, index: 0, earlier, notes: [], feedback: [mathsFixes([...drawn, ...missing])], typedPrompt, subjectDomain, document: reference.document, referenceCs: reference.referenceCs }).catch(() => null);
  const latest = docs.find((d) => d.sequence === 0);
  if (!again || again.fallback || !latest || latest.revision !== revision || (await requiredSession(userId, sessionId)).playhead >= 0) {
    console.log(`[canvas] session=${sessionId} first board kept: ${!again || again.fallback ? "the rewrite fell back" : "playback had started"}`);
    return record(verdict.costUsd + (again?.costUsd ?? 0));
  }
  // The corrected board's new sentences are made ahead too, so its voice is ready before it replaces the first.
  const voiced = await prepareNarration(boardSpokenSentences(again.beat), { concurrency: 3, deadlineMs: 20_000, board: boardVoiceOf(again.beat) }).catch(() => []);
  const voicedCost = voiced.reduce((sum, clip) => sum + clip.costUsd, 0);
  await upsertProgressiveBeat({ ...latest, beat: again.beat, revision: latest.revision + 1, costUsd: (latest.costUsd ?? 0) + verdict.costUsd + again.costUsd + voicedCost, updatedAt: new Date().toISOString() });
  console.log(`[canvas] session=${sessionId} first board replaced with the examiner's corrections`);
}

/** The "How to teach them" sentence of the portrait block, for the board brief. */
function teachingPlanFrom(persona: string | undefined): string {
  const line = persona?.split("\n").find((l) => l.startsWith("How to teach them: "));
  return line ? line.slice("How to teach them: ".length).trim().slice(0, 240) : "";
}

/**
 * EVERYTHING ONE BEAT MAY TEACH FROM, decided once, for its script and for its board.
 *
 * Before this, the script was scoped to the beat's blocks and the board to nothing at all: the
 * board generator was handed a title, a script and "draw the actual subject", and drew the textbook
 * page's "Energy transfer" section as an invented leaf with its own labels. Script and board now
 * answer to the same record (lib/strictSourceScript.ts beatSourceGrounding), and it is stored on
 * the beat's document so the board step needs no second read of the input.
 */
type BeatSource = {
  /** "Strictly from the source" — the student's choice, on a lesson that has a source to be strict about. */
  strict: boolean;
  /** The beat's own source, handed to its board: own blocks, printed labels, caption. */
  grounding: BeatSourceGrounding | null;
  /**
   * What the SCRIPT may draw on, and what its grounding gate checks against: the beat's own source,
   * plus — for a board that reads the source's Questions box — the earlier sections on the same page,
   * where the answers are. Null when there is nothing to check against (a typed topic, or a scanned
   * page with no text layer, whose images are its only source).
   */
  scriptGrounding: BeatSourceGrounding | null;
  /** The Questions board's answer sections, as text for the prompt. */
  answerText: string;
  /**
   * A strict answer to a question the document barely covers: the blocks that answer it are too few
   * words to teach from (see questionPageText). The board says so, rather than stopping short.
   */
  thinAnswer?: boolean;
  /** How many words the beat's own source says, which sizes a strict script. */
  words: number;
  /** The beat's source as speakable text: a strict lesson's floor when generation fails. */
  spoken: string;
  /** The rung the script is written to (the source rungs, in strict mode). */
  role: TeachingRole | undefined;
  figure?: ProgressiveBeatDoc["sourceFigure"];
};

/** Below this, a text layer is too thin to police a script against: a scanned page is its images. */
const MIN_GROUNDING_WORDS = 20;

function beatSourceFor(input: ProgressiveLectureInput, session: ProgressiveLectureSessionDoc, planned: ProgressiveBeatPlan): BeatSource {
  const document = isSuprnotesLessonInput(input.suprnotes) ? input.suprnotes : null;
  const blocks = document?.contentBlocks ?? [];
  const wholeText = [
    document ? scopedBlockText(blocks, blocks.map((block) => block.id)) : "",
    input.context,
    input.transcript,
  ].filter((part): part is string => Boolean(part?.trim())).join("\n\n");
  // Strict needs something to be strict ABOUT. A typed topic has no source, so it is never strict.
  const strict = isStrictSource(input.sourceScope) && Boolean(document || wholeText.trim());
  const grounding = document ? beatSourceGrounding(blocks, planned.sourceBlockIds, strict, document.assets ?? []) : null;
  // A beat planned without blocks of its own is still fenced by the lesson's whole source.
  const fence = grounding ?? (strict && wholeText.trim() ? { text: cleanSourceText(wholeText), labels: [], strict: true } : null);
  const role: TeachingRole | undefined = strict
    ? planned.role === "questions" || planned.role === "source"
      ? planned.role
      : document ? sourceRoleFor(document, planned.title, planned.sourceBlockIds) : scriptRoleFor(planned.role, true)
    : planned.role;
  const answerIds = strict && role === "questions" ? questionAnswerBlockIds(session.plan, planned.sequence, blocks) : [];
  const answerText = answerIds.length ? cleanSourceText(scopedBlockText(blocks, answerIds)) : "";
  const answered = fence && answerText ? { ...fence, text: `${fence.text}\n\n${answerText}` } : fence;
  // A video board is checked against what the video said over its stretch, not only its key points.
  const stretch = answered && document && isVideoSource(document) ? videoTranscriptStretch(document, planned.sourceBlockIds) : "";
  const withStretch = answered && stretch ? { ...answered, text: `${answered.text}\n\n${cleanSourceText(stretch)}` } : answered;
  /*
   * A QUESTION'S SHORT ANSWER IS STILL CHECKED. Answering a question narrows a strict board to the few
   * blocks that answer it — for "explain me insertion process in bst" against tree del.pdf, one
   * 14-word figure caption. Under MIN_GROUNDING_WORDS the check used to be skipped (a thin text layer
   * meant a scanned page whose images are the source), and the board added textbook facts the PDF
   * never states: "values to the left are smaller", "new nodes are added at the leaves" (2026-10-03).
   * Such a board is checked against the text of the pages its blocks are on: describing the figure in
   * the page's own terms passes, outside material does not.
   */
  const pageFence = strict && withStretch && document && questionScoped(input) && sourceWordCount(blocks, planned.sourceBlockIds) < MIN_GROUNDING_WORDS
    ? questionPageText(blocks, planned.sourceBlockIds)
    : "";
  const scriptSource = withStretch && pageFence ? { ...withStretch, text: `${withStretch.text}\n\n${cleanSourceText(pageFence)}` } : withStretch;
  const checkable = scriptSource && scriptSource.text.split(/\s+/).filter(Boolean).length >= MIN_GROUNDING_WORDS ? scriptSource : null;
  const figure = document && input.documentId ? sourceFigureRegion(blocks, planned.sourceBlockIds) : null;
  return {
    strict,
    grounding,
    scriptGrounding: strict ? checkable : null,
    answerText,
    words: grounding ? sourceWordCount(blocks, planned.sourceBlockIds) : 0,
    spoken: grounding ? sourceScriptFromBlocks(blocks, planned.sourceBlockIds) : "",
    role,
    ...(pageFence ? { thinAnswer: true } : {}),
    ...(figure && input.documentId ? { figure: { documentId: input.documentId, ...figure } } : {}),
  };
}

/** All the text on the pages a beat's blocks sit on — the page the student sees its passage on. */
function questionPageText(blocks: Array<{ id: string; text?: string; heading?: string; pageNumber?: number }>, sourceBlockIds: string[] | undefined): string {
  const wanted = new Set(sourceBlockIds ?? []);
  const pages = new Set(blocks.filter((block) => wanted.has(block.id) && typeof block.pageNumber === "number").map((block) => block.pageNumber));
  if (pages.size === 0) return "";
  const onPages = blocks.filter((block) => pages.has(block.pageNumber));
  return scopedBlockText(onPages, onPages.map((block) => block.id));
}

async function generateOneBeat(
  input: ProgressiveLectureInput,
  session: ProgressiveLectureSessionDoc,
  planned: ProgressiveBeatPlan,
  source: BeatSource,
): Promise<{ beat: Beat; costUsd: number; scriptMs: number }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set.");
  const client = createOpenAI({ apiKey });
  const strict = source.strict;
  /*
   * The word budget IS the board's dwell time: the player advances when narration ends and has no
   * other timer, so this number alone decides whether a concept stays up for forty seconds or two
   * minutes. The old 95-130 made the requested depth physically impossible — a worked example plus
   * its setup and interpretation does not fit in forty seconds of speech.
   *
   * A strict board is sized to its SOURCE instead (lib/lectureDepth.ts strictDepthBudget): asked
   * for 300 words about a 75-word section, the only way to comply is to invent the other 225.
   */
  /*
   * A VIDEO board is sized to its key points, whatever the depth setting says. Its source is every
   * idea of a stretch of the video; a "concise" ceiling of 240 words under 200 words of notes could
   * only be met by leaving ideas out, which is the one thing a video lesson may not do. So the
   * ceiling is the deepest budget's, and the ratio is the video's own (lib/youtube/videoSource.ts).
   */
  const video = strict && isVideoSource(input.suprnotes);
  const budget = strict && source.words > 0
    ? video
      ? strictDepthBudget(source.words, depthBudget("deep"), VIDEO_SCRIPT_WORDS_PER_NOTE_WORD)
      : strictDepthBudget(source.words, depthBudget(input.learnerProfile.depth))
    : depthBudget(input.learnerProfile.depth);
  const wordRange = `${budget.wordRange[0]}-${budget.wordRange[1]}`;
  const isCheckpoint = isCheckpointBeat(planned.sequence, session.plan.length, session.sourceType);
  // The rung the script is written to, and the one its repetition audit judges it by.
  const role = strict ? scriptRoleFor(source.role, true) : planned.role;
  /*
   * WHO THIS IS FOR. The full planning profile (what they know, are shaky on, and believe wrongly)
   * plus a brief for THIS beat pitched by level (lib/learnerBrief.ts). This used to be one line —
   * "use language for a beginner learner" — and nothing the student said while planning reached here.
   *
   * Strict keeps the pitch and drops the rest: the profile's prerequisite gaps, misconceptions to
   * correct and background "to use for examples" each ask the script to teach something the source
   * does not contain.
   */
  const learner = input.learner;
  const depth = learner ? resolveDepth(learner) : null;
  // THE TEACHING POLICY (lib/teachingPolicy.ts): the student card and this lesson's evidence as one
  // set of decisions. It owns pacing and how much worked-example guidance to give, so the planning
  // profile below keeps only what they know, and the beat brief is pitched by the same guidance.
  const policy = input.studentCard ? buildTeachingPolicy(input.studentCard, { learner, depth, beginner: input.learnerProfile?.expertise === "beginner" }) : null;
  const briefOptions = { strict, guidance: policy?.guidance };
  const learnerSection = learner && depth
    ? strict
      ? `THIS BEAT, FOR THIS STUDENT: ${learnerBrief(learner, planned, "script", depth, briefOptions)}`
      : `${learnerInstruction(learner, depth, { pacing: !policy })}\nTHIS BEAT, FOR THIS STUDENT: ${learnerBrief(learner, planned, "script", depth, briefOptions)}`
    : "";
  /*
   * WHO THEY ARE ACROSS LESSONS. The portrait Aria keeps of this student (lib/learnerModel.ts
   * personaForPrompt): interests to draw examples from, strengths not to re-teach, what is still
   * settling, and how to teach them. The planning profile above knows this topic; this knows the person.
   *
   * Not in a strict lesson. Every line of the portrait steers content — interests become examples,
   * "strong on" skips source material the student chose to be taught, "how to teach them" asks for
   * analogies — and a strict lesson's content is its source.
   */
  /*
   * THE TEACHING POLICY in the writer's words: grade as reading-level rules, syllabus scope,
   * examples, pacing, questions and goal. A strict lesson keeps only the reading level — its content
   * is its source, so no syllabus scope, no interests and no local examples.
   */
  const cardSection = policy ? `\n${policyForWriter(policy, { strict, source: input.sourceType === "pdf" ? "pdf" : input.sourceType === "suprnotes" ? "course" : undefined })}` : "";
  const personaSection = `${cardSection}${!strict && input.learnerPersona?.trim() ? `\n${input.learnerPersona.trim()}` : ""}`;
  if (personaSection && planned.sequence === 0) console.log(`[persona] script prompt for ${session.id} carries the student portrait (${personaSection.length} chars)`);

  /*
   * WHAT THE STUDENT ALREADY KNOWS, as the claims each earlier board established, plus the full
   * script of the board immediately before this one (the one it must continue from). Every earlier
   * board is included — a window of two let board 8 re-teach boards 1-5.
   */
  const priorDocs = (await progressiveBeats(session.id))
    .filter((doc) => doc.sequence < planned.sequence && doc.beat?.script)
    .sort((a, b) => a.sequence - b.sequence);
  const taught = priorDocs.map((doc) => ({
    sequence: doc.sequence,
    title: doc.beat?.title ?? session.plan[doc.sequence]?.title ?? "",
    keyClaims: doc.beat?.keyClaims?.length ? doc.beat.keyClaims : keyClaimsFrom({}, doc.beat?.script ?? ""),
    previousScript: doc.sequence === planned.sequence - 1 ? doc.beat?.script : undefined,
  }));
  const priorForAudit = priorDocs.map((doc) => ({
    title: doc.beat?.title ?? session.plan[doc.sequence]?.title ?? "",
    script: doc.beat?.script ?? "",
    role: strict ? scriptRoleFor(session.plan[doc.sequence]?.role, true) : session.plan[doc.sequence]?.role,
  }));
  const subject = subjectTerms(input.topic);

  /*
   * The page images this beat is built from. A scanned page has no extractable text, so these ARE
   * the source; the dragged crop travels with them, labelled as the subject.
   *
   * A STRICT beat with a real text layer is written from that text alone. A page carries several
   * sections, and with the whole page in view the "Energy transfer" script taught the
   * "Photosynthesis" paragraph and the Questions box printed beside it — content from other boards,
   * which the repetition gate then flagged, and whose regeneration asked for NEW material. The text
   * layer, with the figure's printed labels, is also the only reading of the page that is not a
   * model's interpretation. Dropping the page images also removes ~765 input tokens per page from
   * the call. A dragged selection keeps its images: its crop is the subject.
   */
  const textOnly = strict && source.words >= MIN_GROUNDING_WORDS && !input.selection?.transcript.trim();
  const pageImages = textOnly ? [] : beatPageImages(input, planned.sourceBlockIds);
  // A Questions board is shown where the answers are, so it can name them without answering past them.
  const context = [
    promptQuestionSection(input),
    sourceContext(input, planned.sourceBlockIds, strict),
    source.answerText
      ? `EARLIER SOURCE SECTIONS ON THIS PAGE — only for saying WHERE a question's answer is (quote them if they state it); never re-teach them:\n${source.answerText}`
      : "",
  ].filter(Boolean).join("\n\n");
  const adaptation = strict ? strictAdaptationNotes(session.adaptationNotes) : session.adaptationNotes;
  type ScriptFeedback = {
    repetition?: Parameters<typeof buildBeatScriptMessages>[0]["repetitionFeedback"];
    grounding?: Parameters<typeof buildBeatScriptMessages>[0]["groundingFeedback"];
    coverage?: string[];
  };
  // The first sentence of this concept's first board, so a later pass cannot open the same way.
  const conceptOpening = continuationPass(planned)
    ? splitSentences(priorDocs.find((doc) => (session.plan[doc.sequence]?.conceptId ?? "") === (planned.conceptId ?? "") && (session.plan[doc.sequence]?.conceptPass ?? 1) === 1)?.beat?.script ?? "")[0]
    : undefined;
  const messagesFor = (feedback: ScriptFeedback = {}): OpenAI.Chat.Completions.ChatCompletionMessageParam[] => {
    const { system, user } = buildBeatScriptMessages({
      topic: input.topic,
      planned: { ...planned, role, conceptOpening },
      plan: session.plan.map(({ sequence, title, objective, role }) => ({ sequence, title, objective, role })),
      taught,
      wordRange,
      movements: budget.movements,
      learnerProfile: input.learnerProfile,
      learnerSection,
      personaSection,
      isCheckpoint,
      adaptation,
      sourceContext: context,
      /*
       * Reference lessons get their instruction too. It used to be strict-only, so the one line ever
       * written for reference mode — "the source anchors the lesson, it does not fence it in", and how
       * to mention where a point came from — never reached the script writer.
       */
      // A video's rule is the strict rule in a video's words: no page, no printed figure, no PDF.
      sourceInstruction: video
        ? videoSourceInstruction()
        : (strict || isReferenceLesson(input)) && input.sourceScope ? sourceScopeInstruction(input.sourceScope) : "",
      referenceSource: !strict && isReferenceLesson(input),
      videoSource: video,
      strict,
      codeInstruction: codeInstruction(input, session, planned, strict),
      selectionScoped: Boolean(input.selection?.transcript.trim()),
      hasPageImages: pageImages.length > 0,
      repetitionFeedback: feedback.repetition,
      groundingFeedback: feedback.grounding,
      coverageFeedback: feedback.coverage,
    });
    if (pageImages.length === 0) return [{ role: "system", content: system }, { role: "user", content: user }];
    // Multimodal: the pages ride with the user message so the beat writer can read them.
    return [
      { role: "system", content: system },
      { role: "user", content: [{ type: "text", text: user }, ...pageImages] as OpenAI.Chat.Completions.ChatCompletionContentPart[] },
    ];
  };
  const scriptStartedAt = performance.now();
  let costAccum = 0;
  const writeScript = async (feedback?: ScriptFeedback): Promise<GeneratedBeatPayload> => {
    const completion = await client.chat.completions.create({
      model: MODEL,
      messages: messagesFor(feedback),
      response_format: { type: "json_object" },
      ...(isModernModel(MODEL) ? { max_completion_tokens: 2_000 } : { max_tokens: 2_000, temperature: 0.35 }),
    });
    costAccum += costFor(MODEL, completion.usage);
    return JSON.parse(completion.choices[0]?.message?.content ?? "{}") as GeneratedBeatPayload;
  };

  /*
   * THE REPETITION GATE. A board is audited against every board before it (lib/lessonRepetition.ts):
   * restated sentences, a second definition or analogy of the subject, a return to basics, or a
   * whole-board overlap. A board that repeats is written again with the offending sentences quoted
   * back; if it still repeats, the repeated sentences are removed. Prompting asks the model not to
   * repeat; this is what makes sure it did not.
   *
   * In a strict lesson the source's own sentences are exempt (a Questions board and a "(part 2)"
   * board re-read the page by design, and deleting them would drop required source content), and
   * the fix asked for is deletion only (lib/strictSourceScript.ts strictRepetitionFindings).
   *
   * THE GROUNDING GATE (strict only). Every sentence is checked against the beat's source: one with
   * two or more content words the source never uses is saying something the source does not. The
   * opening beats hold up playback, so for them this never costs a model call — flagged sentences are
   * deleted (they ride along only on a regeneration the repetition gate was paying for anyway).
   * Later beats are written ahead of the student, so they get ONE regeneration with the flagged
   * sentences quoted back; whatever is still flagged after that is deleted. Nothing ungrounded ships.
   */
  const gate = source.scriptGrounding;
  const blocksPlayback = planned.sequence < session.starterBeatCount;
  const audit = (candidate: Beat) => {
    const findings = auditBeat({ title: candidate.title, script: candidate.script, role }, priorForAudit, subject, planned.sequence);
    return gate ? strictRepetitionFindings(findings, gate.text) : findings;
  };
  const ungrounded = (candidate: Beat) => (gate ? ungroundedScriptSentences(candidate.script, gate) : []);
  let payload = await writeScript();
  let beat = sanitizeGeneratedBeat(payload, planned, session, isCheckpoint, role);
  let findings = audit(beat);
  const flagged = ungrounded(beat);
  if (findings.length > 0 || (flagged.length > 0 && !blocksPlayback)) {
    if (findings.length > 0) {
      console.log(`[repetition] session=${session.id} seq=${planned.sequence} attempt=1 findings=${findings.length} :: ${findings.map((f) => describeFinding(f, [...priorForAudit, beat])).join(" | ")}`);
    }
    if (flagged.length > 0) {
      console.log(`[grounding] session=${session.id} seq=${planned.sequence} attempt=1 ungrounded=${flagged.length} :: ${flagged.map((f) => `"${f.sentence.slice(0, 80)}" [${f.missing.slice(0, 4).join(",")}]`).join(" | ")}`);
    }
    payload = await writeScript({
      repetition: findings.map((finding) => ({
        finding,
        matchedTitle: finding.matchBeatIndex !== undefined ? priorForAudit[finding.matchBeatIndex]?.title : undefined,
      })),
      grounding: flagged,
    });
    beat = sanitizeGeneratedBeat(payload, planned, session, isCheckpoint, role);
    findings = audit(beat);
    if (findings.length > 0) {
      const fixed = repairScript(beat.script, findings);
      if (fixed.repaired) beat = { ...beat, script: fixed.script };
      console.log(`[repetition] session=${session.id} seq=${planned.sequence} attempt=2 findings=${findings.length} repaired=${fixed.repaired} removed=${fixed.removed.length}`);
    }
  }
  /*
   * THE COVERAGE GATE (video lessons only). The two gates above check that the board says nothing
   * it should not. This one checks the opposite: that every key point of the board's source was
   * taught (lib/youtube/videoCoverage.ts). A board that skipped some is written once more with the
   * skipped points quoted back, and the rewrite is kept only if it covers more than the original —
   * so this can add what was missing but never trade one omission for another. It runs before the
   * grounding gate so the rewrite is held to the source like any other script.
   */
  const keyPoints = video && isSuprnotesLessonInput(input.suprnotes)
    ? videoKeyPoints(input.suprnotes.contentBlocks ?? [], planned.sourceBlockIds)
    : [];
  if (keyPoints.length > 0) {
    const missed = uncoveredKeyPoints(beat.script, keyPoints);
    if (missed.length > 0) {
      console.log(`[coverage] session=${session.id} seq=${planned.sequence} attempt=1 missed=${missed.length}/${keyPoints.length} :: ${missed.map((point) => `"${point.slice(0, 80)}"`).join(" | ")}`);
      const retried = sanitizeGeneratedBeat(await writeScript({ coverage: missed }), planned, session, isCheckpoint, role);
      if (uncoveredKeyPoints(retried.script, keyPoints).length < missed.length) beat = retried;
    }
  }
  if (gate) {
    const grounded = groundBeatToSource(beat, gate, {
      sourceScript: source.spoken,
      // A neutral bridge: the ordinary fallback promises "a concrete example" whenever a title says
      // "try" or "practice", which a strict source may not have.
      // No spoken bridge after the first board: "Next, the source turns to I." read out a bare
      // heading and pointed at the document. The title card already says what comes next.
      fallbackTransition: continuationPass(planned) || planned.sequence > 0
        ? undefined
        : openingSentence(undefined, session.topic),
    });
    if (grounded.removed.length > 0) {
      console.log(`[grounding] session=${session.id} seq=${planned.sequence} deleted=${grounded.removed.length} starter=${blocksPlayback} :: ${grounded.removed.map((s) => `"${s.slice(0, 80)}"`).join(" | ")}`);
    }
    // A continuation pass that still opened like its concept's first board loses that sentence.
    if (conceptOpening && input.sourceType === "prompt" && !isSuprnotesLessonInput(input.suprnotes)) {
      const trimmed = withoutRepeatedOpening(beat.script, conceptOpening);
      if (trimmed !== beat.script) console.log(`[passes] session=${session.id} seq=${planned.sequence} dropped an opening that repeated board 1`);
      beat = { ...beat, script: trimmed };
    }
    // The teacher teaches the content, never the document ("This section discusses…", "on page 3").
    beat = {
      ...grounded.beat,
      // A script that was nothing but pointers keeps its words rather than going silent.
      script: withoutSourcePointers(grounded.beat.script ?? "") || grounded.beat.script,
      ...(grounded.beat.transitionIn ? { transitionIn: withoutSourcePointers(grounded.beat.transitionIn) } : {}),
    };
  }
  /*
   * SAID ONCE. A video board whose title-card line still restates its first sentence loses the card
   * line, not the sentence: the sentence carries a key point the coverage gate counted, and without a
   * line of its own the player speaks its standard short bridge ("Now let's look at Layers.").
   */
  /*
   * A STRICT ANSWER THE DOCUMENT BARELY GIVES SAYS SO. Asked about insertion, tree del.pdf offers one
   * figure caption; the strict board teaches that and nothing more, which left a student with one
   * sentence and no idea why (2026-10-03). This closing line is ours, not content, so it is added after
   * the gates: it tells the student the document goes no further and where a fuller answer is.
   */
  if (source.thinAnswer && beat.script) {
    beat = { ...beat, script: `${beat.script.trim()} That is all your document says about this. For a fuller explanation, choose "Explain beyond the pages" when you upload it.` };
  }
  if (video && beat.transitionIn && repeatsOpening(beat.transitionIn, beat.script)) {
    console.log(`[opening] session=${session.id} seq=${planned.sequence} dropped a title-card line that repeated the first sentence: "${beat.transitionIn.slice(0, 80)}"`);
    beat = { ...beat, transitionIn: undefined };
  }
  if (keyPoints.length > 0) {
    // Measured on what will actually be spoken, after the grounding gate has had its say.
    const missed = uncoveredKeyPoints(beat.script, keyPoints);
    console.log(`[coverage] session=${session.id} seq=${planned.sequence} final=${keyPoints.length - missed.length}/${keyPoints.length}${missed.length ? ` :: STILL MISSING ${missed.map((point) => `"${point.slice(0, 80)}"`).join(" | ")}` : ""}`);
  }
  logTiming("beat-script", session.id, scriptStartedAt, `seq=${planned.sequence} model=${MODEL}${strict ? ` strict=1 words=${wordRange}` : ""}`);
  // The board generators read this as AUDIENCE guidance, so the visual is pitched like the script.
  if (learner && depth) beat.learnerBrief = learnerBrief(learner, planned, "visual", depth, briefOptions);
  if (policy) beat.learnerBrief = `${beat.learnerBrief ? `${beat.learnerBrief} ` : ""}${policyForBoards(policy)}`;
  // The portrait's teaching plan reaches the boards too, through the same audience brief — except
  // in a strict lesson, where "how to teach them" is not the source.
  const teachingPlan = strict ? "" : teachingPlanFrom(input.learnerPersona);
  if (teachingPlan) beat.learnerBrief = `${beat.learnerBrief ? `${beat.learnerBrief} ` : ""}From earlier lessons with this student: ${teachingPlan}`;
  return {
    beat,
    scriptMs: performance.now() - scriptStartedAt,
    costUsd: costAccum,
  };
}

/** A second or later board over one concept: it continues the explanation and gets no spoken bridge. */
function continuationPass(planned: ProgressiveBeatPlan): boolean {
  return (planned.conceptPass ?? 1) > 1;
}


/**
 * The title of the last DIFFERENT concept, for the spoken bridge.
 *
 * Using `plan[sequence - 1]` would name the previous pass of the same subtopic — "that leads
 * directly into Chlorophyll" spoken while already teaching Chlorophyll.
 */
function previousConceptTitle(session: ProgressiveLectureSessionDoc, planned: ProgressiveBeatPlan): string | null {
  const self = planned.conceptId ?? planned.id;
  for (let i = planned.sequence - 1; i >= 0; i--) {
    const candidate = session.plan[i];
    if (candidate && (candidate.conceptId ?? candidate.id) !== self) return candidate.title;
  }
  return null;
}

/**
 * What the script may say about code. The listing itself is shown on the code board, never read
 * aloud — the script is speech, so it WALKS THROUGH the code ("first it searches left or right…")
 * rather than reciting symbols.
 */
function codeInstruction(input: ProgressiveLectureInput, session: ProgressiveLectureSessionDoc, planned: ProgressiveBeatPlan, strict = false): string {
  if (planned.visualKind === "code") {
    return "This beat's board shows the actual code listing (quoted from the source when the source contains it), highlighted as you speak. Walk through that code in order — what each part does and why — in plain spoken sentences; never read symbols, brackets or syntax aloud, and never put code in the script.";
  }
  // A strict lesson shows code only where its source prints code; a snippet written "because it
  // teaches the topic" is content from outside the source.
  if (strict) return "Do not include code unless this board's own source contains it; then quote it exactly and never write code of your own.";
  if (!requestedCode(input) && !session.learnerProfile.codeExamples) return "Do not include code.";
  // A programming document used as a reference: code is part of explaining it, whether or not the
  // document prints any.
  return input.sourceScope?.fidelity === "reference"
    ? "This is a programming topic taught from a reference document: where code shows the idea more clearly than words, put a short, correct snippet on the board — the document's own code when it has it, otherwise your own — and explain what it does in the narration (never read symbols aloud)."
    : "Include a code snippet only when it genuinely teaches the topic.";
}

function sanitizeGeneratedBeat(
  payload: GeneratedBeatPayload,
  planned: ProgressiveBeatPlan,
  session: ProgressiveLectureSessionDoc,
  isCheckpoint: boolean,
  /** The rung the script was written to, which decides which keyClaims it may establish. */
  role: TeachingRole | undefined = planned.role,
): Beat {
  const points = Array.isArray(payload.points)
    ? payload.points.filter((item): item is string => typeof item === "string").map(clean).filter(Boolean).slice(0, 4)
    : [];
  // No script is a generation failure, not something to paper over: the fallback used to be the
  // planner's objective, so the tutor's own instruction was read aloud. The caller's catch takes the
  // deterministic fallback beat instead.
  if (typeof payload.script !== "string" || !payload.script.trim()) {
    throw new Error(`the model returned no script for beat ${planned.sequence + 1}`);
  }
  const script = payload.script.trim();
  // With no model points, the board shows the opening of what the student hears — never the plan
  // objective, which is an instruction to the tutor (lib/boardBrief.ts).
  const boardPoints = points.length > 0 ? points : pointsFromScript(script);
  const rawKind = String(payload.slideKind ?? "");
  const declaredKind: SlideKind = ["intro", "definition", "checkpoint", "compare", "recap"].includes(rawKind)
    ? rawKind as SlideKind
    : "intro";
  /*
   * An uploaded source never gets a model-written quiz slide, even when the model sets one on its
   * own: the source's own Questions boxes are its questions (lib/strictSourceScript.ts isCheckpointBeat).
   */
  const slideKind: SlideKind = declaredKind === "checkpoint" && !isCheckpoint && session.sourceType !== "prompt" ? "intro" : declaredKind;
  const keyClaims = claimsAllowedFor(keyClaimsFrom(payload, script), subjectTerms(session.topic), role);
  const checkpoint = slideKind === "checkpoint" ? sanitizeCheckpoint(payload.checkpoint, planned, script, keyClaims) : undefined;
  return {
    id: planned.id,
    title: planned.title,
    conceptId: planned.conceptId ?? planned.id,
    conceptObjective: planned.objective,
    prerequisiteConceptIds: planned.prerequisiteConceptIds ?? [],
    conceptPass: planned.conceptPass,
    conceptPasses: planned.conceptPasses,
    keyClaims,
    /*
     * Beat one opens the lecture rather than bridging from anything; either way the player treats
     * this as the sentence to start speaking on the title slide (lib/beatPresentation.ts).
     *
     * A CONTINUATION PASS GETS NO BRIDGE. `transitionIn` is what announces a new section — the
     * player holds the title card while it is spoken — so emitting one for the second board of the
     * same subtopic would both re-announce an idea already in progress and stop the board from
     * simply sliding on. Continuing an explanation is not a transition.
     */
    transitionIn: (planned.conceptPass ?? 1) > 1
      ? undefined
      : planned.sequence > 0
      ? transitionSentence(payload.transitionIn, previousConceptTitle(session, planned) ?? session.topic, planned.title)
      : openingSentence(payload.transitionIn, session.topic),
    teacherMove: clean(payload.teacherMove) || planned.objective,
    stepLabel: `${planned.sequence + 1} · ${planned.sequence === 0 ? "Start" : slideKind === "checkpoint" ? "Check" : "Learn"}`,
    slideKind,
    points: boardPoints,
    definitionTerm: clean(payload.definitionTerm) || undefined,
    definitionMeaning: clean(payload.definitionMeaning) || undefined,
    checkpoint,
    script,
    sourceBlockIds: planned.sourceBlockIds,
    draw: fallbackDraw(planned.title, boardPoints, planned.estimatedDurationMs),
  };
}

function sanitizeCheckpoint(value: unknown, planned: ProgressiveBeatPlan, script: string, keyClaims: string[]): CheckpointSpec {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const options = Array.isArray(raw.options) ? raw.options.filter((v): v is string => typeof v === "string").slice(0, 3) : [];
  const keywords = Array.isArray(raw.acceptableKeywords)
    ? raw.acceptableKeywords.filter(Array.isArray).map((set) => set.filter((v): v is string => typeof v === "string")).filter((set) => set.length > 0)
    : [];
  /*
   * The fallbacks are what this board SAID, never the plan's objective. The objective is an
   * instruction to the tutor — for a document, "Teach these source blocks completely and in order…"
   * — and it was printed as the hint and revealed as "the answer" whenever the model left them out.
   */
  const said = keyClaims[0] || pointsFromScript(script, 1)[0] || planned.title;
  return {
    prompt: clean(raw.prompt) || `In your own words, what is the key idea in ${planned.title}?`,
    acceptableKeywords: keywords.length ? keywords : planned.title.split(/\s+/).slice(0, 2).map((word) => [word]),
    correctFeedback: clean(raw.correctFeedback) || "Yes — that captures the key idea.",
    hintFeedback: clean(raw.hintFeedback) || `Look back at what this board said about ${planned.title}.`,
    revealAnswer: clean(raw.revealAnswer) || said,
    options: options.length === 3 ? options : undefined,
    correctOption: Number.isInteger(raw.correctOption) ? Math.max(0, Math.min(2, Number(raw.correctOption))) : undefined,
  };
}

function deterministicFallbackBeat(planned: ProgressiveBeatPlan, session: ProgressiveLectureSessionDoc, sequence: number, source?: BeatSource | null): Beat {
  /*
   * The model failed outright, so there is no written content — only the plan, whose objective is an
   * instruction to the tutor ("Open with a concrete puzzle…", "Define X plainly…"). That used to be
   * the board's first bullet AND the opening of what Aria said. Everything here is student-facing,
   * built from the beat's title and the topic: thin, but never the tutor's own notes read aloud.
   *
   * In a strict lesson the fallback is the source itself, read in order: "where it fits in the
   * bigger picture" is a claim about the subject the source never made, and it was also the only
   * brief the board got — so a failed script produced a board drawn from nothing at all.
   */
  const spoken = source?.strict ? source.spoken : "";
  const script = spoken || `Let's look at ${planned.title}, and where it fits in ${session.topic}. Watch the board as we build it up, notice what changes and what stays the same, and connect each piece back to the bigger picture.`;
  const points = spoken ? pointsFromScript(spoken) : [planned.title, `How it fits in ${session.topic}`];
  return {
    id: planned.id,
    title: planned.title,
    conceptId: planned.conceptId ?? planned.id,
    conceptObjective: planned.objective,
    prerequisiteConceptIds: planned.prerequisiteConceptIds ?? [],
    conceptPass: planned.conceptPass,
    conceptPasses: planned.conceptPasses,
    // As in sanitizeGeneratedBeat: a continuation pass is not a transition and gets no bridge.
    transitionIn: (planned.conceptPass ?? 1) > 1
      ? undefined
      : sequence > 0
      ? transitionSentence(undefined, previousConceptTitle(session, planned) ?? session.topic, planned.title)
      : openingSentence(undefined, session.topic),
    teacherMove: "Keep the lesson moving with a clear, visual explanation.",
    stepLabel: `${sequence + 1} · Learn`,
    slideKind: "intro",
    points,
    script,
    ...(spoken ? { keyClaims: keyClaimsFrom({}, spoken) } : {}),
    // Provenance survives a failed script: the source highlight, and the board's own source, key off it.
    sourceBlockIds: planned.sourceBlockIds,
    draw: fallbackDraw(planned.title, points, planned.estimatedDurationMs),
  };
}

function fallbackDraw(title: string, points: string[], durationMs: number): DrawScript {
  const selected = points.slice(0, 3);
  return {
    caption: title,
    durationMs: Math.max(8_000, Math.min(60_000, durationMs)),
    surface: "paper",
    ops: [
      { kind: "label", text: title.slice(0, 72), x: 50, y: 15, size: "lg", color: "#4c1d95", at: 0.03 },
      ...selected.flatMap((point, index) => {
        const y = 38 + index * 21;
        return [
          // A short rule mark is page furniture, not diagram geometry. Circular bullets caused the
          // renderer heuristic to see three shapes and route every fallback board through Manim.
          { kind: "shape" as const, shape: "line" as const, x: 13, y, w: 1, h: 6, color: "#7c3aed", at: 0.16 + index * 0.2 },
          { kind: "note" as const, text: point.slice(0, 110), x: 57, y, color: "#1e293b", at: 0.23 + index * 0.2 },
        ];
      }),
    ],
  };
}

async function enrichBeat(userId: string, sessionId: string, sequence: number, revision: number, queuedMs?: number): Promise<void> {
  const enrichStartedAt = performance.now();
  const session = await requiredSession(userId, sessionId);
  const planned = session.plan[sequence];
  const doc = await progressiveBeat(sessionId, sequence);
  if (!planned || !doc?.beat || doc.revision !== revision || doc.state === "ready") return;
  await upsertProgressiveBeat({ ...doc, enrichmentState: "running" });

  const fallback = JSON.parse(JSON.stringify(doc.beat)) as Beat;
  const candidate = JSON.parse(JSON.stringify(doc.beat)) as Beat;
  const client = process.env.OPENAI_API_KEY ? createOpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
  let visualKind = planned.visualKind;
  let costUsd = 0;
  let visualChoiceMs = 0;
  let premiumMs = 0;
  let animation: import("./reactAnimationGen").AnimationTiming | undefined;
  let tier: TierDecision | undefined;
  // What the director made of this beat, when it was asked — reused to re-brief a refused board.
  let visualSpec: BeatVisualSpec | undefined;
  let visualForm: VisualForm | undefined;
  /*
   * A CHECKPOINT SLIDE HAS NO BOARD. The player shows the question slide in its place, so the board
   * this used to generate — an animation with its critic and refine loop, 20-55 s — was never seen,
   * and held the dispatch window back while it ran. The slide keeps its written placeholder draw.
   */
  const boardless = !beatNeedsBoard(candidate);
  if (client && session.sourceType === "prompt" && !boardless) {
    const choiceStartedAt = performance.now();
    const selection = await chooseProgressiveVisual(client, candidate, planned.visualKind, sequence);
    visualChoiceMs = performance.now() - choiceStartedAt;
    visualKind = selection.kind;
    visualSpec = selection.spec;
    visualForm = selection.form;
    costUsd += selection.costUsd;
  }
  if (boardless) visualKind = "live-svg";
  console.error(`[progressive-worker] beat=${candidate.id} renderer-plan=${visualKind} provisional=${planned.visualKind}${boardless ? " (checkpoint slide: no board)" : ""}`);
  candidate.draw = premiumPlaceholder(candidate, visualKind);
  let success = visualKind === "live-svg";
  let error: string | null = null;
  try {
    if (visualKind !== "live-svg" && client) {
      // The beat's position drives the model comparison's rotation (lib/animationModels.ts), so
      // neighbouring beats always get different models. Not the count of planned animation beats:
      // a prompted lecture plans few of those and picks the real board kind later (above), so that
      // count would hand nearly every animated beat to the same model.
      const premiumStartedAt = performance.now();
      /*
       * Beats below the starter count are the ones holding up playback — see
       * STARTER_REFINE_BUDGET_MS. Read from the session rather than hardcoded so the two cannot
       * drift apart if starterBeatCount ever changes.
       */
      const blocksPlayback = sequence < session.starterBeatCount;
      /*
       * HOW HEAVY IS THIS ANIMATION, and so which model draws it (lib/animationTier.ts). A recap
       * slide and a traced algorithm used to get whichever model their position in the lecture
       * handed them. The opening beats are not asked: they hold up playback, so they stay on the
       * fast starter model whatever they show — that cap is what makes the lecture start quickly.
       */
      if (visualKind === "react-animation" && animationTierRoutingEnabled()) {
        if (blocksPlayback) {
          tier = { tier: "light", reason: "opening beat: drawn by the fast model so the lecture can start" };
        } else {
          const tierStartedAt = performance.now();
          const decided = await classifyAnimationTier(client, candidate);
          visualChoiceMs += performance.now() - tierStartedAt;
          costUsd += decided.costUsd;
          tier = { tier: decided.tier, reason: decided.reason };
        }
        console.log(`[animation-tier] session=${sessionId} seq=${sequence} tier=${tier.tier} model=${blocksPlayback ? STARTER_ANIMATION_MODEL : modelForTier(tier.tier).id} reason="${tier.reason}"`);
      }
      const boardSource = visualKind === "react-animation" ? await boardSourceFor(session, planned, doc) : undefined;
      const result = await fillPremium(
        client,
        candidate,
        visualKind,
        session.sourceType !== "prompt",
        sequence,
        blocksPlayback,
        tier && !blocksPlayback ? modelForTier(tier.tier) : undefined,
        visualKind === "code" ? await codeBoardSource(session, candidate.sourceBlockIds) : undefined,
        boardSource,
        visualKind === "code" ? await otherCodeFor(sessionId, sequence) : undefined,
        visualKind === "react-animation" ? await lectureMemoryFor(sessionId, sequence) : undefined,
      );
      // The single most expensive call in the pipeline — an animation generation plus its vision
      // critic and refine pass. Timed separately from the enclosing task so the rest of enrichment
      // (Cosmos reads/writes, the visual-kind choice) can be told apart from the model work.
      logTiming("premium", sessionId, premiumStartedAt, `seq=${sequence} kind=${visualKind}`);
      premiumMs = performance.now() - premiumStartedAt;
      animation = result.animation;
      costUsd += result.costUsd;
      success = result.success;
      error = result.error;

      /*
       * NO CODE IS EVER SHOWN TWICE. Boards ahead of the student are generated in parallel, so two
       * code boards can be written at the same moment without seeing each other. Re-checked here,
       * against every other board's code as it stands NOW: a repeat gets one regeneration that sees
       * all of it, and a board that still repeats is dropped — the rescue below gives the slide a
       * different board rather than the same listing again.
       */
      if (visualKind === "code" && success) {
        const code = codeOnBoard(candidate);
        const others = await otherCodeFor(sessionId, sequence);
        if (code && repeatsCode(code, others)) {
          clearCodeBoard(candidate);
          const retry = await fillPremium(client, candidate, visualKind, session.sourceType !== "prompt", sequence, blocksPlayback,
            tier && !blocksPlayback ? modelForTier(tier.tier) : undefined, await codeBoardSource(session, candidate.sourceBlockIds), boardSource, others);
          costUsd += retry.costUsd;
          const second = codeOnBoard(candidate);
          if (!retry.success || !second || repeatsCode(second, await otherCodeFor(sessionId, sequence))) {
            clearCodeBoard(candidate, true);
            success = false;
            error = "code board repeated another board's code";
            console.error(`[progressive-worker] beat=${candidate.id} code repeated an earlier board; dropped`);
          }
        }
      }

      /*
       * A CODE BOARD SHOWS CODE. A paper's results table, transcribed as LaTeX
       * (`\begin{array}{|c|c|}`, `\text{Config}`), reached a code board labelled "C++" with numbered
       * lines — the routing words ("array", "classes in") and the braces both looked like code. The
       * listing actually on the board is checked; typeset maths or plain prose is dropped, and the
       * rescue below gives the slide an ordinary board instead.
       */
      if (visualKind === "code" && success) {
        const code = codeOnBoard(candidate);
        if (code && isPlainlyNotCode(code)) {
          clearCodeBoard(candidate, true, "the listing is not code");
          success = false;
          error = "code board's listing is not code";
          console.error(`[progressive-worker] beat=${candidate.id} code board held no code (maths or prose); dropped`);
        }
      }

      /*
       * A REFUSED BOARD DROPS TO A WRITTEN ONE — it does not leave the student a blank board.
       *
       * When a board fails (refused by the critic, or never produced) this published the
       * pre-enrichment placeholder: a white board with the title and one line, which is what the
       * student saw on "1857 War". The older pipeline already drops a failed board down a chain —
       * structure diagram, then a written chalk board, which cannot fail on content — in
       * lib/boardFallback.ts. This is the same chain, for one beat, re-briefed from what the director
       * made of the beat or, failing that, from what the student hears (never the plan).
       */
      if (!success && candidate.slideKind !== "checkpoint" && process.env.BLACKBOARD_GEN_ENABLED === "1") {
        const rescueStartedAt = performance.now();
        const spec: BeatVisualSpec = visualSpec ?? {
          subject: boardBriefFor(candidate),
          mustShow: candidate.points.slice(0, 4),
          mustNotShow: "",
          isPhysical: false,
        };
        try {
          // The beat's own source rides along (persisted on the doc by generateBeat): a strict
          // rescue must stay inside it too, and an opening beat's rescue adds no critic call.
          const rescueSource = boardSource ?? doc.sourceGrounding;
          const rescue = await rescueEmptyBoards(
            client,
            [candidate],
            new Map([[candidate.id, spec]]),
            new Map(visualForm ? [[candidate.id, visualForm]] : []),
            { sources: rescueSource ? new Map([[candidate.id, rescueSource]]) : undefined, blocksPlayback },
          );
          costUsd += rescue.costUsd;
          // The rescue may itself write a code board; it is held to the same rule.
          const rescuedCode = codeOnBoard(candidate);
          if (rescuedCode && repeatsCode(rescuedCode, await otherCodeFor(sessionId, sequence))) clearCodeBoard(candidate, true);
          if (hasUsableBoard(candidate)) {
            success = true;
            const board = candidate.draw?.ops.find((op) => ["structureScene", "chalkBoard", "plotBoard", "equationBoard", "codeBoard"].includes(op.kind))?.kind ?? "written";
            error = `${error ?? `${visualKind} board failed`} — rescued with a ${board} board`;
            console.error(`[progressive-worker] beat=${candidate.id} ${visualKind} failed; rescued with ${board}`);
          }
        } catch (cause) {
          console.error(`[progressive-worker] rescue failed for ${candidate.id}:`, cause);
        }
        premiumMs += performance.now() - rescueStartedAt;
      }
    } else if (visualKind !== "live-svg") {
      error = "OPENAI_API_KEY is not set.";
    }
  } catch (cause) {
    error = messageFor(cause);
  }

  const latest = await progressiveBeat(sessionId, sequence);
  if (!latest || latest.revision !== revision) return;
  await upsertProgressiveBeat({
    ...latest,
    beat: success ? candidate : fallback,
    state: "ready",
    enrichmentState: "ready",
    timing: {
      ...latest.timing,
      enrichQueuedMs: queuedMs,
      visualChoiceMs: Math.round(visualChoiceMs),
      visualKind,
      premiumMs: Math.round(premiumMs),
      enrichMs: Math.round(performance.now() - enrichStartedAt),
      readyAt: new Date().toISOString(),
      animation,
      ...(tier ? { animationTier: tier.tier, animationTierReason: tier.reason } : {}),
    },
    fallbackUsed: !success || latest.fallbackUsed,
    costUsd: latest.costUsd + costUsd,
    error: error ?? latest.error,
  });
  // A beat finishing is one of the moments the window can move: queue whatever is now due. The
  // session is re-read because the student has likely moved on since this beat started.
  await dispatchDueBeats(await requiredSession(userId, sessionId));
  await maybeFinalize(userId, sessionId);
}

/**
 * Beats whose visual is a RELATIONSHIP BETWEEN TWO QUANTITIES, and therefore a chart.
 *
 * Deliberately narrow: it must name plotting, axes, a correlation, a trend, or one quantity
 * against another ("study hours vs test score", "price against demand"). A beat that merely
 * mentions a number is not a chart, and routing it to one would be worse than the sandbox.
 */
const QUANTITATIVE_BEAT = /\b(?:scatter|scatterplot|plot|graph|chart|histogram|curve|axes|axis)\b/i;

const PROGRESSIVE_KIND_FOR_BOARD: Record<Exclude<BoardKind, "morph">, ProgressiveVisualKind> = {
  reactAnimation: "react-animation",
  manimScene: "manim",
  structureScene: "structure",
  chalkBoard: "blackboard",
  plotBoard: "plot",
  equationBoard: "equation",
  codeBoard: "code",
};

/** Uses the same semantic visual director as the full lecture engine. The provisional plan remains
 * the safe fallback if either classification call is unavailable. */
async function chooseProgressiveVisual(
  client: OpenAI,
  beat: Beat,
  fallback: ProgressiveVisualKind,
  sequence: number,
): Promise<{ kind: ProgressiveVisualKind; costUsd: number; spec?: BeatVisualSpec; form?: VisualForm }> {
  /*
   * DO NOT PAY FOR A CLASSIFICATION WHOSE ANSWER IS ALREADY DECIDED.
   *
   * When the provisional plan reserved this beat for the sandbox, the branch below returns
   * `fallback` unchanged no matter what the classifier says — the comment there explains why, and
   * it is correct. But the two model calls still ran first: `planBeatVisual` then `direct`, both
   * sequential, both on the critical path to first play, and both discarded.
   *
   * `visualKindFor` makes "react-animation" the default for prompted lectures, so this was the
   * COMMON case, not an edge one. Returning early removes two round trips per animated beat while
   * changing no decision the pipeline would have made — the chosen kind is identical either way.
   */
  /*
   * EXCEPT THE FIRST BEAT. Its title is forced to the bare topic ("1857 War"), so the plan's keyword
   * rules can never match it and it always fell through to an animation — the board most likely to
   * be refused (a history topic drew a light bulb) and the one that sets the whole lecture's first
   * impression. It is worth the two calls (~1.5 s, ~$0.01) to let the director choose from what the
   * beat actually teaches: a diagram for history, an animation for an algorithm.
   */
  /*
   * AND EXCEPT A BEAT THAT IS PLAINLY A CHART.
   *
   * The sandbox has no axes primitive — its shape vocabulary is circle/rect/hexagon/line/chain/
   * leaf/droplet — so a beat about two quantities has to FAKE a coordinate system out of `line`
   * shapes and arrow glyphs. That is what produced the reported board: a corner bracket where the
   * axes should be, a stray ">" floating mid-canvas, a rotated y-label written over the subtitle,
   * an arrow pointing into blank space, and no fitted line at all on a board titled "Linear
   * Regression".
   *
   * `plotBoard` exists precisely for this and derives its axes, ticks and scales from the data
   * (lib/plotSpec.ts) — LiveSketch's own comment says a plot beat should never be hand-drawn SVG.
   * Letting the director see these beats costs two calls on the few beats that look quantitative,
   * and nothing on the rest, which keeps the latency win for ordinary animated beats.
   */
  const opening = sequence === 0;
  // Title, on-screen points and the narration's opening — the title alone often only names the topic
  // (lib/quantitativeBeat.ts has the board that proved it). QUANTITATIVE_BEAT is kept as the floor.
  const quantitative = QUANTITATIVE_BEAT.test(beat.title) || looksQuantitative(beat);
  if (fallback === "react-animation" && !opening && !quantitative) {
    return { kind: fallback, costUsd: 0 };
  }
  // A code beat was chosen because the student asked for code on an implementation beat; letting a
  // classifier redraw it as a diagram is exactly how the code never reached the board.
  if (fallback === "code") return { kind: fallback, costUsd: 0 };

  try {
    const visual = await planBeatVisual(client, beat);
    if (!visual.spec) return { kind: fallback, costUsd: visual.costUsd };
    const selected = await direct(client, specToBrief(visual.spec));
    const board = selected.plan?.board;
    const chosen = { spec: visual.spec, form: selected.plan?.form, costUsd: visual.costUsd + selected.costUsd };
    if (!board) return { kind: fallback, ...chosen };
    // A planned animation was only offered to the director because its title names a chart. Only a
    // PLOT answer may take the animation away; any other answer keeps the sandbox the plan chose.
    // Without this, "regression", "slope" and "vs" were enough to turn most of a lecture into charts.
    if (fallback === "react-animation" && quantitative && board !== "plotBoard") return { kind: fallback, ...chosen };
    // (The "fallback is already react-animation" case is handled by the early return above, before
    // these two calls are made at all — it used to be checked here, after paying for both.)
    // A broad technical topic can make every visual specification mention "connections", causing
    // an independent per-beat classifier to turn definitions, benefits and recaps into the same ELK
    // network. Structure is accepted only when the beat title itself says relationships/stages are
    // the teaching object; otherwise the varied content-aware provisional plan wins.
    // The guard stops every beat of one lecture collapsing into the same diagram; with a single
    // opening beat there is nothing to collapse, and its title is the bare topic, which would
    // always fail the test.
    if (!opening && board === "structureScene" && !/\b(?:how .* works?|architecture|pipeline|cycle|state machine|workflow|flow|hierarchy|components?|stages?|sequence)\b/i.test(beat.title)) {
      return { kind: fallback, ...chosen };
    }
    // Morph authoring needs inline before/after geometry, which this asynchronous filler does not
    // invent. The sandbox is the full engine's safe live-animation choice for transformations.
    const kind = board === "morph" ? "react-animation" : PROGRESSIVE_KIND_FOR_BOARD[board];
    return { kind, ...chosen };
  } catch (cause) {
    console.error(`[progressive-worker] visual direction failed for ${beat.id}:`, cause);
    return { kind: fallback, costUsd: 0 };
  }
}

function premiumPlaceholder(beat: Beat, kind: ProgressiveVisualKind): DrawScript {
  // What the student hears and reads — never `teacherMove`, which is a stage direction. Briefed on
  // "spark curiosity", the generator drew a light bulb (lib/boardBrief.ts).
  const brief = boardBriefFor(beat);
  const common = { caption: beat.title, durationMs: beat.draw?.durationMs ?? 45_000, surface: "paper" as const };
  if (kind === "react-animation") return { ...common, ops: [{ kind: "reactAnimation", teachingPoint: brief, at: 0, endAt: 1 }] };
  if (kind === "blackboard") return { ...common, ops: [{ kind: "chalkBoard", boardBrief: brief, at: 0, endAt: 1 }] };
  if (kind === "manim") return { ...common, ops: [{ kind: "manimScene", sceneBrief: brief, at: 0, endAt: 1 }] };
  if (kind === "structure") return { ...common, ops: [{ kind: "structureScene", structureBrief: brief, at: 0, endAt: 1 }] };
  if (kind === "plot") return { ...common, ops: [{ kind: "plotBoard", plotBrief: brief, at: 0, endAt: 1 }] };
  if (kind === "equation") return { ...common, ops: [{ kind: "equationBoard", equationBrief: brief, at: 0, endAt: 1 }] };
  if (kind === "code") return { ...common, ops: [{ kind: "codeBoard", codeBrief: brief, at: 0, endAt: 1 }] };
  return beat.draw ?? fallbackDraw(beat.title, beat.points, common.durationMs);
}

/**
 * How long a board may spend being refined when NOTHING IS PLAYING YET.
 *
 * The opening beats are the whole of the student's wait: playback starts only once
 * `starterBeatCount` beats are enriched, and `[timing] kind=premium` has measured single boards at
 * 66-206 s inside the refine loop. Every later beat is built behind a beat that is already playing,
 * so it keeps the full budget and loses nothing.
 *
 * The loop keeps the best-scoring board it has when the clock stops, so this lowers the ceiling on
 * polish for the first boards rather than risking a blank one.
 */
/**
 * The model that draws the OPENING beats' boards, whatever else is configured.
 *
 * The start of a lecture waits on these boards alone, and per attempt the models measured Luna
 * ~14 s, Terra ~29 s, Sol ~44 s: the measured 114 s wait was beat 2 drawn by Terra. With model
 * rotation on for comparison, the opening beats are exempt; later beats, built while the student is
 * already watching, keep the rotation.
 */
const STARTER_ANIMATION_MODEL = process.env.PROGRESSIVE_STARTER_ANIMATION_MODEL ?? "gpt-5.6-luna";

const STARTER_REFINE_BUDGET_MS = Math.max(
  10_000,
  Number(process.env.PROGRESSIVE_STARTER_REFINE_BUDGET_MS ?? 20_000),
);

async function fillPremium(
  client: OpenAI,
  beat: Beat,
  kind: ProgressiveVisualKind,
  hasSource: boolean,
  animationIndex = 0,
  /** True while this beat is one the student is actively waiting on. */
  blocksPlayback = false,
  /** The model this beat's animation tier calls for (lib/animationTier.ts); absent → rotation or default. */
  tierModel?: AnimationModel,
  /** The beat's own document text and pages, so a code board can quote the student's code verbatim. */
  source?: { text: string; images: ContentPart[]; request: string },
  /**
   * The beat's own source for an animated board — text, printed figure labels, caption, the
   * figure's crop, and whether the lesson is strict. Before this the animation generator was given
   * no source at all and drew the subject from general knowledge.
   */
  grounding?: BeatSourceGrounding,
  /** Listings earlier code boards already showed — a new code board must not repeat them. */
  priorCode?: string[],
  /** What this lecture has already pictured (lib/lecturePictures.ts). */
  lecture?: LectureMemoryOption,
) {
  if (!process.env.OPENAI_API_KEY) return { success: false, costUsd: 0, error: "OPENAI_API_KEY is not set." };
  if (kind === "react-animation" && process.env.REACT_ANIMATIONS_ENABLED !== "1") return disabled(kind);
  if (kind === "blackboard" && process.env.BLACKBOARD_GEN_ENABLED !== "1") return disabled(kind);
  if (kind === "manim" && process.env.MANIM_RENDER_ENABLED !== "1") return disabled(kind);
  // The source travels under the shared contract (lib/sourceGrounding.ts), keyed by beat id.
  const animationOptions: ReactAnimationFillOptions = {
    animationIndexOffset: animationIndex,
    refineTimeBudgetMs: blocksPlayback ? STARTER_REFINE_BUDGET_MS : undefined,
    // An opening board gets every free gate but no refine call: the student is waiting on it.
    ...(blocksPlayback ? { blocksPlayback: true } : {}),
    ...(blocksPlayback
      ? { model: { id: STARTER_ANIMATION_MODEL, label: animationModelLabel(STARTER_ANIMATION_MODEL) ?? STARTER_ANIMATION_MODEL } }
      : tierModel
        ? { model: tierModel }
        : {}),
    ...(grounding ? { sourceByBeatId: { [beat.id]: grounding } } : {}),
    ...(lecture ? { lecture } : {}),
  };
  const stats = kind === "react-animation"
    ? await fillReactAnimationOps(client, [beat], animationOptions)
    : kind === "blackboard"
      ? await fillBlackboardOps(client, [beat], hasSource)
      : kind === "manim"
        ? await fillManimSceneOps(client, [beat])
        : kind === "structure"
          ? await fillStructureSceneOps(client, [beat])
          : await fillSpecBoardOps(client, [beat], {
              ...(source
                ? {
                    sourceByBeatId: new Map([[beat.id, source.text]]),
                    imagesByBeatId: new Map([[beat.id, source.images]]),
                    requestByBeatId: new Map([[beat.id, source.request]]),
                  }
                : {}),
              ...(priorCode?.length ? { priorCodeByBeatId: new Map([[beat.id, priorCode]]) } : {}),
            });
  return {
    success: stats.filled > 0,
    costUsd: stats.costUsd,
    error: stats.issues[0] ?? (stats.filled > 0 ? null : `${kind} enrichment was unavailable.`),
    animation: kind === "react-animation" ? (stats as ReactAnimationFillStats).timings?.[0] : undefined,
  };
}

function disabled(kind: ProgressiveVisualKind) {
  return { success: false, costUsd: 0, error: `${kind} generation is disabled; retained the live SVG fallback.` };
}

/**
 * TEACHER MODE (lib/teach, owner 2026-12-09): one board of a canvas lecture written again with the teacher's
 * instruction, through the same writer, checks and narration as when it was first made. The board's plan entry
 * (its script) is revised first by the caller (app/api/teach/lessons/[id]/edit). Returns the new board's doc.
 */
export async function rewriteCanvasBoard(userId: string, sessionId: string, sequence: number, feedback: string[]): Promise<ProgressiveBeatDoc | null> {
  const session = await requiredSession(userId, sessionId);
  if (session.boardEngine !== "canvas") throw new Error("Only lessons made on the lesson board can be edited.");
  const existing = await progressiveBeat(sessionId, sequence);
  await generateCanvasBoard(session, sequence, (existing?.revision ?? 0) + 1, existing, undefined, { feedback });
  return progressiveBeat(sessionId, sequence);
}

/**
 * A board the teacher added in the studio chat (lib/teach/lessonChat.ts): its plan entry is already in the session at
 * `sequence`; it is written fresh (no earlier board at that place is reused), with the teacher's words as feedback.
 */
export async function writeNewCanvasBoard(userId: string, sessionId: string, sequence: number, feedback: string[]): Promise<ProgressiveBeatDoc | null> {
  const session = await requiredSession(userId, sessionId);
  if (session.boardEngine !== "canvas") throw new Error("Only lessons made on the lesson board can be edited.");
  await generateCanvasBoard(session, sequence, 1, null, undefined, { feedback });
  return progressiveBeat(sessionId, sequence);
}

async function maybeFinalize(userId: string, sessionId: string): Promise<void> {
  const session = await requiredSession(userId, sessionId);
  if (session.status === "complete" || session.status === "failed" || session.plan.length === 0) return;
  const docs = await progressiveBeats(sessionId);
  const beatsBySequence = new Map(docs.filter((doc) => doc.beat && doc.enrichmentState === "ready").map((doc) => [doc.sequence, doc]));
  if (session.plan.some((_, sequence) => !beatsBySequence.has(sequence))) return;
  const finalizing = { ...session, status: "finalizing" as const, error: null };
  await replaceProgressiveSession(finalizing);
  try {
    const input = await progressiveInput(session);
    const ordered = session.plan.map((_, sequence) => beatsBySequence.get(sequence)?.beat).filter((beat): beat is Beat => Boolean(beat));
    const archived = await archiveLecture({
      lectureId: sessionId,
      userId,
      topic: session.topic,
      sourceType: session.sourceType,
      mode: session.mode,
      beats: ordered,
      learnerProfile: input.learnerProfile,
      sourceDocument: input.suprnotes,
    });
    await replaceProgressiveSession({ ...finalizing, status: "complete", lectureId: archived.lectureId });
    // Playback/history are already available because archiveLecture durably wrote the JSON first.
    // Keep the queue message locked until every eligible Manim MP4 has nevertheless been attempted,
    // so a worker shutdown cannot silently abandon the video portion after acknowledging success.
    await archived.finishVideos().catch((error) => {
      console.error(`[progressive-worker] video archive failed for ${sessionId}:`, error);
    });
  } catch (error) {
    await failSession(finalizing, error);
    throw error;
  }
}

async function requiredSession(userId: string, sessionId: string): Promise<ProgressiveLectureSessionDoc> {
  const session = await progressiveSession(userId, sessionId);
  if (!session) throw new Error("Progressive lecture session was not found.");
  return session;
}

async function failSession(session: ProgressiveLectureSessionDoc, error: unknown): Promise<void> {
  await replaceProgressiveSession({ ...session, status: "failed", error: messageFor(error).slice(0, 500) }).catch(() => {});
}

/**
 * The source material one beat is allowed to see.
 *
 * WHY SCOPING MATTERS MORE THAN IT LOOKS. Only the suprnotes branch below ever narrowed to the
 * beat's own blocks; `context`, `transcript` and `focus` were pushed whole for every beat and the
 * result truncated at 18 000 characters. Two things follow, and both were visible in the output:
 *
 *   1. Every beat was handed the ENTIRE document, so a beat about page 9 read pages 1-4 first and
 *      wrote about them — the lecture drifted back toward the opening pages instead of advancing.
 *   2. Truncation is positional, so on a long PDF the later pages were simply absent. A beat
 *      planned from page 15 could be written from material that never mentioned page 15.
 *
 * Scoping by the planner's own `sourceBlockIds` fixes both: the beat sees its pages, in full,
 * within budget. The unscoped text stays as the fallback for a topic-only lecture, which has no
 * blocks to scope to.
 */
function sourceContext(input: ProgressiveLectureInput, sourceBlockIds?: string[], strict = isStrictSource(input.sourceScope)): string {
  /*
   * The beat's own pages lead. `focus` (the student's question) is always included — it is short
   * and it is the one piece of context every beat needs — while the full-document text is used
   * only when there is nothing more specific, so it can no longer crowd out the beat's own pages.
   */
  const scopedDocument = cleanSourceText(scopedDocumentText(input, sourceBlockIds));
  // The dragged area leads every beat's context: it is what the lecture is ABOUT. (It used to be
  // dropped as soon as a beat had blocks of its own, since it travels as `transcript`.)
  const selected = selectionSection(input);
  const parts = scopedDocument
    ? [selected, input.focus, scopedDocument, input.diagramHints]
    : [selected, input.context, input.diagramHints, selected ? undefined : input.transcript, input.focus];
  if (isSuprnotesLessonInput(input.suprnotes)) {
    const selected = new Set(sourceBlockIds ?? []);
    const scoped: SuprnotesLessonInput = selected.size > 0
      ? {
          ...input.suprnotes,
          contentBlocks: (input.suprnotes.contentBlocks ?? []).filter((block) => selected.has(block.id)),
          assets: (input.suprnotes.assets ?? []).filter((asset) => (asset.sourceBlockIds ?? []).some((id) => selected.has(id))),
        }
      : input.suprnotes;
    /*
     * A beat with blocks of its own gets ITS source only: its blocks (with their roles) and its
     * figures' captions — not the whole-document plan twice over, the generation directives or the
     * vision model's descriptions presented as source (lib/suprnotes.ts compactBeatSource).
     */
    parts.push(compactSuprnotesForPrompt(scoped, { scope: selected.size > 0 ? "beat" : "document", strict }));
  } else if (input.suprnotes) parts.push(JSON.stringify(input.suprnotes));
  return parts.filter((part): part is string => typeof part === "string" && Boolean(part.trim())).join("\n\n").slice(0, 18_000);
}

/**
 * The beat's source for its animated board, with the figure cropped from its page when the page
 * image is in reach.
 *
 * Read from the beat's own document, where the script step stored it — no second load of the input
 * on the path to the first board. A beat written before that field existed rebuilds it once from
 * the input (one blob read, only for those beats).
 */
async function boardSourceFor(session: ProgressiveLectureSessionDoc, planned: ProgressiveBeatPlan, doc: ProgressiveBeatDoc): Promise<BeatSourceGrounding | undefined> {
  let grounding = doc.sourceGrounding;
  let figure = doc.sourceFigure;
  if (!grounding && session.sourceType !== "prompt" && planned.sourceBlockIds?.length) {
    try {
      const rebuilt = beatSourceFor(await progressiveInput(session), session, planned);
      grounding = rebuilt.grounding ?? undefined;
      figure = rebuilt.figure;
    } catch (cause) {
      console.error(`[progressive-worker] beat=${doc.beat?.id} could not rebuild its source:`, cause);
    }
  }
  if (!grounding) return undefined;
  const figureImage = figure ? await cropSourceFigure(figure) : undefined;
  return figureImage ? { ...grounding, figureImage } : grounding;
}

/** Longest side of a figure crop handed to the board model: legible labels, bounded payload. */
const FIGURE_CROP_MAX_PX = 1024;

/**
 * THE SOURCE'S OWN FIGURE, as an image the board can redraw.
 *
 * Cropped from the page image parse-pdf already rendered (the in-process page store — a miss is
 * ordinary and silent, exactly as for the script's page images) to the figure's box grown by 8%,
 * with @napi-rs/canvas, which parse-pdf already uses for the same job. No model call and no new
 * dependency; a decode, a crop and a JPEG encode take milliseconds.
 */
async function cropSourceFigure(figure: NonNullable<ProgressiveBeatDoc["sourceFigure"]>): Promise<string | undefined> {
  const page = getDocumentImages(figure.documentId)?.pages.find((candidate) => candidate.pageNumber === figure.pageNumber);
  const base64 = page?.dataUrl.match(/^data:image\/[a-z+.-]+;base64,(.+)$/i)?.[1];
  if (!base64) return undefined;
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const image = await loadImage(Buffer.from(base64, "base64"));
    const rect = expandedCropRect(figure.bbox, image.width, image.height, 0.08);
    if (rect.width < 24 || rect.height < 24) return undefined;
    const scale = Math.min(1, FIGURE_CROP_MAX_PX / Math.max(rect.width, rect.height));
    const width = Math.max(1, Math.round(rect.width * scale));
    const height = Math.max(1, Math.round(rect.height * scale));
    const canvas = createCanvas(width, height);
    const context = canvas.getContext("2d");
    // White under the crop, so a transparent page render does not turn into a black JPEG.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height);
    // Quality is 0-100 in @napi-rs/canvas (see the note in app/api/parse-pdf/route.ts).
    return `data:image/jpeg;base64,${canvas.toBuffer("image/jpeg", 85).toString("base64")}`;
  } catch (cause) {
    console.error(`[progressive-worker] figure crop failed for page ${figure.pageNumber}: ${cause instanceof Error ? cause.message : "unknown error"}`);
    return undefined;
  }
}

/**
 * The text of just the blocks this beat was planned from, or "" when there are none.
 *
 * Returning "" rather than the whole document is deliberate: a beat with no blocks is a topic-only
 * beat, and the caller falls back to the unscoped text for exactly that case. Silently widening to
 * the full document here would reintroduce the drift this function exists to stop.
 */
/**
 * The code every OTHER board of this lesson has put on screen — earlier and later, since boards
 * ahead of the student are generated in parallel. Without it each code board was written alone and
 * a "while loop" lesson showed the same count-to-five listing on three or four boards.
 */
async function otherCodeFor(sessionId: string, sequence: number): Promise<string[]> {
  const docs = await progressiveBeats(sessionId);
  return docs
    .filter((doc) => doc.sequence !== sequence)
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap((doc) => doc.beat?.draw?.ops ?? [])
    .map((op) => (op.kind === "codeBoard" ? (op.spec as { code?: unknown } | undefined)?.code : undefined))
    .filter((code): code is string => typeof code === "string" && code.trim().length > 0);
}

/**
 * The lecture's picture memory for a board: keyed by the session, with the pictures every OTHER
 * saved board of it was built on — so a subtopic's later pass builds on its picture, and a new
 * subtopic never pictures the same thing again, even when another process drew the earlier board.
 */
async function lectureMemoryFor(sessionId: string, sequence: number): Promise<LectureMemoryOption> {
  const docs = await progressiveBeats(sessionId);
  const codes = docs
    .filter((doc) => doc.sequence !== sequence)
    .flatMap((doc) => doc.beat?.draw?.ops ?? [])
    .map((op) => (op.kind === "reactAnimation" ? op.code : undefined));
  return { key: `session:${sessionId}`, earlier: picturesFromBoardCodes(codes) };
}

async function codeBoardSource(session: ProgressiveLectureSessionDoc, sourceBlockIds?: string[]) {
  const input = await progressiveInput(session);
  return {
    text: sourceContext(input, sourceBlockIds, isStrictSource(input.sourceScope)),
    images: beatPageImages(input, sourceBlockIds),
    request: codeRequestText(input).trim(),
  };
}

/**
 * The uploaded pages this beat is built from, as images for the model.
 *
 * `documentId` was accepted by the route and never read, so every beat of a PDF lecture was written
 * from extracted text alone — and a scanned PDF has none: "tree del.pdf" (0 characters of text)
 * produced a lecture that knew nothing of its pages. The page images parse-pdf already rendered are
 * attached instead: the beat's own pages when its blocks say which, otherwise every page.
 *
 * A miss is silent and ordinary — the store is in-process memory with a 45-minute life
 * (lib/pageImageStore.ts), so a restarted server, or a worker running in another process, writes
 * the beat from text as before.
 */
function beatPageImages(input: ProgressiveLectureInput, sourceBlockIds?: string[]): ContentPart[] {
  const stored = getDocumentImages(input.documentId);
  if (!stored || stored.pages.length === 0) return [];
  const wanted = new Set(sourceBlockIds ?? []);
  const blocks = isSuprnotesLessonInput(input.suprnotes) ? input.suprnotes.contentBlocks ?? [] : [];
  const pageNumbers = new Set(
    blocks.filter((block) => wanted.has(block.id) && typeof block.pageNumber === "number").map((block) => block.pageNumber as number),
  );
  const pages = pageNumbers.size > 0 ? stored.pages.filter((page) => pageNumbers.has(page.pageNumber)) : stored.pages;
  const shown = pages.length > 0 ? pages : stored.pages;
  // The crop the student dragged goes in after its page, labelled as the subject by
  // buildImageParts. It used to be passed as [] — the beat writer saw whole pages only.
  const shownPages = new Set(shown.map((page) => page.pageNumber));
  const regions = stored.regions.filter((region) => shownPages.has(region.pageNumber));
  return buildImageParts(shown, regions, stored.unit);
}

function scopedDocumentText(input: ProgressiveLectureInput, sourceBlockIds?: string[]): string {
  const document = input.suprnotes;
  if (!isSuprnotesLessonInput(document)) return "";
  return scopedBlockText(document.contentBlocks ?? [], sourceBlockIds);
}


function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : "Progressive lecture generation failed.";
}

/** The listing on a beat's code board, if it has one. */
function codeOnBoard(beat: Beat): string | null {
  const op = beat.draw?.ops.find((item) => item.kind === "codeBoard");
  const code = (op?.spec as { code?: unknown } | undefined)?.code;
  return typeof code === "string" && code.trim() ? code : null;
}

/** Empty a beat's code board so it can be regenerated, or (`failed`) so it is never shown. */
function clearCodeBoard(beat: Beat, failed = false, reason = "repeated another board's code"): void {
  for (const op of beat.draw?.ops ?? []) {
    if (op.kind !== "codeBoard") continue;
    const board = op as { spec?: unknown; status?: string; error?: string };
    delete board.spec;
    if (failed) {
      board.status = "failed";
      board.error = reason;
    } else {
      delete board.status;
      delete board.error;
    }
  }
}

