"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { HudCorners, type PageName } from "@/components/hud/HudKit";
import { LessonPlayer } from "@/components/LessonPlayer";
import { DotAvatar } from "@/components/avatar/DotAvatar";
import { LectureSummarySlide } from "@/components/LectureSummarySlide";
import { MindMapView } from "@/components/MindMapView";
import type { MindMap } from "@/lib/mindMap";
import type { LectureSummary } from "@/lib/lectureSummary";
import { BlindLessonPlayer } from "@/components/BlindLessonPlayer";
import { type DesignProgress } from "@/components/design/LessonDesignMode";
import { LessonBuildScreen } from "@/components/design/LessonBuildScreen";
import { applyDiagnostic, conceptMap, emptyProfile, hasEnoughSignal, learnerInstruction, profileSummary, resolveDepth, DEPTH_NAMES, type ConceptMapEntry, type DepthLevel, type LearnerProfile } from "@/lib/learnerProfile";
import { cardChecksVoiceLine, verdictNote, verdictOfAnswer, verdictVoiceLine, type AnswerVerdict } from "@/lib/planningFeedback";
import { personaForPrompt, profileHasSignal, snapshotFrom, type LearnerMemory } from "@/lib/learnerModel";
import { PLAN_CHOICES, planMessage, shouldAddVoiceLine } from "@/lib/planningTranscript";
import { openingSentence, topicKeywords } from "@/lib/beatPresentation";
import { warmNarration } from "@/lib/useNarrationPrefetch";
import { splitNarrationSentences } from "@/lib/voice";
import { LearnerMemoryPanel } from "@/components/memory/LearnerMemoryPanel";
import { DEPTH_OPTIONS, openingQuestion, wantsToStart } from "@/lib/diagnosticPrompt";
import { ALL_NEW, cardQuestions, GOAL_TAB, gradeCard, MEANING_TAB, markOf, matchSpokenParts, NOT_SURE, profileFromIntake, readParts, typedParts, type CardExtra, type CheckOutcome, type IntakePart, type PartMark } from "@/lib/intake";
import { TEACH_TAB_PREFIX, teachingChoices, withPracticeQuestion, type TeachingChoice, type TeachingQuestion } from "@/lib/teachingQuestions";
import { QuestionCard } from "@/components/planning/QuestionCard";

/** The intake card's state (lib/intake.ts): the parts, which are ticked, each check's pick, the open tab. */
/**
 * The planning card's state. A typed prompt's card also carries `meaning` (which one of an ambiguous
 * topic), `goal` (what the student wants from it) and `loadingParts` while the parts are written.
 */
type IntakeState = { stage: "loading" | "card"; parts: IntakePart[]; known: string[]; answers: Record<string, string>; tab: string; allNew?: boolean; other?: string; meaning?: CardExtra | null; meaningAnswer?: string; goal?: CardExtra | null; goalAnswer?: string; loadingParts?: boolean; teaching?: TeachingQuestion[]; teachingAnswers?: Record<string, string[]>; loadingTeaching?: boolean };
import { profileLevelForTopic } from "@/lib/learnerBasics";
import { buildStudentCard } from "@/lib/studentCard";
import { buildTeachingPolicy, policyForVoice } from "@/lib/teachingPolicy";
import { AdhdLessonPlayer } from "@/components/AdhdLessonPlayer";
import { DyslexiaLessonPlayer } from "@/components/DyslexiaLessonPlayer";
import { TestWrittenView } from "@/components/TestWrittenView";
import { TestOralView } from "@/components/TestOralView";
import { TestResultsView } from "@/components/TestResultsView";
import { slideReview, type SlideReview } from "@/lib/testReview";
import { type TrackMeta } from "@/components/hud/tracks";
import { useAuth } from "@/components/auth/AuthGate";
import { trackForProfile, isAdhdLearner } from "@/lib/adhd/gate";
import { getSpeechRecognition, type SpeechRecognitionLike } from "@/lib/speech";
import { matchSpokenAnswer } from "@/lib/spokenAnswer";
import { learnerContextForPrompt, learnerProfileView } from "@/lib/learnerProfileView";
import { takePendingBrief, type CapturedDocument, type PracticeReview } from "@/lib/pendingBrief";
import type { PlannerResult } from "@/lib/planner/types";
import { GrowText } from "@/components/planning/GrowText";
import { clearKeptChat } from "@/components/planner/keep";
import { ChatPlanner } from "@/components/planner/ChatPlanner";
import { chatPlannerOn } from "@/components/planner/switch";
import { WrapUpChat, type WrapUpSaved } from "@/components/wrapup/WrapUpChat";
import { lectureParts, type WrapUpAction } from "@/lib/wrapup/wrapup";
import { afterItems, chatOfLecture, lectureItem, saveToChat } from "@/lib/chats/client";
import { newChatId } from "@/lib/chats/types";
import { toBrief, toLearnerParts, toTeachingChoices, withFocusChoice, withFocusInBrief } from "@/lib/planner/worksheet";
import { cardTeachingChoices } from "@/lib/planner/card";
import { sanitizeBrief } from "@/lib/lessonIntent";
import { reviewFocus, reviewOutline } from "@/lib/practiceReview";
import { savePendingCurriculum } from "@/lib/pendingTopic";
import { NotesPdfButton } from "@/components/canvas/NotesPdfButton";
import { PastPaperPractice } from "@/components/courses/PastPaperPractice";
import { PracticeExam, practiceExamOn, type PracticePreset } from "@/components/practice/PracticeExam";
import { boardTitles, courseSource, lectureSource, sheetPlan, type CourseSpecLike } from "@/lib/practice/source";
import type { AskedNote } from "@/components/canvas/LessonNotesPanel";
import type { CurriculumLessonRequest } from "@/lib/curriculum/lessonSpec";
import type { DocumentPage, NormalisedRect, PageSelection } from "@/components/upload/PageSelector";
import { PageStack } from "@/components/upload/PageStack";
import { PageStackSkeleton } from "@/components/upload/PageStackSkeleton";
import { VoicePromptButton } from "@/components/upload/VoicePromptButton";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronLeft, ChevronUp, ClipboardCheck, FileText, Layers, Loader2, Mic, MicOff, Pause, Play, RotateCcw, Sparkles, X } from "lucide-react";
import { isPointingPhrase, looksLikeTitle, subjectFromTranscript } from "@/lib/pdfFocus";
import { DOCUMENT_LIMITS } from "@/lib/documentLimits";
import { documentLectureTitle, lectureSubject } from "@/lib/lectureSubject";
import { firstPageTitle } from "@/lib/sectionTitle";
import { isQuestionAboutFile } from "@/lib/planPrompt";
import { buildDocumentContext } from "@/lib/lessonChatContext";
import { ARIA_LIVE_VOICE, useGeminiLiveTutor } from "@/lib/useGeminiLiveTutor";
import { PLANNING_TOOLS, buildPlanningVoiceInstruction } from "@/lib/planningVoiceContract";
import type { Beat } from "@/lib/lessonContent";
import { MAX_FIXUPS, fixupPlacement, isDetourBeat, planIndexOf, withDetours, type Detour } from "@/lib/lectureDetours";
import type { LectureMode } from "@/lib/db/cosmos";
import {
  shouldIncludeCodeExamples,
  type LearnerAdaptiveSignal,
  type LearnerProfileSnapshot,
  type ProgressiveLectureSnapshot,
} from "@/lib/progressiveLectureTypes";
import { takePendingLecture } from "@/lib/pendingLecture";
import { DEMO_HARDCODED, demoLectureBeats, demoLectureTopic } from "@/lib/demo/demoLecture";
import type { TestBank, TestGradeResult } from "@/lib/testPrompt";
import { setVoiceChoice, voiceChoice, voiceField } from "@/lib/voiceChoice";
import { TEACHER_QUESTION_ID, TEACHERS, teacherQuestion } from "@/lib/teachers";
import { curriculumBoardEvidence } from "@/lib/curriculum/visualEvidence";
import { addCost, recordJsonCost, resetCostLedger, setCost } from "@/lib/costLedger";
import { LectureCostBadge } from "@/components/LectureCostBadge";
import { buildLessonInputFromMarkdown, relevantImageKeys, assetKey, type UploadedImage } from "@/lib/markdownSource";
import { isSuprnotesLessonInput, type SuprnotesLessonInput } from "@/lib/suprnotes";
import { documentSections } from "@/lib/canvas/documentContext";
import { mergeSourceDocuments } from "@/lib/mergeSourceDocuments";
import { readStreamedPages } from "@/lib/streamedPages";
import { emptySourceScope, type PdfFidelity, type SourceScope } from "@/lib/sourceScope";
import { emphasisField, emphasisFromChatPlan } from "@/lib/pdfEmphasis";
import { ingestYouTubeVideo, type VideoIngestProgress } from "@/lib/youtube/ingestVideo";
import { isVideoSource, videoTranscriptFromDocument } from "@/lib/youtube/videoSource";
import { isStrictScope, lectureSourceText } from "@/lib/strictSourceAnswers";
import {
  fallbackDocumentScopeQuestion,
  isSpecificDocumentRequest,
  isWholeDocumentRequest,
  pagesForLecture,
  shouldPlanDocumentScope,
  type DocumentPlanningOption,
  documentSectionTitles,
} from "@/lib/documentLessonPlanning";
import { addSpendTag, endSpendTag, ensureSpendTag } from "@/lib/spendTag";
import type { IntentQuestion } from "@/lib/lessonIntent";
import type { LessonBrief, SourcePack } from "@/lib/webSources";

/**
 * The "teach me anything" entry. After the user picks a mode, this asks what they want to
 * learn, starts a progressively generated lecture, then mounts the same LessonPlayer used by the
 * curated demo as soon as the opening buffer is ready. Hud-styled chat-style intro.
 */
const SUGGESTIONS = ["How vaccines work", "Why the sky is blue", "How a black hole forms", "Supply and demand", "How memory works"];

type ModeId = TrackMeta["id"];
// An early visual estimate only; the streamed outline itself has no upper subtopic limit. It gives
// the drafting progress bar a denominator, and the visible count can continue beyond it.
const ESTIMATED_SUBTOPICS = 7;
type PlanningAngleId = "standard" | "historical" | "first-principles" | "failure-case" | "analogy";
const PLANNING_ANGLES: { id: PlanningAngleId; label: string }[] = [
  { id: "standard", label: "Standard" },
  { id: "historical", label: "Historical" },
  { id: "first-principles", label: "First principles" },
  { id: "failure-case", label: "Through a failure" },
  { id: "analogy", label: "Through an analogy" },
];
const DEFAULT_LEARNER_PROFILE: LearnerProfileSnapshot = {
  expertise: "intermediate",
  depth: "balanced",
  goal: "curiosity",
  codeExamples: false,
  preferredExamples: "mixed",
  rationale: "Aria suggested a balanced lesson from the planning conversation.",
  confirmedAt: "",
};
type ScopingQuestion = {
  kind?: "scope" | "emphasis" | "fidelity" | "depth";
  question: string;
  options: DocumentPlanningOption[];
};
type PlanSafetyNet = {
  prerequisite: string;
  diagnostic: string;
  masterySignal: string;
  rescueMove: string;
  reinforceAfter: 1 | 2 | 3;
  reinforcementPrompt: string;
};
type PlanOutline = {
  scope?: "question" | "lesson";
  depth?: "quick" | "deep";
  topic: string;
  subtopics: { title: string; caption: string; reason?: string; confidence?: "low"; safetyNet?: PlanSafetyNet; scopingQuestion?: ScopingQuestion; status?: "new" | "shaky" | "known" }[];
  angle?: PlanningAngleId;
  /** The web material this outline was planned from (lib/webSources.ts). */
  research?: SourcePack;
  /** How much of the syllabus checklist the outline covers. */
  coverage?: { covered: number; total: number; missing: string[] };
};
type ClarifyQuestion = { question: string; options: string[] };
type OutlineStreamEvent =
  | { type: "thought"; text?: string }
  | { type: "status"; text?: string }
  | { type: "subtopic"; index?: number; subtopic?: PlanOutline["subtopics"][number] }
  | { type: "scoping-question"; subtopicIndex?: number; question?: string; options?: { label: string; instruction: string }[] }
  | { type: "outline"; topic?: string; scope?: PlanOutline["scope"]; depth?: PlanOutline["depth"]; subtopics?: PlanOutline["subtopics"]; costUsd?: number; research?: SourcePack; coverage?: PlanOutline["coverage"] }
  | { type: "error"; error?: string };
/** A finished course lecture checked against its lesson spec (app/api/curricula/verify). */
type CurriculumCheck = { version?: number; covered: number; total: number; missing: Array<{ n: number; text: string }>; outOfScope: string[]; accuracyIssues: string[]; passed: boolean; outcomes?: Array<{ n: number; covered: boolean; board: number; note: string; text: string }> };

type LecturePayload = {
  /** The student's chosen voice (lib/voices.ts). */
  voice?: string;
  /** A practice test's "Explain my mistakes" lecture: one board per mistake (lib/canvas/lessonRequest.ts compactLadder). */
  practiceReview?: boolean;
  topic: string;
  mood: string;
  /** What Aria read up on before planning (lib/webSources.ts): taught from, and cited on each slide. */
  webSources?: SourcePack;
  sourceType: "prompt" | "pdf" | "pptx" | "suprnotes" | "task-folder" | "youtube";
  mode: LectureMode;
  context?: string;
  diagramHints?: string;
  slideImages?: Array<{ slide: number; descriptions: string[] }>;
  suprnotes?: unknown;
  outline?: PlanOutline;
  /** Read off the rendered pages. Takes precedence over retrieval, which can only search text. */
  transcript?: string;
  /**
   * The student's own question about their upload, sent as itself.
   *
   * It used to be folded into `topic`, which is why asking "explain the formula on page 7" produced
   * a general lecture: the question arrived as a title, with nothing attached to it and nothing
   * telling the model to stay on it. The server pairs this with the matching passage — see
   * lib/pdfFocus.ts.
   */
  focus?: string;
  /**
   * Handle for the page images the parse rendered, so the lecture is written while LOOKING at the
   * document rather than at a text extraction of it.
   *
   * Only the id crosses the wire. The images themselves stay on the server (lib/pageImageStore.ts)
   * because they are several megabytes that the server produced and will consume itself moments
   * later. An id the server no longer recognises is not an error — generation falls back to text.
   */
  documentId?: string;
  /** Whether the lecture must stay strictly inside the uploaded material or may use it as a
   *  springboard — see lib/sourceScope.ts. Absent for a topic with no upload. */
  sourceScope?: SourceScope;
  /** What a chat plan asked a reference PDF lecture to stress (lib/pdfEmphasis.ts); absent otherwise. */
  emphasis?: string[];
  learnerProfile: LearnerProfileSnapshot;
  /** "What Aria thinks about this student" from earlier lessons — see personaField(). */
  learnerPersona?: string;
};

/** "Explained for an undergraduate student", "Explained for a Grade 10 student" (owner, 2026-10-17: not "Pitched for"). */
function explainedFor(level: string): string {
  const l = level.trim();
  const shown = /^(undergraduate|postgraduate|graduate|beginner|intermediate|advanced|university|college|high school|school)/i.test(l) ? l.toLowerCase() : l;
  const student = /\bstudent\b/i.test(shown) ? "" : " student";
  return `Explained for ${/^[aeiou]/i.test(shown) ? "an" : "a"} ${shown}${student}`;
}
/** The teachers this server has (/api/voices), asked once per page. */
let teachersAvailable: Promise<string[]> | null = null;
function availableTeachers(): Promise<string[]> {
  teachersAvailable ??= fetch("/api/voices", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (Array.isArray(d?.voices) ? (d.voices as Array<{ key: string }>).map((v) => v.key) : []))
    .catch(() => []);
  return teachersAvailable;
}
/** The planning card's questions with "Who would you like to learn with?" last (only with two or more teachers). */
async function withTeacherQuestion(asked: TeachingQuestion[]): Promise<TeachingQuestion[]> {
  // The Practice question is always on the card, for every subject (lib/teachingQuestions.ts withPracticeQuestion).
  const questions = withPracticeQuestion(asked.filter((q) => q.id !== TEACHER_QUESTION_ID));
  const keys = await Promise.race([availableTeachers(), new Promise<string[]>((r) => setTimeout(() => r([]), 3000))]);
  if (keys.length < 2) return questions;
  return [...questions, teacherQuestion(keys, voiceChoice()) as TeachingQuestion];
}

export function LearnPage({ go, onExit }: { go: (p: PageName) => void; onExit: () => void }) {
  const [topic, setTopic] = useState("");
  const [input, setInput] = useState("");
  const [phase, setPhase] = useState<
    "ask" | "source-mode" | "outline" | "preview" | "building" | "teaching" | "finished" | "past-papers" | "test-offer" | "practice-sheet" | "test-written" | "test-oral" | "test-results" | "error"
  >("ask");
  const [beats, setBeats] = useState<Beat[]>([]);
  /*
   * FIX-UP BOARDS (lib/canvas/fixupBoard.ts, lib/lectureDetours.ts): the plan's boards as the server sends them,
   * the fix-up boards shown after the boards whose question was answered wrongly, and each fix-up being made
   * (asked for when its board begins, so it is usually ready by the answer). `beats` is the two put together.
   */
  const plannedBeatsRef = useRef<Beat[]>([]);
  const detoursRef = useRef<Array<Detour<Beat>>>([]);
  const fixupsRef = useRef(new Map<string, Promise<Beat | null>>());
  const [detourCount, setDetourCount] = useState(0);
  const [builtTopic, setBuiltTopic] = useState("");
/**
 * What the post-generation badge is allowed to claim.
 *
 * This was a bare `number | null`, and a bare number cannot tell "this was free" apart from "we did
 * not measure this" — which is exactly how the badge came to announce $0.0000 for a PDF re-upload
 * that had just paid full price to re-parse the document. Reused and demo lectures are their own
 * states now, so neither can borrow a dollar figure that was never true of them.
 */
type BuildCost =
  /** A real generation happened and `usd` is what IT cost — not what the lecture cost. */
  | { kind: "generated"; usd: number }
  /** Served from .lecture-cache. No generation spend this time; the document was still re-read. */
  | { kind: "cached" }
  /** DEMO_HARDCODED short-circuit — no model was called at all. */
  | { kind: "demo" };
  const [buildCost, setBuildCost] = useState<BuildCost | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buildStatus, setBuildStatus] = useState("Writing the lecture script and boards");
  /**
   * Live generation progress for the design screen.
   *
   * Kept beside `buildStatus` rather than replacing it: the status prose is still what the demo and
   * pre-job phases write ("Choosing the teaching route"), and it is the fallback the design header
   * shows before the first poll returns a stage.
   */
  const [buildProgress, setBuildProgress] = useState<DesignProgress>({
    stage: "analyzing",
    stageFraction: 0,
    detail: null,
    status: "Starting",
    elapsedMs: 0,
  });
  const [buildJobId, setBuildJobId] = useState<string | null>(null);
  /**
   * The built lecture, held back until the student (or Aria's hand-off) starts it.
   *
   * The old flow jumped straight to `teaching` the instant generation finished. That is the abrupt
   * switch the design mode exists to remove: the lesson now reaches "ready", Aria announces it, and
   * the player begins on the hand-off rather than mid-sentence.
   */
  const [builtLesson, setBuiltLesson] = useState<{ beats: Beat[]; topic: string } | null>(null);
  /*
   * THE ONE-SLIDE SUMMARY, unlocked by finishing.
   *
   * Lectures no longer end on a recap beat; the crux of the whole lecture is a slide the student
   * opens when they choose — but only once they have watched the lecture to its end, because it
   * summarizes what they saw. Fetched once per lecture and kept, so reopening it is free.
   */
  const [lectureCompleted, setLectureCompleted] = useState(false);
  /**
   * Display only (UX audit 2026-12-04): where the student pressed End lesson, when it was before the last
   * board, so the end screen says "Stopped at part N of M" rather than "Lecture complete". Saves nothing.
   */
  const [stoppedAt, setStoppedAt] = useState<{ part: number; of: number } | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [lectureSummary, setLectureSummary] = useState<LectureSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  // The lecture as a mind map (components/MindMapView.tsx), offered beside the summary.
  const [mindMapOpen, setMindMapOpen] = useState(false);
  const [mindMap, setMindMap] = useState<MindMap | null>(null);
  const [mindMapLoading, setMindMapLoading] = useState(false);
  const [mindMapError, setMindMapError] = useState<string | null>(null);
  // Where the player starts when "teaching" mounts it: 0, or the slide picked in the mind map.
  const [replayStartIndex, setReplayStartIndex] = useState(0);
  /** The board opened from the test results to review a slip (lib/testReview.ts); null for any other start. */
  const [slideReviewState, setSlideReviewState] = useState<SlideReview | null>(null);
  // Slides (0-based) the student got a test question wrong on — kept after the results screen so the
  // mind map can ring them; cleared with the lecture.
  const [missedSlides, setMissedSlides] = useState<number[]>([]);
  /**
   * Mirrors `builtLesson` for the hand-off.
   *
   * The hand-off can be triggered from a timer inside the design screen, which closes over the
   * state it was created with; reading the ref means a click and an announcement racing to start
   * the same lesson cannot start it twice, because clearing the ref is what makes the second one a
   * no-op.
   */
  const builtLessonRef = useRef<{ beats: Beat[]; topic: string } | null>(null);
  const [generationProfile, setGenerationProfile] = useState<LearnerProfileSnapshot>(DEFAULT_LEARNER_PROFILE);
  const generationProfileRef = useRef<LearnerProfileSnapshot>(DEFAULT_LEARNER_PROFILE);
  const [progressiveSessionId, setProgressiveSessionId] = useState<string | null>(null);
  const [progressiveComplete, setProgressiveComplete] = useState(true);
  // A computer-science lecture: the player waits for a board whose animation is still being retried.
  const [csLecture, setCsLecture] = useState(false);
  const [progressivePlannedBeatCount, setProgressivePlannedBeatCount] = useState(0);
  const [progressiveStreamRevision, setProgressiveStreamRevision] = useState(0);
  /** Reopens of the lecture stream in a row without a successful connection, for the backoff. */
  const streamReopensRef = useRef(0);
  const lecturePlayheadRef = useRef(-1);

  // Interactive planning: ONE pre-draft gate in the main canvas (ambiguity questions if the
  // topic is genuinely ambiguous, OR topic-specific planning questions if there are real
  // pre-draft decisions worth asking about — never both, see startPlanning). Once resolved (or
  // there's nothing to ask), the outline drafts live and a side chat takes over for mid-build
  // scoping questions + freeform revise.
  const [initialAmbiguityQuestions, setInitialAmbiguityQuestions] = useState<ClarifyQuestion[]>([]);
  /*
   * WHAT THE STUDENT WANTS (lib/lessonIntent.ts): the question Aria is asking about it, if any, the
   * answers so far, and the brief they settle into. Then the web research the outline was planned
   * from (lib/webResearch.ts), which the lecture is taught from and cites on every slide.
   */
  const [intentQuestion, setIntentQuestion] = useState<IntentQuestion | null>(null);
  const intentExchangesRef = useRef<{ question: string; answer: string }[]>([]);
  const briefRef = useRef<LessonBrief | null>(null);
  /**
   * What a chat plan asked a REFERENCE PDF lecture to stress (lib/pdfEmphasis.ts): its outline gives these parts
   * about two-thirds of the boards. Set only by applyChatPlan for an attached file taught whole or on pages; empty
   * otherwise, and then no request carries it.
   */
  const emphasisRef = useRef<string[]>([]);
  const researchRef = useRef<SourcePack | null>(null);
  const [initialPlanningQuestions, setInitialPlanningQuestions] = useState<ScopingQuestion[]>([]);
  const [planningAnswers, setPlanningAnswers] = useState<Array<{ question: string; label: string; instruction: string; focus?: string | null; fidelity?: PdfFidelity; depthLevel?: DepthLevel }>>([]);
  const [documentPlanningActive, setDocumentPlanningActive] = useState(false);
  const [focusedDocumentPlanningActive, setFocusedDocumentPlanningActive] = useState(false);
  const focusedPlanningFreshRef = useRef<FreshUpload | null>(null);
  /** Free-text notes from the document-scope/emphasis chip answers, carried from
   *  submitPlanningQuestions through the outline+preview screens to the eventual build() call —
   *  see confirmLessonPlan. Cleared whenever a fresh document-scope round starts. */
  const documentPlanningNotesRef = useRef<string[]>([]);
  /**
   * Whether the lesson must stay strictly inside the uploaded material or may use it as a
   * springboard, plus how much of it to cover — asked once alongside the existing document-scope
   * question (see fallbackFidelityQuestion in lib/documentLessonPlanning.ts) and travelling
   * through the outline call and into generation exactly like learnerProfile/depth already do.
   */
  const [sourceScope, setSourceScope] = useState<SourceScope>(emptySourceScope());
  const sourceScopeRef = useRef<SourceScope>(sourceScope);
  useEffect(() => {
    sourceScopeRef.current = sourceScope;
  }, [sourceScope]);
  // The lecture worker starts as the lesson screen opens, not when the lesson is queued (owner, 2026-10-27:
  // 56 s of a four-minute wait for board 1 was the worker starting from zero).
  useEffect(() => {
    void fetch("/api/progressive-lectures/wake", { method: "POST" }).catch(() => {});
  }, []);
  const [clarifyAnswers, setClarifyAnswers] = useState<{ question: string; answer: string }[]>([]);
  /**
   * The pre-lesson conversation about what the student already knows.
   *
   * Held here rather than on the server because it is per-topic and dies with the planning session:
   * the route is stateless and takes the profile back on each turn (see mode "diagnose"). The
   * profile is what makes the lecture different for different students; `learnerDepth` is the
   * decision computed from it, and both travel on to the outline call and the lecture prompt.
   */
  const [learnerProfile, setLearnerProfile] = useState<LearnerProfile | null>(null);
  const [learnerDepth, setLearnerDepth] = useState<DepthLevel | null>(null);
  const [diagnosticQuestion, setDiagnosticQuestion] = useState<{ question: string; options: string[] } | null>(null);
  /*
   * THE INTAKE (lib/intake.ts, owner 2026-10-20): the topic's parts as chips the student marks, then
   * up to three very basic checks on the parts marked "I know this" (asked as ordinary questions on
   * the same screen, graded locally). Replaces the level question and the hard diagnostic questions.
   */
  const [intake, setIntake] = useState<IntakeState | null>(null);
  const intakeRef = useRef<(IntakeState & { topic: string }) | null>(null);
  const intakeStageRef = useRef<"loading" | "card" | null>(null);
  /** The intake fetched early (as soon as the topic is named), so the parts screen rarely waits. */
  const intakePrefetchRef = useRef<{ key: string; promise: Promise<IntakePart[]> } | null>(null);
  /** The document this planning is about (fresh from the parse; page state lags it by a tick). */
  const intakeDocRef = useRef<SuprnotesLessonInput | null>(null);
  /** What follows the intake when it is not the plan: a strict PDF builds straight away. */
  const intakeThenRef = useRef<(() => void) | null>(null);
  /** A typed prompt's card: which run it is (late answers of an earlier prompt are ignored) and its named subject. */
  const typedCardRunRef = useRef(0);
  const typedSubjectRef = useRef<Promise<string> | null>(null);
  /** Submit is in flight (a tap and a spoken "submit" arrive together). */
  const submittingCardRef = useRef(false);
  const intakeActionsRef = useRef<{ heard: (text: string) => void }>({ heard: () => {} });
  /** True while `diagnosticQuestion` IS the depth-preference question — answering it is handled
   *  locally (no model round-trip needed for a fixed set of chip options) rather than through
   *  submitDiagnosticAnswer. See startPlanning, where it is always asked first. */
  const isDepthQuestionRef = useRef(false);
  const [diagnosticExchanges, setDiagnosticExchanges] = useState<{ question: string; answer: string }[]>([]);
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  /**
   * "This is what I'm noticing" — an occasional, one-sentence aside from the model, surfaced as
   * its own chat bubble ahead of the next question (if any). Keyed with a counter rather than the
   * text itself, because unlike a question a remark can legitimately repeat similar wording turn
   * to turn ("Good, that confirms it") without that meaning it is stale.
   */
  const [diagnosticRemark, setDiagnosticRemark] = useState<{ text: string; turn: number } | null>(null);
  const diagnosticTurnRef = useRef(0);
  /** Mirrors the profile for callbacks that must not re-subscribe on every answer. */
  const learnerProfileRef = useRef<LearnerProfile | null>(null);
  /**
   * What this learner has been taught before, loaded once per session.
   *
   * The WRITE side of this already existed; without the read it was a diary nobody opened. Held in
   * a ref because it never needs to re-render anything — it exists to be folded into the
   * conversation's opening context so Aria does not re-ask what a previous lesson established.
   */
  const learnedTopicsRef = useRef<{ topic: string; depth: number; mastered: string[]; objective: string }[]>([]);
  const [outline, setOutline] = useState<PlanOutline | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  // Aria's live planning "thoughts" — one line per subtopic, streamed in as the outline call's
  // token stream completes each subtopic's reason field. Cleared whenever a new outline call starts.
  const [planThoughts, setPlanThoughts] = useState<string[]>([]);
  // Scoping questions streamed in per-subtopic, mid-build — a question about subtopic 2 can
  // arrive while subtopic 4 is still drafting (genuine engagement DURING the build, not a
  // batch review pass after the outline finishes). Cleared per new outline call, same as thoughts.
  const [planScopingQuestions, setPlanScopingQuestions] = useState<{ subtopicIndex: number; question: string; options: { label: string; instruction: string }[] }[]>([]);
  const [planAngle, setPlanAngle] = useState<PlanningAngleId>("standard");
  const planAbortRef = useRef<AbortController | null>(null);

  // Post-lecture test mode: one shared question bank feeds both written and oral modes.
  const [testBank, setTestBank] = useState<TestBank | null>(null);
  const [testLoading, setTestLoading] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<TestGradeResult[] | null>(null);
  const [testAnswers, setTestAnswers] = useState<Record<string, string> | undefined>(undefined);

  // PowerPoint upload state
  const [slideContext, setSlideContext] = useState("");
  const [diagramHints, setDiagramHints] = useState("");
  const [slideImages, setSlideImages] = useState<Array<{ slide: number; descriptions: string[] }>>([]);
  const [uploadedFile, setUploadedFile] = useState<{ name: string; slideCount?: number; kind: "pptx" | "pdf" | "suprnotes" | "task-folder" | "youtube" | "curriculum"; assetCount?: number } | null>(null);
  const [sourceDocument, setSourceDocument] = useState<unknown>(null);
  /** What the student asked about their upload, kept verbatim for the generator. */
  const [uploadFocus, setUploadFocus] = useState("");
  /**
   * What was read off the rendered pages — the region they pointed at, or the pages they chose.
   *
   * This is the content text extraction cannot reach: a formula drawn as vector strokes or a figure
   * pasted as an image is not a text object, so it never appears in contentBlocks at all.
   */
  const [ocrTranscript, setOcrTranscript] = useState("");
  /** Pages the student dragged an area on — the lesson is about that area; chat and voice are told so. */
  const [selectionPages, setSelectionPages] = useState<number[]>([]);
  /** The PDF pages the lesson was built from, when the student chose some ([] = every page). */
  const [focusPages, setFocusPages] = useState<number[]>([]);
  /**
   * Handle for the page images the parse rendered and parked server-side.
   *
   * The images themselves never come here — they are megabytes the server produced and will use
   * itself — so this is the whole of what the client carries between parsing and generation.
   */
  const [documentId, setDocumentId] = useState<string | null>(null);
  /**
   * Every page's text, including pages the student did not select.
   *
   * Separate from `sourceDocument`, which is deliberately scoped to the selection so the LECTURE
   * stays about what they chose. This exists purely so questions asked during the lecture are not
   * confined to it.
   */
  const [fullDocumentText, setFullDocumentText] = useState("");
  /** Parsed upload held at the one explicit fork: authoritative source or adaptive reference. */
  const [sourceModeStart, setSourceModeStart] = useState<{
    subject: string;
    fresh: FreshUpload;
    documentLabels: string[];
  } | null>(null);
  const sourceModeChosenRef = useRef(false);
  /** Phone photos arrive with no box to type a question in, so the source-mode screen asks: all pages, or a question. */
  const [pagesAsk, setPagesAsk] = useState<{ mode: "all" | "question"; text: string }>({ mode: "all", text: "" });

  /**
   * ARIA, OUT LOUD, FROM PLANNING UNTIL THE LECTURE IS READY.
   *
   * Lives at this level and not inside the outline screen, which is the whole point: that screen
   * unmounts the moment a plan is approved, so a session owned by it fell silent exactly when the
   * student began the several-minute wait it exists to keep them company through. LearnPage spans
   * both screens, so one socket covers the entire arc.
   *
   * The persona is fixed for a socket's life (the hook is explicit that a reconnect is the only
   * honest way to change who is talking), so it is written to cover planning AND building up front
   * rather than being swapped at the transition.
   */
  const voiceOutlineRef = useRef<PlanOutline | null>(null);
  const [voiceLines, setVoiceLines] = useState<{ role: "you" | "aria"; text: string }[]>([]);
  const voiceLinesRef = useRef<{ role: "you" | "aria"; text: string }[]>([]);
  const planningRevisionRef = useRef<string[]>([]);
  const voiceDocContext = buildDocumentContext(sourceDocument, slideContext, ocrTranscript, fullDocumentText, selectionPages);
  /** Aria's own last spoken line, used as the "question" a spoken student answer is graded
   *  against — see onTranscript below. Voice turn-taking is Gemini Live's own, not gated on
   *  diagnosticQuestion the way the text chat is, so there is no other record of what she just
   *  asked out loud. */
  const lastVoiceQuestionRef = useRef<string>("");
  /** The answer card a spoken answer picked, lit for a moment so the student sees what Aria heard. */
  const [voicePick, setVoicePick] = useState<string | null>(null);

  const planningVoice = useGeminiLiveTutor({
    voiceSurface: "planning",
    // The same Aria who teaches the lecture (lib/useGeminiLiveTutor.ts ARIA_LIVE_VOICE).
    voiceName: ARIA_LIVE_VOICE,
    // Spoken in her CLONED voice, the lecture's own (owner, 2026-11-27): Live listens and thinks, the clone
    // speaks each sentence (lib/useGeminiLiveTutor.ts clonedVoice). Zephyr only if the clone is not set up.
    clonedVoice: true,
    // The uploaded pages, as images: shared the moment the parse produces them, even if she
    // connected first. A scanned PDF has no text for the instruction below to carry.
    documentId: documentId ?? undefined,
    // Aria asks and waits here; a plain answer in the student's voice is a turn. See lib/voice/voiceGate.ts.
    gateProfile: "conversation",
    // PLANNING A PDF LESSON STARTS WITH THE MIC OFF, as its lecture does (re-test, 2026-11-25: the open mic picked
    // up Aria's own voice reading the questions). She still asks aloud; the mic button turns listening on.
    startMuted: Boolean(documentId || sourceDocument),
    topic: topic || "this lesson",
    // Read when called, never captured: the outline is revised while the session is open, and a
    // captured value would leave her discussing the draft as it stood when she started speaking.
    getBeatContext: () => {
      const current = voiceOutlineRef.current;
      if (!current?.subtopics.length) return "The plan is still being drafted.";
      return current.subtopics.map((sub, i) => `${i + 1}. ${sub.title} — ${sub.caption}`).join("\n");
    },
    systemInstruction: buildPlanningVoiceInstruction({
      topic: topic || "this lesson",
      documentContext: voiceDocContext,
    }),
    customTools: PLANNING_TOOLS,
    onCustomToolCall: async (name, args) => {
      if (name === "revise_plan") {
        const instruction = typeof args.instruction === "string" ? args.instruction : "";
        if (!instruction.trim()) return "No change was described, so nothing was revised.";
        await reviseOutline(instruction);
        return "The plan was revised and the student can see the new version.";
      }
      if (name === "approve_plan") {
        approveOutline();
        return "The plan is accepted and the lesson is being built now. Tell them in one sentence that you're preparing it.";
      }
      return `Unknown tool: ${name}`;
    },
    onBoardRequest: () => {
      // Planning and building have no board. Declared because the hook requires it; VoiceTutor does
      // the same for the same reason.
    },
    onTranscript: (role, text, final) => {
      if (!final || !text.trim()) return;
      // Remote's ref-backed list (voiceLinesRef) rather than the setState updater: the ref is what
      // the reconnect path reads, so the two must not diverge.
      const line = { role: role === "student" ? "you" as const : "aria" as const, text: text.trim() };
      const next = [...voiceLinesRef.current.slice(-40), line];
      voiceLinesRef.current = next;
      setVoiceLines(next);

      if (role === "tutor") {
        lastVoiceQuestionRef.current = text.trim();
        return;
      }

      /*
       * A SPOKEN ANSWER FEEDS THE SAME SHARED PROFILE, SILENTLY.
       *
       * Voice stays naturally voice-led — Gemini Live keeps driving its own turns exactly as
       * buildPlanningVoiceInstruction already asks it to — but every final student utterance is
       * graded in the background via the same diagnose call the text chat uses, so a question
       * answered by talking counts exactly like one answered by typing. Nothing here tells Aria
       * what to say next; submitDiagnosticAnswer's own addContext call (see its body) is what
       * keeps her from re-asking something this turn just established.
       *
       * Gated on hasEnoughSignal so voice does not keep silently grading once the diagnostic has
       * already concluded — once the lecture is being planned in earnest, an aside spoken during
       * the build is genuine conversation, not one more diagnostic turn to score.
       */
      /*
       * PREVIEW COUNTS TOO.
       *
       * This was gated on `phase === "outline"` alone, but the voice session deliberately spans
       * outline AND preview (see the effect that starts it), so everything a student said on the
       * preview screen was transcribed, stored in voiceLines, and then never graded — the profile
       * simply did not hear it. "Actually I've never done calculus" spoken while looking at the
       * lesson preview is exactly the correction that should reshape the lesson, and it was the
       * one moment the system ignored.
       *
       * `hasEnoughSignal` still stops the grading once the diagnostic has genuinely concluded, so
       * this widens WHERE speech is heard without removing the stop condition.
       */
      const planningPhase = phase === "outline" || phase === "preview";
      /*
       * ONE CONVERSATION: a spoken answer to the question on screen IS the answer to it.
       *
       * It used to be graded silently against whatever Aria had last said out loud, while the text
       * side kept its own question open — two conversations running at once. Now the question on
       * screen is the only question, Aria speaks exactly that question, and whichever way the
       * student answers, it advances the same conversation.
       */
      // The parts screen (lib/intake.ts): parts named aloud are marked; "all new" or "done" moves on.
      if (planningPhase && intakeStageRef.current === "card") {
        intakeActionsRef.current.heard(text);
        return;
      }
      // "Which one do you mean?" — answered like any other question on screen.
      const ambiguity = ambiguityQuestionRef.current;
      if (planningPhase && ambiguity && !diagnosticQuestionRef.current) {
        const meant = matchSpokenAnswer(text, ambiguity.options, lastVoiceQuestionRef.current);
        if (!meant) return;
        ambiguityQuestionRef.current = null;
        if (meant.kind === "option") {
          setVoicePick(meant.option);
          window.setTimeout(() => {
            setVoicePick(null);
            answerAmbiguityRef.current(ambiguity.question, meant.option);
          }, 650);
        } else {
          answerAmbiguityRef.current(ambiguity.question, meant.text);
        }
        return;
      }
      if (planningPhase && diagnosticQuestionRef.current && !diagnosticBusyRef.current) {
        /*
         * ONLY A REAL ANSWER ANSWERS. Any transcript used to count — a cough, a word from the room,
         * Aria's own voice echoing back as she read the question — so the level question appeared
         * and was "answered" two seconds later, before the student had touched it. A spoken answer
         * to a multiple-choice question must name one of its options; an open question needs at
         * least three words. Anything else is ignored and the question stays on screen.
         */
        /*
         * What the answer MEANT (lib/spokenAnswer.ts): a card by letter, position or in their own
         * words, "not sure", "just teach me", or a real sentence of their own. A stray word or her
         * own voice echoing back still answers nothing.
         */
        const meant = matchSpokenAnswer(text, diagnosticQuestionRef.current.options, lastVoiceQuestionRef.current);
        if (!meant) return;
        if (meant.kind === "option") {
          // The picked card lights up first, so the student sees what was heard before it moves on.
          diagnosticBusyRef.current = true;
          setVoicePick(meant.option);
          window.setTimeout(() => {
            setVoicePick(null);
            void runDiagnosticRef.current(meant.option);
          }, 650);
          return;
        }
        // Her own reply to this turn is held back by holdUnpromptedReplies (above); the next
        // question is spoken via say() — a short acknowledgement, then exactly what is on screen.
        void runDiagnosticRef.current(meant.text);
        return;
      }
      // The intake decides what they know now; a stray sentence is no longer graded on the side.
      if (planningPhase && !learnerProfileRef.current?.parts && !intakeRef.current && !hasEnoughSignal(learnerProfileRef.current ?? emptyProfile(topic))) {
        const question = lastVoiceQuestionRef.current || openingQuestion(topic);
        void submitDiagnosticAnswer(question, text.trim(), "voice");
      }
    },
    /**
     * KEEP THE SOCKET OPEN THROUGH A SILENT WAIT.
     *
     * Without this the hook ends the session after 60 seconds of student silence (IDLE_TIMEOUT_MS)
     * and caps it at five minutes regardless (MAX_SESSION_MS). Both are sensible for a session that
     * exists to answer a question and stop; both are exactly wrong here, where the student is meant
     * to be quiet while a lecture builds for several minutes. She delivered her opening line, the
     * student said nothing, and a minute later the voice was simply off.
     */
    alwaysOn: true,
    // While a question is on screen (or the next one is being chosen), Aria speaks only what she is
    // handed via say(): the question the student can see. See holdUnpromptedReplies in the hook.
    holdUnpromptedReplies: () => Boolean(diagnosticQuestionRef.current) || diagnosticBusyRef.current || Boolean(ambiguityQuestionRef.current) || Boolean(intakeStageRef.current),
    onSessionEnded: (reason) => {
      // Surfaced rather than swallowed: a dropped socket and a deliberate stop look identical on
      // screen otherwise, which is what made the idle teardown so hard to see.
      if (reason !== "user") console.warn(`[planning-voice] session ended: ${reason}`);
    },
  });

  const voiceStart = planningVoice.start;
  const voiceStop = planningVoice.stop;

  /*
   * THE QUESTION ON SCREEN IS THE QUESTION ARIA ASKS.
   *
   * The diagnose step picks each question (with its quick-answer chips); Aria's voice only speaks
   * it, after a one-sentence acknowledgement of what the student just said. Before, her voice asked
   * questions of its own while a different question sat on screen, so the student faced two
   * conversations and whichever they answered, the other went unanswered.
   */
  const diagnosticQuestionRef = useRef<{ question: string; options: string[] } | null>(null);
  /** The "which one do you mean?" question for an ambiguous topic, while it is on screen. */
  const ambiguityQuestionRef = useRef<{ question: string; options: string[] } | null>(null);
  const diagnosticBusyRef = useRef(false);
  const lastStudentAnswerRef = useRef<string>("");
  /** The grade of that answer (lib/planningFeedback.ts): praised or explained before the next question. */
  const lastVerdictRef = useRef<AnswerVerdict | null>(null);
  const spokenQuestionRef = useRef<string>("");
  /*
   * THE STUDENT CLICKED THE CARD (owner, 2026-10-24: "if I select one option Aria keeps on saying the options …
   * if the user clicks anything it means they have read the options, you don't need to speak them aloud").
   * The card run in which they clicked: Aria stops at once, and from then on asks each question without
   * reading its options out.
   */
  const cardTouchedRunRef = useRef(-1);
  /** How the student wants the lesson taught, from the card (lib/teachingQuestions.ts): for the outline and the lecture. */
  const teachingChoicesRef = useRef<TeachingChoice[]>([]);
  useEffect(() => {
    diagnosticQuestionRef.current = diagnosticQuestion;
    diagnosticBusyRef.current = diagnosticBusy;
  }, [diagnosticQuestion, diagnosticBusy]);
  useEffect(() => {
    ambiguityQuestionRef.current = !outline && !diagnosticQuestion && initialAmbiguityQuestions.length ? initialAmbiguityQuestions[0] : null;
  }, [outline, diagnosticQuestion, initialAmbiguityQuestions]);
  const voiceSay = planningVoice.say;
  const voiceLive = planningVoice.status === "live" || planningVoice.status === "drawing";
  useEffect(() => {
    // The intent question ("what do you want from this lesson?") is usually the FIRST one a typed topic
    // asks, and it was never spoken: the student met a silent screen (2026-10-18).
    const onScreen = diagnosticQuestion ?? (!outline && initialAmbiguityQuestions.length ? initialAmbiguityQuestions[0] : null) ?? (!outline ? intentQuestion : null);
    const q = onScreen?.question;
    if (!q || !voiceLive || spokenQuestionRef.current === q) return;
    spokenQuestionRef.current = q;
    const answered = lastStudentAnswerRef.current;
    // The choices are said too, short, so a student who is listening rather than reading can pick.
    const choices = (onScreen?.options ?? [])
      .filter((o) => !/^not sure$/i.test(o))
      .map((o, i) => `${String.fromCharCode(65 + i)}: ${o.split(",")[0]}`);
    voiceSay(
      (answered
        ? `The student just answered: "${answered.slice(0, 300)}". ${verdictVoiceLine(lastVerdictRef.current)} Then ask exactly this question: `
        : "Ask exactly this question, warmly and in your own voice: ") +
        `"${q}"` +
        (choices.length
          ? ` Then name the choices on screen, briefly — ${choices.join("; ")} — and ask them to pick one. Nothing else.`
          : " Nothing else."),
    );
    // Said once: the next question's answer brings its own verdict.
    lastVerdictRef.current = null;
  }, [diagnosticQuestion, initialAmbiguityQuestions, intentQuestion, outline, voiceLive, voiceSay]);

  // The parts screen is spoken too: the question, then the parts by name, so a listener can answer.
  useEffect(() => {
    intakeStageRef.current = intake?.stage ?? null;
    if (intake?.stage !== "card" || !voiceLive) return;
    const open = cardQuestions(intake).find((q) => q.id === intake.tab);
    // A tab whose options are still being written is read once they are there.
    if (open?.loading) return;
    const key = open ? `${open.id}:${open.question}` : `submit:${intake.known.join(",")}`;
    if (spokenQuestionRef.current === key) return;
    spokenQuestionRef.current = key;
    // No Submit card any more: the last answer finishes the card, so there is nothing to say here.
    if (!open) return;
    // They have clicked the card, so they are reading it: the question only, never its options read out.
    if (cardTouchedRunRef.current === typedCardRunRef.current) {
      voiceSay(open.id === "parts"
        ? `In ONE short sentence, ask which parts of ${topic} they already know. Do not read the parts out: they are on screen. Nothing else.`
        : `Ask exactly this question, in one breath: "${open.question}" Do not read the choices out: they are on screen. Nothing else.`);
      return;
    }
    voiceSay(open.id === "parts"
      ? `Ask warmly, in your own words, which parts of ${topic} they have met before. Then name the parts on screen briefly: ${intake.parts.map((p) => p.label).join("; ")}. Say they can tick the ones they know, tell you, or say it is all new. Nothing else.`
      : `Ask exactly this question, warmly: "${open.question}" Then name the choices briefly: ${open.options.filter((o) => o.label !== NOT_SURE).map((o, i) => `${i + 1}: ${o.label}`).join("; ")}. Nothing else.`);
  }, [intake, voiceLive, voiceSay, topic]);

  /*
   * WHAT ARIA ALREADY KNOWS ABOUT THIS STUDENT, from earlier lectures (lib/learnerModel.ts).
   * Loaded once; a new topic's conversation starts from the related part of it, so a returning
   * student is not asked again what they showed last time. Signed out, it is simply empty.
   */
  const learnerMemoryLoadRef = useRef<Promise<LearnerMemory | null> | null>(null);
  /** The opening line and first sentence are only worth asking for once per lecture. */
  const warmedOpeningRef = useRef(false);
  const [memoryNote, setMemoryNote] = useState<string | null>(null);
  const [buildBeats, setBuildBeats] = useState<{ beats: NonNullable<ProgressiveLectureSnapshot["beatStatus"]>; startedAt?: string } | null>(null);
  // The whole plan, for the chat to say "that's coming in part 5" before part 5 is written. Not for
  // a strict lecture: its chat is left exactly as it was.
  const chatPlannedParts = isStrictScope(sourceScope) ? undefined : buildBeats?.beats;
  /*
   * One request, shared. Planning AWAITS it rather than reading whatever has arrived: this screen
   * mounts at the moment a topic is submitted and planning starts in the same breath, so a plain
   * "fetch on mount" lost the race every time and the returning student was treated as new.
   */
  function loadLearnerMemory(): Promise<LearnerMemory | null> {
    learnerMemoryLoadRef.current ??= fetch("/api/learner-memory")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const memory = (data?.memory as LearnerMemory | undefined) ?? null;
        learnerMemoryRef.current = memory;
        return memory;
      })
      .catch(() => null);
    return learnerMemoryLoadRef.current;
  }
  /** The memory once it has arrived, for the portrait that every planning and writing step is given. */
  const learnerMemoryRef = useRef<LearnerMemory | null>(null);

  /**
   * "What Aria thinks about this student", for the models that plan the questions, draft the
   * outline, write the script and brief the boards (lib/learnerModel.ts personaForPrompt). One
   * field, spread into each request; empty until memory has loaded, and for a new student.
   */
  function personaField(): { learnerPersona?: string } {
    // Aria's portrait first (the script writer reads its "How to teach them" line), then the
    // learner profile: country, level, curriculum, subjects and how each is going
    // (lib/learnerProfileView.ts) — background, so terms and examples fit from the first lesson.
    const profileLines = learnerContextForPrompt(learnerProfileView(profile?.learner ?? null, learnerMemoryRef.current), {
      slowerPace: profile?.slowerPace,
      simplerLanguage: profile?.simplerLanguage,
      notes: profile?.notes,
      // With a learner profile the server builds the Teaching Policy, which applies pace and language.
      teachingPolicy: Boolean(profile?.learner),
    }).slice(0, 1_400);
    const block = [personaForPrompt(learnerMemoryRef.current), profileLines].filter(Boolean).join("\n\n");
    return block ? { learnerPersona: block } : {};
  }

  /**
   * Ask Aria to rewrite her portrait when there is something new to say (the server skips the
   * model call otherwise). Best effort, never awaited: the lecture does not depend on it.
   */
  function refreshPersona() {
    void fetch("/api/learner-memory/persona", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: false }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.memory) learnerMemoryRef.current = data.memory as LearnerMemory;
      })
      .catch(() => {});
  }

  /*
   * PLANNING ONLY — exactly one live session exists on this page at any moment.
   *
   * Three screens can each open a Gemini Live socket: this one while planning, LessonDesignMode
   * while the lesson builds, and LessonPlayer once teaching starts. Two of them open at once means
   * two microphones, two Arias talking over each other, and both billing.
   *
   * `building` used to be in this list, which is precisely what produced two voices: the design
   * screen mounts in that phase and opens its own session with its own persona, so this one was
   * still holding a socket while Aria was already talking through the build. The handover is at the
   * phase boundary — planning ends, the design screen takes over, and the player takes over from
   * there.
   */
  /*
   * Voice is for the questions, not the plan: once the outline is on screen the student edits it
   * by hand or in the "change it" box, and that screen shows no microphone state — an open mic
   * with nothing on screen saying so is not acceptable, so the session closes there.
   */
  /*
   * And only while a question is actually on screen: in the gap after the last answer, while the
   * plan is being drafted, an open mic transcribed the room into chat bubbles nobody asked for.
   */
  const outlineReady = Boolean(outline);
  const questionOpen = Boolean(diagnosticQuestion) || diagnosticBusy || initialAmbiguityQuestions.length > 0 || Boolean(intentQuestion) || intake?.stage === "card";
  /*
   * AND ON THE PLAN ITSELF (2026-09-29, "the voice input doesn't really work nicely while
   * planning"). The plan screen closed the mic, so the revise_plan and approve_plan tools Aria was
   * given could never be used by voice. It now stays open there too, with its state shown beside
   * the change box, and she is told the plan is up. Closed in the drafting gap as before.
   */
  // Not gated on planLoading: a revision Aria makes by voice (revise_plan) loads the plan again, and
  // closing the mic then would cut her off mid-answer.
  const planOnScreen = phase === "outline" && outlineReady;
  /*
   * The verdict on the LAST answer is said while the plan is drafted — the gap that closes the voice
   * just below — so it was cut off before a word (2026-10-18). The voice stays until she has said it
   * (or 10 s at most).
   */
  const [sayingLastVerdict, setSayingLastVerdict] = useState(false);
  const lastVerdictHeardRef = useRef(false);
  useEffect(() => {
    if (!sayingLastVerdict) return;
    if (planningVoice.speaking) lastVerdictHeardRef.current = true;
    else if (lastVerdictHeardRef.current) setSayingLastVerdict(false);
  }, [sayingLastVerdict, planningVoice.speaking]);
  useEffect(() => {
    if (!sayingLastVerdict) return;
    const cap = setTimeout(() => setSayingLastVerdict(false), 10_000);
    return () => clearTimeout(cap);
  }, [sayingLastVerdict]);
  const planningVoiceWanted = planOnScreen || (!outlineReady && (questionOpen || sayingLastVerdict));
  useEffect(() => {
    if (phase === "outline" && planningVoiceWanted) {
      void voiceStart();
      return;
    }
    voiceStop();
  }, [phase, planningVoiceWanted, voiceStart, voiceStop]);
  const announcedPlanRef = useRef<PlanOutline | null>(null);
  useEffect(() => {
    if (!planOnScreen || planLoading || !voiceLive || !outline || announcedPlanRef.current) return;
    announcedPlanRef.current = outline;
    voiceSay(
      `The draft plan is now on the student's screen: ${outline.subtopics.length} parts. In ONE short sentence, ask whether they'd like to change anything — shorter, deeper, more examples, a different focus — or build it. Do not read the plan out.`,
    );
  }, [planOnScreen, planLoading, voiceLive, outline, voiceSay]);

  /*
   * Stop ONLY on unmount — never because `stop` got a new identity.
   *
   * `useEffect(() => () => voiceStop(), [voiceStop])` looks like an unmount cleanup and is not one:
   * React runs the cleanup whenever the dependency changes, and `stop` is a useCallback over
   * `teardown`, which itself has four callback dependencies. Any of them changing killed a live
   * session mid-conversation for no reason the student could see.
   */
  const voiceStopRef = useRef(voiceStop);
  useEffect(() => {
    voiceStopRef.current = voiceStop;
  }, [voiceStop]);
  useEffect(() => () => voiceStopRef.current(), []);

  /** One object handed to both screens, so the readout cannot drift between them. */
  const voice: VoiceState = {
    status: planningVoice.status,
    speaking: planningVoice.speaking,
    muted: planningVoice.muted,
    errorMessage: planningVoice.errorMessage,
    toggleMute: planningVoice.toggleMute,
    lastLine: voiceLines.length ? voiceLines[voiceLines.length - 1] : null,
    interrupt: planningVoice.silence,
  };
  const [uploadPhase, setUploadPhase] = useState<"idle" | "reading" | "choosing" | "ready" | "error">("idle");
  /** The name of the file being read, shown while it is read (the parsed file's name arrives only after). */
  const [readingName, setReadingName] = useState<string | null>(null);
  /** A course lesson is being opened, not a file: the reading screen says so (QA report 2026-11-27: "Reading your file…"). */
  const [readingCourse, setReadingCourse] = useState(false);
  /**
   * Page-selection state. Only ever populated for PDFs/decks; every other upload path skips it
   * entirely. An ARRAY, not a single value, so more than one file can be chosen and previewed
   * together — see ingestFiles. A single-file upload is simply the length-1 case of the same
   * state, so nothing here special-cases "just one file".
   */
  type PendingSource = {
    file: File;
    kind: "pdf" | "pptx";
    pages: DocumentPage[];
    /** Whether THIS file's previews are the real pages or a reconstruction — see pagesFidelity's
     *  old doc comment; now tracked per file since a mixed PDF+deck upload can disagree. */
    fidelity: "rendered" | "approximate";
    /** Reachable via document-pages but with no renderable previews (e.g. no Python renderer on
     *  this server) — the reason is shown instead of a page stack for this file specifically. */
    unavailableReason: string | null;
    /** Chosen pages within THIS file, in the order they were chosen — same shape PageSelection
     *  always had, now one per file instead of shared. */
    selection: PageSelection;
    /** The part of a page the student dragged over, by page number, within THIS file. */
    regions: Record<number, NormalisedRect>;
    /**
     * How many pages this file has, known BEFORE all of them have rendered.
     *
     * The streaming preview route sends the count first, so the page stack can lay out the right
     * number of placeholders immediately instead of growing and reflowing as each image lands.
     */
    pageCount?: number;
  };
  const [pendingSources, setPendingSources] = useState<PendingSource[]>([]);
  const [activeSourceIndex, setActiveSourceIndex] = useState(0);
  const [pagesLoading, setPagesLoading] = useState(false);
  // True while the CHOSEN pages are being parsed — keeps the selection screen up instead of
  // falling back to the capture form.
  const [parsingPages, setParsingPages] = useState(false);
  const activeSource: PendingSource | undefined = pendingSources[activeSourceIndex];
  const pageSelection = activeSource?.selection ?? { pages: [], prompt: "" };
  /** Selection now lives on the page itself (a click in the scroller), not a separate grid — this
   *  is the one place that mutates a source's selection. Order is preserved, since the order
   *  pages were chosen in is meaningful when assembling an explanation. Always applies to the
   *  ACTIVE tab — see the tab switcher in the "choosing" phase render. */
  const togglePageSelected = useCallback((pageNumber: number) => {
    setPendingSources((current) =>
      current.map((source, index) => {
        if (index !== activeSourceIndex) return source;
        const pages = source.selection.pages.includes(pageNumber)
          ? source.selection.pages.filter((n) => n !== pageNumber)
          : [...source.selection.pages, pageNumber];
        return { ...source, selection: { ...source.selection, pages } };
      }),
    );
  }, [activeSourceIndex]);
  const setPageSelection = useCallback((updater: PageSelection | ((current: PageSelection) => PageSelection)) => {
    setPendingSources((current) =>
      current.map((source, index) => {
        if (index !== activeSourceIndex) return source;
        const next = typeof updater === "function" ? updater(source.selection) : updater;
        return { ...source, selection: next };
      }),
    );
  }, [activeSourceIndex]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  /** How far the reading of a YouTube video has got; null whenever no video is being read. */
  const [videoProgress, setVideoProgress] = useState<VideoIngestProgress | null>(null);
  /** Which minutes of a video could not be read, said on the lecture screen. Null when none, or dismissed. */
  const [videoUnreadNotice, setVideoUnreadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Second, separate hidden input for a task-folder pick (webkitdirectory forces the native picker
  // into folder-selection mode, so it must be its own <input> — it can't share fileInputRef, which
  // stays a plain single-file .pptx/.json picker exactly as it works today).
  const folderInputRef = useRef<HTMLInputElement>(null);
  const buildAbortRef = useRef<AbortController | null>(null);
  /** The last build, so "Try again" can repeat a lecture that has no planning step (see onRetry). */
  const lastBuildRef = useRef<{ t: string; approvedOutline?: PlanOutline; fresh?: FreshUpload; documentPlanningNotes: string[]; noPlanning: boolean } | null>(null);
  /** When the current build started, so elapsed time (and the remaining estimate) is real. */
  const buildStartedAtRef = useRef<number | null>(null);


  /**
   * The track comes from the learner's SAVED PROFILE, not from a picker.
   *
   * This was `TRACKS[0]` — hardcoded to Standard — which is why an account with
   * `profile.accessibility === "adhd"` or `"dyslexia"` in Cosmos still got the standard lecture.
   * The value was being written at onboarding and read by nothing.
   *
   * `trackForProfile` is the single place that maps a profile to a track (lib/adhd/gate.ts), so the
   * two vocabularies cannot drift apart. It still supplies the `mood` string handed to lecture
   * generation, so the ADHD track also changes the prompt the pipeline receives — which is intended.
   */
  const { profile } = useAuth();
  // The saved default for how much Aria teaches; a request's own words ("quickly", "in depth") win.
  const teachingPreference = profile?.teachingDepth ?? "adaptive";
  const selectedMode = trackForProfile(profile);
  /**
   * What the lesson is being built FROM, for the design tutor's opening line.
   *
   * Derived from the upload that is actually in play rather than stored, so it cannot go stale
   * against `uploadedFile` the way a second piece of state would. "pages" wins over the raw file
   * kind when a selection exists, because "the pages you picked" is the more specific true thing.
   */
  const designSourceKind: "pdf" | "pptx" | "pages" | "topic" =
    pageSelection.pages.length > 0
      ? "pages"
      : uploadedFile?.kind === "pdf"
        ? "pdf"
        : uploadedFile?.kind === "pptx"
          ? "pptx"
          : "topic";

  useEffect(() => {
    if (!progressiveSessionId) return;
    const events = new EventSource(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/events`);
    /** The lecture is complete or failed: its stream was closed on purpose and is never reopened. */
    let finished = false;
    const onSnapshot = (event: MessageEvent<string>) => {
      const snapshot = JSON.parse(event.data) as ProgressiveLectureSnapshot;
      // Every planned beat with its measured timings, for the build screen's timeline.
      if (snapshot.beatStatus) setBuildBeats({ beats: snapshot.beatStatus, startedAt: snapshot.createdAt });
      /*
       * THE LECTURE'S FIRST WORDS, SYNTHESISED WHILE THE STUDENT IS STILL WATCHING THE BUILD.
       *
       * The player's own warm-up cannot help here: it only exists once the player is mounted,
       * which is after this screen is gone. So the first beat's opening line and first sentence
       * would always be a cold /api/tts call — seconds of silence at the exact moment the lecture
       * begins. Asked for here, they are a cache hit by the time Start is pressed. Best effort.
       */
      const opening = snapshot.beats?.[0];
      if (opening?.script && !warmedOpeningRef.current) {
        warmedOpeningRef.current = true;
        // A canvas board says its script with no opening line (LessonPlayer), so only its own words are warmed.
        const canvas = opening.draw?.ops?.some((op) => (op as { kind: string }).kind === "canvasBoard");
        const bridge = canvas ? "" : openingSentence(opening.transitionIn, snapshot.topic ?? opening.title);
        void warmNarration(splitNarrationSentences(`${bridge} ${opening.script}`).slice(0, 2));
      }
      // The worker keeps a running total, so each snapshot replaces the last rather than adding.
      if (typeof snapshot.costUsd === "number") setCost("generation", snapshot.costUsd);
      setCsLecture(snapshot.subjectDomain === "cs");
      setProgressivePlannedBeatCount(snapshot.plannedBeatCount);
      setBuildStatus(snapshot.complete
        ? "Lecture saved to your history"
        : snapshot.starterReady
          ? `Playing now · ${snapshot.contiguousReadyCount}/${snapshot.plannedBeatCount} beats ready`
          : `Preparing your opening · ${snapshot.contiguousReadyCount}/${snapshot.plannedBeatCount} beats ready`);

      /*
       * THE PROGRESS BAR NOW MOVES ON REAL WORK.
       *
       * `setBuildProgress` was only ever called by the debug/fixture polling loop. On the
       * production path `build()` set it once to {stage:"analyzing", stageFraction:0} and nothing
       * touched it again, so `progressFor("analyzing", 0)` returned 0 and the bar sat pinned at its
       * 2% floor for the entire build while the one honest signal — how many beats are actually
       * finished — was formatted into a sentence and thrown away.
       *
       * Beats completed out of beats planned is the truest progress this pipeline has: each one is
       * a real unit of finished work, written by the worker only after its script AND its premium
       * visual have landed. Mapping it onto the existing stage weights keeps the stage checklist
       * meaningful rather than replacing it with a bare fraction.
       */
      const planned = Math.max(1, snapshot.plannedBeatCount);
      const done = Math.min(snapshot.contiguousReadyCount, planned);
      const fraction = done / planned;
      setBuildProgress((current) => ({
        ...current,
        // The named stage tracks what the worker is really doing: planning until the plan exists,
        // then writing/illustrating beats, then finalising once they are all in.
        stage: snapshot.plannedBeatCount === 0
          ? "analyzing"
          : snapshot.complete
            ? "finalizing"
            : fraction > 0
              ? "visuals"
              : "structuring",
        stageFraction: snapshot.complete ? 1 : fraction,
        detail: snapshot.plannedBeatCount === 0
          ? "Planning the lesson"
          : `${done} of ${planned} sections ready`,
        status: snapshot.complete ? "Finished" : "Building",
        // A real elapsed clock, so estimateRemainingMs can extrapolate honestly instead of
        // dividing by a zero that never changes.
        elapsedMs: buildStartedAtRef.current ? Date.now() - buildStartedAtRef.current : 0,
      }));
      if (snapshot.beats.length > 0) {
        // The PLAN's boards, by plan position (lib/lectureDetours.ts): fix-up boards are placed after their
        // anchors on top of them, so a snapshot never overwrites one.
        const planned = [...plannedBeatsRef.current];
        snapshot.beats.forEach((beat, index) => {
          // Progressive enrichment keeps the beat id and script stable and replaces only its
          // provisional draw payload. Apply that replacement even to the active beat: narration
          // continues from the same audio clock while the board upgrades to its sandbox version.
          // Adaptive script rewrites cannot reach the active beat because the server freezes
          // played/current plan positions before creating a new revision.
          planned[index] = beat;
        });
        plannedBeatsRef.current = planned;
        setBeats(withDetours(planned, detoursRef.current));
      }
      if (snapshot.starterReady) setPhase((current) => current === "building" ? "teaching" : current);
      if (snapshot.complete) {
        setProgressiveComplete(true);
        setBuildCost({ kind: "generated", usd: snapshot.costUsd });
        finished = true;
        events.close();
      } else if (snapshot.status === "failed") {
        setProgressiveComplete(true);
        if (snapshot.beats.length === 0) {
          setError(snapshot.error || "Progressive lecture generation failed.");
          setPhase("error");
        }
        finished = true;
        events.close();
      }
    };
    events.addEventListener("snapshot", onSnapshot as EventListener);
    events.addEventListener("stream-error", () => setBuildStatus("Reconnecting to the generation worker"));
    /*
     * A STREAM THE BROWSER GAVE UP ON IS OPENED AGAIN. EventSource retries a dropped connection on
     * its own, but a retry that meets an error answer (a proxy's 502, a 401 or 404 while the store
     * is slow) closes it for good — and then no later board ever arrived: the player sat on
     * "preparing next part" with Aria silent (2026-10-16). A closed stream of an unfinished lecture
     * is reopened after a growing wait, and at once when the browser comes back online.
     */
    let reopen: number | undefined;
    const reopenNow = () => {
      if (finished || events.readyState !== EventSource.CLOSED || reopen === -1) return;
      window.clearTimeout(reopen);
      reopen = -1;
      setProgressiveStreamRevision((revision) => revision + 1);
    };
    events.onerror = () => {
      setBuildStatus("Reconnecting to the generation worker");
      if (!finished && events.readyState === EventSource.CLOSED && reopen === undefined) {
        const wait = Math.min(15_000, 2_000 * 2 ** Math.min(3, streamReopensRef.current));
        streamReopensRef.current += 1;
        reopen = window.setTimeout(reopenNow, wait);
      }
    };
    events.addEventListener("open", () => { streamReopensRef.current = 0; });
    window.addEventListener("online", reopenNow);
    return () => {
      window.removeEventListener("online", reopenNow);
      if (reopen !== undefined && reopen !== -1) window.clearTimeout(reopen);
      events.close();
    };
  }, [progressiveSessionId, progressiveStreamRevision]);


  useEffect(() => {
    return () => {
      buildAbortRef.current?.abort();
      planAbortRef.current?.abort();
    };
  }, []);

  /*
   * Load past lessons once. Best-effort: the route returns an empty list when signed out or when no
   * database is configured, so a failure here costs personalisation and never the lesson.
   */
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/learned-topics")
      .then((r) => (r.ok ? r.json() : { topics: [] }))
      .then((d) => {
        if (!cancelled && Array.isArray(d?.topics)) learnedTopicsRef.current = d.topics;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Pick up the brief from the front page and act on it immediately.
   *
   * A typed subject goes straight into planning and a chosen file straight into the parser, so the
   * student never sees this screen ask for what they already provided. Only someone who arrives
   * here directly — via the nav rather than the front page — gets the capture form.
   */
  /*
   * ONCE PER MOUNT, guarded by a ref — not by the handoff being one-shot.
   *
   * React Strict Mode (on by default in `next dev`) runs mount effects twice. The first run
   * consumed the brief and started planning; the second found the handoff empty, read that as
   * "arrived here directly", and sent the student back to the front page — so every typed prompt
   * bounced to landing in development. Refs survive the simulated remount, so this makes the
   * second run a no-op.
   */
  const briefHandledRef = useRef(false);
  /*
   * SAVED CHATS (lib/chats, owner 2026-12-06): every lesson has one saved chat. A lesson planned in the planning
   * chat arrives with it (its questions already saved); any other lesson gets one when it starts; a Library replay
   * finds the chat its lecture was planned in. The lecture's start, its end (or where it stopped) and the
   * after-the-lecture chat are added to it.
   */
  const chatIdRef = useRef<string | null>(null);
  const replayLectureIdRef = useRef<string | null>(null);
  const chatLookupRef = useRef<Promise<void> | null>(null);
  const chatLoggedRef = useRef(new Set<string>());
  /** A teacher's lesson (lib/teach): once its build has started, the Lesson Studio opens (the build goes on server-side). */
  const teacherBuildRef = useRef(false);
  const questionSkipsPickerRef = useRef(false);
  useEffect(() => {
    if (briefHandledRef.current) return;
    briefHandledRef.current = true;
    const savedLecture = takePendingLecture();
    if (savedLecture) {
      openSavedLecture(savedLecture);
      replayLectureIdRef.current = savedLecture.lectureId || null;
      chatIdRef.current = savedLecture.chatId ?? null;
      // Watched again: its card in the lecture's chat, when it has one (a Library replay looks it up).
      const logReplay = () => { if (chatIdRef.current) saveToChat(chatIdRef.current, { items: [lectureItem("started", savedLecture.topic, savedLecture.lectureId || null)] }); };
      if (!chatIdRef.current && savedLecture.lectureId) {
        chatLookupRef.current = chatOfLecture(savedLecture.lectureId).then((chat) => { if (chat && !chatIdRef.current) chatIdRef.current = chat.id; logReplay(); });
      } else logReplay();
      if (savedLecture.startIndex) setReplayStartIndex(Math.max(0, Math.min(savedLecture.startIndex, savedLecture.beats.length - 1)));
      return;
    }
    const brief = takePendingBrief();
    chatIdRef.current = brief?.chatId ?? null;
    teacherBuildRef.current = brief?.teacher === true;
    // Nothing handed over (a reload, a bookmark, a stray link): the front page is where a lesson
    // starts, so go there rather than show a second copy of it.
    if (!brief || (!brief.file && !brief.videoUrl && !brief.curriculum && !brief.captured && !brief.planned && !brief.topic?.trim())) {
      go("landing");
      return;
    }

    // Planned in the chat planner (docs/chat-planner.md): its answers stand in for the planning cards.
    if (brief.planned) {
      // One tick later, as for a practice review below: in development React mounts this page twice and the unmount
      // in between aborts the outline request already sent (QA 2026-11-29: stuck on "Planning…"); the brief is
      // already taken, so it would never restart.
      const planned = brief.planned;
      window.setTimeout(() => void startFromChatPlan(planned), 0);
      return;
    }

    // Pages photographed with the phone, already read: straight to reference or strict, as after a PDF's pages.
    if (brief.captured) {
      ingestCaptured(brief.captured);
      return;
    }

    if (brief.videoUrl) {
      void ingestVideo(brief.videoUrl);
      return;
    }

    if (brief.curriculum) {
      void ingestCurriculum(brief.curriculum);
      return;
    }

    if (brief.file) {
      // A real question typed with the file is answered from every page: no page picker.
      questionSkipsPickerRef.current = isQuestionAboutFile(brief.topic ?? "");
      // Route through the same handler the on-page picker uses, so PDF/PPTX/JSON parsing, page
      // limits and error reporting stay in exactly one place.
      void ingestFiles([brief.file]);
      if (brief.topic) setInput(brief.topic);
      return;
    }
    // "Explain my mistakes" after a practice test: one board per mistake, straight to the build (no planning
    // questions — the test already showed where the student stands). lib/practiceReview.ts, docs/practice-exam.md.
    if (brief.review?.mistakes?.length) {
      requestTextRef.current = reviewFocus(brief.review);
      practiceReviewRef.current = true;
      const outline = reviewOutline(brief.topic, brief.review);
      // One tick later: in development React mounts this page twice and the unmount in between aborts any build
      // already running (the cleanup effect below); the brief is already taken, so it would never restart.
      // Course and video builds dodge this by awaiting a fetch first.
      window.setTimeout(() => void build(outline.topic, outline as unknown as PlanOutline), 0);
      return;
    }
    if (brief.topic) void startPlanning(brief.topic);
    // Runs once on mount (see briefHandledRef above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * A finished upload goes straight to planning.
   *
   * The topic-capture screen used to be where you chose a source, so it had to stay on screen
   * until you pressed a button. The front page now collects both the subject and the file, so
   * stopping here to show the same choices again is a dead step — the student has already said
   * what they want.
   *
   * Watches `uploadPhase` rather than being called from the four places that set "ready" (PDF,
   * PPTX, Suprnotes JSON, task folder), so there is one rule instead of four copies of it. The
   * parsers set a title as they finish, and that title is the topic to plan from.
   */
  /*
   * A QUESTION FROM THE FRONT PAGE SKIPS THE PAGE PICKER. It is answered from the whole file, so
   * there is nothing to pick: once the previews are in (the picker would now appear), every page is
   * read straight away and the student goes on to choose Strict or Reference. Runs once per upload.
   */
  useEffect(() => {
    if (uploadPhase !== "choosing" || !questionSkipsPickerRef.current || pendingSources.length === 0) return;
    // A file longer than a lesson carries needs its pages chosen: the picker stays.
    if (pendingSources.some((source) => (source.pageCount ?? source.pages.length) > DOCUMENT_LIMITS.MAX_PAGES)) {
      questionSkipsPickerRef.current = false;
      return;
    }
    questionSkipsPickerRef.current = false;
    void parseSelectedPages();
    // parseSelectedPages reads this render's state; re-running on its identity would re-parse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadPhase, pendingSources.length]);

  const autoPlannedRef = useRef(false);
  useEffect(() => {
    if (uploadPhase !== "ready" || autoPlannedRef.current) return;
    const subject = (topic || input).trim();
    if (!subject) return;
    autoPlannedRef.current = true;
    void startPlanning(subject);
    // startPlanning is stable for this purpose; re-running on its identity would re-fire the jump.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadPhase, topic, input]);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    // Reset file input so the same file(s) can be re-selected if needed
    e.target.value = "";
    await ingestFiles(files);
  }

  /** The file pipeline itself, separated from the input event so a file handed over from the
   *  front page goes through exactly the same parsing, limits and error handling. */
  /**
   * Parse the pages the student chose, then continue into planning.
   *
   * Called from the selector's confirm button. An empty selection means the whole document, which
   * is exactly what parse-pdf does when `pages` is absent — so "Use all pages" and the old
   * behaviour are literally the same request.
   *
   * The student's prompt is BOTH the topic and a separate focus field.
   *
   * It used to be only the topic, on the reasoning that a sentence conveys it and threading a
   * second parameter would change several contracts. That reasoning is what produced the bug:
   * "explain the formula on page 7" reached the model as a lecture title, with no passage attached
   * and nothing overriding the instruction to cover the whole document, so it came back as a
   * general lecture on the paper's subject. The topic still drives planning; `focus` is what lets
   * the server find the passage and pin the lecture to it.
   */
  async function parseSelectedPages() {
    const sources = pendingSources;
    if (!sources.length) return;
    /*
     * A QUESTION IS ANSWERED FROM EVERY PAGE. The request is read the same way `focus` is below
     * (the picker's box first, then what was typed on the front page). Anything typed in the
     * picker's box, or a real question from the front page, takes the whole file whatever was
     * ticked; otherwise the ticked pages are the lecture (pagesForLecture).
     */
    const pickerPrompt = (sources[activeSourceIndex] ?? sources[0]).selection.prompt.trim();
    const request = pickerPrompt || topic.trim() || input.trim();
    /**
     * Stay on the selection screen while the chosen pages are parsed.
     *
     * Setting uploadPhase to "reading" here fell through to the topic-capture form — so pressing
     * "Use 2 pages" bounced the student back to "Name what you do not understand" for the ~25
     * seconds parsing takes, which reads as being thrown out of the flow rather than progressing
     * through it. `parsing` keeps the page-selection screen mounted and simply shows that work is
     * happening on the button they just pressed.
     */
    setParsingPages(true);
    setUploadError(null);
    try {
      /*
       * MULTIPLE FILES ARE PARSED IN PARALLEL, THEN MERGED. Each file's own /api/parse-pdf or
       * /api/parse-pptx call is independent expensive work — there is no reason the second file
       * should wait on the first — and mergeSourceDocuments() combines the results into the one
       * flat sourceDocument every downstream planning/generation call already expects, tagging
       * each block with which file it came from.
       */
      // A new lesson's spend starts here, with its document (lib/spendTag.ts).
      ensureSpendTag();
      const parsed = await Promise.all(
        sources.map(async (source) => {
          // A file longer than a lesson carries is read from the chosen pages, question or not.
          const fits = (source.pageCount ?? source.pages.length) <= DOCUMENT_LIMITS.MAX_PAGES;
          const pages = fits ? pagesForLecture(request, source.selection.pages, Boolean(pickerPrompt)) : source.selection.pages;
          const fd = new FormData();
          fd.append("file", source.file);
          if (pages.length > 0) fd.append("pages", pages.join(","));
          // Boxes can no longer be drawn on a page, so no `regions` are sent.
          const regions: Array<{ page: number }> = [];
          // Same request, same fields, different parser — that is what "treated exactly the same" means.
          const res = await fetch(source.kind === "pptx" ? "/api/parse-pptx" : "/api/parse-pdf", { method: "POST", body: fd });
          const data = await res.json().catch(() => ({}));
          // Each parsed file bills its own tokens; with several in flight this must be recorded
          // per response rather than once for the batch.
          recordJsonCost("document", data);
          return { source, data, ok: res.ok, drewRegion: regions.length > 0, regionPages: regions.map((region) => region.page) };
        }),
      );

      applyParsedDocuments(parsed, sources);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Could not read that file.");
      setParsingPages(false);
      setUploadPhase("error");
    }
  }

  /**
   * THE PHONE'S PAGES (the QR capture): read and assembled on the server into one document, in /api/parse-pdf's
   * shape, so they take the very path a PDF's chosen pages take — one source, no question typed (the question box
   * on the reference/strict screen still applies), named after the photos.
   */
  function ingestCaptured(captured: CapturedDocument) {
    ensureSpendTag();
    const name = typeof captured.fileName === "string" ? captured.fileName : "Phone photos.pdf";
    const source: PendingSource = {
      file: new File([], name, { type: "application/pdf" }),
      kind: "pdf",
      pages: [],
      fidelity: "rendered",
      unavailableReason: null,
      selection: { pages: [], prompt: "" },
      regions: {},
      pageCount: typeof captured.pageCount === "number" ? captured.pageCount : undefined,
    };
    try {
      applyParsedDocuments([{ source, data: captured, ok: true, drewRegion: false, regionPages: [] }], [source]);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Could not read the photographed pages.");
      setUploadPhase("error");
    }
  }

  /**
   * EVERYTHING AFTER THE PAGES ARE READ: the parse results become the lesson's document and the student is asked
   * reference or strict (the source-mode screen). Split out of parseSelectedPages so the phone capture
   * (components/upload/PhoneCapturePanel.tsx) enters exactly the same path as a PDF upload. Throws on a failed read.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the parse routes' JSON, read field by field below.
  function applyParsedDocuments(parsed: Array<{ source: PendingSource; data: any; ok: boolean; drewRegion: boolean; regionPages: number[] }>, sources: PendingSource[]) {
    const failed = parsed.find((p) => !p.ok || (!p.data.sourceDocument && !p.data.fullText));
    if (failed) {
      throw new Error(failed.data.error || (failed.source.kind === "pptx"

        ? "Couldn't read the presentation. Make sure it's a valid .pptx file."
        : "Couldn't read the PDF. Make sure it's a valid .pdf file."));
    }

    const primary = parsed[activeSourceIndex] ?? parsed[0];
    const docsToMerge = parsed
      .filter((p) => isSuprnotesLessonInput(p.data.sourceDocument))
      .map((p) => ({ label: p.source.file.name, doc: p.data.sourceDocument as SuprnotesLessonInput }));
    const mergedSourceDocument = docsToMerge.length > 0 ? mergeSourceDocuments(docsToMerge) : null;

    setUploadedFile({
      name: sources.length > 1 ? `${sources.length} files` : primary.source.file.name,
      slideCount: Array.isArray(primary.data.pagesUsed) ? primary.data.pagesUsed.length : primary.data.pageCount ?? primary.data.slideCount ?? 0,
      kind: primary.source.kind,
      assetCount: parsed.reduce((sum, p) => sum + (p.data.assetCount ?? 0), 0),
    });
    setSourceDocument(mergedSourceDocument);
    // A deck without embedded pictures has no source document; its slide text is the source.
    // Only meaningful for a single deck — multiple files always produce a mergeable sourceDocument.
    if (!mergedSourceDocument && typeof primary.data.fullText === "string") setSlideContext(primary.data.fullText);
    const parsedDocumentId = typeof primary.data.documentId === "string" ? primary.data.documentId : null;
    setDocumentId(parsedDocumentId);
    setFullDocumentText(parsed.map((p) => (typeof p.data.fullDocumentText === "string" ? p.data.fullDocumentText : "")).filter(Boolean).join("\n\n"));
    // Which pages this lesson is about, when not all of them: the strict chat reads them first.
    const used = Array.isArray(primary.data.pagesUsed) ? (primary.data.pagesUsed as unknown[]).filter((n): n is number => typeof n === "number") : [];
    setFocusPages(parsed.length === 1 && used.length > 0 && used.length < (primary.data.pageCount ?? 0) ? used : []);

    /**
     * The question, from wherever the student actually asked it.
     *
     * THE BUG THIS FIXES. This read `pageSelection.prompt` alone — the small box on the
     * page-chooser. Someone who typed their question on the LANDING page (the main way in, and
     * the one that says "Teach me anything") sent no focus at all, so `focusPassages` returned
     * null, retrieval was skipped entirely, and the whole-document contract produced a survey of
     * the paper instead of an answer. The question was captured, used as the lecture's TITLE, and
     * then thrown away for the one purpose that mattered.
     *
     * The page-chooser box wins when both exist: it is the more specific of the two, typed with
     * the pages already in view. With more than one file, the ACTIVE tab's prompt wins — that
     * is the file the student was looking at when they typed it.
     */
    const focus = primary.source.selection.prompt.trim() || topic.trim() || input.trim();
    const transcriptText = parsed.map((p) => (typeof p.data.ocrTranscript === "string" ? p.data.ocrTranscript : "")).filter(Boolean).join("\n\n");
    const drewRegion = parsed.some((p) => p.drewRegion);

    /*
     * The lecture's SUBJECT comes from what was read, when the words only point.
     *
     * "Explain me this" is what a student types after drawing a box, and it was being used as the
     * topic — the build screen announced "Designing a live lesson on explain me this…" and the
     * lecture was titled after a pronoun. With no prompt at all the fallback was the FILE'S title,
     * which is how "select a region and press enter" produced a lecture on the whole document.
     * Both are the same mistake: a pointing phrase, and an absence, are not subjects.
     *
     * The typed words are still the question — they go on as `focus` untouched.
     */
    /*
     * A drawn region is called "Selected region", and nothing cleverer.
     *
     * Deriving a name from what was read sounds better than it is: the transcript of a table
     * begins with its markup, so a lecture came out titled `egin{array}{l|l|l|}`. There is no
     * good title hiding in a crop, and inventing one only produces confident nonsense on the
     * screen the student stares at while they wait. What they selected is what it is about.
     *
     * Only when they typed nothing meaningful — the region IS the request. A real question they
     * wrote is always a better title than this.
     */
    const pointing = !focus || isPointingPhrase(focus);
    /*
     * TRY THE TRANSCRIPT BEFORE FALLING BACK TO "Selected region".
     *
     * The region branch used to come first, so a dragged crop was ALWAYS titled "Selected
     * region" — `subjectFromTranscript` was unreachable whenever `drewRegion` was true. On the
     * build screen that is merely vague; in Lecture History it is actively broken, because every
     * lecture built from a crop becomes an identical card and none of them says what it was
     * about.
     *
     * The original reasoning for the literal — that a crop's transcript yields nonsense titles
     * like `egin{array}{l|l|l|}` — was sound when written, but it is `subjectFromTranscript`'s
     * own job to reject that, and it now does: markup, pipe-delimited rows, figure-only lines and
     * heading-less data all fail its candidate test and return "". So the literal stays exactly
     * where it belongs — as the fallback for when there genuinely is no name in the crop.
     */
    /*
     * ...AND THE DOCUMENT'S OWN NAME BEFORE THE LITERAL.
     *
     * The fix above stopped one step short. `primary.data.title` — the PDF's metadata title, or
     * its first heading, or the cleaned-up filename — sat BELOW the literal and was therefore
     * still unreachable whenever a region was drawn, which is the common case: dragging a box and
     * clicking "Get a lecture from this area" requires typing nothing at all. So every crop-built
     * lecture was named "Selected region" regardless, and Lecture History filled with identical
     * cards — the exact failure the comment above describes as actively broken.
     *
     * Naming the document and marking the crop keeps both facts: which file this came from, and
     * that it was part of it rather than the whole thing. The bare literal remains for the case it
     * was written for — a crop from a document with no usable title of its own.
     */
    const subject = lectureSubject({
      sectionTitle: documentLectureTitle(documentSectionTitles(primary.data.sourceDocument), looksLikeTitle),
      transcriptSubject: subjectFromTranscript(transcriptText),
      pointing,
      drewRegion,
      focus,
      topic,
      input,
      documentTitle: primary.data.title ?? "",
    });
    setUploadFocus(focus);
    setOcrTranscript(transcriptText);
    setSelectionPages(drewRegion ? [...new Set(parsed.flatMap((p) => p.regionPages))] : []);
    const sourceLabels = sources.map((source) => source.file.name);
    setPendingSources([]);
    setParsingPages(false);
    setUploadPhase("ready");

    /**
     * ONE EXPLICIT SOURCE CONTRACT, immediately after page selection.
     *
     * The old flow buried strict/reference among later scope and depth questions, and the
     * progressive route then discarded the answer. Holding the fresh parse here makes the
     * decision unavoidable and race-free: strict mode can go straight to generation without a
     * diagnostic or outline, while reference mode hands the exact same fresh values into the
     * existing adaptive planner.
     */
    autoPlannedRef.current = true;
    sourceModeChosenRef.current = false;
    setSourceModeStart({
      subject,
      documentLabels: sourceLabels,
      fresh: {
      sourceDocument: mergedSourceDocument ?? undefined,
      slideContext: typeof primary.data.fullText === "string" ? primary.data.fullText : undefined,
      focus,
      transcript: transcriptText,
      kind: primary.source.kind,
      scopeSelected: drewRegion,
      documentId: parsedDocumentId,
      regionPages: parsed.flatMap((p) => p.regionPages),
      },
    });
    setPhase("source-mode");
  }

  /**
   * `asked`: a question the student typed on this screen ("Ask a question about these pages", phone photos). It was
   * asked as a question, so it is one — no guessing from its words whether it means the whole document.
   */
  function chooseSourceMode(fidelity: PdfFidelity, asked?: string) {
    if (!sourceModeStart) return;
    const typed = asked?.trim() ?? "";
    const start = typed ? { ...sourceModeStart, fresh: { ...sourceModeStart.fresh, focus: typed } } : sourceModeStart;
    // A specific question narrows the scope to its answer; only an open request covers the whole source.
    const question = typed || questionFromUpload(start);
    const nextScope: SourceScope = {
      fidelity,
      breadth: question ? { kind: "section", focus: question } : { kind: "whole" },
      documentLabels: sourceModeStart.documentLabels.length > 1 ? sourceModeStart.documentLabels : [],
    };
    setSourceScope(nextScope);
    sourceScopeRef.current = nextScope;
    sourceModeChosenRef.current = true;
    const next = start;
    setSourceModeStart(null);
    if (typed) setUploadFocus(typed);
    if (fidelity === "strict") {
      // The selected source already contains the syllabus. No diagnostic, outline, scope or depth
      // questionnaire is allowed to stand between this choice and generation.
      /*
       * A QUESTION IS NOT A TITLE. Strict went straight to build with the student's words as the
       * lecture's name, cut to five words on the build screen — "why threshold tuning …" became
       * "Why Threshold Tuning". The subject is named first, the same call reference mode makes
       * (nameSubject: one small model call, 4 s cap, falls back to the old title). The question
       * itself still travels as the focus.
       */
      const asked = next.fresh.focus?.trim() ?? "";
      void (async () => {
        /*
         * NO QUESTION: THE LECTURE IS ALL THE SELECTED PAGES, so its title names what they cover as
         * a whole — not the first section heading the parse found ("Single Rotation" on a chapter
         * about AVL trees). Text that only points at the document asks the namer to name the
         * document itself; the pages it reads are the selected ones. Falls back to the old title.
         */
        const subject = question
          ? await nameSubject(asked, next.fresh.sourceDocument, next.fresh.documentId)
          : await nameSubject("Teach me everything in these pages of this document", next.fresh.sourceDocument, next.fresh.documentId)
            .then((named) => (named && !/^teach|everything in these pages/i.test(named) ? named : next.subject));
        setTopic(subject);
        /*
         * NO PLANNING IN STRICT (owner, 2026-11-25): no intake card, no "what do you already know"
         * checks, no planning voice — strict goes straight from this choice to the build. (The intake
         * card asked here since 2026-10-20; its open questions also opened Aria's planning mic.)
         */
        void build(subject, undefined, next.fresh, []);
      })();
    } else if ((next.fresh.sourceDocument as { source?: { adapter?: string } } | undefined)?.source?.adapter === "phone-capture") {
      /*
       * PHOTOGRAPHED PAGES ARE NAMED LIKE STRICT ONES (owner 2026-11-26: "it should be meaningful — either the lecture
       * on the full pages or the specific question"). Their only title is whatever heading the first photo shows — a
       * banner, a footer ("Please Donate") — so the lecture is named from the question asked, or from what all the
       * pages cover. A PDF upload keeps its own naming here.
       */
      void (async () => {
        const subject = question
          ? await nameSubject(question, next.fresh.sourceDocument, next.fresh.documentId)
          : await nameSubject("Teach me everything in these pages of this document", next.fresh.sourceDocument, next.fresh.documentId)
            .then((named) => (named && !/^teach|everything in these pages/i.test(named) ? named : next.subject));
        void startPlanning(subject, false, next.fresh);
      })();
    } else {
      void startPlanning(next.subject, false, next.fresh);
    }
  }

  /**
   * A YouTube link becomes a lesson source, then a lesson — with nothing asked in between.
   *
   * The video is read into the same shape a parsed PDF arrives in (lib/youtube/videoSource.ts), so
   * from here on it IS an upload: the same state is set and the same build() runs. Two things differ.
   *
   * There is no strict-or-reference question. A link was pasted to get a short version of that
   * video, which is exactly what strict + whole means — every part of the source, nothing from
   * outside it — so the scope is set rather than asked for.
   *
   * And the progress is real: the reading takes a minute or more per ten minutes of video on a busy
   * model, so the student is shown how far through the video it has got.
   */
  const videoAbortRef = useRef<AbortController | null>(null);
  async function ingestVideo(url: string) {
    ensureSpendTag();
    // Cancel on the reading screen stops the reading, not just the screen (leaveToHome aborts this).
    videoAbortRef.current?.abort();
    const controller = new AbortController();
    videoAbortRef.current = controller;
    setUploadPhase("reading");
    setUploadError(null);
    setVideoProgress({ stage: "opening", label: "Opening the video", fraction: 0 });
    setVideoUnreadNotice(null);
    const scope: SourceScope = { fidelity: "strict", breadth: { kind: "whole" }, documentLabels: [] };
    setSourceScope(scope);
    sourceScopeRef.current = scope;
    sourceModeChosenRef.current = true;
    setSourceModeStart(null);
    // A new source is a new lecture: its cost starts here, with the reading of it.
    resetCostLedger();
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setUploadedFile(null);
    setSourceDocument(null);
    setDocumentId(null);
    setOcrTranscript("");
    setSelectionPages([]);

    try {
      const video = await ingestYouTubeVideo(url, { onProgress: setVideoProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      addCost("document", video.costUsd);
      setVideoUnreadNotice(video.unreadNotice || null);
      setSourceDocument(video.document);
      // The whole transcript, for the chat and the voice tutor: the lesson is short, the video is not.
      setFullDocumentText(video.fullDocumentText);
      setFocusPages([]);
      setUploadedFile({ name: video.title, kind: "youtube" });
      setTopic(video.title);
      // The video's title is the whole request; nothing typed narrows the lesson to part of it.
      requestTextRef.current = video.title;
      // build() is called here with the fresh values, so the upload-finished effect must not plan too.
      autoPlannedRef.current = true;
      setUploadPhase("ready");
      setVideoProgress(null);
      void build(video.title, undefined, { sourceDocument: video.document, kind: "youtube", documentId: null }, []);
    } catch (error) {
      // The student left: nothing to report, and no lecture to build.
      if (controller.signal.aborted) return;
      setVideoProgress(null);
      setUploadError(error instanceof Error ? error.message : "That video could not be read.");
      setUploadPhase("error");
    }
  }

  /**
   * A course lesson, by address (lib/curriculum/lessonSpec.ts). The server reads the lesson's
   * official outcomes and syllabus pages and returns a lesson spec as a structured lesson document,
   * which is built like a video: one source, no planning questions, every board tied to an outcome.
   * When the lecture is finished it is checked against the spec (the effect on `progressiveComplete`).
   */
  const curriculumRef = useRef<CurriculumLessonRequest | null>(null);
  /** The course lesson's spec (exam, outcomes, exam-style questions), for its practice sheet (lib/practice/source.ts). */
  const courseSpecRef = useRef<CourseSpecLike | null>(null);
  const curriculumCheckedRef = useRef(false);
  // The lesson of a series being taught (lib/series/split.ts; CANVAS_LESSON_SERIES=on), or null.
  const [courseSeries, setCourseSeries] = useState<{ part: number; parts: number; titles: string[][]; outcomeRefs: number[]; completed: number[] } | null>(null);
  const seriesDoneRef = useRef(false);
  // The student's questions, for the notes PDF (the player has gone by the time the end screen shows).
  const [askedNotes, setAskedNotes] = useState<AskedNote[]>([]);
  const [curriculumCheck, setCurriculumCheck] = useState<CurriculumCheck | null>(null);
  async function ingestCurriculum(request: CurriculumLessonRequest) {
    ensureSpendTag();
    setUploadPhase("reading");
    setReadingCourse(true);
    setUploadError(null);
    // Reference, not strict: the syllabus says WHAT to teach; the lesson explains it in full.
    const scope: SourceScope = { fidelity: "reference", breadth: { kind: "whole" }, documentLabels: [] };
    setSourceScope(scope);
    sourceScopeRef.current = scope;
    sourceModeChosenRef.current = true;
    setSourceModeStart(null);
    resetCostLedger();
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setUploadedFile(null);
    setSourceDocument(null);
    setDocumentId(null);
    setOcrTranscript("");
    setSelectionPages([]);
    curriculumRef.current = null;
    courseSpecRef.current = null;
    curriculumCheckedRef.current = false;
    setCurriculumCheck(null);
    try {
      const res = await fetch("/api/curricula/lesson", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
      const data = (await res.json().catch(() => ({}))) as { error?: string; request?: CurriculumLessonRequest; spec?: { lessonTitle: string }; document?: unknown; text?: string; verification?: CurriculumCheck | null; series?: { part: number; parts: number; titles: string[][]; outcomeRefs: number[]; completed: number[] } | null };
      if (!res.ok || !data.spec || !data.document || !data.request) throw new Error(data.error ?? "This lesson could not be prepared.");
      const series = data.series ?? null;
      // A lesson taught in several lessons says which one this is ("Respiration — Lesson 1 of 2").
      const title = series && series.parts > 1 ? `${data.spec.lessonTitle} — Lesson ${series.part} of ${series.parts}` : data.spec.lessonTitle;
      curriculumRef.current = data.request;
      courseSpecRef.current = data.spec as CourseSpecLike;
      setCourseSeries(series);
      seriesDoneRef.current = false;
      if (series) void fetch("/api/curricula/progress", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: data.request, part: series.part, status: "started" }) }).catch(() => undefined);
      // A lesson already checked for an earlier student keeps its result; a new one is checked when built.
      if (data.verification?.version === 3) { curriculumCheckedRef.current = true; setCurriculumCheck(data.verification); }
      setSourceDocument(data.document);
      setFullDocumentText(data.text ?? "");
      setFocusPages([]);
      setUploadedFile({ name: title, kind: "curriculum" });
      setTopic(title);
      requestTextRef.current = title;
      autoPlannedRef.current = true;
      setUploadPhase("ready");
      void build(title, undefined, { sourceDocument: data.document, kind: "curriculum", documentId: null }, []);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "This lesson could not be prepared.");
      setUploadPhase("error");
    }
  }

  // The finished course lecture, checked once against its spec: every outcome taught, nothing off-level.
  useEffect(() => {
    const request = curriculumRef.current;
    if (!progressiveComplete || !request || curriculumCheckedRef.current || !beats.length) return;
    curriculumCheckedRef.current = true;
    const boards = beats.map(curriculumBoardEvidence);
    // One lesson of a series is checked against its own outcomes (app/api/curricula/verify).
    const outcomeRefs = courseSeries && courseSeries.parts > 1 ? courseSeries.outcomeRefs : undefined;
    void fetch("/api/curricula/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request, boards, outcomeRefs }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((v: CurriculumCheck | null) => { if (v) setCurriculumCheck(v); })
      .catch(() => { /* the lesson still plays; the check is for review */ });
  }, [progressiveComplete, beats, courseSeries]);

  // The student watched this lesson of the series to the end: the next visit opens the next one.
  useEffect(() => {
    const request = curriculumRef.current;
    if (!lectureCompleted || !request || !courseSeries || seriesDoneRef.current) return;
    seriesDoneRef.current = true;
    void fetch("/api/curricula/progress", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request, part: courseSeries.part, status: "completed" }) }).catch(() => undefined);
  }, [lectureCompleted, courseSeries]);

  /** The next lesson of the series, opened the way the course browser opens a lesson (through home). */
  function startNextCourseLesson() {
    const request = curriculumRef.current;
    if (!request || !courseSeries || courseSeries.part >= courseSeries.parts) return;
    savePendingCurriculum({ ...request, part: courseSeries.part + 1 });
    endLectureToHome();
  }

  async function ingestFiles(files: File[]) {
    if (!files.length) return;
    setUploadPhase("reading");
    setReadingCourse(false);
    setReadingName(files.length > 1 ? `${files.length} files` : files[0]?.name ?? null);
    setUploadError(null);
    const initialScope = emptySourceScope();
    setSourceScope(initialScope);
    sourceScopeRef.current = initialScope;
    sourceModeChosenRef.current = false;
    setSourceModeStart(null);
    // A new document is a new lecture: its cost starts here, with the reading of it.
    resetCostLedger();
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setUploadedFile(null);
    setSourceDocument(null);

    try {
      // A Suprnotes JSON export is a complete, already-built lesson package, not "a document to
      // add to a stack" — if the student picked one (alone or alongside other files), it wins and
      // nothing else in the selection is read. Multi-select only ever composes several PDFs/decks.
      const jsonFile = files.find((f) => f.name.toLowerCase().endsWith(".json") || f.type === "application/json");
      if (jsonFile) {
        const text = await jsonFile.text();
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const lesson = parsed.lesson && typeof parsed.lesson === "object" ? parsed.lesson as Record<string, unknown> : {};
        const title = typeof lesson.title === "string" && lesson.title.trim() ? lesson.title.trim() : jsonFile.name.replace(/\.json$/i, "");
        const assetCount = Array.isArray(parsed.assets) ? parsed.assets.length : 0;
        const blockCount = Array.isArray(parsed.contentBlocks) ? parsed.contentBlocks.length : 0;
        if (!blockCount && !assetCount) {
          throw new Error("That JSON does not look like a Suprnotes lesson export. It needs contentBlocks or assets.");
        }
        setSourceDocument(parsed);
        setUploadedFile({ name: jsonFile.name, kind: "suprnotes", assetCount });
        setSlideContext("");
        setDiagramHints("");
        setSlideImages([]);
        setInput(title);
        setTopic(title);
        setUploadPhase("ready");
        return;
      }

      const docFiles = files.filter((file) => {
        const lower = file.name.toLowerCase();
        return lower.endsWith(".pdf") || file.type === "application/pdf" || lower.endsWith(".pptx") || file.type.includes("presentationml");
      });
      if (docFiles.length > 0) {
        /**
         * A PDF *or a deck* stops here to let the student choose pages, instead of parsing at once.
         *
         * A deck used to skip this screen entirely and parse the whole file, because PowerPoint had
         * no previews to choose from. It has them now (see lib/pptxRender.ts), so the two formats
         * take the same road: pick the pages, point at a part, ask about it.
         *
         * Thumbnails are cheap (~0.3s, a few hundred KB) and the full parse is not — 25s and real
         * money for a 7-page paper, far more for a textbook chapter. Rendering previews first means
         * the expensive pass runs once, over the pages the student actually wants, rather than over
         * everything and then again if they narrow it down.
         *
         * If previews are unavailable — no Python renderer on this server — the selector says so
         * and parsing the whole document remains one click away, which is the old behaviour.
         *
         * MULTIPLE FILES ARE FETCHED IN PARALLEL. Each file's thumbnails are independent work, so
         * there is no reason to make the second file wait on the first — Promise.all runs the
         * requests together and the tab strip (see the "choosing" phase render) shows each file
         * the moment its own previews land, not all-or-nothing.
         */
        setActiveSourceIndex(0);
        setPendingSources(
          docFiles.map((file) => ({
            file,
            kind: file.name.toLowerCase().endsWith(".pptx") || file.type.includes("presentationml") ? "pptx" as const : "pdf" as const,
            pages: [],
            fidelity: "rendered" as const,
            unavailableReason: null,
            selection: { pages: [], prompt: "" },
            regions: {},
          })),
        );
        setPagesLoading(true);
        setUploadPhase("choosing");
        /*
         * PAGES APPEAR AS THEY RENDER, not when the whole upload finishes.
         *
         * This used to await the full JSON body for every file before showing anything, so a
         * twenty-page PDF held a spinner for the entire render AND the 7 MB base64 transfer. The
         * route now streams one NDJSON line per page (`?stream=1`); each line is written straight
         * into that file's `pages` array, so page one is on screen in about a seventh of the time
         * and the rest fill in behind it.
         *
         * A PDF streams; a PPTX still uses the single-response path, because its pages do not
         * exist until LibreOffice has converted the whole deck — there is nothing to stream until
         * then. `readStreamedPages` returns the same shape either way so the code below is shared.
         */
        const results = await Promise.all(
          docFiles.map(async (file, index) => {
            const pageForm = new FormData();
            pageForm.append("file", file);
            const streamable = !(
              file.name.toLowerCase().endsWith(".pptx") || file.type.includes("presentationml")
            );
            const pageRes = await fetch(
              streamable ? "/api/document-pages?stream=1" : "/api/document-pages",
              { method: "POST", body: pageForm },
            );
            if (!streamable || !pageRes.body || !pageRes.ok) {
              const pageData = await pageRes.json().catch(() => ({}));
              return { file, ok: pageRes.ok, data: pageData };
            }
            return readStreamedPages(pageRes, file, (pageNumber, page, pageCount) => {
              // Write each page into the source it belongs to the moment it arrives. Keyed by
              // index rather than identity because `pendingSources` is replaced, not mutated.
              setPendingSources((current) =>
                current.map((source, sourceIndex) => {
                  if (sourceIndex !== index) return source;
                  const pages = source.pages.slice();
                  pages[pageNumber - 1] = page;
                  return { ...source, pages, pageCount: pageCount ?? source.pageCount };
                }),
              );
              // The first page of the first file is the moment the screen stops looking empty.
              setPagesLoading(false);
            });
          }),
        );
        setPagesLoading(false);

        /*
         * A REFUSAL is not a missing preview.
         *
         * A document over the page limit comes back 413 with an explanation of what to do about it.
         * Treating that as "previews are unavailable" would still show the selector, so the student
         * would pick pages from a document that is going to be rejected — and never see the
         * sentence telling them to split it. One refused file fails the whole upload; a partial
         * "3 of 4 files worked" state has no good way to explain itself.
         */
        const failed = results.find((r) => !r.ok);
        if (failed) {
          setPendingSources([]);
          setUploadError(typeof failed.data?.error === "string" ? failed.data.error : "Could not read that file.");
          setUploadPhase("error");
          return;
        }

        setPendingSources((current) =>
          current.map((source, index) => {
            const result = results[index];
            if (result?.data?.kind === "pages" && Array.isArray(result.data.pages)) {
              return {
                ...source,
                pages: result.data.pages,
                fidelity: result.data.fidelity === "approximate" ? "approximate" as const : "rendered" as const,
                unavailableReason: null,
              };
            }
            return { ...source, pages: [], unavailableReason: result?.data?.reason ?? "Page previews are unavailable." };
          }),
        );
        return;
      }

      const [file] = files;
      const fd = new FormData();
      fd.append("file", file);
      ensureSpendTag();
      const res = await fetch("/api/parse-pptx", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      recordJsonCost("document", data);
      if (!res.ok || !data.topic) {
        throw new Error(data.error || "Couldn't read the presentation. Make sure it's a valid .pptx file.");
      }
      setUploadedFile({ name: file.name, slideCount: data.slideCount ?? 0, kind: "pptx", assetCount: data.assetCount ?? 0 });
      setSlideContext(data.fullText ?? "");
      setDiagramHints(data.diagramHints ?? "");
      setDocumentId(typeof data.documentId === "string" ? data.documentId : null);
      setFullDocumentText(typeof data.fullDocumentText === "string" ? data.fullDocumentText : "");
      // A deck hides content in pictures for the same reason a paper does, and gets the same
      // reading — this is what was read off its slides.
      setOcrTranscript(typeof data.ocrTranscript === "string" ? data.ocrTranscript : "");
      setSelectionPages([]);
      // A pptx with at least one readable embedded image now gets a real sourceDocument, which
      // routes it through the same grounded pipeline (vision verification, image-only mode,
      // content-block-linked chalkboard boards) task-folder uploads already get — the payload
      // spread in build() below prefers sourceDocument over the flat slideContext when both are
      // set, so this is a strict upgrade, not a behavior change for decks with no images.
      setSourceDocument(data.sourceDocument ?? null);
      // Collect per-slide image descriptions for the "recreate" image prompts
      if (Array.isArray(data.slides)) {
        const imgs = (data.slides as Array<{ index: number; images?: Array<{ description: string }> }>)
          .filter((s) => s.images && s.images.length > 0)
          .map((s) => ({
            slide: s.index,
            descriptions: (s.images ?? []).map((img) => img.description).filter(Boolean),
          }));
        setSlideImages(imgs);
      }
      // Auto-fill the topic from the deck title if the user hasn't typed one
      if (!topic && !input.trim() && data.topic) {
        setInput(data.topic);
      }
      setUploadPhase("ready");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
      setUploadPhase("error");
    }
  }

  function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsDataURL(file);
    });
  }

  /**
   * Task-folder upload: the student picks a whole folder (generated_notes.md + yolo_output/ images
   * + relevant_images.json + detected_subject.json). Everything is pulled out and adapted into the
   * same Suprnotes lesson-input shape the .json upload already produces (lib/markdownSource.ts), so
   * it flows through the exact same sourceDocument pipeline — build(), shouldSkipPlanning(), and the
   * server's generate-lecture route treat it identically to a Suprnotes JSON upload.
   */
  async function handleFolderSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;

    setUploadPhase("reading");
    setUploadError(null);
    // A new document is a new lecture: its cost starts here, with the reading of it.
    resetCostLedger();
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setUploadedFile(null);
    setSourceDocument(null);

    const relPath = (f: File): string => ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, "/");

    try {
      const mdFile =
        files.find((f) => /(^|\/)generated_notes\.md$/i.test(relPath(f))) ??
        files.find((f) => /\.(md|markdown)$/i.test(f.name));
      if (!mdFile) {
        throw new Error("Couldn't find a generated_notes.md in that folder.");
      }

      const findText = async (re: RegExp): Promise<string | undefined> => {
        const f = files.find((x) => re.test(relPath(x)));
        return f ? await f.text() : undefined;
      };
      const [mdText, relevantImagesText, detectedSubjectText] = await Promise.all([
        mdFile.text(),
        findText(/(^|\/)relevant_images\.json$/i),
        findText(/(^|\/)detected_subject\.json$/i),
      ]);

      // Only base64 the images this lesson actually needs (referenced in the notes or scored in
      // relevant_images.json) — a task folder holds many stray YOLO crops we must not embed.
      const wanted = relevantImageKeys(mdText, relevantImagesText);
      const imageFiles = files.filter((f) => {
        const isImg = f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif)$/i.test(f.name);
        if (!isImg) return false;
        return wanted.size === 0 || wanted.has(assetKey(relPath(f)));
      });
      const images: UploadedImage[] = await Promise.all(
        imageFiles.map(async (f) => ({ path: relPath(f), dataUrl: await readAsDataUrl(f) })),
      );

      const { document, title, blockCount, assetCount, missingRefs } = buildLessonInputFromMarkdown(mdText, images, {
        relevantImagesText,
        detectedSubjectText,
      });
      if (!blockCount && !assetCount) {
        throw new Error("Couldn't read a lesson from that folder — no generated_notes.md sections or images were found.");
      }
      const folderName = relPath(mdFile).split("/")[0] || mdFile.name;
      setSourceDocument(document);
      setUploadedFile({ name: folderName, kind: "task-folder", assetCount });
      setInput(title);
      setTopic(title);
      setUploadPhase("ready");
      if (missingRefs.length) {
        setUploadError(`Heads up: ${missingRefs.length} image${missingRefs.length > 1 ? "s" : ""} referenced in the notes weren't found in the folder — the lesson will build without them.`);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Couldn't read that folder.");
      setUploadPhase("error");
    }
  }

  function clearUpload() {
    setUploadedFile(null);
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setSourceDocument(null);
    setUploadPhase("idle");
    setUploadError(null);
  }

  /**
   * The student's request in their own words, kept beside the cleaned subject.
   *
   * The subject names the lesson ("Cryptography"); the request is what they actually asked
   * ("explain me cryptography for my exam", "deletion code in C++"). Titles and Aria's questions use
   * the first; generation still receives the second, so "in C++" or "code" is never lost.
   */
  const requestTextRef = useRef("");
  /** True while building a practice test's mistakes lecture (the review brief): sent as `practiceReview`. */
  const practiceReviewRef = useRef(false);

  /**
   * The SUBJECT of a request, not the request itself.
   *
   * The raw prompt was the topic everywhere — so beat titles read "Mw This Particular Eg" and Aria
   * asked "what do you think explain me cryptography is?". One cheap planner call names it (typos
   * fixed, request phrasing dropped, read off the document when the prompt only points at it). On
   * any failure, or after 4 s, the local keyword cleaner stands in: planning is never held up.
   */
  async function nameSubject(raw: string, source: unknown, docId: string | null | undefined): Promise<string> {
    const full = isSuprnotesLessonInput(source) ? source : null;
    /*
     * TEXT ONLY. The namer reads the pages' words; the figures' data URLs made the request hundreds of KB, which
     * from a slow connection outlasted the time limit — and the lecture took the first page's heading as its name
     * ("Please Donate" for photographed notes, 2026-11-26).
     */
    const doc = full ? { ...full, assets: (full.assets ?? []).map((asset) => ({ ...asset, url: "" })) } : null;
    const local = topicKeywords(raw) || raw;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch("/api/plan-lesson", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "subject",
          text: raw,
          // A photo's "title" is only its first line ("identical are independent and…"), which the namer then named.
          ...(doc ? { sourceDocument: doc, documentTitle: (doc.source as { adapter?: string } | undefined)?.adapter === "phone-capture" ? "" : doc.lesson?.title ?? "" } : {}),
          ...(doc && docId ? { documentId: docId } : {}),
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      recordJsonCost("planning", data);
      return typeof data.subject === "string" && data.subject.trim() ? data.subject.trim() : local;
    } catch {
      return local;
    } finally {
      clearTimeout(timer);
    }
  }

  function resetPlanning() {
    announcedPlanRef.current = null;
    setInitialAmbiguityQuestions([]);
    setIntentQuestion(null);
    intentExchangesRef.current = [];
    briefRef.current = null;
    emphasisRef.current = [];
    researchRef.current = null;
    setInitialPlanningQuestions([]);
    setPlanningAnswers([]);
    setClarifyAnswers([]);
    setOutline(null);
    setPlanError(null);
    setPlanThoughts([]);
    setPlanScopingQuestions([]);
    setPlanAngle("standard");
    setLearnerProfile(null);
    setLearnerDepth(null);
    setDiagnosticQuestion(null);
    setDiagnosticExchanges([]);
    setDiagnosticBusy(false);
    learnerProfileRef.current = null;
    setDocumentPlanningActive(false);
    setFocusedDocumentPlanningActive(false);
    focusedPlanningFreshRef.current = null;
    planningRevisionRef.current = [];
    voiceLinesRef.current = [];
    setVoiceLines([]);
  }

  /**
   * The upload's page images, for the planner. Planning runs on the pages as well as their text —
   * a scanned PDF has no text, so a text-only planner planned it from two figure captions. A ref,
   * set as planning starts, because the fresh parse's id is not in state yet at that moment.
   */
  const planDocumentIdRef = useRef<string | null>(null);
  const withPlanPages = (body: Record<string, unknown>) =>
    body.sourceDocument && !body.documentId && (planDocumentIdRef.current ?? documentId)
      ? { ...body, documentId: planDocumentIdRef.current ?? documentId }
      : body;

  async function callPlanApi(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;
    try {
      const res = await fetch("/api/plan-lesson", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withPlanPages(body)),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      recordJsonCost("planning", data);
      if (!res.ok) throw new Error(data.error || "Planning failed.");
      return data;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
      setPlanError(err instanceof Error ? err.message : "Planning failed.");
      return null;
    }
  }

  /** Streams an outline (mode "outline" or "revise") from /api/plan-lesson as NDJSON, surfacing
   *  each `{type:"thought"}` line into planThoughts live as Aria "reasons" about the outline,
   *  each `{type:"scoping-question"}` into planScopingQuestions the INSTANT that subtopic's own
   *  question completes (mid-build, interleaved with thoughts — not batched at the end), then
   *  applying the final `{type:"outline"}` event. */
  async function streamOutlineRequest(body: Record<string, unknown>, fallbackTopic: string): Promise<PlanOutline | null> {
    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;
    setPlanLoading(true);
    setPlanError(null);
    setPlanThoughts([]);
    setPlanScopingQuestions([]);
    let finalOutline: PlanOutline | null = null;

    try {
      const res = await fetch("/api/plan-lesson", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The portrait goes with every outline request (first draft, revision, re-angle), so the
        // structure itself is planned for this student, not just the wording later.
        body: JSON.stringify({
          ...withPlanPages(body),
          ...personaField(),
          ...(requestTextRef.current ? { request: requestTextRef.current } : {}),
          ...(teachingPreference !== "adaptive" ? { teachingPreference } : {}),
          // How they asked for it to be taught (the question card): the outline follows it.
          ...(teachingChoicesRef.current.length ? { teaching: teachingChoicesRef.current } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Planning failed.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handle = (event: OutlineStreamEvent) => {
        if (event.type === "error") throw new Error(event.error || "Planning failed.");
        if ((event.type === "thought" || event.type === "status") && event.text) {
          setPlanThoughts((prev) => [...prev, event.text as string]);
        }
        if (event.type === "subtopic" && event.subtopic && typeof event.index === "number") {
          setOutline((prev) => {
            const nextSubtopics = [...(prev?.subtopics ?? [])];
            nextSubtopics[event.index as number] = event.subtopic as PlanOutline["subtopics"][number];
            return {
              topic: prev?.topic || fallbackTopic,
              subtopics: nextSubtopics.filter(Boolean),
              angle: typeof body.angle === "string" ? (body.angle as PlanningAngleId) : prev?.angle,
            };
          });
        }
        if (event.type === "scoping-question" && typeof event.subtopicIndex === "number" && event.question && Array.isArray(event.options)) {
          setPlanScopingQuestions((prev) => [...prev, { subtopicIndex: event.subtopicIndex as number, question: event.question as string, options: event.options as { label: string; instruction: string }[] }]);
        }
        if (event.type === "outline" && typeof event.costUsd === "number") addCost("planning", event.costUsd);
        if (event.type === "outline" && Array.isArray(event.subtopics)) {
          // The web material the outline was planned from; a revision keeps the material it had.
          if (event.research) researchRef.current = event.research;
          finalOutline = {
            topic: typeof event.topic === "string" ? event.topic : fallbackTopic,
            ...(event.scope === "question" || event.scope === "lesson" ? { scope: event.scope } : {}),
            ...(event.depth === "quick" || event.depth === "deep" ? { depth: event.depth } : {}),
            subtopics: event.subtopics,
            angle: typeof body.angle === "string" ? (body.angle as PlanningAngleId) : undefined,
            ...(researchRef.current ? { research: researchRef.current } : {}),
            ...(event.coverage ? { coverage: event.coverage } : {}),
          };
          setOutline(finalOutline);
        }
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex >= 0) {
          const line = buffer.slice(0, newlineIndex).trim();
          buffer = buffer.slice(newlineIndex + 1);
          if (line) handle(JSON.parse(line) as OutlineStreamEvent);
          newlineIndex = buffer.indexOf("\n");
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handle(JSON.parse(buffer.trim()) as OutlineStreamEvent);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
      setPlanError(err instanceof Error ? err.message : "Planning failed.");
      return null;
    } finally {
      // A superseded request must not clear the loading state its replacement just set.
      if (planAbortRef.current === controller) setPlanLoading(false);
    }
    return finalOutline;
  }

  async function requestOutline(t: string, clarifications: { question: string; answer: string }[], angle: PlanningAngleId = "standard") {
    setPhase("outline");
    setPlanAngle(angle);
    /*
     * The profile travels with the outline request, not just with the lecture.
     *
     * Adjusting depth after the structure is fixed cannot undo an outline whose first three
     * subtopics define terms this student already demonstrated — the subtopic list has to be
     * planned for them. Null when the conversation was skipped, and the route treats its absence
     * as "plan as before".
     */
    const planned = await streamOutlineRequest({
      mode: "outline",
      topic: t,
      clarifications,
      angle,
      sourceDocument,
      ...(learnerProfileRef.current ? { learnerProfile: learnerProfileRef.current } : {}),
      ...(learnerDepth ? { depth: learnerDepth } : {}),
      // Absent (fidelity stays at its "reference" default) for a topic with no upload — the
      // server treats a missing/no-op scope exactly like today's unlabeled behavior.
      ...(sourceDocument ? { sourceScope: sourceScopeRef.current } : {}),
      // What a chat plan asked a reference PDF to stress (lib/pdfEmphasis.ts): absent unless reference, whole or pages.
      ...(sourceDocument ? emphasisField(sourceScopeRef.current, emphasisRef.current) : {}),
      // What the student wants (lib/lessonIntent.ts), and — for a typed topic in the normal mode —
      // read up on it first and plan from what was found (lib/webResearch.ts).
      ...(briefRef.current ? { brief: briefRef.current } : {}),
      ...(researchWanted() ? { research: true, ...(profile?.learner ? { learnerBasics: profile.learner } : {}) } : {}),
    }, t);
    // Every outline — a one-board answer or a whole lesson — waits on the student: they review,
    // edit and press Build. The planner still sizes it (a question plans 1-2 topics).
    void planned;
  }

  /** "Teach it differently" — rerolls the entire outline through a different pedagogical angle
   *  instead of the default structure, so the same topic can produce a genuinely different lesson. */
  function rerollAngle(angle: PlanningAngleId) {
    setPlanAngle(angle);
    planningRevisionRef.current = [...planningRevisionRef.current.slice(-19), `Selected teaching angle: ${angle}.`];
    if (focusedDocumentPlanningActive) {
      const fresh = focusedPlanningFreshRef.current;
      streamOutlineRequest({
        mode: "document-question",
        topic,
        question: fresh?.focus ?? uploadFocus,
        transcript: fresh?.transcript ?? ocrTranscript,
        angle,
        sourceDocument: fresh?.sourceDocument ?? sourceDocument,
      }, topic);
      return;
    }
    streamOutlineRequest({ mode: "outline", topic, clarifications: clarifyAnswers, angle, sourceDocument }, topic);
  }

  // Structured uploads already carry an explicit source-grounded lesson plan. PDF/PPT uploads may
  // pause for scope choices before reaching this check, but their source plan is never rewritten.
  function shouldSkipPlanning(): boolean {
    const structuredUpload =
      uploadedFile?.kind === "suprnotes" ||
      uploadedFile?.kind === "task-folder" ||
      uploadedFile?.kind === "youtube" ||
      uploadedFile?.kind === "curriculum" ||
      uploadedFile?.kind === "pdf" ||
      uploadedFile?.kind === "pptx";
    return structuredUpload || Boolean(slideContext && !sourceDocument) || (DEMO_HARDCODED && !sourceDocument && !slideContext);
  }

  // Ask BEFORE drafting, but only ONE thing, only when genuinely warranted — never both at once:
  // (a) disambiguation if the topic is genuinely ambiguous (rare), or (b) 2-3 topic-specific
  // planning questions if there are real pre-draft decisions worth surfacing (also not every
  // topic gets these). Anything else skips straight to live drafting with NO gate at all — this
  // is the actual fix: previously a clear, non-ambiguous topic fell through to nothing, and the
  // only way to ever start a draft was through a generic hardcoded steering panel that showed
  // for every topic regardless of relevance. Both question types now render as ONE panel in the
  // main canvas (see the outline screen's `!outline` branch), never the side chat — the side
  // chat is reserved for what happens DURING/AFTER drafting starts (live reasoning, mid-build
  // scoping questions, freeform revise).
  /**
   * @param forceBuild Skip the outline step regardless of what state has flushed yet.
   *
   * shouldSkipPlanning() reads `uploadedFile`, which is set in the same tick as `uploadPhase`.
   * A caller that has just parsed a document already knows its source and scope before React has
   * committed state. `fresh` carries those values into either document planning or generation.
   */
  /**
   * A typed topic in the normal mode is planned from web research, after Aria settles what the
   * student wants. Never for an uploaded document or video (those ARE the material), and never in the
   * accessible modes (normal mode only).
   */
  function researchWanted(): boolean {
    return selectedMode.id === "none" && !sourceDocument && !uploadedFile;
  }

  /**
   * ONE ROUND of "what do you want from this lesson?" (lib/lessonIntent.ts). Either a question goes on
   * screen, or the brief is settled and the usual conversation (level, then what they know) starts.
   * Never blocks: a failed call settles on what the request alone says.
   */
  async function runIntent(subject: string) {
    setPlanLoading(true);
    // The profile the page holds travels too: the Study level must not depend on a slow server read.
    const data = await callPlanApi({ mode: "intent", topic: subject, request: requestTextRef.current || subject, exchanges: intentExchangesRef.current, ...(profile?.learner ? { learnerBasics: profile.learner } : {}) });
    setPlanLoading(false);
    if (data?.brief && typeof data.brief === "object") briefRef.current = data.brief as LessonBrief;
    // No question is asked here any more (owner, 2026-10-20: the intake asks only what the student
    // knows). The brief is still read from the request: an exam board or level they named still counts.
    setIntentQuestion(null);
    await beginLearnerConversation(subject, intentExchangesRef.current.length > 0);
  }

  function answerIntent(question: string, answer: string) {
    intentExchangesRef.current = [...intentExchangesRef.current, { question, answer }];
    setIntentQuestion(null);
    void runIntent(topic);
  }

  /** The student chose "use it as a reference" on the source-mode screen. Strict never plans. */
  function referencePlanning(): boolean {
    return sourceModeChosenRef.current && sourceScopeRef.current.fidelity === "reference";
  }

  async function startPlanning(t: string, forceBuild = false, fresh?: FreshUpload) {
    const raw = t.trim();
    if (!raw) return;
    ensureSpendTag();
    setInput("");
    setError(null);
    resetPlanning();
    if (fresh?.documentId) planDocumentIdRef.current = fresh.documentId;
    requestTextRef.current = raw;
    /*
     * A REFERENCE LESSON PLANS LIKE A TYPED TOPIC.
     *
     * The three document branches below — exact question, scope chips, whole-document outline — were
     * reference mode's whole conversation, and none of them ran the depth question and diagnostic
     * that a typed topic gets. Choosing "use it as a reference" skips all three, AND the
     * shouldSkipPlanning() build that follows them — which is true for every PDF, so it had been
     * sending reference lessons straight to build() with no questions and no outline. The document
     * still travels with every request (requestOutline sends it, with the scope and the profile); it
     * just stops dictating the shape. Strict never reaches this function.
     */
    const referenceChosen = referencePlanning();
    const planningDocument = fresh?.sourceDocument ?? sourceDocument;
    const planningFocus = fresh?.focus ?? uploadFocus;
    const planningKind = fresh?.kind ?? uploadedFile?.kind;
    const isPdfOrDeck = (planningKind === "pdf" || planningKind === "pptx") && Boolean(planningDocument);

    // A TYPED PROMPT OPENS THE QUESTION CARD AT ONCE (owner, 2026-10-23): no "Planning…" screen and no
    // separate screen before it — naming the subject, the ambiguity check, the goal and the parts are
    // all asked for together and fill the card as they arrive (startTypedCard).
    if (!forceBuild && !fresh && researchWanted() && !shouldSkipPlanning()) {
      startTypedCard(raw);
      return;
    }

    // Shown at once from the local cleaner, then replaced by the named subject a moment later.
    setTopic(topicKeywords(raw) || raw);
    /*
     * A reference lesson is TITLED BY ITS DOCUMENT'S FIRST PAGE — the cover or opening heading says
     * what the document is. Naming it after the typed words titled an actuators PDF "Camera Sensor".
     * When page 1 has no usable title (a deck whose first slide is "Slide 1"), the subject is still
     * named from the DOCUMENT, not the typed words — the namer reads the document when the text
     * only points at it. A typed question keeps its own subject: that is what the lecture answers.
     * The typed request is not lost: it stays in requestTextRef and travels as the planning focus.
     */
    // A drawn area keeps the subject read off the area itself (lectureSubject), not the document's.
    // A question about the document keeps its own subject, however it is worded (isSpecificDocumentRequest).
    const referenceNamesDocument = referenceChosen && !isQuestionAboutFile(raw) && !isSpecificDocumentRequest(raw, planningDocument) && !fresh?.scopeSelected;
    const trimmed = chatPlanRef.current?.slots.topic?.trim()
      || (referenceNamesDocument && firstPageTitle(planningDocument))
      || await nameSubject(referenceNamesDocument ? "explain this document" : raw, planningDocument, fresh?.documentId ?? documentId);
    setTopic(trimmed);
    // The parts and checks are written while the topic is checked for ambiguity (lib/intake.ts).
    const prefetchDoc = isSuprnotesLessonInput(planningDocument) ? planningDocument : null;
    intakeDocRef.current = prefetchDoc;
    if ((!prefetchDoc || referenceChosen) && !chatPlanRef.current) prefetchIntake(trimmed, prefetchDoc);

    if (referenceChosen) {
      /*
       * The typed flow's approve builds with focusedPlanningFreshRef — which only the skipped document
       * branches used to fill. Set it here, or a lesson on a DRAGGED REGION loses its region, its
       * transcript and its focus when the outline is approved.
       */
      focusedPlanningFreshRef.current = {
        ...fresh,
        sourceDocument: planningDocument ?? undefined,
        focus: planningFocus,
        kind: planningKind,
      };
    }

    // A reference lesson planned in the chat: everything the cards would ask is answered — straight to its outline.
    if (referenceChosen && chatPlanRef.current && !forceBuild) {
      const planned = chatPlanRef.current;
      chatPlanRef.current = null;
      applyChatPlan(trimmed, planned);
      requestOutline(trimmed, [], "standard");
      return;
    }

    /*
     * A DRAWN AREA IS PLANNED FROM THE AREA, in reference mode too. Reference skipping this branch
     * sent a box through the whole-document conversation, whose outline was planned from every
     * section of the page — a lecture "from this area" that taught the page around it.
     */
    const regionDrawn = Boolean(fresh?.scopeSelected);
    const shouldPlanExactQuestion = isPdfOrDeck
      && (!referenceChosen || regionDrawn)
      && !isWholeDocumentRequest(planningFocus)
      && (regionDrawn || isSpecificDocumentRequest(planningFocus, planningDocument));

    if (!forceBuild && shouldPlanExactQuestion) {
      setFocusedDocumentPlanningActive(true);
      focusedPlanningFreshRef.current = {
        ...fresh,
        sourceDocument: planningDocument ?? undefined,
        focus: planningFocus,
        kind: planningKind,
      };
      setPhase("outline");
      await streamOutlineRequest({
        mode: "document-question",
        topic: trimmed,
        question: planningFocus,
        transcript: fresh?.transcript ?? ocrTranscript,
        sourceDocument: planningDocument,
      }, trimmed);
      return;
    }

    if (!forceBuild && isPdfOrDeck && !referenceChosen && !fresh?.scopeSelected && shouldPlanDocumentScope(planningDocument, planningFocus)) {
      setDocumentPlanningActive(true);
      setPhase("outline");
      setPlanLoading(true);
      const data = await callPlanApi({ mode: "document-scope", topic: trimmed, sourceDocument: planningDocument });
      setPlanLoading(false);
      const questions = data && Array.isArray(data.planningQuestions)
        ? (data.planningQuestions as ScopingQuestion[]).filter((question) =>
            // The page-selection handoff already asked this exact contract. Reference mode keeps
            // adaptive scope/depth planning, but never asks the student to choose fidelity twice.
            !(sourceModeChosenRef.current && question.kind === "fidelity"),
          )
        : [];
      const fallback = fallbackDocumentScopeQuestion(planningDocument);
      if (!questions.length && fallback) setPlanError(null);
      setInitialPlanningQuestions(questions.length ? questions : fallback ? [fallback] : []);
      if (questions.length || fallback) return;
      build(trimmed, undefined, fresh);
      return;
    }

    /**
     * A WHOLE-DOCUMENT UPLOAD GETS THE PLANNING SCREEN TOO.
     *
     * It used to fall straight through to build(), so selecting pages and asking nothing produced a
     * silent wait behind a fixed status line — while typing a topic got Aria drafting an outline
     * section by section in a chat you could steer. Same product, two completely different levels of
     * involvement, decided by whether the material arrived as a file or as a sentence.
     *
     * `mode: "outline"` already grounds itself in the uploaded document (see the sourceDocLine in
     * app/api/plan-lesson/route.ts), so this is the identical call a typed topic makes, with the
     * document attached — not a second planning path that can drift from the first.
     *
     * NOTE: on this path the outline is only a preview. For a document lesson the lecture is built from
     * the document's own section plan (lib/progressivePlan.ts sourceDocumentPlan); only a REFERENCE
     * lesson — which skips this branch for the typed-topic flow above — is built from its outline.
     * A focused question keeps its own path above and is untouched.
     */
    if (!forceBuild && isPdfOrDeck && !referenceChosen) {
      setDocumentPlanningActive(true);
      focusedPlanningFreshRef.current = {
        ...fresh,
        sourceDocument: planningDocument ?? undefined,
        focus: "",
        kind: planningKind,
      };
      setPhase("outline");
      await streamOutlineRequest({
        mode: "outline",
        topic: trimmed,
        clarifications: [],
        sourceDocument: planningDocument,
      }, trimmed);
      return;
    }

    // Every PDF counts as "skip planning" here — except one the student chose to use as a reference.
    if (forceBuild || (shouldSkipPlanning() && !referenceChosen)) {
      const normalizedFresh = isPdfOrDeck && isWholeDocumentRequest(planningFocus)
        ? { ...fresh, sourceDocument: planningDocument, focus: "", kind: planningKind }
        : fresh;
      build(trimmed, undefined, normalizedFresh);
      return;
    }

    setPhase("outline");
    setPlanLoading(true);
    const data = await callPlanApi({ mode: "clarify", topic: trimmed, sourceDocument });
    setPlanLoading(false);
    if (data && data.ambiguous === true && Array.isArray(data.questions) && data.questions.length > 0) {
      // Genuinely vague — hold off on drafting until the student resolves it.
      setInitialAmbiguityQuestions(data.questions as ClarifyQuestion[]);
      return;
    }
    // A typed topic in the normal mode: first settle what the student wants from it (runIntent),
    // which then starts the conversation below.
    if (researchWanted()) {
      await runIntent(trimmed);
      return;
    }
    await beginLearnerConversation(trimmed, false);
  }

  /** One /api/plan-lesson call that does not cancel the others (callPlanApi aborts whatever came before). */
  async function planFetch(body: Record<string, unknown>, ms = 15_000): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch("/api/plan-lesson", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
      const data = await res.json().catch(() => null);
      if (data) recordJsonCost("planning", data);
      return res.ok ? data : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * THE QUESTION CARD, OPENED THE MOMENT ENTER IS PRESSED (owner, 2026-10-23: "it should not show
   * planning and then in the next window it should appear", "it may ask multiple questions like Claude
   * does"). The card is on screen at once with its "What you know" tab loading; four calls run
   * together and each fills its part as it arrives:
   *   - the subject's name (the title, and what the plan is made for);
   *   - the parts and their checks;
   *   - the ambiguity check — an ambiguous topic gets a "Which one" tab first (it was its own screen);
   *   - the intent — a "Your goal" tab (it was worked out and never shown).
   * Before, these ran one after another behind "Planning…", 5-10 seconds before the card.
   */
  function startTypedCard(raw: string) {
    // A title to show until the subject is named: a question's lead-in and a trailing "Subject: …" are
    // not the subject ("How can we detect if a graph is bipartite" was titled "How Can We Detect", and
    // that title then asked "What are we detecting? Emotions, Fraud…" — owner, 2026-10-23).
    const asked = raw
      .replace(/[.;,]?\s*\bsubject\s*:?\s*[A-Za-z &]+$/i, "")
      .replace(/^(?:how|what|why|when|where|which)\s+(?:(?:can|could|do|does|did|is|are|would|should|will)\s+)?(?:(?:we|you|i|one)\s+)?/i, "")
      .replace(/^(?:detect|check|find out|tell|know|determine|test|decide|see)\s+(?:if|whether)\s+/i, "")
      .trim();
    const quick = topicKeywords(asked || raw) || raw;
    const run = ++typedCardRunRef.current;
    const live = () => typedCardRunRef.current === run && intakeRef.current !== null;
    setTopic(quick);
    const seeded = emptyProfile(quick);
    setLearnerProfile(seeded);
    learnerProfileRef.current = seeded;
    setMemoryNote(null);
    lastStudentAnswerRef.current = "";
    spokenQuestionRef.current = "";
    isDepthQuestionRef.current = false;
    setDiagnosticRemark(null);
    setClarifyAnswers([]);
    intentExchangesRef.current = [];
    intakeThenRef.current = null;
    intakeDocRef.current = null;
    intakePrefetchRef.current = null;
    teachingChoicesRef.current = [];
    const known = profileLevelForTopic(profile?.learner ?? null, quick);
    if (known) setMemoryNote(known.subject ? `${explainedFor(known.level.label)} in ${known.subject.label}, from your profile.` : `${explainedFor(known.level.label)}.`);
    setPhase("outline");
    updateIntake({ stage: "card", parts: [], known: [], answers: {}, tab: "parts", loadingParts: true, loadingTeaching: true }, quick);

    typedSubjectRef.current = nameSubject(raw, null, null).then((name) => {
      if (live()) {
        setTopic(name);
        if (intakeRef.current) intakeRef.current.topic = name;
      }
      return name;
    });
    // The parts and the ambiguity check read the WHOLE request, never the short title.
    void fetchIntake(raw).then((parts) => {
      if (!live()) return;
      const st = intakeRef.current!;
      // Re-asked for a meaning the student chose meanwhile: that answer's parts win.
      if (st.meaningAnswer) return;
      updateIntake({ ...st, parts: parts.length >= 2 ? parts : [], loadingParts: false });
      // No parts (a failed call) and nothing else to ask once the other answers are in: plan straight
      // away, as before — never an empty card.
      if (parts.length < 2) {
        window.setTimeout(() => {
          const now = intakeRef.current;
          if (live() && now && !now.meaning && !now.goal && !now.parts.length && !now.teaching?.length && !now.loadingTeaching) void submitIntakeCard();
        }, 4000);
      }
    });
    void planFetch({ mode: "clarify", topic: raw }).then((data) => {
      if (!live() || !data || data.ambiguous !== true || !Array.isArray(data.questions) || !data.questions.length) return;
      const q = data.questions[0] as ClarifyQuestion;
      if (!q?.question || !Array.isArray(q.options) || q.options.length < 2) return;
      const st = intakeRef.current!;
      // Opened on it only if the student has not started on the card yet.
      const untouched = st.tab === "parts" && !st.known.length && !st.allNew && !st.other;
      updateIntake({ ...st, meaning: { question: q.question, options: q.options.slice(0, 5) }, ...(untouched ? { tab: MEANING_TAB } : {}) });
    });
    // How they want it taught: questions written for this topic (lib/teachingQuestions.ts), last on the card.
    void planFetch({ mode: "teaching", topic: quick, request: raw }).then(async (data) => {
      // The last question is always who teaches (lib/teachers.ts), when this server has more than one teacher.
      const questions = await withTeacherQuestion(Array.isArray(data?.questions) ? (data!.questions as TeachingQuestion[]) : []);
      if (!live()) return;
      const st = intakeRef.current!;
      // Waiting on their loading tab: the first of them opens — or, with none, the card is done.
      const waiting = st.tab === `${TEACH_TAB_PREFIX}loading`;
      updateIntake({ ...st, teaching: questions, loadingTeaching: false, ...(waiting && questions.length ? { tab: `${TEACH_TAB_PREFIX}${questions[0].id}` } : {}) });
      if (waiting && !questions.length) void submitIntakeCard();
    });
    void planFetch({ mode: "intent", topic: quick, request: raw, exchanges: [], ...(profile?.learner ? { learnerBasics: profile.learner } : {}) }).then((data) => {
      if (!live() || !data) return;
      if (data.brief && typeof data.brief === "object") briefRef.current = data.brief as LessonBrief;
      const asked = data.question as IntentQuestion | null | undefined;
      if (data.complete !== false || !asked?.question || !Array.isArray(asked.options) || asked.options.length < 2) return;
      const st = intakeRef.current!;
      updateIntake({ ...st, goal: { question: asked.question, options: asked.options.slice(0, 5) } });
    });
  }

  /**
   * The conversation about the student before the outline: their level, then what they already know.
   * `settledByIntent`: the "what do you want?" questions were just asked, and when they settled the
   * curriculum or level the depth question is not asked on top of them.
   */
  async function beginLearnerConversation(trimmed: string, settledByIntent: boolean) {
    /*
     * GETTING TO KNOW THE STUDENT, simply (lib/intake.ts, owner 2026-10-20). The old conversation
     * asked their level, then hard "why" questions only someone who had mastered the topic could
     * answer. Now: the topic's parts as chips they mark, then up to three very basic checks.
     *
     * Past lessons are NOT read here (owner: what Aria learns is for this lesson only). The account's
     * Study level still words everything, and the note says so.
     */
    const seeded = emptyProfile(trimmed);
    setLearnerProfile(seeded);
    learnerProfileRef.current = seeded;
    setMemoryNote(null);
    lastStudentAnswerRef.current = "";
    spokenQuestionRef.current = "";
    isDepthQuestionRef.current = false;
    setDiagnosticRemark(null);
    const known = profileLevelForTopic(profile?.learner ?? null, trimmed);
    const told = settledByIntent ? briefRef.current?.curriculum ?? briefRef.current?.level : briefRef.current?.curriculum ?? briefRef.current?.level;
    if (known) setMemoryNote(known.subject ? `${explainedFor(known.level.label)} in ${known.subject.label}, from your profile.` : `${explainedFor(known.level.label)}.`);
    else if (told) setMemoryNote(`${explainedFor(told)}, as you asked.`);
    await startIntake(trimmed);
  }

  /** The parts of the topic, written for this student (one call), then shown as chips. */
  /**
   * The intake call on its own fetch (callPlanApi aborts whatever call came before it, and this one
   * runs alongside the others). A PDF's parts are its own sections (lib/canvas/documentContext.ts):
   * the chips name what the lesson will really teach, and the checks ask only what the pages say.
   * A QUESTION asked of a reference PDF is asked about the parts its answer needs, not the whole
   * document's sections (owner, 2026-10-27: "how single rotation works" was asked about all seven of an
   * AVL chapter's sections, and the lecture then answered the question with none of the answers used).
   */
  /** A question asked of a PDF used as a reference: the page narrowed its scope to the question. */
  function referenceQuestionAsked(): boolean {
    const scope = sourceScopeRef.current;
    return scope.fidelity === "reference" && scope.breadth.kind !== "whole";
  }

  function fetchIntake(subject: string, opts: { doc?: SuprnotesLessonInput | null; strict?: boolean; note?: string } = {}): Promise<IntakePart[]> {
    const doc = opts.doc ?? null;
    const scope = sourceScopeRef.current;
    const question = doc && !opts.strict && scope.fidelity === "reference" && scope.breadth.kind !== "whole" ? scope.breadth.focus.trim() : "";
    const given = doc && !question ? documentSections(doc) : [];
    return fetch("/api/plan-lesson", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "intake",
        topic: subject,
        request: `${question || requestTextRef.current || subject}${opts.note ? ` (${opts.note})` : ""}`,
        ...(given.length ? { parts: given } : {}),
        ...(doc ? { sourceDocument: doc } : {}),
        ...(question ? { question: true } : {}),
        ...(opts.strict ? { strict: true } : {}),
      }),
    })
      .then((r) => r.json())
      .then((data: { parts?: IntakePart[] }) => (Array.isArray(data.parts) ? data.parts : []))
      .catch(() => []);
  }
  const intakeKey = (subject: string, doc: SuprnotesLessonInput | null | undefined, strict?: boolean) => `${subject}|${doc ? (doc.contentBlocks ?? []).length : 0}|${strict ? "strict" : ""}`;
  function prefetchIntake(subject: string, doc: SuprnotesLessonInput | null | undefined, strict?: boolean) {
    intakePrefetchRef.current = { key: intakeKey(subject, doc, strict), promise: fetchIntake(subject, { doc, strict }) };
  }

  async function startIntake(subject: string, opts: { doc?: SuprnotesLessonInput | null; strict?: boolean; then?: () => void } = {}) {
    intakeRef.current = null;
    intakeThenRef.current = opts.then ?? null;
    setIntake({ stage: "loading", parts: [], known: [], answers: {}, tab: "parts" });
    const doc = opts.doc ?? intakeDocRef.current ?? (isSuprnotesLessonInput(sourceDocument) ? sourceDocument : null);
    // A previous lesson's answers never reach this one's outline.
    teachingChoicesRef.current = [];
    /*
     * A QUESTION ASKED OF A REFERENCE PDF IS ASKED ABOUT ITSELF (owner, 2026-10-27: "if a specific question is
     * asked just ask questions about that certain subtopic, like how it shall be taught, and create a lecture
     * catering to the specific question"): its parts (fetchIntake), and how they want THIS answer taught —
     * the typed card's teaching questions, written for the question, last on the card.
     */
    const scope = sourceScopeRef.current;
    const question = doc && !opts.strict && scope.fidelity === "reference" && scope.breadth.kind !== "whole" ? scope.breadth.focus.trim() : "";
    const teaching = question
      ? planFetch({ mode: "teaching", topic: subject, request: question, document: true }).then((data) => withTeacherQuestion(Array.isArray(data?.questions) ? (data!.questions as TeachingQuestion[]) : []))
      : null;
    const early = intakePrefetchRef.current;
    intakePrefetchRef.current = null;
    // A topic made clear by the student ("CNN": the neural network) asks again, with their answer.
    const note = clarifyAnswers.map((a) => a.answer).join("; ");
    const parts = early && early.key === intakeKey(subject, doc, opts.strict) && !note ? await early.promise : await fetchIntake(subject, { doc, strict: opts.strict, note });
    if (parts.length < 2) {
      // No parts (a failed call): plan straight away, as for a beginner. Never back to the old questions.
      finishIntake(subject, [], {}, {});
      return;
    }
    updateIntake({ stage: "card", parts, known: [], answers: {}, tab: "parts", ...(teaching ? { loadingTeaching: true } : {}) }, subject);
    void teaching?.then((questions) => {
      const st = intakeRef.current;
      if (!st || st.topic !== subject || st.stage !== "card") return;
      // Waiting on their loading tab: the first of them opens — or, with none, the card is done.
      const waiting = st.tab === `${TEACH_TAB_PREFIX}loading`;
      updateIntake({ ...st, teaching: questions, loadingTeaching: false, ...(waiting && questions.length ? { tab: `${TEACH_TAB_PREFIX}${questions[0].id}` } : {}) });
      if (waiting && !questions.length) void submitIntakeCard();
    });
  }

  /** The card's state, kept in a ref too (the voice callbacks read it). */
  function updateIntake(next: IntakeState, subject = intakeRef.current?.topic ?? topic) {
    intakeRef.current = { ...next, topic: subject };
    setIntake(next);
  }

  /** An answer on the card: the parts' ticks (one multi-select), or a check's one pick. */
  function answerIntakeCard(questionId: string, labels: string[]) {
    const st = intakeRef.current;
    if (!st) return;
    if (questionId === "parts") {
      // What the student typed in the Other box: the one label that is not a part's or "all new". The
      // parts it names are ticked (they can untick them), and its words go to the planner as they are.
      const isOption = (l: string) => l === ALL_NEW || st.parts.some((p) => p.label === l);
      const other = labels.find((l) => !isOption(l));
      const typed = other && other !== st.other ? typedParts(other, st.parts) : null;
      // "It's all new" and the parts' ticks exclude each other, whichever was picked last.
      const picked = labels.filter(isOption).pop();
      const ticked = picked === ALL_NEW && !typed?.known.length ? [] : st.parts.filter((p) => labels.includes(p.label) || typed?.known.includes(p.id)).map((p) => p.id);
      const allNew = ticked.length === 0 && ((picked === ALL_NEW && labels.includes(ALL_NEW)) || Boolean(typed?.allNew));
      updateIntake({ ...st, known: ticked, allNew, other });
      return;
    }
    // WHICH ONE (an ambiguous typed topic): the meaning is kept for the plan, and the parts are asked for
    // again for that meaning — the parts written before the student said which one were for neither.
    if (questionId === MEANING_TAB && st.meaning) {
      const answer = labels[0] ?? "";
      if (!answer || answer === st.meaningAnswer) return;
      setClarifyAnswers([{ question: st.meaning.question, answer }]);
      updateIntake({ ...st, meaningAnswer: answer, parts: [], known: [], answers: {}, allNew: false, other: undefined, loadingParts: true });
      const run = typedCardRunRef.current;
      void fetchIntake(requestTextRef.current || st.topic, { note: answer }).then((parts) => {
        const now = intakeRef.current;
        if (typedCardRunRef.current !== run || !now || now.meaningAnswer !== answer) return;
        updateIntake({ ...now, parts: parts.length >= 2 ? parts : [], loadingParts: false });
      });
      return;
    }
    // HOW TO TEACH IT (lib/teachingQuestions.ts): its picks as they are, for the plan and the lecture.
    if (questionId.startsWith(TEACH_TAB_PREFIX)) {
      updateIntake({ ...st, teachingAnswers: { ...st.teachingAnswers, [questionId.slice(TEACH_TAB_PREFIX.length)]: labels } });
      return;
    }
    // YOUR GOAL: one answer to the intent question, for the plan (lib/lessonIntent.ts).
    if (questionId === GOAL_TAB && st.goal) {
      updateIntake({ ...st, goalAnswer: labels[0] ?? "" });
      return;
    }
    const partId = questionId.replace(/^check-/, "");
    updateIntake({ ...st, answers: { ...st.answers, [partId]: labels[0] ?? "" } });
  }

  /** A click on the card: Aria stops reading it, and asks the rest without reading the options. */
  function touchCard() {
    cardTouchedRunRef.current = typedCardRunRef.current;
    planningVoice.silence();
  }

  function intakeTab(tab: string) {
    const st = intakeRef.current;
    if (st) updateIntake({ ...st, tab });
  }

  /** Submit: the checks are graded and the plan is made from every part's status. */
  async function submitIntakeCard() {
    const st = intakeRef.current;
    if (!st || submittingCardRef.current) return;
    submittingCardRef.current = true;
    const run = typedCardRunRef.current;
    try {
      await submitCard(st, run);
    } finally {
      submittingCardRef.current = false;
    }
  }
  async function submitCard(st: IntakeState & { topic: string }, run: number) {
    // How they want it taught, for the outline and the lecture (lib/teachingQuestions.ts).
    // Who teaches is the student's teacher from now on (lib/teachers.ts; also in Settings); it is not a planning answer.
    const pickedTeacher = st.teachingAnswers?.[TEACHER_QUESTION_ID]?.[0];
    const teacher = pickedTeacher ? TEACHERS.find((t) => t.name === pickedTeacher || t.key === pickedTeacher) : undefined;
    if (teacher) setVoiceChoice(teacher.key);
    teachingChoicesRef.current = teachingChoices((st.teaching ?? []).filter((q) => q.id !== TEACHER_QUESTION_ID), st.teachingAnswers ?? {});
    // A typed prompt's card: the goal they chose settles the lesson's brief (one short call), and the
    // plan is made for the subject's proper name (asked for when the card opened, at most 4 s).
    if (st.goal && st.goalAnswer) {
      intentExchangesRef.current = [{ question: st.goal.question, answer: st.goalAnswer }];
      const data = await planFetch({ mode: "intent", topic: st.topic, request: requestTextRef.current || st.topic, exchanges: intentExchangesRef.current, ...(profile?.learner ? { learnerBasics: profile.learner } : {}) }, 6000);
      if (data?.brief && typeof data.brief === "object") briefRef.current = data.brief as LessonBrief;
    }
    const subject = typedSubjectRef.current ? await typedSubjectRef.current : st.topic;
    typedSubjectRef.current = null;
    // A new prompt was started while this one was finishing: this card is gone.
    if (typedCardRunRef.current !== run || !intakeRef.current) return;
    const outcomes = gradeCard(st.parts, st.known, st.answers);
    // Right or wrong, said back before the plan (a typed prompt's card; document lessons keep theirs).
    const line = !intakeDocRef.current ? cardChecksVoiceLine(st.parts, outcomes, st.answers) : "";
    if (line) {
      lastVerdictHeardRef.current = false;
      setSayingLastVerdict(true);
      voiceSay(`${line} Then say you are putting their plan together. Nothing else.`);
    }
    finishIntake(subject, st.parts, markOf(st.known), outcomes, st.other);
  }

  /** What the student said aloud, on whichever tab is open. */
  function hearIntake(text: string) {
    const st = intakeRef.current;
    if (!st) return;
    const card = cardQuestions(st);
    const open = card.find((q) => q.id === st.tab);
    if (!open) {
      if (/\b(submit|done|yes|go|start|ready|that'?s (it|all)|let'?s go)\b/i.test(text)) submitIntakeCard();
      return;
    }
    if (open.id === "parts") {
      const heard = matchSpokenParts(text, st.parts);
      const known = heard.allNew ? [] : [...new Set([...st.known, ...Object.entries(heard.marks).filter(([, m]) => m === "know").map(([id]) => id)])];
      const next = { ...st, known, allNew: heard.allNew };
      if (heard.allNew || heard.done) {
        const tabs = cardQuestions({ ...st, known }).map((q) => q.id);
        next.tab = tabs[tabs.indexOf("parts") + 1] ?? "parts";
        updateIntake(next);
        // The last question answered: the card is done (there is no Submit card).
        if (!tabs[tabs.indexOf("parts") + 1]) void submitIntakeCard();
        return;
      }
      updateIntake(next);
      return;
    }
    const meant = matchSpokenAnswer(text, open.options.map((o) => o.label), lastVoiceQuestionRef.current);
    if (!meant || meant.kind !== "option") return;
    setVoicePick(meant.option);
    window.setTimeout(() => {
      setVoicePick(null);
      answerIntakeCard(open.id, [meant.option]);
      const after = intakeRef.current;
      if (!after) return;
      const tabs = cardQuestions(after).map((q) => q.id);
      const following = tabs[tabs.indexOf(open.id) + 1];
      // The last question answered: the card is done (there is no Submit card).
      if (following) intakeTab(following);
      else void submitIntakeCard();
    }, 650);
  }

  /**
   * THE CHAT PLANNER'S PLAN (docs/chat-planner.md "Handoffs"). The chat settled what the planning cards ask —
   * level, goal, what they know, teacher, quick checks, the source and how to use it — so they are skipped:
   *   - a typed topic goes straight to its outline (the usual outline screen, research and syllabus included);
   *   - a file is fetched from the chat's upload (/api/planner/attach/[id]) and enters the phone-capture path, and
   *     the strict/reference screen is answered from the plan (effect below): strict builds, reference outlines.
   */
  const chatPlanRef = useRef<PlannerResult | null>(null);
  const chatSourceChoiceRef = useRef<{ fidelity: PdfFidelity; question: string } | null>(null);
  /**
   * The chat already chose strict or reference, so the source-mode screen is answered for the student — it must
   * not be SHOWN on the way (owner, 2026-11-30: after the chat, the old "Stick to the pages / Explain beyond the
   * pages" screen appeared for a moment before planning). While this is set, that screen renders as the
   * "getting your lesson ready" status instead.
   */
  const [chatChoosing, setChatChoosing] = useState(false);
  async function startFromChatPlan(planned: PlannerResult) {
    ensureSpendTag();
    const { slots, attachments } = planned;
    const subject = slots.topic?.trim() || slots.request?.trim() || "";
    const file = slots.source ? attachments.find((a) => a.id === slots.source!.attachmentId) : undefined;
    if (!file) {
      if (!subject) { go("landing"); return; }
      resetPlanning();
      setError(null);
      requestTextRef.current = slots.request?.trim() || subject;
      setTopic(subject);
      applyChatPlan(subject, planned);
      requestOutline(subject, [], "standard");
      return;
    }
    setUploadError(null);
    setUploadPhase("reading");
    try {
      const res = await fetch(`/api/planner/attach/${encodeURIComponent(file.id)}`);
      const parse = await res.json().catch(() => ({}));
      if (!res.ok || !parse?.sourceDocument) throw new Error(typeof parse?.error === "string" ? parse.error : "That file is no longer here. Please add it again.");
      if (slots.teacher) setVoiceChoice(slots.teacher);
      requestTextRef.current = slots.request?.trim() || subject;
      const scope = slots.source?.scope;
      const question = scope?.kind === "question" ? scope.text.trim() : scope?.kind === "pages" ? `pages ${scope.pages.join(", ")}` : "";
      const fidelity: PdfFidelity = slots.source?.fidelity === "strict" ? "strict" : "reference";
      chatPlanRef.current = planned;
      chatSourceChoiceRef.current = { fidelity, question };
      setChatChoosing(true);
      // Strict builds without planning (owner, 2026-11-25), but the chat's quick checks and teacher still count.
      if (fidelity === "strict") teachingChoicesRef.current = toTeachingChoices(slots);
      ingestCaptured({ ...parse, fileName: file.name, pageCount: typeof parse.pageCount === "number" ? parse.pageCount : file.pageCount });
    } catch (error) {
      chatPlanRef.current = null;
      chatSourceChoiceRef.current = null;
      setChatChoosing(false);
      setUploadError(error instanceof Error ? error.message : "Could not read that file.");
      setUploadPhase("error");
    }
  }
  /** The chat's answers into the refs the outline and the lecture read (after resetPlanning, which clears them). */
  function applyChatPlan(subject: string, planned: PlannerResult) {
    const { slots } = planned;
    if (slots.teacher) setVoiceChoice(slots.teacher);
    // The old card's questions asked in the chat (lib/planner/card.ts): its intent brief and teaching answers, as the
    // card handed them on; what the chat itself learned fills the rest.
    // The plan's focus (a part whose quick check was missed, or one they named) is kept in both: the card's brief and
    // teaching answers never carried it (lib/planner/worksheet.ts withFocusInBrief / withFocusChoice; strict unchanged).
    briefRef.current = withFocusInBrief(slots.card?.brief ? { ...toBrief(slots), ...sanitizeBrief(slots.card.brief) } : toBrief(slots), slots);
    teachingChoicesRef.current = withFocusChoice(cardTeachingChoices(slots.card) ?? toTeachingChoices(slots), slots);
    // What to stress in an attached file taught as a reference, whole or on pages (none for a question or strict):
    // it reaches the PDF outline and lecture as `emphasis` (lib/pdfEmphasis.ts), which the PDF scope never carried.
    const studentLines = (planned.transcript ?? "").split(/\r?\n/).filter((l) => l.startsWith("Student: ")).map((l) => l.slice(9));
    emphasisRef.current = emphasisFromChatPlan(slots, cardTeachingChoices(slots.card) ?? [], studentLines);
    const readings = toLearnerParts(slots);
    const base = learnerProfileRef.current ?? emptyProfile(subject);
    const next: LearnerProfile = readings.length
      ? profileFromIntake(subject, readings, base, (slots.notes ?? []).join("; "))
      : { ...base, claimedLevel: 2, confidence: "medium" };
    setLearnerProfile(next);
    learnerProfileRef.current = next;
    setLearnerDepth(resolveDepth(next));
  }
  // The chat already said strict or reference (and whole or a question): answer the source-mode screen for it.
  useEffect(() => {
    const choice = chatSourceChoiceRef.current;
    if (phase !== "source-mode" || !sourceModeStart || !choice) return;
    chatSourceChoiceRef.current = null;
    chooseSourceMode(choice.fidelity, choice.question || undefined);
    // Answered: the screen's data is cleared, so the page shows the status until planning or the build takes over.
    setChatChoosing(false);
    // chooseSourceMode reads this render's sourceModeStart; it runs once per chat plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sourceModeStart]);

  /** Every part's status into the profile the plan reads, then the plan. */
  function finishIntake(subject: string, parts: IntakePart[], marks: Record<string, PartMark>, outcomes: Record<string, CheckOutcome>, ownWords = "") {
    const base = learnerProfileRef.current ?? emptyProfile(subject);
    const next: LearnerProfile = parts.length
      ? profileFromIntake(subject, readParts(parts, marks, outcomes), base, ownWords)
      : { ...base, claimedLevel: 2, confidence: "medium" };
    setLearnerProfile(next);
    learnerProfileRef.current = next;
    setLearnerDepth(resolveDepth(next));
    intakeRef.current = null;
    setIntake(null);
    setDiagnosticQuestion(null);
    if (lastVerdictRef.current && lastStudentAnswerRef.current) {
      lastVerdictHeardRef.current = false;
      setSayingLastVerdict(true);
      voiceSay(`The student just answered: "${lastStudentAnswerRef.current.slice(0, 200)}". ${verdictVoiceLine(lastVerdictRef.current)} Then say you are putting their plan together. Nothing else.`);
      lastVerdictRef.current = null;
    }
    const then = intakeThenRef.current;
    intakeThenRef.current = null;
    if (then) {
      then();
      return;
    }
    requestOutline(subject, clarifyAnswers, planAngle);
  }
  useEffect(() => {
    intakeActionsRef.current = { heard: hearIntake };
  });

  /**
   * One turn of the pre-lesson conversation.
   *
   * Answer in, updated profile out, and either the next question or the outline. The server is
   * stateless about this — the profile round-trips on every turn — so this function is the only
   * place the conversation's state lives.
   *
   * NEVER BLOCKS THE LESSON. Every failure path here falls through to drafting the outline: a
   * diagnostic that errors, times out, or returns nothing leaves the student with exactly the
   * lecture they would have had before this feature existed. The stage is an enhancement, and an
   * enhancement that can strand someone on a question screen is worse than no enhancement.
   */
  /**
   * ONE turn of the pre-lesson conversation, shared by BOTH the text-chat diagnostic and the live
   * voice session — see the doc comment on `onTranscript` below for why. Grades `answer` against
   * `question`(the open text-chat question when`source === "text"`, or a synthetic "what have
   * they just told Aria" question when `source === "voice"`), updates the one shared
   * `learnerProfile`, and returns whatever the model decided — the caller decides what to DO with
   * that, which is the whole reason this is split out from `runDiagnostic` rather than being it.
   *
   * NEVER BLOCKS THE LESSON. Every failure path here returns null rather than throwing: a
   * diagnostic that errors, times out, or returns nothing leaves the student with exactly the
   * lecture they would have had before this feature existed.
   */
  async function submitDiagnosticAnswer(
    question: string,
    answer: string,
    source: "text" | "voice",
  ): Promise<{ nextQuestion: { question: string; options: string[] } | null; remark: string; verdict: AnswerVerdict | null } | null> {
    const profileBefore = learnerProfileRef.current;
    const exchanges = [...diagnosticExchanges, { question, answer }];
    setDiagnosticExchanges(exchanges);

    const data = await callPlanApi({
      mode: "diagnose",
      topic,
      profile: learnerProfileRef.current ?? emptyProfile(topic),
      exchanges,
      accountContext: accountContextLine(),
      // So Aria asks about what she does not know yet, not what her portrait already says.
      ...personaField(),
      // A reference lesson's questions are about the document's content, not a bare topic string.
      ...(referencePlanning() && sourceDocument ? { sourceDocument } : {}),
    });
    if (!data) return null;

    const profile = (data.profile as LearnerProfile | undefined) ?? null;
    const verdict = verdictOfAnswer(profileBefore, profile, answer);
    if (profile) {
      setLearnerProfile(profile);
      learnerProfileRef.current = profile;
      // Tell the voice session what is now established, whichever channel just learned it — a
      // spoken answer must stop the TEXT side re-asking it, and a typed answer must stop Aria
      // asking about it out loud. See the "WHILE PLANNING" instruction in planningVoiceContract.ts.
      if (source === "text" && (planningVoice.status === "live" || planningVoice.status === "drawing")) {
        planningVoice.addContext(profileContextForVoice(profile));
      }
    }
    const depth = typeof data.depth === "number" ? (data.depth as DepthLevel) : null;
    if (depth) setLearnerDepth(depth);

    const remark = typeof data.remark === "string" ? data.remark.trim() : "";
    const next = data.nextQuestion as { question: string; options?: string[] } | null | undefined;
    // Every question can be answered with a tap or a word, "not sure" included — it is an answer too.
    const options = Array.isArray(next?.options) ? next!.options.filter((o) => typeof o === "string" && o.trim()) : [];
    if (!options.some((o) => /\bnot sure\b/i.test(o))) options.push("Not sure");
    return {
      nextQuestion: next?.question ? { question: next.question, options } : null,
      remark,
      verdict,
    };
  }

  // The voice session's callbacks are built once; they reach the latest runDiagnostic through this.
  const runDiagnosticRef = useRef<(answer: string, askedQuestion?: string) => Promise<void>>(async () => {});
  useEffect(() => {
    runDiagnosticRef.current = runDiagnostic;
  });
  /*
   * The level answered from the profile runs AFTER the render that set the new topic, so the turn
   * sees this lesson's topic rather than the previous one (startPlanning's closure still has it).
   */
  const [autoDepth, setAutoDepth] = useState<{ answer: string; question: string } | null>(null);
  useEffect(() => {
    if (!autoDepth) return;
    const pending = autoDepth;
    queueMicrotask(() => {
      setAutoDepth(null);
      void runDiagnosticRef.current(pending.answer, pending.question);
    });
  }, [autoDepth]);
  async function runDiagnostic(answer: string, askedQuestion?: string) {
    const question = askedQuestion ?? diagnosticQuestion?.question ?? openingQuestion(topic);
    lastStudentAnswerRef.current = answer;
    setDiagnosticQuestion(null);

    /*
     * The depth question answers itself — no model round-trip needed for a fixed set of chip
     * options. Maps straight onto claimedLevel (a stated preference, not a self-graded competence
     * claim — see depthQuestion's doc comment), then moves straight into the real adaptive
     * diagnostic, which can still override this via resolveDepth's existing asymmetric trust if
     * what follows contradicts it.
     *
     * A free-typed answer gets a best-effort local keyword match (someone who types "advanced" by
     * hand said the same thing as clicking the chip) at high confidence; anything unrecognisable
     * still sets a mid-level default at LOW confidence rather than silently discarding the answer
     * and leaving claimedLevel null — a null claimedLevel reads to resolveDepth as "never asked",
     * which is no longer true once this question has been asked and answered.
     */
    if (isDepthQuestionRef.current) {
      isDepthQuestionRef.current = false;
      const trimmed = answer.trim();
      const picked =
        DEPTH_OPTIONS.find((o) => o.label === trimmed) ??
        DEPTH_OPTIONS.find((o) => trimmed.toLowerCase().includes(o.label.split(" ")[0].toLowerCase()));
      const next: LearnerProfile = {
        ...(learnerProfileRef.current ?? emptyProfile(topic)),
        claimedLevel: picked?.level ?? 3,
        confidence: picked ? "high" : "low",
      };
      setLearnerProfile(next);
      learnerProfileRef.current = next;
      // Computed locally, right away, so the profile card's depth line reflects this choice the
      // instant it's made rather than waiting on the next diagnose round-trip to report it back.
      setLearnerDepth(resolveDepth(next));
      /*
       * After the level, the MODEL asks the first real question — a short scenario to reason
       * about. The hard-coded "in your own words, what do you already know about it?" that used to
       * follow was a recall question, and it was the one every student saw. The level answer goes
       * through the normal turn below, so the conversation costs no extra round trip.
       */
    }

    /*
     * The student's override, checked before the model is consulted.
     *
     * "just teach me" must not wait on a round-trip to find out whether the model agreed to stop —
     * and a model told to be curious will occasionally ask one more anyway.
     */
    if (wantsToStart(answer)) {
      setDiagnosticBusy(false);
      requestOutline(topic, clarifyAnswers, planAngle);
      return;
    }

    setDiagnosticBusy(true);
    const result = await submitDiagnosticAnswer(question, answer, "text");
    setDiagnosticBusy(false);

    if (!result) {
      // submitDiagnosticAnswer already surfaced the error; teach rather than strand them on a question.
      requestOutline(topic, clarifyAnswers, planAngle);
      return;
    }

    // Right or wrong, said back (lib/planningFeedback.ts): the voice line for the next question
    // reads this, and the screen shows it with the model's remark.
    lastVerdictRef.current = result.verdict;
    const note = verdictNote(result.verdict);
    if (result.remark || note) {
      diagnosticTurnRef.current += 1;
      setDiagnosticRemark({ text: [note, result.remark].filter(Boolean).join(" "), turn: diagnosticTurnRef.current });
    }

    if (result.nextQuestion) {
      setDiagnosticQuestion(result.nextQuestion);
      return;
    }
    // The last question: the verdict is still said, on its own, while the plan is made.
    if (result.verdict) {
      lastVerdictHeardRef.current = false;
      setSayingLastVerdict(true);
      voiceSay(`The student just answered: "${answer.slice(0, 300)}". ${verdictVoiceLine(result.verdict)} Then say you are putting their plan together. Nothing else.`);
      lastVerdictRef.current = null;
    }
    requestOutline(topic, clarifyAnswers, planAngle);
  }

  /**
   * What the account already knows, so the conversation never asks for it again.
   *
   * Deliberately narrow. Age and accessibility pace genuinely change how something should be
   * taught; anything else on the profile would be personalisation for its own sake, which reads as
   * surveillance rather than teaching.
   */
  function accountContextLine(): string {
    const bits: string[] = [];
    if (profile?.age) bits.push(`age ${profile.age}`);
    if (profile?.simplerLanguage) bits.push("prefers simpler language");
    if (profile?.slowerPace) bits.push("prefers a slower pace");

    /*
     * Past lessons, so the conversation opens from what is already known.
     *
     * Only the few most recent, and only what stays true: a student who demonstrated a concept in
     * an earlier lesson should not be asked about it again. The prompt is separately told never to
     * re-ask anything in this line.
     */
    const past = learnedTopicsRef.current.slice(0, 3);
    for (const t of past) {
      const mastered = t.mastered.length ? `, demonstrated ${t.mastered.slice(0, 3).join(", ")}` : "";
      bits.push(`previously taught "${t.topic}" at depth ${t.depth}/5${mastered}`);
    }
    return bits.join("; ");
  }

  /**
   * What to silently tell the live voice session right after a TEXT answer updates the shared
   * profile, so Aria's own next spoken question — which she generates herself, per her "ASK, do
   * not tell" persona (lib/planningVoiceContract.ts) — never re-asks something already answered
   * on the other channel. Kept short and in the same "already established, never re-ask" register
   * accountContextLine already uses for the account's own prior-lesson history.
   */
  function profileContextForVoice(profile: LearnerProfile): string {
    const bits: string[] = [];
    if (profile.masteredConcepts.length) bits.push(`already demonstrated: ${profile.masteredConcepts.join(", ")}`);
    if (profile.weakConcepts.length) bits.push(`shaky on: ${profile.weakConcepts.join(", ")}`);
    if (profile.misconceptions.length) bits.push(`holds this wrong belief: ${profile.misconceptions.join("; ")}`);
    if (profile.prerequisiteGaps.length) bits.push(`missing prerequisite: ${profile.prerequisiteGaps.join(", ")}`);
    if (profile.objective !== "unknown") bits.push(`wants this for: ${profile.objective}`);
    if (profile.teachingHypothesis) bits.push(`current read on this student: ${profile.teachingHypothesis}`);
    return bits.length ? `The student answered a question in the chat panel. Already established, never ask about it again: ${bits.join(" | ")}` : "";
  }

  /** Applies an answer to a pre-draft ambiguity question — starts the FIRST draft now that the
   *  subject is resolved (mode:"outline"), since before this the outline was never built. */
  const answerAmbiguityRef = useRef<(question: string, answer: string) => void>(() => {});
  useEffect(() => {
    answerAmbiguityRef.current = answerAmbiguity;
  });
  function answerAmbiguity(question: string, answer: string) {
    const next = [...clarifyAnswers, { question, answer }];
    setClarifyAnswers(next);
    setInitialAmbiguityQuestions([]);
    // Then the same questions as any typed topic (it used to skip them and plan at once).
    if (!sourceDocument && !uploadedFile) {
      void beginLearnerConversation(topic, false);
      return;
    }
    requestOutline(topic, next, planAngle);
  }

  /** Records/replaces an answer to one pre-draft planning question (main-canvas panel shows all
   *  of them at once, like a short form) — drafting only starts once every question has an
   *  answer (or the student explicitly skips), via submitPlanningQuestions below. */
  function choosePlanningAnswer(question: string, label: string, instruction: string, focus?: string | null, fidelity?: PdfFidelity, depthLevel?: DepthLevel) {
    setPlanningAnswers((prev) => [...prev.filter((a) => a.question !== question), { question, label, instruction, focus, fidelity, depthLevel }]);
  }

  /** Pulls the fidelity choice (see fallbackFidelityQuestion) out of the answered planning
   *  questions and folds it into sourceScope, alongside whatever breadth was already chosen —
   *  the two travel together from here on. Matched by `fidelity` being SET rather than by
   *  `focus`'s presence, since every answer object now always carries a `focus` key (even
   *  `undefined`) once choosePlanningAnswer started threading fidelity through the same shape. */
  function applyFidelityAnswer(answers: typeof planningAnswers, breadth: SourceScope["breadth"]) {
    const fidelityAnswer = answers.find((a) => a.fidelity === "strict" || a.fidelity === "reference");
    const next: SourceScope = {
      breadth,
      fidelity: fidelityAnswer?.fidelity ?? "reference",
      documentLabels: pendingSources.length > 1 ? pendingSources.map((s) => s.file.name) : [],
    };
    setSourceScope(next);
    sourceScopeRef.current = next;
    return next;
  }

  /**
   * All planning questions answered — fold them into clarifyAnswers (same grounding mechanism
   * ambiguity answers use) and draft an outline. This used to call build() directly for an
   * uploaded document, skipping the outline/preview screens entirely: the student would answer
   * the scope/emphasis/fidelity chips and land straight in "Preparing your lesson" with no chance
   * to see or confirm the lesson structure first. Every path — typed topic or uploaded document —
   * now goes through requestOutline the same way, so a document upload gets the identical
   * drafting-then-preview experience a typed topic already had.
   */
  function submitPlanningQuestions() {
    if (documentPlanningActive) {
      const scopeAnswer = planningAnswers.find((answer) => typeof answer.focus !== "undefined");
      const nextFocus = scopeAnswer ? scopeAnswer.focus ?? "" : "";
      const notes = planningAnswers
        .filter((a) => a.fidelity === undefined && a.depthLevel === undefined)
        .map((answer) => answer.instruction);
      applyFidelityAnswer(planningAnswers, nextFocus ? { kind: "section", focus: nextFocus } : { kind: "whole" });
      /*
       * The depth choice from the document-scope questions travels the same way the typed-topic
       * diagnostic's depth question does — straight onto claimedLevel/learnerDepth, not into the
       * free-text documentPlanningNotes line, so learnerInstruction's proper depth directive
       * applies rather than a vague prose note.
       */
      const depthAnswer = planningAnswers.find((a) => a.depthLevel !== undefined);
      if (depthAnswer?.depthLevel) {
        const nextProfile: LearnerProfile = {
          ...(learnerProfileRef.current ?? emptyProfile(topic)),
          claimedLevel: depthAnswer.depthLevel,
          confidence: "high",
        };
        setLearnerProfile(nextProfile);
        learnerProfileRef.current = nextProfile;
        setLearnerDepth(resolveDepth(nextProfile));
      }
      documentPlanningNotesRef.current = notes;
      setUploadFocus(nextFocus);
      setInitialPlanningQuestions([]);
      setPlanningAnswers([]);
      requestOutline(topic, [], planAngle);
      return;
    }
    const next = [...clarifyAnswers, ...planningAnswers.map((a) => ({ question: a.question, answer: `${a.label}: ${a.instruction}` }))];
    setClarifyAnswers(next);
    setInitialPlanningQuestions([]);
    setPlanningAnswers([]);
    requestOutline(topic, next, planAngle);
  }

  /** "Use your judgment" — explicit skip past the planning-question panel straight to drafting
   *  (an outline, not a direct build — same reasoning as submitPlanningQuestions above). */
  function skipPlanningQuestions() {
    setInitialPlanningQuestions([]);
    setPlanningAnswers([]);
    if (documentPlanningActive) {
      setUploadFocus("");
      documentPlanningNotesRef.current = [];
      requestOutline(topic, [], planAngle);
      return;
    }
    requestOutline(topic, clarifyAnswers, planAngle);
  }

  async function reviseOutline(instruction: string) {
    if (!outline || !instruction.trim()) return;
    planningRevisionRef.current = [...planningRevisionRef.current.slice(-19), instruction.trim()];
    const fresh = focusedPlanningFreshRef.current;
    await streamOutlineRequest({
      mode: "revise",
      outline,
      instruction: instruction.trim(),
      sourceDocument: fresh?.sourceDocument ?? sourceDocument,
      ...(focusedDocumentPlanningActive ? {
        question: fresh?.focus ?? uploadFocus,
        transcript: fresh?.transcript ?? ocrTranscript,
      } : {}),
    }, outline.topic);
  }

  /** Leaving planning — Back from the plan, Stop during a build — goes to the front page. */
  function leaveToHome() {
    endSpendTag();
    // Each stop on its own guard, with an AbortError reason: a listener that throws while a request is stopped was
    // reported as an uncaught error at this line (QA 2026-11-29), and leaving must always reach the home page.
    for (const ref of [videoAbortRef, planAbortRef, buildAbortRef]) {
      try {
        ref.current?.abort(new DOMException("Left the lesson", "AbortError"));
      } catch {
        /* stopping is best-effort */
      }
    }
    resetPlanning();
    resetCostLedger();
    go("landing");
  }

  /**
   * The learner profile the generation request will carry.
   *
   * The build-time steering CARD that used to gate this is gone (it blocked generation on a click
   * while its answers were truncated out of the prompt), so there is no `buildSteeringActive` to
   * check — the profile is simply kept current and read by `build()` when it runs.
   */
  function updateLearnerProfile(patch: Partial<LearnerProfileSnapshot>) {
    const merged = { ...generationProfileRef.current, ...patch };
    // A code choice the student made (or the suggestion carried) is kept; the expertise/goal rule
    // only ever ADDS code, it no longer silently takes back a request for it.
    const codeExamples = typeof patch.codeExamples === "boolean"
      ? patch.codeExamples
      : merged.codeExamples || shouldIncludeCodeExamples(merged);
    const next = { ...merged, codeExamples };
    generationProfileRef.current = next;
    setGenerationProfile(next);
  }

  /**
   * "Approve" no longer starts the build directly — it moves to the Final Lesson Preview, a
   * synthesized "here's everything about you + here's the plan" screen the student confirms or
   * goes back to edit, per the redesign. Gated on the diagnostic/planning questions actually
   * being resolved (they already gate the outline screen's own approve button existing at all,
   * but re-checking here keeps this function correct if it is ever called from anywhere else).
   */
  function approveOutline() {
    if (!outline) return;
    if (diagnosticQuestion || initialPlanningQuestions.length > 0 || initialAmbiguityQuestions.length > 0 || intentQuestion) return;
    // No separate preview screen any more: the chat has just shown the student what Aria
    // understood about them and the plan itself, so Accept means "start".
    confirmLessonPlan();
  }

  /** What the old approveOutline body did — the actual build trigger, now called from the
   *  preview screen's "Confirm" button. */
  function confirmLessonPlan() {
    build(
      topic,
      outline ?? undefined,
      focusedPlanningFreshRef.current ?? undefined,
      documentPlanningNotesRef.current,
    );
  }

  /**
   * What was just parsed, when the caller has it and React does not yet.
   *
   * The bug this exists for: `parseSelectedPages` set sourceDocument, uploadFocus and ocrTranscript
   * and then called startPlanning in the same tick. React had not re-rendered, so `build` closed
   * over the PREVIOUS values — every first build after an upload sent no document, no focus and no
   * transcript at all. A lecture built with no source document is exactly the "generic lecture"
   * that was reported, and no amount of work on grounding could reach a request that never carried
   * any. State remains the source for later rebuilds; this only covers the moment before it lands.
   */
  type FreshUpload = {
    sourceDocument?: unknown;
    focus?: string;
    transcript?: string;
    slideContext?: string;
    kind?: "pdf" | "pptx" | "suprnotes" | "task-folder" | "youtube" | "curriculum";
    /** A dragged page region is already an explicit scope choice; never ask the student again. */
    scopeSelected?: boolean;
    /** Handle for the page images this parse rendered. Null when none were produced. */
    documentId?: string | null;
    /** Pages the student dragged an area on — the lecture is about that area (lib/beatSourceScope.ts). */
    regionPages?: number[];
  };

  async function build(
    t: string,
    approvedOutline?: PlanOutline,
    fresh?: FreshUpload,
    documentPlanningNotes: string[] = [],
  ) {
    const trimmed = t.trim();
    if (!trimmed) return;
    // The lesson the chat planned is being built: its kept chat is done (components/planner/keep.ts).
    clearKeptChat();
    // A course lesson's spec belongs to that lesson only (its practice sheet); any other lecture starts without one.
    if (fresh?.kind !== "curriculum") courseSpecRef.current = null;
    /*
     * A TYPED PROMPT TAUGHT AS A COURSE LESSON (owner 2026-11-28; lib/curriculum/promptLesson.ts): after the
     * prompt's own planning, a topic lesson (two or more parts) becomes a course lesson document and is built
     * exactly as a course lesson is. The server says { off } unless PROMPTS_AS_COURSES=on; on any failure the
     * prompt lecture is built as before.
     */
    if (!fresh && !sourceDocument && !slideContext && !uploadedFile && !practiceReviewRef.current && (approvedOutline?.subtopics?.length ?? 0) >= 2) {
      setError(null);
      setBuildStatus("Planning your lesson the way a course teaches it");
      setPhase("building");
      const asCourse = await fetch("/api/prompt-lesson", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topic: trimmed, request: requestTextRef.current, outline: { subtopics: approvedOutline!.subtopics }, ...(briefRef.current ? { brief: briefRef.current } : {}), ...(profile?.learner ? { learnerBasics: profile.learner } : {}) }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { off?: boolean; spec?: CourseSpecLike & { lessonTitle: string }; document?: unknown; text?: string } | null;
      if (asCourse?.spec && asCourse.document) {
        courseSpecRef.current = asCourse.spec;
        setSourceDocument(asCourse.document as never);
        setFullDocumentText(asCourse.text ?? "");
        setFocusPages([]);
        setUploadedFile({ name: trimmed, kind: "curriculum" });
        setUploadPhase("ready");
        autoPlannedRef.current = true;
        // As a course lesson starts (startCurriculumLesson): the whole lesson document, as reference.
        const scope: SourceScope = { fidelity: "reference", breadth: { kind: "whole" }, documentLabels: [] };
        setSourceScope(scope);
        sourceScopeRef.current = scope;
        await build(trimmed, undefined, { sourceDocument: asCourse.document as never, kind: "curriculum", documentId: null }, []);
        // The spec came from this prompt: set again, since the build above cleared it before it knew.
        courseSpecRef.current = asCourse.spec;
        return;
      }
    }
    // What "Try again" repeats for a lecture that has no planning step (strict source, a video).
    lastBuildRef.current = { t, approvedOutline, fresh, documentPlanningNotes, noPlanning: sourceScopeRef.current?.fidelity === "strict" || fresh?.kind === "youtube" || fresh?.kind === "curriculum" };
    resetLectureSummary();
    buildAbortRef.current?.abort();
    const controller = new AbortController();
    buildAbortRef.current = controller;
    /*
     * CLEAR THE LAST LESSON BEFORE SHOWING THE BUILD SCREEN. The resets used to run after a
     * 1.5-second memory wait, and the slide list (buildBeats) was never reset at all — so the build
     * screen opened on the PREVIOUS lesson's slides and progress, then jumped to the new ones.
     */
    setError(null);
    setBuildCost(null);
    setBeats([]);
    plannedBeatsRef.current = [];
    detoursRef.current = [];
    fixupsRef.current = new Map();
    setDetourCount(0);
    setBuiltTopic("");
    setBuildStatus("Choosing the teaching route");
    setBuildJobId(null);
    setBuiltLesson(null);
    buildStartedAtRef.current = Date.now();
    setBuildProgress({ stage: "analyzing", stageFraction: 0, detail: null, status: "Starting", elapsedMs: 0 });
    setProgressiveSessionId(null);
    setProgressiveComplete(true);
    setProgressivePlannedBeatCount(0);
    lecturePlayheadRef.current = -1;
    setBuildBeats(null);
    setPhase("building");
    // The portrait for the lecture writers needs memory in hand. Planning already awaited it; a
    // student who skipped straight to the build has not, so give it a moment, then go without.
    await Promise.race([loadLearnerMemory(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))]);
    /*
     * The build hand-off is SILENT here, deliberately.
     *
     * This used to tell the planning voice to keep the student company through the build. That job
     * now belongs to LessonDesignMode, which opens its own session with a persona written for it
     * and its own progress tools. Asking this session to do it as well is what put two Arias on the
     * screen talking over each other — and the effect below stops this one the moment the phase
     * changes, so the instruction would be shouted at a socket that is closing anyway.
     */
    const strictSourceBuild = sourceScopeRef.current.fidelity === "strict"
      && Boolean(fresh?.sourceDocument ?? sourceDocument ?? fresh?.slideContext ?? slideContext);

    /*
     * The suggested learner profile is still fetched — it controls teaching depth and examples,
     * and never the facts or scope taken from an uploaded source.
     *
     * What is gone is the CONFIRMATION GATE that used to follow it: `setBuildSteeringActive(true)`
     * and `await waitForBuildSteering(...)` held generation until the student clicked a card whose
     * answers were then truncated out of the prompt anyway. The suggestion is now applied directly,
     * so the build starts immediately and the profile still reaches the request below.
     */
    setBuildStatus("Understanding how you want to learn");
    let suggested = DEFAULT_LEARNER_PROFILE;
    /*
     * The planning conversation already built a full profile. Derive the lecture's five-field
     * summary from it (lib/learnerModel.ts snapshotFrom) instead of asking a second model to guess
     * it again — two inferences could disagree about the same student. The suggestion call remains
     * only for lectures that had no conversation (uploads that skip planning, demos).
     */
    const conversationProfile = learnerProfileRef.current;
    const hasConversation = Boolean(conversationProfile && profileHasSignal(conversationProfile));
    /*
     * A typed topic no longer has a pre-lesson conversation, but it always has the remembered
     * profile seeded in startPlanning. Use it locally: asking /api/learner-profile/suggest instead
     * would put a model call between the question and its first board.
     */
    const typedTopicProfile = !sourceDocument && !fresh?.sourceDocument && Boolean(conversationProfile);
    if ((hasConversation || typedTopicProfile) && conversationProfile) {
      suggested = snapshotFrom(conversationProfile, learnerDepth ?? undefined);
    } else if (!strictSourceBuild) try {
      const suggestionResponse = await fetch("/api/learner-profile/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: trimmed,
          outline: approvedOutline,
          planningConversation: JSON.stringify({
            clarificationAnswers: clarifyAnswers,
            outlineRevisions: planningRevisionRef.current,
            voiceConversation: voiceLinesRef.current,
          }),
        }),
        signal: controller.signal,
      });
      const suggestionData = await suggestionResponse.json().catch(() => ({}));
      if (suggestionData.suggestion) suggested = suggestionData.suggestion as LearnerProfileSnapshot;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    // The suggestion route already honours an explicit "show me code" / "no code"; re-deriving here
    // from expertise and goal alone overwrote it.
    suggested = {
      ...suggested,
      codeExamples: typeof suggested.codeExamples === "boolean" ? suggested.codeExamples : shouldIncludeCodeExamples(suggested),
    };
    generationProfileRef.current = suggested;
    setGenerationProfile(suggested);

    const confirmedProfile = generationProfileRef.current;
    const buildSteeringLine = ` Confirmed learner profile: ${confirmedProfile.expertise}, ${confirmedProfile.depth} depth, ${confirmedProfile.goal} goal, ${confirmedProfile.preferredExamples} examples, code examples ${confirmedProfile.codeExamples ? "enabled" : "disabled"}.`;
    const documentPlanningLine = documentPlanningNotes.length
      ? ` Uploaded-source plan chosen by the student: ${documentPlanningNotes.join(" ")}`
      : "";

    // DEMO MODE: only bypass the API for plain topic demos. Uploaded sources must always exercise
    // the real generation path, otherwise Suprnotes/PPTX changes never show up in the lecture.
    if (DEMO_HARDCODED && !sourceDocument && !slideContext) {
      setBuildStatus("Applying your steering choices");
      // Not "$0.00" — nothing was generated, and a zero would read as "a lecture, for free".
      setBuildCost({ kind: "demo" });
      /*
       * Routed through the same ready/hand-off path as a real build, so the demo exercises the
       * transition students actually see rather than a shortcut that hides it.
       *
       * No voiceSay here: the design screen announces readiness itself (DESIGN_CUES.ready) and
       * starts the lecture once Aria stops speaking. Announcing it here too would say it twice.
       */
      const demo = { beats: demoLectureBeats, topic: demoLectureTopic };
      builtLessonRef.current = demo;
      setBuiltLesson(demo);
      setBuildProgress({ stage: "finalizing", stageFraction: 1, detail: null, status: "Ready", elapsedMs: 500 });
      return;
    }

    // Freshly parsed values win over state, which is stale for exactly one tick after an upload.
    const doc = fresh?.sourceDocument ?? sourceDocument;
    const focusText = fresh?.focus ?? uploadFocus;
    const transcriptText = fresh?.transcript ?? ocrTranscript;
    const slides = fresh?.slideContext ?? slideContext;
    // Same freshness rule as everything else here: a just-parsed value beats state, which is stale
    // for exactly one tick after an upload.
    const docImagesId = fresh?.documentId ?? documentId;

    setBuildStatus(
      (fresh?.kind ?? uploadedFile?.kind) === "youtube"
        ? "Building a short version of the video"
        : (fresh?.kind ?? uploadedFile?.kind) === "curriculum"
        ? "Building your lesson from the official syllabus"
        : doc ? `Building from your uploaded ${uploadedFile?.kind === "pdf" ? "PDF" : uploadedFile?.kind === "pptx" ? "presentation" : "source"}` : "Writing the lecture script and boards",
    );

    /*
     * The learner profile reaches the lecture writer through `mood`, which is already the channel
     * every build-time preference travels on (steering choices, document plan, spoken steering).
     * Using it rather than a new field means generation, its cache key, and every existing
     * consumer pick this up with no change — and a lesson planned for a student is cached
     * separately from the same topic planned for someone else, which is correct.
     */
    const learnerLine = learnerProfileRef.current && learnerDepth
      ? learnerInstruction(learnerProfileRef.current, learnerDepth)
      : "";

    const payload: LecturePayload = {
      // The voice chosen in Settings (lib/voiceChoice.ts): every board of this lecture is narrated in it.
      ...voiceField(),
      topic: trimmed,
      mood: `${selectedMode.name} learning mode: ${selectedMode.detail}.${buildSteeringLine}${documentPlanningLine}${learnerLine}`,
      // A course lesson is a structured lesson document to the lecture writer (lib/curriculum/lessonSpec.ts).
      sourceType: (fresh?.kind ?? uploadedFile?.kind) === "curriculum" ? "suprnotes" : (fresh?.kind ?? uploadedFile?.kind ?? "prompt") as LecturePayload["sourceType"],
      mode: selectedMode.id === "none" ? "standard" : selectedMode.id as LectureMode,
      ...(doc ? { suprnotes: doc } : slides ? { context: slides, diagramHints, slideImages } : {}),
      // The document question when there is one; otherwise the student's own words, when they say
      // more than the subject does ("deletion code in C++" vs "BST Deletion").
      ...(focusText
        ? { focus: focusText }
        : requestTextRef.current && requestTextRef.current.toLowerCase() !== trimmed.toLowerCase()
          ? { focus: requestTextRef.current }
          : {}),
      // Sent whichever route the upload took: a deck reaches generation through `context` rather
      // than `suprnotes`, and the passage read from its slides is just as much the subject there.
      ...(transcriptText ? { transcript: transcriptText } : {}),
      // A lecture "from this area": the area is the subject; the document is background.
      ...(fresh?.scopeSelected && (fresh.regionPages?.length || transcriptText)
        ? { selection: { pages: fresh.regionPages ?? [], transcript: transcriptText.slice(0, 8_000), description: trimmed } }
        : {}),
      // (Its research travels once, as webSources below.)
      ...(approvedOutline ? { outline: { ...approvedOutline, research: undefined, coverage: undefined } } : {}),
      ...(practiceReviewRef.current ? { practiceReview: true } : {}),
      // The web material the outline was planned from: the lecture teaches from it and cites it per slide.
      ...(!doc && !slides && researchRef.current ? { webSources: researchRef.current } : {}),
      ...(teachingPreference !== "adaptive" ? { teachingPreference } : {}),
      // How they asked for it to be taught (the question card): every board follows it (lib/teachingQuestions.ts).
      // A reference PDF's question was asked how to teach it too (startIntake): its answers go with it.
      ...((!doc || referenceQuestionAsked()) && !slides && teachingChoicesRef.current.length ? { teaching: teachingChoicesRef.current } : {}),
      // What lets the model read the pages instead of only a text extraction of them.
      ...(docImagesId ? { documentId: docImagesId } : {}),
      // Absent (defaults to "reference") for a topic with no upload — matches today's existing,
      // unlabeled behavior exactly.
      ...(doc || slides ? { sourceScope: sourceScopeRef.current } : {}),
      // The same emphasis the outline was planned with: its parts keep the boards of a new part (lib/pdfEmphasis.ts).
      ...(doc ? emphasisField(sourceScopeRef.current, emphasisRef.current) : {}),
      learnerProfile: confirmedProfile,
      // The whole profile, so the script writer and every board generator can pitch this lecture
      // for this student (lib/learnerBrief.ts), not just a level word.
      ...(hasConversation && conversationProfile ? { learner: conversationProfile } : {}),
      // And who they are across lessons, for the same writers.
      ...personaField(),
    };
    // Remember what the conversation established, for the next lecture, along with the student's
    // own words from it — the material the portrait is written from. Best effort: never awaited.
    // Once it is saved, the portrait is rewritten (the server skips this when nothing is new).
    // Not when the intake ran (lib/intake.ts): what it learns is for this lesson only (owner, 2026-10-20).
    if (hasConversation && conversationProfile && !conversationProfile.parts?.length) {
      const conversation = [
        ...diagnosticExchanges.map((exchange) => exchange.answer),
        ...voiceLinesRef.current.filter((line) => line.role === "you").map((line) => line.text),
      ].map((text) => text.trim()).filter((text) => text.length >= 4).slice(-30);
      void fetch("/api/learner-memory/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: conversationProfile, conversation }),
      })
        .then(() => refreshPersona())
        .catch(() => {});
    } else {
      refreshPersona();
    }

    try {
      const useFixture = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_USE_FIXTURE === "1";

      if (!useFixture) {
        setBuildStatus("Sending the opening beats to the generation worker");
        const progressive = await fetch("/api/progressive-lectures", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const started = await progressive.json().catch(() => ({}));
        if (progressive.ok && typeof started.sessionId === "string") {
          setBuiltTopic(trimmed);
          setProgressiveComplete(false);
          setProgressiveSessionId(started.sessionId);
          // The worker files its spend under the lecture's id; the badge reads both tags.
          addSpendTag(started.sessionId);
          setBuildStatus("Preparing your opening beats");
          return;
        }
        /*
         * No account, or no place to store lecture history. Both used to stop the lesson with
         * "Authentication required." A local guest can still be taught by the in-process builder.
         * A real failure (bad request, the worker crashing) is still shown.
         */
        if (progressive.status !== 401 && progressive.status !== 503) {
          throw new Error(started.error || "Could not start progressive lecture generation.");
        }
      }

      const res = await fetch(useFixture ? "/api/generate-lecture-debug" : "/api/generate-lecture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      let data = await res.json().catch(() => ({}));

      /**
       * A 202 means generation is running in the background; poll until it finishes.
       *
       * The host cuts any single request at ~240s, so a long lecture used to die mid-flight with a
       * plain-text `504 stream timeout` that carried no JSON error — which is why this screen used
       * to blame the topic for what was really a platform timeout. Polling keeps every request
       * short, so a lecture can take as long as it needs.
       */
      if (res.status === 202 && typeof data.jobId === "string") {
        const jobId = data.jobId;
        // Published so the live tutor's adapt_lesson tool can steer THIS build.
        setBuildJobId(jobId);
        // Long enough to be cheap, short enough that the lecture starts promptly once ready.
        const POLL_MS = 3000;
        const DEADLINE_MS = 30 * 60 * 1000;
        const startedAt = Date.now();
        for (;;) {
          if (controller.signal.aborted) return;
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (controller.signal.aborted) return;
          if (Date.now() - startedAt > DEADLINE_MS) {
            throw new Error("This lecture is taking unusually long. Try again, or use fewer pages.");
          }

          const poll = await fetch(`/api/generate-lecture/status?id=${encodeURIComponent(jobId)}`, {
            cache: "no-store",
            signal: controller.signal,
          }).catch(() => null);
          // A dropped poll is not a failed lecture — the job keeps running, so just try again.
          if (!poll?.ok) continue;
          const state = await poll.json().catch(() => ({}));

          if (state.state === "running") {
            if (typeof state.status === "string") setBuildStatus(state.status);
            /**
             * Stage data drives the design screen's bar, checklist and time estimate. Guarded
             * rather than assumed: the debug route and any older replica still answer with the
             * status-only shape, and a missing stage must leave the last real one standing rather
             * than resetting the bar to zero.
             */
            if (typeof state.stage === "string") {
              setBuildProgress({
                stage: state.stage,
                stageFraction: typeof state.stageFraction === "number" ? state.stageFraction : 0,
                detail: typeof state.detail === "string" ? state.detail : null,
                status: typeof state.status === "string" ? state.status : "Working",
                elapsedMs: typeof state.elapsedMs === "number" ? state.elapsedMs : 0,
              });
            } else if (typeof state.elapsedMs === "number") {
              setBuildProgress((prev) => ({ ...prev, elapsedMs: state.elapsedMs, status: state.status ?? prev.status }));
            }
            continue;
          }
          if (state.state === "error") throw new Error(state.error || "Couldn't build that lecture.");
          if (state.state === "unknown") {
            // NOT "expired" — nothing timed out. The job is missing because the server process that
            // was building it went away (a restart, a deploy, or the invocation being reaped), and
            // blaming a timeout sent people off shortening their PDF for a problem that had nothing
            // to do with its length.
            throw new Error("The build stopped unexpectedly — the server may have restarted. Press build to try again.");
          }
          if (state.state === "done") {
            data = state;
            break;
          }
        }
      } else if (!res.ok || !Array.isArray(data.beats)) {
        throw new Error(data.error || "Couldn't build that lecture. Try a different topic.");
      }

      if (!Array.isArray(data.beats)) {
        throw new Error(data.error || "Couldn't build that lecture. Try a different topic.");
      }
      /**
       * READY, not teaching.
       *
       * The lecture is complete here, but the screen no longer changes on its own: the design mode
       * shows 100%, Aria announces it, and the player starts on the hand-off. Snapping straight
       * into the lecture is the abrupt transition this whole flow exists to remove — and doing it
       * mid-sentence while she is still speaking was the worst version of it.
       */
      const lesson = { beats: data.beats as Beat[], topic: data.topic ?? trimmed };
      builtLessonRef.current = lesson;
      /*
       * Drive the checklist to fully complete alongside the lesson itself.
       *
       * A cache hit returns the finished lecture on the FIRST response, before any poll reported a
       * stage, so without this the screen would say "ready" in the header while the stage list
       * still showed the build sitting in "Analyzing your material" — the two halves of the same
       * screen contradicting each other.
       */
      setBuildProgress((prev) => ({ ...prev, stage: "finalizing", stageFraction: 1, detail: null, status: "Ready" }));
      setBuiltLesson(lesson);
      /*
       * `cached` is sent by the server (generate-lecture returns it on a cache hit) and was being
       * dropped here, which is what let a reused lecture display costUsd: 0 as though generating it
       * had been free. A cache hit only ever happens for a source-document run, so the document was
       * necessarily re-parsed at full price on the way to it.
       */
      if (data.cached) setBuildCost({ kind: "cached" });
      else if (typeof data.costUsd === "number") setBuildCost({ kind: "generated", usd: data.costUsd });
      if (!data.cached && typeof data.costUsd === "number") setCost("generation", data.costUsd);
      // No setPhase here — the design screen now owns the hand-off (see startBuiltLesson).
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Generation failed.");
      setPhase("error");
    }
  }

  /**
   * Commit the finished lesson and begin the lecture.
   *
   * Called by the design screen — either when Aria finishes announcing that the lesson is ready, or
   * when the student presses Start. Idempotent, because both can happen: the hand-off timer and an
   * impatient click race by design, and the loser must be a no-op rather than a second start.
   */
  function startBuiltLesson() {
    const lesson = builtLessonRef.current;
    if (!lesson) return;
    builtLessonRef.current = null;
    setBeats(lesson.beats);
    setBuiltTopic(lesson.topic);
    setPhase("teaching");
  }

  /**
   * Keep the learner model updating WHILE the lesson runs.
   *
   * The pre-lesson conversation decides where to start; these are the corrections. A student who
   * answers every checkpoint has demonstrated more than the conversation suggested, and one who
   * needs answers revealed has demonstrated less — recorded either way, so the next lesson on a
   * related topic opens from what actually happened rather than from the original estimate.
   */
  function recordCheckpointGrade(result: { concept: string; correct: boolean; revealed: boolean }) {
    const current = learnerProfileRef.current;
    if (!current) return;
    const next = applyDiagnostic(current, {
      question: result.concept,
      answer: result.revealed ? "(revealed)" : "(checkpoint)",
      verdict: result.correct ? "correct" : "incorrect",
      concept: result.concept,
    });
    learnerProfileRef.current = next;
    setLearnerProfile(next);
    // Checkpoint answers reach long-term memory through the lecture's interaction route on the
    // server (it knows which beat was asked about), not from here — sending both counted each twice.
  }

  /**
   * Remember what this learner was taught, for the next conversation.
   *
   * Best-effort and never awaited anywhere that matters: the route already no-ops when signed out
   * or when no database is configured, and a failed write must not affect a finished lesson.
   */
  function rememberLesson() {
    const current = learnerProfileRef.current;
    if (!current || !builtTopic) return;
    void fetch("/api/learned-topics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: builtTopic,
        depth: learnerDepth ?? 2,
        mastered: current.masteredConcepts,
        objective: current.objective,
      }),
    }).catch(() => {});
  }

  function openSavedLecture(lecture: { topic: string; beats: Beat[]; sourceDocument?: unknown }) {
    resetLectureSummary();
    // Replaying costs only what is spent from here (narration, questions); its build was paid before.
    resetCostLedger();
    // A replay package is self-contained. Clear transient upload context so follow-up tools do not
    // accidentally read a different document that happened to be selected earlier in this tab.
    setSourceDocument(null);
    setSlideContext("");
    setDiagramHints("");
    setSlideImages([]);
    setUploadFocus("");
    setOcrTranscript("");
    setSelectionPages([]);
    setDocumentId(null);
    setFullDocumentText("");
    setFocusPages([]);
    setUploadedFile(null);
    setProgressiveSessionId(null);
    setProgressiveComplete(true);
    setProgressivePlannedBeatCount(0);
    // The last build's plan is not this lecture's: the chat would point to parts it does not have.
    setBuildBeats(null);
    lecturePlayheadRef.current = -1;
    /*
     * A VIDEO LECTURE COMES BACK WITH ITS VIDEO. Its source document is saved with it, carrying the
     * key points and the whole transcript, so the chat and the voice tutor know the video on a replay
     * exactly as they did live — and the scope is set as ingestVideo sets it, so the conversation is
     * the video lesson's (built strictly, talked about freely).
     */
    if (isVideoSource(lecture.sourceDocument)) {
      setSourceDocument(lecture.sourceDocument);
      setFullDocumentText(videoTranscriptFromDocument(lecture.sourceDocument));
      const scope: SourceScope = { fidelity: "strict", breadth: { kind: "whole" }, documentLabels: [] };
      setSourceScope(scope);
      sourceScopeRef.current = scope;
    }
    setBeats(lecture.beats);
    setBuiltTopic(lecture.topic);
    setBuildCost(null);
    setError(null);
    setPhase("teaching");
  }

  function resetLectureSummary() {
    setLectureCompleted(false);
    setSummaryOpen(false);
    setLectureSummary(null);
    setSummaryError(null);
    setSummaryLoading(false);
    // The mind map belongs to the same lecture, so it is cleared with the summary.
    setMindMapOpen(false);
    setMindMap(null);
    setMindMapError(null);
    setMindMapLoading(false);
    // A new lecture starts at its first slide, whatever slide the last one was replayed from.
    setReplayStartIndex(0);
    setSlideReviewState(null);
    setMissedSlides([]);
  }

  /**
   * The document text a STRICT lecture was taught from, for the summary and the test.
   *
   * Both were written from the generated scripts alone, so a script that leaked outside material was
   * summarized and tested as if it were the lesson. In strict mode they now receive the blocks the
   * beats taught (lib/strictSourceAnswers.ts) as the boundary. Empty — and nothing extra is sent — for
   * a typed topic or a reference-mode lesson, whose requests stay exactly as they were.
   */
  function strictLectureSource(): { sourceScope: SourceScope; source: string } | null {
    if (!isStrictScope(sourceScopeRef.current) || !isSuprnotesLessonInput(sourceDocument)) return null;
    const source = lectureSourceText(sourceDocument, beats);
    return source ? { sourceScope: sourceScopeRef.current, source } : null;
  }

  async function fetchLectureSummary() {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const res = await fetch("/api/summarize-lecture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: builtTopic,
          request: requestTextRef.current,
          beats: beats.map((beat) => ({ title: beat.title, points: beat.points, script: beat.script })),
          ...(strictLectureSource() ?? {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      recordJsonCost("questions", data);
      if (!res.ok || !data.summary) throw new Error(data.error || "Couldn't summarize the lecture.");
      setLectureSummary(data.summary as LectureSummary);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : "Couldn't summarize the lecture.");
    } finally {
      setSummaryLoading(false);
    }
  }

  function openLectureSummary() {
    // The button is disabled until then; this guard is the rule, not the styling.
    if (!lectureCompleted) return;
    setSummaryOpen(true);
    if (!lectureSummary && !summaryLoading) void fetchLectureSummary();
  }

  // Linking back to slides (mind-map boxes, summary points, wrong test answers) and replaying from
  // one are for the normal lecture only: the accessibility tracks (Blind, ADHD, Dyslexia, Deaf) keep
  // these screens exactly as they were.
  const clickableMindMap =
    selectedMode.page !== "blind-demo" &&
    selectedMode.page !== "adhd-demo" &&
    selectedMode.page !== "dyslexia-demo" &&
    selectedMode.page !== "deaf-demo" &&
    !isAdhdLearner(profile);

  // Summary points link to their slides on the end-of-lecture screens only; the summary opened
  // inside the player stays as it was.
  const summaryOverlay = summaryOpen ? (
    <LectureSummarySlide
      fixed
      summary={lectureSummary}
      loading={summaryLoading}
      error={summaryError}
      onRetry={() => void fetchLectureSummary()}
      onClose={() => setSummaryOpen(false)}
      onOpenSlide={clickableMindMap && (phase === "test-offer" || phase === "finished") ? (index) => {
        setSummaryOpen(false);
        replayLectureFrom(index);
      } : undefined}
    />
  ) : null;

  async function fetchMindMap() {
    setMindMapLoading(true);
    setMindMapError(null);
    try {
      const res = await fetch("/api/mind-map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: builtTopic,
          request: requestTextRef.current,
          beats: beats.map((beat) => ({ title: beat.title, points: beat.points, script: beat.script, conceptId: beat.conceptId })),
          ...(strictLectureSource() ?? {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      recordJsonCost("questions", data);
      if (!res.ok || !data.mindMap) throw new Error(data.error || "Couldn't map the lecture.");
      setMindMap(data.mindMap as MindMap);
    } catch (err) {
      setMindMapError(err instanceof Error ? err.message : "Couldn't map the lecture.");
    } finally {
      setMindMapLoading(false);
    }
  }

  function openMindMap() {
    // Like the summary: only once the lecture has been watched to the end. Fetched once, then kept.
    if (!lectureCompleted) return;
    setMindMapOpen(true);
    if (!mindMap && !mindMapLoading) void fetchMindMap();
  }

  const mindMapOverlay = mindMapOpen ? (
    <MindMapView
      mindMap={mindMap}
      loading={mindMapLoading}
      error={mindMapError}
      onRetry={() => void fetchMindMap()}
      onClose={() => setMindMapOpen(false)}
      slides={clickableMindMap ? beats : undefined}
      onReplayFrom={clickableMindMap ? replayLectureFrom : undefined}
      missedSlides={clickableMindMap ? missedSlides : undefined}
    />
  ) : null;

  /** The end-of-lecture screens' way in: the mind map and the one-slide summary, side by side. */
  const summaryButton = lectureCompleted ? (
    <div className="fixed bottom-6 right-6 z-40 flex flex-wrap items-center justify-end gap-3">
      <button
        onClick={openMindMap}
        data-mind-map=""
        className="hud-btn-ghost rounded-full px-6 py-3 text-sm font-bold shadow-[var(--elev-2)]"
      >
        Mind map
      </button>
      <button
        onClick={openLectureSummary}
        data-summarize-lecture=""
        className="hud-btn-primary rounded-full px-6 py-3 text-sm font-bold shadow-[var(--elev-2)]"
      >
        Summarize the lecture in one slide
      </button>
    </div>
  ) : null;

  // Fired when a lecture finishes naturally (last beat played) — offers a test on the content.
  // The written test is the test. Blind mode still sits the oral one, because a typed exam is a
  // poor fit for an already voice-first mode; no other mode is offered the choice.
  function onLectureComplete() {
    // The final beat is never "moved past", so say explicitly that it was watched to the end.
    if (progressiveSessionId && lecturePlayheadRef.current >= 0) {
      void fetch(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/interaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "playhead", playhead: lecturePlayheadRef.current, ended: true }),
      }).catch(() => {});
    }
    // The last PLANNED board watched is the end, even if the server has not yet marked the session
    // complete (it re-opens to "generating" after any question): returning here left the last
    // board's Continue doing nothing (audit 2026-10-15). Earlier boards still wait for the rest.
    const lastPlanned = Math.max(beats.length, progressivePlannedBeatCount + detourCount) - 1;
    if (!progressiveComplete && lecturePlayheadRef.current < lastPlanned) return;
    // Watched to the end: the one-slide summary unlocks, here and on every screen after this.
    setLectureCompleted(true);
    rememberLesson();
    // A course lesson ends with past-paper practice (components/courses/PastPaperPractice.tsx), then the test screen.
    setPhase(curriculumRef.current ? "past-papers" : "test-offer");
  }

  /**
   * "Got it" — the student says the question is answered, so the lecture ends here: the summary
   * unlocks and the end screen offers a test or going deeper. Boards not yet played are simply
   * not shown; nothing about generation waits on this, so latency is untouched.
   */
  function finishLectureUnderstood() {
    if (progressiveSessionId && lecturePlayheadRef.current >= 0) {
      void fetch(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/interaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "playhead", playhead: lecturePlayheadRef.current, ended: true }),
      }).catch(() => {});
    }
    setLectureCompleted(true);
    rememberLesson();
    setPhase(curriculumRef.current ? "past-papers" : "test-offer");
  }

  /**
   * The standard player's End lesson and natural end, wrapped only to note for the end screen where the
   * student stopped (display state). The handlers themselves run unchanged. N of M is the player's own
   * count (its `totalBeatCount`, else the boards it has).
   */
  function endLectureFromPlayer() {
    const of = Math.max(1, progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : beats.length);
    const at = lecturePlayheadRef.current;
    setStoppedAt(at >= 0 && at < of - 1 ? { part: at + 1, of } : null);
    finishLectureUnderstood();
  }
  function lectureCompleteFromPlayer() {
    setStoppedAt(null);
    onLectureComplete();
  }

  /**
   * PRACTICE SHEET (owner 2026-11-27): 6 exam-style questions on what this lecture or course lesson taught, answered on
   * screen and on paper (phone scan), marked by Aria. The test is components/practice/PracticeExam with a ready plan.
   */
  const [practiceSheet, setPracticeSheet] = useState<PracticePreset | null>(null);
  function openPracticeSheet() {
    const spec = courseSpecRef.current;
    const source = spec ? courseSource(spec, beats) : lectureSource(builtTopic || topic, beats);
    if (!source) { setTestError("This lecture is too short to make a practice sheet from."); return; }
    setPracticeSheet({ plan: sheetPlan(source, profile?.learner?.studyLevel?.label ?? ""), subtopics: boardTitles(beats) });
    setPhase("practice-sheet");
  }
  /**
   * "Explain my mistakes" from a sheet: a new lecture, one board per mistake. The last lesson's course, document and
   * strict-source context is cleared first, and the build starts on the next render, so it sees the cleared state
   * (build() reads it from its own render; started at once, a course lesson's mistakes would be taught as that course).
   */
  const [reviewToTeach, setReviewToTeach] = useState<{ topic: string; review: PracticeReview } | null>(null);
  function startPracticeReview(t: string, review: PracticeReview) {
    curriculumRef.current = null;
    courseSpecRef.current = null;
    setCourseSeries(null);
    setSourceDocument(null);
    setUploadedFile(null);
    setDocumentId(null);
    setFullDocumentText("");
    setFocusPages([]);
    setSlideContext("");
    setSourceScope(emptySourceScope());
    sourceScopeRef.current = emptySourceScope();
    setPracticeSheet(null);
    setReviewToTeach({ topic: t, review });
  }
  useEffect(() => {
    if (!reviewToTeach) return;
    const { topic: t, review } = reviewToTeach;
    setReviewToTeach(null);
    requestTextRef.current = reviewFocus(review);
    practiceReviewRef.current = true;
    const outline = reviewOutline(t, review);
    void build(outline.topic, outline as unknown as PlanOutline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewToTeach]);

  /*
   * AFTER THE LECTURE, A CHAT (owner, 2026-12-06): the standard lecture's end screen is a chat
   * (components/wrapup/WrapUpChat.tsx) that asks whether it all made sense, offers the same choices as chips and
   * answers what the student still wants to know. A new lesson it suggests opens the planning chat over it
   * (Back returns to the chat as it was); with the chat planner off, the typed planning cards as before.
   */
  const [followUpChat, setFollowUpChat] = useState<{ text: string; key: number } | null>(null);
  // TEACHER MODE: the lesson is the teacher's from the moment it exists; the studio watches it build.
  useEffect(() => {
    if (!teacherBuildRef.current || !progressiveSessionId) return;
    teacherBuildRef.current = false;
    const id = progressiveSessionId;
    void fetch("/api/teach/lessons", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: id, title: builtTopic || topic }) })
      .catch(() => undefined)
      .finally(() => window.location.assign(`/teach/lesson/${encodeURIComponent(id)}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressiveSessionId]);
  const chatTitle = () => builtTopic || topic || "Lesson";
  const ensureChatId = () => chatIdRef.current ?? (chatIdRef.current = newChatId());
  // The lecture started: its card in the chat (once per lecture; a replay adds nothing).
  useEffect(() => {
    if (phase !== "teaching" || !progressiveSessionId) return;
    const key = `start:${progressiveSessionId}`;
    if (chatLoggedRef.current.has(key)) return;
    chatLoggedRef.current.add(key);
    const title = chatTitle();
    saveToChat(ensureChatId(), { items: [lectureItem("started", title, progressiveSessionId)], lectureId: progressiveSessionId }, { title, topic: title });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, progressiveSessionId]);
  /** The lecture ended (or stopped): its card and digest, once per ending, before anything said after it. */
  function logLectureEnd(): string {
    const id = ensureChatId();
    const lectureId = progressiveSessionId ?? replayLectureIdRef.current;
    const key = `end:${lectureId ?? chatTitle()}:${beats.length}:${stoppedAt ? stoppedAt.part : "all"}`;
    if (!chatLoggedRef.current.has(key)) {
      chatLoggedRef.current.add(key);
      const title = chatTitle();
      saveToChat(id, { items: [lectureItem(stoppedAt ? "stopped" : "finished", title, lectureId, stoppedAt)], parts: lectureParts(beats), ...(lectureId ? { lectureId } : {}) }, { title, topic: title });
    }
    return id;
  }
  /** The after-the-lecture chat, saved as it grows (a replay's chat is found first, so it is not made twice). */
  function saveWrapUp(chat: WrapUpSaved) {
    const send = () => saveToChat(logLectureEnd(), { items: afterItems(chat) });
    if (chatLookupRef.current && !chatIdRef.current) void chatLookupRef.current.then(send, send);
    else send();
  }
  const wrapUpKept = useRef<{ lecture: string; chat: WrapUpSaved } | null>(null);
  function planFollowUp(request: string) {
    const subject = builtTopic || topic;
    const text = subject && !request.toLowerCase().includes(subject.toLowerCase()) ? `${request} (I just finished a lesson on ${subject}.)` : request;
    if (chatPlannerOn()) setFollowUpChat({ text, key: Date.now() });
    else void startPlanning(request);
  }
  function wrapUpAction(action: WrapUpAction) {
    if (action === "next") startNextCourseLesson();
    else if (action === "practice") openPracticeSheet();
    else if (action === "deeper") { if (chatPlannerOn()) planFollowUp(`Teach me ${builtTopic || topic} in depth`); else goDeeper(); }
    else if (action === "replay") replayLecture();
    else if (action === "mindmap") openMindMap();
    else if (action === "summary") openLectureSummary();
    else endLectureToHome();
  }

  /** "Go deeper" from the end screen: a fresh, deeper lesson on the same subject. */
  function goDeeper() {
    const subject = builtTopic || topic;
    if (!subject) return;
    void startPlanning(`Teach me ${subject} in depth`);
  }

  function onLectureBeatChange(index: number) {
    if (index === lecturePlayheadRef.current) return;
    lecturePlayheadRef.current = index;
    if (!progressiveSessionId) return;
    // A board with a "Check it" question: its fix-up board is asked for now, so it is ready by the answer.
    prepareFixup(beats[index]);
    void fetch(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/interaction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The server numbers the plan's boards; a fix-up board in the list is not one of them (lib/lectureDetours.ts).
      body: JSON.stringify({ kind: "playhead", playhead: planIndexOf(beats, index) }),
    });
  }

  /** A board's "Check it" question, when it has one. */
  function checkCardOf(beat: Beat | undefined): { question: string; options: Array<{ text: string; correct: boolean; feedback?: string }> } | null {
    const ops = (beat?.draw?.ops ?? []) as Array<{ kind?: string; spec?: unknown }>;
    const spec = ops.find((op) => op.kind === "canvasBoard") as { spec?: { interaction?: { kind?: string; check?: boolean; question?: string; options?: Array<{ text: string; correct: boolean; feedback?: string }> } } } | undefined;
    const card = spec?.spec?.interaction;
    return card?.kind === "quiz" && card.check && card.question && card.options?.some((o) => !o.correct) ? { question: card.question, options: card.options } : null;
  }

  /** Fix-up boards: the standard lecture, not a strict PDF lesson; at most MAX_FIXUPS shown a lecture (lib/lectureDetours.ts). */
  function prepareFixup(beat: Beat | undefined) {
    if (!beat || !progressiveSessionId || isDetourBeat(beat) || fixupsRef.current.has(beat.id) || sourceScopeRef.current?.fidelity === "strict") return;
    if (detoursRef.current.length >= MAX_FIXUPS) return;
    const card = checkCardOf(beat);
    if (!card) return;
    const job = fetch(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/fixup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ beatId: beat.id, question: card.question, options: card.options }),
    }).then(async (res) => (res.ok ? ((await res.json().catch(() => null)) as { beat?: Beat } | null)?.beat ?? null : null)).catch(() => null);
    fixupsRef.current.set(beat.id, job);
  }

  /**
   * A "Check it" answer: evidence for the rest of the lecture (the replanner, lib/canvas/replan.ts), and after a
   * wrong one its fix-up board — right after that board while the student is still on it, else after the board
   * being played when it arrives.
   */
  function onCheckAnswer(answer: { beatId: string; question: string; chosen: string; correct: boolean; options: Array<{ text: string; correct: boolean; feedback?: string }> }) {
    const right = answer.options.find((o) => o.correct)?.text ?? "";
    captureLearnerInteraction({ kind: "checkpoint", correct: answer.correct, detail: `Q: ${answer.question} | chose: ${answer.chosen} | right: ${right}`.slice(0, 480) });
    if (answer.correct || detoursRef.current.length >= MAX_FIXUPS || detoursRef.current.some((d) => d.for === answer.beatId)) return;
    if (!fixupsRef.current.has(answer.beatId)) prepareFixup(plannedBeatsRef.current.find((b) => b.id === answer.beatId));
    const job = fixupsRef.current.get(answer.beatId);
    if (!job) return;
    void job.then((fix) => {
      if (!fix) return;
      const after = fixupPlacement(plannedBeatsRef.current, detoursRef.current, lecturePlayheadRef.current, answer.beatId, fix.id);
      if (!after) return;
      detoursRef.current = [...detoursRef.current, { after, beat: fix, for: answer.beatId }];
      setDetourCount(detoursRef.current.length);
      setBeats(withDetours(plannedBeatsRef.current, detoursRef.current));
    });
  }

  function captureLearnerInteraction(signal: LearnerAdaptiveSignal) {
    if (!progressiveSessionId) return;
    const streamNeedsRestart = progressiveComplete;
    void fetch(`/api/progressive-lectures/${encodeURIComponent(progressiveSessionId)}/interaction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...signal, playhead: planIndexOf(beats, lecturePlayheadRef.current) }),
    }).then(async (response) => {
      const result = await response.json().catch(() => ({})) as { adapted?: boolean };
      if (!response.ok || result.adapted === false || !streamNeedsRestart) return;
      setProgressiveComplete(false);
      setProgressiveStreamRevision((revision) => revision + 1);
    }).catch(() => {});
  }

  async function generateTestBank(): Promise<TestBank | null> {
    setTestLoading(true);
    setTestError(null);
    try {
      const res = await fetch("/api/generate-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: builtTopic, beats, ...(strictLectureSource() ?? {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.questions)) throw new Error(data.error || "Could not generate a test.");
      const bank = { topic: data.topic ?? builtTopic, questions: data.questions as TestBank["questions"] };
      setTestBank(bank);
      return bank;
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Could not generate a test.");
      return null;
    } finally {
      setTestLoading(false);
    }
  }

  async function startWrittenTest() {
    const bank = testBank ?? (await generateTestBank());
    if (bank) setPhase("test-written");
  }

  async function startOralTest() {
    const bank = testBank ?? (await generateTestBank());
    if (bank) setPhase("test-oral");
  }

  /** The slide (0-based) a test question was drawn from, or -1. */
  function slideOfBeat(beatId: string) {
    return beats.findIndex((beat) => beat.id === beatId);
  }

  function onTestGraded(results: TestGradeResult[], answers?: Record<string, string>) {
    const wrong = new Set(results.filter((r) => !r.correct).map((r) => r.id));
    setMissedSlides([...new Set((testBank?.questions ?? []).filter((q) => wrong.has(q.id)).map((q) => slideOfBeat(q.beatId)).filter((i) => i >= 0))]);
    setTestResults(results);
    setTestAnswers(answers);
    setPhase("test-results");
  }

  /**
   * Leaving a lecture ends it HERE, not on a different page.
   *
   * `onExit` navigated to the app-level completion screen, whose Replay routes back through
   * `startLesson(lastTrack)` — and that mounts a player with no beats, so it fell through to the
   * hardcoded photosynthesis demo. The lecture the student had just built lives in this component's
   * state, and once the router left this page there was nothing left to replay.
   *
   * Ending here keeps `beats` and `builtTopic` in scope, so Replay is genuinely a replay. "Something
   * new" still leaves, because that is the one case where losing the lecture is the intent.
   */
  function endLecture() {
    setPhase("finished");
  }

  /**
   * A DIFFERENT door than endLecture: pressing "End lesson" mid-lecture must return to the actual
   * Home page with the normal site UI restored — not detour through the "Finished." interstitial,
   * and not the separate app-level completion screen either.
   *
   * WHY THIS EXISTS. The interstitial ("It will not run that way again", Replay / Test me / Something
   * new) is a genuine end-of-lecture summary and stays for when a lecture completes naturally — that
   * moment is worth a beat. But the player's own exit control fires the same instant the student
   * decides to leave, mid-lesson, having asked for nothing but out. Routing that through a second
   * screen before a third screen (CompletePage) reaches Home was the actual bug: two hops of UI the
   * student never asked to see stood between "I want to leave" and being home.
   *
   * `go("landing")` directly is what "the normal home UI restored" means concretely in this app's
   * router — see components/hud/HudKit.tsx's PageName union and HudLogo's own onClick.
   */
  function endLectureToHome() {
    resetCostLedger();
    go("landing");
  }

  function replayLecture() {
    // Same beats, from the top. The player keys off its own index, so re-entering "teaching"
    // restarts it without regenerating anything.
    setSlideReviewState(null);
    setReplayStartIndex(0);
    setPhase("teaching");
  }

  /** "Replay from this slide" in the mind map: the same beats, from the slide that taught that idea. */
  function replayLectureFrom(index: number) {
    setMindMapOpen(false);
    setSlideReviewState(null);
    setReplayStartIndex(Math.max(0, Math.min(index, beats.length - 1)));
    setPhase("teaching");
  }

  /** "Review slide N" (lib/testReview.ts): that board, fully drawn, with Aria re-explaining the slip. */
  function reviewSlideFrom(index: number, questionId?: string) {
    const question = testBank?.questions.find((q) => q.id === questionId);
    const result = testResults?.find((r) => r.id === questionId);
    const at = Math.max(0, Math.min(index, beats.length - 1));
    setMindMapOpen(false);
    setSlideReviewState(question && result ? slideReview(at, question, result) : null);
    setReplayStartIndex(at);
    setPhase("teaching");
  }

  function jumpToEvidenceBoard(index: number) {
    setReplayStartIndex(Math.max(0, Math.min(index, beats.length - 1)));
  }

  function backToLectureFromTest() {
    setTestBank(null);
    setTestResults(null);
    setTestAnswers(undefined);
    setTestError(null);
    // Back to the end of the lecture, not out of it — the beats are still here and still replayable.
    endLecture();
  }

  // The notes as a PDF, once this lecture has the full board's writing (CANVAS_BLOCKS=on).
  const notesPdf = progressiveSessionId && beats.some((b) => b.draw?.ops.some((o) => (o as { kind: string; spec?: { blocks?: unknown[] } }).kind === "canvasBoard" && Boolean((o as { spec?: { blocks?: unknown[] } }).spec?.blocks?.length)))
    ? <NotesPdfButton sessionId={progressiveSessionId} asked={askedNotes} />
    : null;

  if (phase === "finished" && clickableMindMap) {
    /*
     * THE STANDARD LECTURE'S LAST SCREEN (UX audit 2026-12-04). The end screen (TestOfferScreen) now holds
     * the test, notes, mind map and summary itself, so this one — reached from a test's results — no longer
     * repeats them: replay this lecture, start something new, or go home. Same handlers as before.
     * The old headline ("Finished. It will not run that way again.") read like an error.
     */
    return (
      <main className="hud-canvas hud-grain theme-glow relative flex min-h-screen items-center justify-center px-6">
        <section className="relative z-10 mx-auto flex max-w-3xl flex-col justify-center">
          <h1 className="hud-materialize font-display text-[2.6rem] leading-[1.02] tracking-[-0.03em] text-[var(--hud-text)] sm:text-[3.6rem]">
            All done, well learned.
            <br />
            <span className="text-[var(--hud-text-dim)]">Replay it any time.</span>
          </h1>
          <p
            className="hud-materialize mt-8 max-w-md text-[1.02rem] leading-[1.7] text-[var(--hud-text-dim)]"
            style={{ animationDelay: "0.1s" }}
          >
            Replay plays this same lecture on {builtTopic || "your topic"} again. Something new plans a fresh one.
          </p>
          <div className="hud-materialize mt-10 flex flex-wrap items-center gap-7" style={{ animationDelay: "0.18s" }}>
            {courseSeries && courseSeries.part < courseSeries.parts && (
              <button
                onClick={startNextCourseLesson}
                data-next-lesson=""
                className="hud-btn-primary rounded-[var(--radius)] px-9 py-4 text-[0.95rem]"
                title={courseSeries.titles[courseSeries.part]?.join(" · ")}
              >
                Next: Lesson {courseSeries.part + 1} of {courseSeries.parts}
              </button>
            )}
            <button
              onClick={replayLecture}
              className={courseSeries && courseSeries.part < courseSeries.parts ? "text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline" : "hud-btn-primary rounded-[var(--radius)] px-9 py-4 text-[0.95rem]"}
            >
              Replay
            </button>
            <button
              onClick={onExit}
              className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline"
            >
              Something new
            </button>
            <button
              onClick={() => go("landing")}
              className="text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Home
            </button>
          </div>
          {/* Reached after a test: the lecture's notes, mind map and summary stay one quiet click away. */}
          {(notesPdf || lectureCompleted) && (
            <div className="hud-materialize mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--hud-line)] pt-5" style={{ animationDelay: "0.24s" }}>
              {notesPdf}
              {lectureCompleted && (
                <button onClick={openMindMap} data-mind-map="" className="text-sm text-[var(--hud-text-dim)] underline-offset-4 transition-colors hover:text-[var(--hud-text)] hover:underline">
                  Mind map
                </button>
              )}
              {lectureCompleted && (
                <button onClick={openLectureSummary} data-summarize-lecture="" className="text-sm text-[var(--hud-text-dim)] underline-offset-4 transition-colors hover:text-[var(--hud-text)] hover:underline">
                  One-slide summary
                </button>
              )}
            </div>
          )}
        </section>
        {summaryOverlay}
        {mindMapOverlay}
      </main>
    );
  }

  if (phase === "finished") {
    return (
      <main className="hud-canvas hud-grain theme-glow relative flex min-h-screen items-center justify-center px-6">
        <section className="relative z-10 mx-auto flex max-w-3xl flex-col justify-center">
          <h1 className="hud-materialize font-display text-[3rem] leading-[0.94] tracking-[-0.035em] text-[var(--hud-text-dim)] sm:text-[4.4rem]">
            Finished.
            <br />
            <span className="text-[var(--hud-text)]">It will not run</span> that way again.
          </h1>
          <p
            className="hud-materialize mt-9 max-w-md text-[1.02rem] leading-[1.7] text-[var(--hud-text-dim)]"
            style={{ animationDelay: "0.1s" }}
          >
            Replay gives you this recording of {builtTopic || "your lecture"}. Asking again writes a new one.
          </p>
          <div className="hud-materialize mt-11 flex flex-wrap items-center gap-7" style={{ animationDelay: "0.18s" }}>
            {/* The next lesson of this topic's series (lib/series/split.ts), when there is one. */}
            {courseSeries && courseSeries.part < courseSeries.parts && (
              <button
                onClick={startNextCourseLesson}
                data-next-lesson=""
                className="hud-btn-primary rounded-[var(--radius)] px-9 py-4 text-[0.95rem]"
                title={courseSeries.titles[courseSeries.part]?.join(" · ")}
              >
                Next: Lesson {courseSeries.part + 1} of {courseSeries.parts}
              </button>
            )}
            <button
              onClick={replayLecture}
              className={courseSeries && courseSeries.part < courseSeries.parts ? "text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline" : "hud-btn-primary rounded-[var(--radius)] px-9 py-4 text-[0.95rem]"}
            >
              Replay
            </button>
            {notesPdf}
            <button
              onClick={() => setPhase("test-offer")}
              className="text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Test me on it
            </button>
            {lectureCompleted && (
              <button
                onClick={openLectureSummary}
                data-summarize-lecture=""
                className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline"
              >
                Summarize in one slide
              </button>
            )}
            {lectureCompleted && (
              <button
                onClick={openMindMap}
                data-mind-map=""
                className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline"
              >
                Mind map
              </button>
            )}
            {/* The one door that genuinely discards the lecture, so it is the one that leaves. */}
            <button
              onClick={onExit}
              className="text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Something new
            </button>
            {/* A direct, undramatic way home — distinct from "Something new" (which re-enters the
                ask flow to start another lesson) and from Replay/Test (which stay with this one).
                Goes straight to the landing page with the normal site UI, no interstitial in between. */}
            <button
              onClick={() => go("landing")}
              className="text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Home
            </button>
          </div>
        </section>
        {summaryOverlay}
        {mindMapOverlay}
      </main>
    );
  }

  if (phase === "past-papers" && curriculumRef.current) {
    const r = curriculumRef.current;
    return (
      <PastPaperPractice
        request={{ courseId: r.courseId, grade: r.grade, unitId: r.unitId, topicId: r.topicId, lessonId: r.lessonId }}
        part={courseSeries?.part ?? 1}
        onDone={() => setPhase("test-offer")}
      />
    );
  }

  if (phase === "practice-sheet" && practiceSheet) {
    return <PracticeExam key={practiceSheet.plan.topic} topic={practiceSheet.plan.topic} preset={practiceSheet} go={go} onDone={() => setPhase("test-offer")} onReview={startPracticeReview} />;
  }

  if (phase === "test-offer" && clickableMindMap) {
    const nextLesson = courseSeries && courseSeries.part < courseSeries.parts ? courseSeries : null;
    // The chat kept is this lecture's only (a new lecture starts its own).
    const lectureKey = `${builtTopic || topic}|${beats[0]?.id ?? ""}|${beats.length}`;
    return (
      <>
        <WrapUpChat
          ctx={{
            topic: builtTopic || topic,
            // Stopped early: only the parts the student saw.
            parts: lectureParts(stoppedAt ? beats.slice(0, Math.max(1, stoppedAt.part)) : beats),
            stoppedAt,
            nextLabel: nextLesson ? `Next: Lesson ${nextLesson.part + 1} of ${nextLesson.parts}` : undefined,
            can: { next: Boolean(nextLesson), practice: practiceExamOn() && beats.length > 0, deeper: Boolean(builtTopic || topic), replay: true, mindmap: lectureCompleted, summary: lectureCompleted, home: true },
          }}
          onAction={wrapUpAction}
          onReplayFrom={replayLectureFrom}
          onLesson={planFollowUp}
          notesPdf={notesPdf}
          saved={wrapUpKept.current?.lecture === lectureKey ? wrapUpKept.current.chat : undefined}
          onSave={(chat) => { wrapUpKept.current = { lecture: lectureKey, chat }; saveWrapUp(chat); }}
        />
        {followUpChat && (
          <div className="fixed inset-0 z-50 flex h-[100dvh] flex-col bg-[var(--page)]">
            <ChatPlanner
              key={followUpChat.key}
              mode="lesson"
              initialText={followUpChat.text}
              learner={profile?.learner ?? undefined}
              onReady={(result) => { setFollowUpChat(null); void startFromChatPlan(result); }}
              onExit={() => setFollowUpChat(null)}
            />
          </div>
        )}
        {summaryOverlay}
        {mindMapOverlay}
      </>
    );
  }

  if (phase === "test-offer") {
    return (
      <>
      <TestOfferScreen
        mode={selectedMode}
        topic={builtTopic}
        loading={testLoading}
        error={testError}
        forceOral={selectedMode.page === "blind-demo"}
        onWritten={startWrittenTest}
        onOral={startOralTest}
        onSkip={endLecture}
        onGoDeeper={goDeeper}
        onPracticeSheet={practiceExamOn() && beats.length ? openPracticeSheet : undefined}
        notesPdf={notesPdf}
        next={courseSeries && courseSeries.part < courseSeries.parts ? { label: `Next: Lesson ${courseSeries.part + 1} of ${courseSeries.parts}`, detail: courseSeries.titles[courseSeries.part]?.join(" · ") ?? "", onClick: startNextCourseLesson } : undefined}
        /* The standard lecture's end screen holds every choice itself (UX audit 2026-12-04), so the
           "I'm done for now" step and the floating Mind map / Summarize buttons are not needed there.
           The other tracks keep this screen exactly as it was. */
        standard={clickableMindMap}
        stoppedAt={clickableMindMap ? stoppedAt : null}
        onReplay={replayLecture}
        onMindMap={lectureCompleted ? openMindMap : undefined}
        onSummary={lectureCompleted ? openLectureSummary : undefined}
        onHome={endLectureToHome}
      />
      {/* The student lands here the moment the lecture ends — the summary is one click away. */}
      {!clickableMindMap && !summaryOpen && !mindMapOpen && summaryButton}
      {summaryOverlay}
      {mindMapOverlay}
      </>
    );
  }

  if (phase === "test-written" && testBank) {
    return <TestWrittenView key={testBank.questions.map((q) => q.id).join(":")} bank={testBank} onGraded={onTestGraded} onBack={() => setPhase("test-offer")} />;
  }

  if (phase === "test-oral" && testBank) {
    return (
      <TestOralView
        key={testBank.questions.map((q) => q.id).join(":")}
        topic={builtTopic}
        bank={testBank}
        onGraded={(results) => onTestGraded(results, undefined)}
        onBack={() => setPhase("test-offer")}
      />
    );
  }

  if (phase === "test-results" && testBank && testResults) {
    return (
      <TestResultsView
        bank={testBank}
        results={testResults}
        answers={testAnswers}
        onBack={backToLectureFromTest}
        slideOf={clickableMindMap ? slideOfBeat : undefined}
        onReviewSlide={clickableMindMap ? reviewSlideFrom : undefined}
      />
    );
  }

  // Not while the chat's own choice is being applied: the screen would flash up before planning (chatChoosing).
  if (phase === "source-mode" && sourceModeStart && !chatChoosing) {
    const fromPhone = (sourceModeStart.fresh.sourceDocument as { source?: { adapter?: string } } | undefined)?.source?.adapter === "phone-capture";
    const phonePageCount = Math.max(1, new Set(((sourceModeStart.fresh.sourceDocument as { contentBlocks?: Array<{ pageNumber?: number }> } | undefined)?.contentBlocks ?? []).map((b) => b.pageNumber)).size);
    const askedText = fromPhone && pagesAsk.mode === "question" ? pagesAsk.text.trim() : "";
    const waitingForQuestion = fromPhone && pagesAsk.mode === "question" && !askedText;
    const choose = (fidelity: PdfFidelity) => {
      if (waitingForQuestion) return;
      setPagesAsk({ mode: "all", text: "" });
      chooseSourceMode(fidelity, askedText || undefined);
    };
    return (
      <main className="hud-canvas hud-grain theme-glow relative grid min-h-screen place-items-center overflow-hidden px-5 py-8 text-[var(--hud-text)]">
        <section aria-labelledby="source-mode-title" className="relative z-10 w-full max-w-3xl rounded-[var(--radius-lg)] border border-[var(--hud-line)] bg-[var(--hud-surface)] p-6 shadow-[var(--elev-2)] sm:p-9">
          <p className="text-[0.8125rem] font-medium text-[var(--hud-text-dim)]">{fromPhone ? `Your ${phonePageCount} photographed page${phonePageCount === 1 ? " is" : "s are"} ready` : "Source ready"}</p>
          {fromPhone && (
            <fieldset className="mt-3 mb-7 border-b border-[var(--hud-line)] pb-6">
              <legend className="font-display text-[1.35rem] leading-tight tracking-[-0.01em]">What should Aria teach?</legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {([
                  { mode: "all", label: `All ${phonePageCount === 1 ? "of this page" : `${phonePageCount} pages`}`, hint: "A lecture on everything the pages cover." },
                  { mode: "question", label: "A question about them", hint: "Type what you want to know; the lecture answers it from the pages." },
                ] as const).map((option) => (
                  <label key={option.mode} className={`flex cursor-pointer gap-3 rounded-[var(--radius)] border p-3 transition ${pagesAsk.mode === option.mode ? "border-[var(--hud-cyan)] bg-[var(--hud-surface-2)]" : "border-[var(--hud-line)] hover:border-[var(--hud-line-strong)]"}`}>
                    <input type="radio" name="pages-ask" className="mt-1 accent-[var(--hud-cyan)]" checked={pagesAsk.mode === option.mode} onChange={() => setPagesAsk((p) => ({ ...p, mode: option.mode }))} />
                    <span>
                      <span className="block text-[0.95rem] font-medium text-[var(--hud-text)]">{option.label}</span>
                      <span className="mt-0.5 block text-[0.8rem] leading-snug text-[var(--hud-text-dim)]">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {pagesAsk.mode === "question" && (
                <textarea
                  autoFocus
                  rows={2}
                  value={pagesAsk.text}
                  onChange={(e) => setPagesAsk({ mode: "question", text: e.target.value })}
                  placeholder="e.g. Why does the heart have four chambers?"
                  aria-label="Your question about these pages"
                  className="mt-3 w-full resize-none rounded-[var(--radius)] border border-[var(--hud-line)] bg-transparent px-3 py-2 text-[0.95rem] text-[var(--hud-text)] placeholder:text-[var(--hud-text-faint)] focus:border-[var(--hud-cyan)] focus:outline-none"
                />
              )}
              {waitingForQuestion && <p className="mt-1.5 text-[0.78rem] text-[var(--hud-text-faint)]">Type your question, then choose how closely Aria should follow the pages.</p>}
            </fieldset>
          )}
          <h1 id="source-mode-title" className="mt-2 max-w-2xl font-display text-[1.75rem] leading-tight tracking-[-0.02em] sm:text-[2rem]">
            How closely should Aria follow these pages?
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--hud-text-dim)]">
            Stick to the pages and she teaches only what they say. Explain beyond them and she also adds background and examples, after a few quick questions.
          </p>

          <div className="mt-7 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => choose("strict")}
              disabled={waitingForQuestion}
              className="group rounded-[var(--radius-lg)] disabled:cursor-not-allowed disabled:opacity-50 border border-[var(--hud-line)] bg-[var(--hud-surface)] p-5 text-left transition hover:border-[var(--hud-cyan)] hover:bg-[var(--hud-surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--hud-cyan)]"
            >
              <span className="text-[1.0625rem] font-medium text-[var(--hud-text)]">Stick to the pages</span>
              <span className="mt-2 block text-[0.875rem] leading-relaxed text-[var(--hud-text-dim)]">
                {askedText ? "Answer your question from these pages only." : "Cover every selected page in source order."} Nothing the pages do not say is added. Starts building straight away.
              </span>
            </button>
            <button
              type="button"
              onClick={() => choose("reference")}
              disabled={waitingForQuestion}
              className="group rounded-[var(--radius-lg)] disabled:cursor-not-allowed disabled:opacity-50 border border-[var(--hud-line)] bg-[var(--hud-surface)] p-5 text-left transition hover:border-[var(--hud-cyan)] hover:bg-[var(--hud-surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--hud-cyan)]"
            >
              <span className="text-[1.0625rem] font-medium text-[var(--hud-text)]">Explain beyond the pages</span>
              <span className="mt-2 block text-[0.875rem] leading-relaxed text-[var(--hud-text-dim)]">
                The pages lead; Aria adds background, examples and explanations they leave out, and asks a few quick questions first.
              </span>
            </button>
          </div>

          <div className="mt-6 flex items-center justify-between gap-4 border-t border-[var(--hud-line)] pt-4">
            <p className="truncate text-[0.72rem] text-[var(--hud-text-faint)]">{uploadedFile?.name ?? "Selected document"}</p>
            <button type="button" onClick={leaveToHome} className="shrink-0 text-[0.78rem] text-[var(--hud-text-dim)] underline decoration-[var(--hud-line-strong)] underline-offset-4 hover:text-[var(--hud-text)]">Cancel</button>
          </div>
        </section>
      </main>
    );
  }

  if (phase === "teaching") {
    let player: React.ReactNode;
    // Freeform learner-mode string for the live tutor's realtime session instructions.
    // Aria's live voice hears who she is teaching, and how, from the first word (lib/teachingPolicy.ts).
    const studentCard = buildStudentCard(profile?.learner ?? null, builtTopic || topic, {}, profile);
    const card = studentCard ? policyForVoice(buildTeachingPolicy(studentCard)) : "";
    const moodString = `${selectedMode.name} learning mode: ${selectedMode.detail}${card ? `\n${card}` : ""}`;
    /*
     * A VIDEO LESSON IS BUILT STRICTLY AND TALKED ABOUT FREELY. The lecture teaches only what the
     * video says (that is what makes it a short version of the video), but the chat and the voice
     * tutor are given the whole transcript so the student can ask about anything in it and past it.
     * A strict scope there would refuse every question the video does not answer. Documents keep
     * the scope the student chose.
     */
    const playerScope: SourceScope = isVideoSource(sourceDocument) ? { ...sourceScope, fidelity: "reference" } : sourceScope;
    switch (selectedMode.page) {
      case "blind-demo":
        player = <BlindLessonPlayer beats={beats} title={builtTopic} onExit={endLectureToHome} onComplete={onLectureComplete} autoStart hasMoreBeats={!progressiveComplete} totalBeatCount={progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : undefined} onBeatIndexChange={onLectureBeatChange} onLearnerInteraction={captureLearnerInteraction} />;
        break;
      case "adhd-demo":
        player = <AdhdLessonPlayer beats={beats} title={builtTopic} onExit={endLectureToHome} onComplete={onLectureComplete} mood={moodString} sourceDocument={sourceDocument} slideContext={slideContext} ocrTranscript={ocrTranscript} documentId={documentId ?? ""} lessonQuestion={uploadFocus} fullDocumentText={fullDocumentText} hasMoreBeats={!progressiveComplete} totalBeatCount={progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : undefined} plannedParts={chatPlannedParts} onBeatIndexChange={onLectureBeatChange} onLearnerInteraction={captureLearnerInteraction} sourceScope={playerScope} />;
        break;
      case "dyslexia-demo":
        player = <DyslexiaLessonPlayer beats={beats} title={builtTopic} onExit={endLectureToHome} onComplete={onLectureComplete} sourceDocument={sourceDocument} slideContext={slideContext} ocrTranscript={ocrTranscript} documentId={documentId ?? ""} lessonQuestion={uploadFocus} fullDocumentText={fullDocumentText} hasMoreBeats={!progressiveComplete} totalBeatCount={progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : undefined} plannedParts={chatPlannedParts} onBeatIndexChange={onLectureBeatChange} onLearnerInteraction={captureLearnerInteraction} sourceScope={playerScope} />;
        break;
      case "deaf-demo":
        player = <LessonPlayer beats={beats} title={builtTopic} onExit={endLectureToHome} onComplete={onLectureComplete} onUnderstood={finishLectureUnderstood} onAskedNotes={setAskedNotes} onCheckpointGraded={recordCheckpointGrade} mode="deaf" mood={moodString} sourceDocument={sourceDocument} slideContext={slideContext} ocrTranscript={ocrTranscript} documentId={documentId ?? ""} lessonQuestion={uploadFocus} fullDocumentText={fullDocumentText} hasMoreBeats={!progressiveComplete} totalBeatCount={progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : undefined} plannedParts={chatPlannedParts} onBeatIndexChange={onLectureBeatChange} onLearnerInteraction={captureLearnerInteraction} onSummarize={openLectureSummary} summaryUnlocked={lectureCompleted} selectionPages={selectionPages} sourceScope={playerScope} captions={profile?.captions === true} />;
        break;
      case "demo":
      default:
        // `adhd` is the ONLY difference between the two tracks at this point: same player, same UI,
        // plus the overlay. The gate lives in lib/adhd/gate.ts so this is the one place that asks.
        // The mic is on when the lecture opens (owner, 2026-10-18): the student talks to Aria without
        // finding a button first. It opens on Play — the click the browser needs to ask for it.
        player = <LessonPlayer beats={beats} title={builtTopic} onExit={endLectureToHome} onComplete={lectureCompleteFromPlayer} onUnderstood={endLectureFromPlayer} onAskedNotes={setAskedNotes} onCheckpointGraded={recordCheckpointGrade} autoVoiceAssistant mood={moodString} adhd={isAdhdLearner(profile)} startIndex={replayStartIndex} review={slideReviewState} autoStart={!slideReviewState} sourceDocument={sourceDocument} slideContext={slideContext} ocrTranscript={ocrTranscript} documentId={documentId ?? ""} lessonQuestion={uploadFocus} fullDocumentText={fullDocumentText} hasMoreBeats={!progressiveComplete} holdForNextBoard={clickableMindMap && csLecture} totalBeatCount={progressivePlannedBeatCount ? progressivePlannedBeatCount + detourCount : undefined} plannedParts={chatPlannedParts} onBeatIndexChange={onLectureBeatChange} onLearnerInteraction={captureLearnerInteraction} onCheckAnswer={onCheckAnswer} onSummarize={openLectureSummary} summaryUnlocked={lectureCompleted} selectionPages={selectionPages} focusPages={clickableMindMap ? focusPages : undefined} sourceScope={playerScope} captions={profile?.captions === true} />;
    }
    return (
      <div className="relative">
        {player}
        {summaryOverlay}
        {/* Minutes of the video Aria could not read. In the middle of the header bar, where a course
            lesson's check sits; a video lesson never has both. Normal lecture only. */}
        {clickableMindMap && videoUnreadNotice && uploadedFile?.kind === "youtube" && (
          <div role="status" className="pointer-events-auto fixed left-1/2 top-2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2 rounded-2xl border border-[var(--hud-line)] bg-[var(--warn-dim)] px-3 py-2 text-[0.75rem] leading-snug text-[var(--hud-text)] shadow-[var(--elev-2)]" data-video-unread-notice>
            <span className="flex-1">{videoUnreadNotice}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setVideoUnreadNotice(null)} className="shrink-0 px-1 font-bold text-[var(--hud-text-dim)] hover:text-[var(--hud-text)]">×</button>
          </div>
        )}
        {/* A course lesson's check against its syllabus outcomes: small, and only once it has run.
            It sits in the empty middle of the header bar: bottom-left it covered Play, Previous and
            Next (audit 2026-10-15). Opened, its list drops down over the board top. */}
        {curriculumCheck && (
          <details className="pointer-events-auto fixed left-1/2 top-2 z-50 w-[min(25rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-surface)] text-[0.75rem] text-[var(--hud-text-dim)] shadow-[var(--elev-2)]">
            <summary className="cursor-pointer list-none px-3 py-2 font-bold text-[var(--hud-text)]">
              {curriculumCheck.missing.length ? "◐" : "✓"} Outcome evidence · {curriculumCheck.covered}/{curriculumCheck.total}
            </summary>
            <div className="max-h-64 space-y-1 overflow-y-auto border-t border-[var(--hud-line)] p-2">
              {(curriculumCheck.outcomes ?? []).map((outcome) => (
                <button key={outcome.n} type="button" disabled={!outcome.board} onClick={() => jumpToEvidenceBoard(outcome.board - 1)} className="block w-full rounded-xl px-2.5 py-2 text-left hover:bg-[var(--hud-surface-2)] disabled:cursor-default disabled:opacity-60">
                  <span className={outcome.covered ? "text-[var(--ok)]" : "text-[var(--hud-danger)]"}>{outcome.covered ? "✓" : "○"}</span>{" "}<span className="font-semibold text-[var(--hud-text)]">{outcome.text}</span>
                  <span className="mt-0.5 block text-[0.68rem] text-[var(--hud-text-faint)]">{outcome.board ? `Board ${outcome.board} · ${outcome.note}` : outcome.note}</span>
                </button>
              ))}
            </div>
          </details>
        )}
        {/*
            The whole lecture's cost, not one stage of it: document, planning, generation, narration,
            questions and the live tutor each report what they measured (lib/costLedger.ts). The old
            badge showed generation alone and said so; that was honest but it was not the cost of
            the lecture — a re-uploaded PDF showed $0.0000 for about a dollar of document reading.
        */}
        {/*
         * OPERATOR TELEMETRY, NOT STUDENT UI. This floated a running dollar figure across the top
         * of the board — "This lecture $0.5385 · planning $0.0014 · generation $0.4297 …" — in the
         * most valuable space on screen, answering a question no learner has while they are trying
         * to follow a diagram. It is worth keeping for cost work, so it is behind a flag rather
         * than deleted: NEXT_PUBLIC_SHOW_COST_BADGE=1.
         */}
        {process.env.NEXT_PUBLIC_SHOW_COST_BADGE === "1" && (
          <LectureCostBadge
            reused={buildCost?.kind === "cached"}
            demo={buildCost?.kind === "demo"}
            generating={Boolean(progressiveSessionId) && !progressiveComplete}
          />
        )}
      </div>
    );
  }

  function submitTopic(value = input) {
    const trimmed = value.trim();
    if (!trimmed) return;
    setTopic(trimmed);
    setInput("");
    setError(null);
    setPhase("ask");
  }

  /**
   * Page selection is its own full screen rather than a panel inside the upload box.
   *
   * FULL-BLEED SCROLLER, NOT A SPLIT PANE. The previous layout gave the page preview half the
   * screen and spent the other half on a thumbnail grid that duplicated what scrolling already
   * shows. Selection now happens on the page itself — a small "Select" control beside its label —
   * so the whole width goes to reading the document, which is what a 300%-zoomed Cambridge
   * textbook page actually needs.
   */
  if (uploadPhase === "choosing" || parsingPages) {
    const label = activeSource?.kind === "pptx" ? "slides" : "pages";
    const totalSelected = pendingSources.reduce((sum, s) => sum + s.selection.pages.length, 0);
    const drawnAreas = pendingSources.reduce((sum, s) => sum + Object.keys(s.regions).length, 0);
    /*
     * A lesson carries up to MAX_PAGES pages. A longer file opens here so its pages can be chosen;
     * "use all pages" is then not an option, and choosing more than a lesson carries is caught here
     * rather than after the upload has been read.
     */
    const mustChoose = totalSelected === 0 && drawnAreas === 0 &&
      pendingSources.some((s) => (s.pageCount ?? s.pages.length) > DOCUMENT_LIMITS.MAX_PAGES);
    const overSelected = totalSelected > DOCUMENT_LIMITS.MAX_PAGES;
    // Anything typed in the picker's box is a question about the file, and takes every page —
    // unless the file is longer than a lesson carries, when the chosen pages are what is read.
    const questionTyped = pageSelection.prompt.trim().length > 0 && !mustChoose && !overSelected
      && !pendingSources.some((s) => (s.pageCount ?? s.pages.length) > DOCUMENT_LIMITS.MAX_PAGES);
    return (
      <main className="hud-canvas hud-grain theme-glow relative flex h-screen flex-col overflow-hidden text-[var(--hud-text)]">
        <header
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-3"
          style={{ borderColor: "var(--hud-line)" }}
        >
          <div className="min-w-0">
            <p className="text-[0.72rem] text-[var(--hud-text-faint)]">Uploaded</p>
            <h1 className="truncate text-[0.95rem] font-medium">
              {pendingSources.length > 1 ? `${pendingSources.length} files` : pendingSources[0]?.file.name ?? "Document"}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {totalSelected > 0 && (
              <p className="text-[0.78rem] text-[var(--hud-text-faint)]">
                {totalSelected} {totalSelected === 1 ? label.slice(0, -1) : label} selected
              </p>
            )}
            <button
              onClick={() => {
                setPendingSources([]);
                setUploadPhase("idle");
              }}
              className="text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Cancel
            </button>
            <button
              onClick={() => parseSelectedPages()}
              disabled={pagesLoading || parsingPages || mustChoose || overSelected}
              className="hud-btn-primary px-6 py-2.5 text-sm disabled:opacity-40"
            >
              {parsingPages
                ? "Reading those pages…"
                : mustChoose
                  ? `Select up to ${DOCUMENT_LIMITS.MAX_PAGES} ${label}`
                  : overSelected
                    ? `Up to ${DOCUMENT_LIMITS.MAX_PAGES} ${label} — ${totalSelected} selected`
                    : totalSelected > 0 && !questionTyped
                  ? `Use ${totalSelected} page${totalSelected === 1 ? "" : "s"}`
                  : "Use all pages"}
            </button>
          </div>
        </header>

        {/* One tab per uploaded file — an Acrobat-style document switcher, not a merged scroll
            across files (their page numbers would collide and "Use N pages" would be ambiguous
            about which file a number belongs to). */}
        {pendingSources.length > 1 && (
          <div
            className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2"
            style={{ borderColor: "var(--hud-line)" }}
          >
            {pendingSources.map((source, index) => (
              <button
                key={source.file.name + index}
                onClick={() => setActiveSourceIndex(index)}
                className="shrink-0 rounded-[var(--radius)] px-3 py-1.5 text-[0.78rem] font-medium transition-colors"
                style={{
                  background: index === activeSourceIndex ? "var(--hud-cyan)" : "transparent",
                  color: index === activeSourceIndex ? "var(--hud-bg)" : "var(--hud-text-dim)",
                }}
              >
                {source.file.name}
                {source.selection.pages.length > 0 ? ` (${source.selection.pages.length})` : ""}
              </button>
            ))}
          </div>
        )}

        {/* A column that clips: a deck's "rebuilt previews" banner sits above the stack, and the stack
            used to take the full height beside it — spilling the banner's height over the prompt bar. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {pagesLoading && (activeSource?.pages.length ?? 0) === 0 ? (
            /*
             * A PAGE-SHAPED SKELETON, not a spinner in an empty pane.
             *
             * The old state was an 18px faint spinner centred in the full height of the reading
             * surface, holding for the entire render with no indication of how much was coming.
             * This shows the shape of what is arriving — a column of correctly proportioned page
             * placeholders — so the layout is already correct when the first real page lands and
             * nothing jumps. It only shows while NOTHING has arrived yet; the moment page one
             * streams in, the real stack takes over and fills in behind it.
             */
            <PageStackSkeleton label={label} count={activeSource?.pageCount ?? 3} />
          ) : activeSource?.unavailableReason ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-[0.85rem] text-[var(--hud-text-dim)]">{activeSource.unavailableReason}</p>
              <p className="text-[0.78rem] text-[var(--hud-text-faint)]">The whole document will be used.</p>
            </div>
          ) : !activeSource || activeSource.pages.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6">
              <p className="max-w-sm text-center text-[0.9rem] leading-relaxed text-[var(--hud-text-dim)]">
                Choose the pages Aria should teach from, or continue to use the whole document.
              </p>
            </div>
          ) : (
            <>
              {activeSource.fidelity === "approximate" && (
                <p className="border-b px-5 py-2 text-center text-[0.72rem] text-[var(--hud-cyan)]" style={{ borderColor: "var(--hud-line)" }}>
                  These are rebuilt previews, not the real slides — layout and fonts will differ.
                </p>
              )}
              <div className="min-h-0 flex-1">
                <PageStack
                  pages={activeSource.pages}
                  selected={pageSelection.pages}
                  onToggleSelected={togglePageSelected}
                  label={label}
                />
              </div>
            </>
          )}
        </div>

        {/* The prompt bar, docked full-width at the bottom — "what should Aria explain?" plus
            dictation, in the one place it belongs now that there is no side panel to anchor it to. */}
        <div className="shrink-0 border-t p-3" style={{ borderColor: "var(--hud-line)" }}>
          <div className="mx-auto max-w-4xl">
            <label htmlFor="page-prompt" className="sr-only">
              Ask a question about this file
            </label>
            <textarea
              id="page-prompt"
              value={pageSelection.prompt}
              onChange={(e) => {
                const value = e.target.value;
                setPageSelection((current) => ({ ...current, prompt: value }));
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
              }}
              // Enter sends the question, as in every other box on the site; Shift+Enter is a new line.
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey) return;
                e.preventDefault();
                if (pageSelection.prompt.trim() && !pagesLoading && !parsingPages && !mustChoose && !overSelected) void parseSelectedPages();
              }}
              rows={2}
              placeholder={`Ask a question about this file (it uses all ${label}), or leave empty to learn the ${label} you selected…`}
              className="max-h-[180px] w-full resize-none overflow-y-auto rounded-[var(--radius)] border bg-transparent px-3 py-2 text-[0.85rem] leading-relaxed text-[var(--hud-text)] placeholder:text-[var(--hud-text-faint)] focus:outline-none focus:ring-1"
              style={{ borderColor: "var(--hud-line)" }}
            />
            <div className="mt-1.5 flex items-center gap-2">
              <VoicePromptButton
                baseText={pageSelection.prompt}
                onTranscript={(text) => setPageSelection((current) => ({ ...current, prompt: text }))}
                title="Speak your question"
                showLabel
                className="inline-flex items-center gap-1.5 rounded-[var(--radius)] border px-2.5 py-1 text-[0.75rem] transition-colors"
              />
              {/* Send the question from where it was typed, rather than hunting for the header's
                  Use button. A real question reads every page (pagesForLecture); the label says so. */}
              <button
                type="button"
                data-ask-question
                onClick={() => void parseSelectedPages()}
                disabled={!pageSelection.prompt.trim() || pagesLoading || parsingPages || mustChoose || overSelected}
                className="hud-btn-primary ml-auto inline-flex items-center gap-1.5 px-4 py-1.5 text-[0.8rem] disabled:opacity-40"
              >
                {parsingPages ? "Reading…" : questionTyped ? `Ask · all ${label}` : "Ask"}
                <span aria-hidden="true">↵</span>
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="hud-canvas hud-grain theme-glow relative min-h-screen overflow-x-hidden text-[var(--hud-text)]">
      {phase === "building" ? (
        // The silent build screen, in place of LessonDesignMode: that one opened a Gemini Live
        // session so Aria could talk while the lecture generated — avatar, microphone, transcript
        // and text box — which is a second voice session competing with the lecture's own. This
        // shows the slides being written instead, and makes no sound.
        <LessonBuildScreen
          topic={topic}
          progress={{ ...buildProgress, status: buildProgress.status || buildStatus }}
          ready={builtLesson !== null}
          beatStatus={buildBeats?.beats}
          buildStartedAt={buildBeats?.startedAt}
          onStop={leaveToHome}
          onStart={startBuiltLesson}
          source={uploadedFile?.kind === "curriculum" ? "course" : uploadedFile?.kind === "youtube" ? "video" : uploadedFile || documentId ? "document" : "topic"}
        />
      ) : phase === "outline" ? (
        <OutlineReviewState
          topic={topic}
          outline={outline}
          loading={planLoading}
          error={planError}
          thoughts={planThoughts}
          scopingQuestions={planScopingQuestions}
          angle={planAngle}
          diagnosticQuestion={diagnosticQuestion}
          diagnosticBusy={diagnosticBusy}
          diagnosticRemark={diagnosticRemark}
          onAnswerDiagnostic={runDiagnostic}
          intake={intake}
          onIntakeAnswer={(id: string, labels: string[]) => { touchCard(); answerIntakeCard(id, labels); }}
          onIntakeTab={(tab: string) => { touchCard(); intakeTab(tab); }}
          onIntakeSubmit={submitIntakeCard}
          voicePick={voicePick}
          learnerSummary={learnerProfile && learnerDepth ? profileSummary(learnerProfile, learnerDepth) : ""}
          learnerProfile={learnerProfile}
          learnerDepth={learnerDepth}
          sourceScope={sourceScope}
          initialAmbiguityQuestions={initialAmbiguityQuestions}
          intentQuestion={intentQuestion}
          onAnswerIntent={answerIntent}
          initialPlanningQuestions={initialPlanningQuestions}
          planningAnswers={planningAnswers}
          documentPlanning={documentPlanningActive}
          onChoosePlanningAnswer={choosePlanningAnswer}
          onSubmitPlanningQuestions={submitPlanningQuestions}
          onSkipPlanningQuestions={skipPlanningQuestions}
          onAnswerAmbiguity={answerAmbiguity}
          onRevise={reviseOutline}
          onApprove={approveOutline}
          onBack={leaveToHome}
          onOutlineChange={setOutline}
          onRerollAngle={rerollAngle}
          voice={voice}
          voiceLines={voiceLines}
          memoryNote={memoryNote}
        />
      ) : phase === "preview" ? (
        <LessonPreviewState
          topic={topic}
          outline={outline}
          learnerProfile={learnerProfile}
          learnerDepth={learnerDepth}
          sourceScope={sourceScope}
          onModify={() => setPhase("outline")}
          onConfirm={confirmLessonPlan}
          voice={voice}
        />
      ) : (
        /*
         * THE TOPIC-CAPTURE SCREEN IS GONE. The front page is the only way in: it takes the subject
         * or the file and hands it over, so this page never asks for them again. What is left is a
         * status for the moments in between — a file being read, an error with a way home, or the
         * second before planning starts. Leaving planning (Back, Stop) goes to the front page.
         */
        <EntryStatus
          phase={phase}
          error={error}
          uploadPhase={uploadPhase}
          uploadError={uploadError}
          fileName={uploadedFile?.name ?? readingName}
          course={readingCourse}
          videoProgress={videoProgress}
          topic={topic}
          onHome={leaveToHome}
          onRetry={topic ? () => {
            // A strict-source or video lecture has no planning conversation: it is built again as it
            // was, never sent into the planning questions (which only reference mode and typed topics have).
            // A planned lecture is built again from the plan the student approved: "Try again" used to restart the
            // planning questions, re-written in other words (QA report 2026-11-27). Only a build with no plan yet re-plans.
            const last = lastBuildRef.current;
            if (last && (last.noPlanning || last.approvedOutline)) void build(last.t, last.approvedOutline, last.fresh, last.documentPlanningNotes);
            else void startPlanning(topic);
          } : undefined}
        />
      )}
    </main>
  );
}

function parseBlindTopicCommand(raw: string): { action: "topic"; topic: string } | { action: "build" } | null {
  const normalized = raw
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9'\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const wakeMatch = /(^|\s)(hey nova|okay nova|ok nova|nova)(?=$|\s)/i.exec(normalized);
  if (!wakeMatch) return null;
  let command = normalized.slice(wakeMatch.index + wakeMatch[0].length).trim();
  command = command.replace(/^(please\s+)?/, "").trim();
  if (!command) return null;
  if (/^(build|start|begin|make|create)(\s+(the\s+)?lesson)?$/.test(command)) return { action: "build" };
  const topic = cleanupSpokenTopic(command)
    .replace(/\s+(please)$/i, "")
    .trim();
  return topic ? { action: "topic", topic } : null;
}

function cleanupSpokenTopic(command: string): string {
  return command
    .replace(/^(can you\s+)?(please\s+)?(teach me about|teach me|teach|i want you to teach me|i want to learn about|i want to learn|help me learn about|help me learn|make a lesson about|create a lesson about|lesson on|about|topic is|set topic to)\s+/i, "")
    .replace(/^(can you\s+)?(please\s+)?(explain me what is|explain me what are|explain what is|explain what are|explain me|explain|tell me what is|tell me about|what is|what are|who is|who are)\s+/i, "")
    .replace(/^(can you\s+)?(please\s+)?(help me understand|help me with|i need to understand|i want to understand)\s+/i, "")
    .replace(/\s+(please)$/i, "")
    .trim();
}

/**
 * What the learn page shows between the front page and the plan: reading a file, an error, or the
 * moment before planning starts. Never a form — the front page already asked.
 */
/** Dot reading: she floats over a page, her eyes moving along its lines as a highlight passes over them. */
function ReadingDot({ reading }: { reading: boolean }) {
  // Her eyes move along the page like reading a line, then back to the start of the next.
  const gaze = useRef<{ x: number; y: number } | null>(reading ? { x: -0.6, y: 0.35 } : null);
  useEffect(() => {
    if (!reading) { gaze.current = null; return; }
    let step = 0;
    const id = window.setInterval(() => {
      step = (step + 1) % 9;
      gaze.current = { x: -0.6 + step * 0.15, y: 0.35 };
    }, 240);
    return () => window.clearInterval(id);
  }, [reading]);
  return (
    <div className="mx-auto mb-7 flex flex-col items-center" aria-hidden>
      <div className="entry-bob size-28">
        <DotAvatar state="thinking" gaze={gaze} className="h-full w-full drop-shadow-[0_10px_28px_var(--dot-shadow)]" />
      </div>
      {reading && (
        <div className="entry-page mt-3 w-40 space-y-2 rounded-lg border border-[var(--hud-line)] bg-[var(--hud-surface)] px-4 py-3">
          {[1, 0.8, 0.9].map((w, i) => (
            <span key={i} className="entry-line block h-[5px] rounded-full bg-[var(--hud-line-strong)]" style={{ width: `${w * 100}%`, animationDelay: `${i * 0.7}s` }} />
          ))}
        </div>
      )}
    </div>
  );
}

function EntryStatus({
  phase,
  error,
  uploadPhase,
  uploadError,
  fileName,
  videoProgress,
  topic,
  onHome,
  onRetry,
  course = false,
}: {
  /** A course lesson is being opened: no file, no pages. */
  course?: boolean;
  phase: string;
  error: string | null;
  uploadPhase: "idle" | "reading" | "choosing" | "ready" | "error";
  uploadError: string | null;
  fileName: string | null;
  /** Set while a YouTube video is being read: what to say, and how far through it is. */
  videoProgress: VideoIngestProgress | null;
  topic: string;
  onHome: () => void;
  onRetry?: () => void;
}) {
  const failed = phase === "error" ? error : uploadPhase === "error" ? uploadError : null;
  const title = failed
    ? phase === "error" ? "That lesson could not be built" : "That could not be read"
    : videoProgress ? videoProgress.label
    : uploadPhase === "reading" && course ? "Opening your course lesson…"
    : uploadPhase === "reading" ? `Reading ${fileName ?? "your file"}…` : topic ? `Getting "${topic}" ready…` : "Getting your lesson ready…";
  // What Aria is doing, in the build screen's small caps line (components/design/LessonBuildScreen.tsx).
  const doing = videoProgress ? null : uploadPhase === "reading" && course ? "Aria is reading the syllabus" : uploadPhase === "reading" ? "Aria is reading every page" : "Aria is getting ready";
  return (
    // THE APP'S OWN LOOK (owner, 2026-10-18: "same style as the app"): Dot reading over a page,
    // the display face and the build screen's quiet status line — not a bare spinner on black.
    <section data-quiet-screen="entry-status" className="hud-canvas hud-grain theme-glow relative z-10 grid min-h-screen w-full place-items-center p-6">
      <div className="relative z-10 w-full max-w-lg text-center" role={failed ? "alert" : "status"} aria-live="polite">
        {!failed && <ReadingDot reading={uploadPhase === "reading" || Boolean(videoProgress)} />}
        <h1 className="font-display text-[2rem] leading-[1.15] tracking-[-0.02em] text-[var(--hud-text)] sm:text-[2.4rem]" style={{ textWrap: "balance" }}>{title}</h1>
        {!failed && doing && (
          <p className="mt-3 font-[family-name:var(--font-hud-mono)] text-[0.75rem] uppercase tracking-[0.1em] text-[var(--hud-text-faint)]">{doing}</p>
        )}
        {!failed && !videoProgress && (
          <div className="entry-sweep mx-auto mt-7 h-[3px] w-56 overflow-hidden rounded-full bg-[var(--hud-surface-2)]" aria-hidden>
            <div className="h-full w-1/3 rounded-full bg-[var(--hud-cyan)]" />
          </div>
        )}
        {failed && (
          <p data-entry-error className="mt-3 text-sm text-[var(--hud-danger)]">
            {/* A session that ended: say what to do, in words (the sign-in dialog opens over this screen). */}
            {/authenticat|sign in|unauthori[sz]ed|401/i.test(failed) ? "You were signed out. Sign in again, then press Try again — your plan is kept." : failed}
          </p>
        )}
        {!failed && videoProgress && (
          <>
            <div
              className="mx-auto mt-5 h-1 w-56 overflow-hidden rounded-full bg-[var(--hud-line)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(videoProgress.fraction * 100)}
            >
              <div className="h-full rounded-full bg-[var(--hud-text)] transition-[width] duration-500" style={{ width: `${Math.round(videoProgress.fraction * 100)}%` }} />
            </div>
            <p className="mt-3 text-sm text-[var(--hud-text-dim)]">Reading the whole video so the short version leaves nothing out.</p>
          </>
        )}
        <div className="mt-8 flex items-center justify-center gap-3">
          {failed && onRetry && phase === "error" && (
            <button type="button" onClick={onRetry} className="hud-btn-primary rounded-full px-5 py-2 text-sm font-bold">
              Try again
            </button>
          )}
          <button
            type="button"
            onClick={onHome}
            className="rounded-full border border-[var(--hud-line)] px-5 py-2 text-sm text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
          >
            {failed ? "Back to home" : "Cancel"}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Shown right after a lecture finishes — offers a real test on the content. Everyone takes the
 *  written test; blind mode takes the oral one, because it is voice-first and a typed exam is not a
 *  test it can sit. Nobody is asked to choose. */
function TestOfferScreen({
  mode,
  topic,
  loading,
  error,
  forceOral,
  onWritten,
  onOral,
  onSkip,
  next,
  notesPdf,
  onGoDeeper,
  onPracticeSheet,
  standard = false,
  stoppedAt = null,
  onReplay,
  onMindMap,
  onSummary,
  onHome,
}: {
  /**
   * The standard lecture (UX audit 2026-12-04): one primary action (the test), the secondary cards (practice
   * sheet, go deeper, replay) and a row of small links (notes, mind map, summary, something new, home), so
   * no second "I'm done for now" screen is needed. False: the screen is exactly as it was (other tracks).
   */
  standard?: boolean;
  /** Ended with End lesson before the last board: say where, never "complete". */
  stoppedAt?: { part: number; of: number } | null;
  onReplay?: () => void;
  onMindMap?: () => void;
  onSummary?: () => void;
  onHome?: () => void;
  mode: TrackMeta;
  topic: string;
  loading: boolean;
  error: string | null;
  forceOral: boolean;
  onWritten: () => void;
  onOral: () => void;
  onSkip: () => void;
  /** The next lesson of a course lesson's series, when there is one. */
  next?: { label: string; detail: string; onClick: () => void };
  /** The notes as a PDF, when this lecture has them. */
  notesPdf?: React.ReactNode;
  onGoDeeper?: () => void;
  /** A practice sheet on this lecture (components/practice), when practice tests are on. */
  onPracticeSheet?: () => void;
}) {
  /*
   * What next, in the student's words: a finished lecture, then three plain choices — test
   * yourself, go deeper, or stop. Each card says what actually happens when you press it; the old
   * copy ("marked against what was taught rather than string-matched") described the marker to a
   * developer, not the choice to a student.
   */
  const card =
    "group flex w-full items-center gap-4 rounded-[var(--radius-lg)] border px-5 py-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <section className="hud-canvas hud-grain theme-glow relative z-10 grid min-h-screen w-full place-items-center overflow-y-auto p-6 lg:p-10">
      <div className="relative z-10 w-full max-w-xl">
        {stoppedAt ? (
          <p className="inline-flex items-center gap-2 text-[0.8rem] font-medium text-[var(--hud-text-dim)]" data-stopped-at="">
            <Pause aria-hidden="true" size={16} strokeWidth={2} />
            Stopped at part {stoppedAt.part} of {stoppedAt.of}
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 text-[0.8rem] font-medium text-[var(--hud-cyan-bright)]">
            <CheckCircle2 aria-hidden="true" size={16} strokeWidth={2} />
            Lecture complete
          </p>
        )}
        <h1 className="mt-4 font-display text-[2.2rem] leading-[1.1] tracking-[-0.025em] text-[var(--hud-text)] sm:text-[2.7rem]">
          {stoppedAt ? "What would you like to do next?" : "Nice work. What would you like to do next?"}
        </h1>
        {topic && (
          <p className="mt-4 text-[1rem] leading-relaxed text-[var(--hud-text-dim)]">
            {stoppedAt ? <>You stopped partway through <span className="text-[var(--hud-text)]">{topic}</span>.</> : <>You just finished <span className="text-[var(--hud-text)]">{topic}</span>.</>}
          </p>
        )}

        {error && <p role="alert" className="mt-6 text-sm font-semibold text-[var(--hud-danger)]">{error}</p>}

        <div className="mt-9 space-y-3">
          {/* The test is the recommended next step, so it is the one filled card. Blind mode takes
              the oral exam, because a typed exam is not a test it can sit; nobody else is asked
              to choose between the two. */}
          {/* The next lesson of this topic's series comes first: it is what a student finishing Lesson 1 came for. */}
          {next && (
            <button type="button" onClick={next.onClick} data-next-lesson="" className={card} style={{ borderColor: "var(--hud-cyan)", background: "var(--hud-cyan-glow)" }}>
              <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: "var(--hud-cyan)", color: "var(--hud-bg)" }}><ArrowRight aria-hidden="true" size={18} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-semibold text-[var(--hud-text)]">{next.label}</span>
                <span className="mt-0.5 block text-[0.85rem] leading-snug text-[var(--hud-text-dim)]">{next.detail}</span>
              </span>
              <ArrowRight aria-hidden="true" size={18} className="shrink-0 text-[var(--hud-text-dim)]" />
            </button>
          )}
          {/* The standard lecture's end screen has no test card (owner, 2026-12-04: "when lec end remove test yourself"). */}
          {!standard && (
          <button
            type="button"
            onClick={forceOral ? onOral : onWritten}
            disabled={loading}
            className={card}
            style={next ? undefined : { borderColor: "var(--hud-cyan)", background: "var(--hud-cyan-glow)" }}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ background: "var(--hud-cyan)", color: "var(--hud-bg)" }}>
              {loading ? <Loader2 aria-hidden="true" size={18} className="animate-spin" /> : forceOral ? <Mic aria-hidden="true" size={18} /> : <ClipboardCheck aria-hidden="true" size={18} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[1rem] font-semibold text-[var(--hud-text)]">
                {loading ? "Writing your questions…" : forceOral ? "Take a spoken test" : "Test yourself"}
              </span>
              <span className="mt-0.5 block text-[0.85rem] leading-snug text-[var(--hud-text-dim)]">
                {forceOral
                  ? "Answer a few questions out loud. Aria tells you what you got right and explains anything you missed."
                  : "A few short questions on what you just learned. Aria explains anything you get wrong."}
              </span>
            </span>
            <ArrowRight aria-hidden="true" size={18} className="shrink-0 text-[var(--hud-text-dim)] transition-transform group-hover:translate-x-0.5" />
          </button>
          )}

          {onPracticeSheet && (
            <button type="button" onClick={onPracticeSheet} disabled={loading} data-practice-sheet="" className={`${card} hover:bg-[var(--hud-surface)]`} style={{ borderColor: "var(--hud-line)" }}>
              <span className="grid size-10 shrink-0 place-items-center rounded-full border" style={{ borderColor: "var(--hud-line-strong)", color: "var(--hud-text-dim)" }}>
                <FileText aria-hidden="true" size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-semibold text-[var(--hud-text)]">Practice sheet</span>
                <span className="mt-0.5 block text-[0.85rem] leading-snug text-[var(--hud-text-dim)]">
                  Six exam-style questions on this lesson, easy to hard. Do the long ones on paper, scan them with your phone, and Aria marks them.
                </span>
              </span>
              <ArrowRight aria-hidden="true" size={18} className="shrink-0 text-[var(--hud-text-faint)] transition-transform group-hover:translate-x-0.5" />
            </button>
          )}

          {onGoDeeper && (
            <button
              type="button"
              onClick={onGoDeeper}
              disabled={loading}
              className={`${card} hover:bg-[var(--hud-surface)]`}
              style={{ borderColor: "var(--hud-line)" }}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full border" style={{ borderColor: "var(--hud-line-strong)", color: "var(--hud-text-dim)" }}>
                <Layers aria-hidden="true" size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-semibold text-[var(--hud-text)]">Go deeper</span>
                <span className="mt-0.5 block text-[0.85rem] leading-snug text-[var(--hud-text-dim)]">
                  Plan a more detailed lecture on this topic, building on what you just covered.
                </span>
              </span>
              <ArrowRight aria-hidden="true" size={18} className="shrink-0 text-[var(--hud-text-faint)] transition-transform group-hover:translate-x-0.5" />
            </button>
          )}

          {standard && onReplay && (
            <button type="button" onClick={onReplay} disabled={loading} data-replay-lecture="" className={`${card} hover:bg-[var(--hud-surface)]`} style={{ borderColor: "var(--hud-line)" }}>
              <span className="grid size-10 shrink-0 place-items-center rounded-full border" style={{ borderColor: "var(--hud-line-strong)", color: "var(--hud-text-dim)" }}>
                <RotateCcw aria-hidden="true" size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[1rem] font-semibold text-[var(--hud-text)]">Replay</span>
                <span className="mt-0.5 block text-[0.85rem] leading-snug text-[var(--hud-text-dim)]">
                  Watch this same lecture again from the start. It is saved in your Library too.
                </span>
              </span>
              <ArrowRight aria-hidden="true" size={18} className="shrink-0 text-[var(--hud-text-faint)] transition-transform group-hover:translate-x-0.5" />
            </button>
          )}
        </div>

        {standard ? (
          /* Small links, in the flow of the page: the old floating Mind map / Summarize buttons sat over
             the Go deeper card's text. Each calls the same handler it did before. */
          <nav aria-label="More for this lecture" className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-[var(--hud-line)] pt-5">
            {notesPdf}
            {onMindMap && (
              <button type="button" onClick={onMindMap} data-mind-map="" className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline">
                Mind map
              </button>
            )}
            {onSummary && (
              <button type="button" onClick={onSummary} data-summarize-lecture="" className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline">
                One-slide summary
              </button>
            )}
            {/* One way out: Home, back to the main screen ("Something new" meant the same thing). */}
            {onHome && (
              <button type="button" onClick={onHome} data-end-home="" className="text-sm font-semibold text-[var(--hud-text)] underline-offset-4 transition-colors hover:underline">
                Home
              </button>
            )}
          </nav>
        ) : (
        <div className="mt-6 text-center">
          {notesPdf && <div className="mb-3 flex justify-center">{notesPdf}</div>}
          <button
            type="button"
            onClick={onSkip}
            disabled={loading}
            className="text-[0.9rem] text-[var(--hud-text-faint)] underline-offset-4 transition-colors hover:text-[var(--hud-text)] hover:underline disabled:opacity-40"
          >
            I&apos;m done for now
          </button>
        </div>
        )}
      </div>
    </section>
  );
}

/** A row of quiet, flat quick-reply buttons — used inline under a chat bubble for both the rare
 *  ambiguity questions and the model-authored scoping questions. Deliberately no glow/gradient:
 *  a thin border, a filled state on hover, nothing decorative. */
function ProfileChoice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="text-sm font-semibold text-[var(--hud-text)]">{label}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map(([id, text]) => (
          <button
            key={id}
            onClick={() => onChange(id)}
            className={`rounded-full border px-3 py-1.5 text-xs font-black transition ${value === id
              ? "border-transparent bg-[var(--hud-cyan)] text-[var(--accent-on)]"
              : "border-[var(--hud-line)] text-[var(--hud-text-dim)] hover:text-[var(--hud-text)]"}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function QuickReplyChips({ options, onSelect, disabled }: { options: string[]; onSelect: (value: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => (
        <button
          key={opt}
          onClick={() => onSelect(opt)}
          disabled={disabled}
          className="rounded-md border border-[var(--hud-line-strong)] px-4 py-2 text-sm font-medium text-[var(--hud-text-dim)] transition hover:border-[var(--hud-text-dim)] hover:text-[var(--hud-text)] disabled:opacity-40"
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

type OutlineChatMessage = {
  role: "aria" | "you";
  text: string;
  /** Inline quick-reply chips rendered under this bubble — used for ambiguity questions and
   *  model-authored scoping questions. Consumed once; the bubble keeps its chips forever in the
   *  log (a past question a student already answered), disabled state comes from `answered`. */
  chips?: { label: string; instruction: string }[];
  answered?: boolean;
  /** True for a seeded topic-ambiguity question — its chips re-draft the outline from scratch
   *  (onAnswerAmbiguity) instead of patching it in place (onRevise), since the answer changes
   *  what subject the outline should even be about. */
  isAmbiguity?: boolean;
  /** True for a pre-lesson question about what the student knows — its answer goes to the
   *  diagnostic turn rather than to the revise pipeline, since there is no outline to revise yet. */
  isDiagnostic?: boolean;
  /** Aria's plan proposal: its chips are Accept / Change / Focus, not revise instructions. */
  isPlan?: boolean;
};

/** Draft-first planning: Aria's best-guess outline appears immediately, then a live planning
 *  CONVERSATION reshapes that SAME outline — not a pre-plan questionnaire gate. Flat, dense,
 *  Linear/Notion-style two-column layout: the outline as the primary editable canvas on the
 *  left, a persistent side chat on the right that narrates Aria's live planning reasoning,
 *  asks real scoping questions grounded in the actual draft, AND takes freeform revise
 *  requests — one conversation, no buried bottom text field, no glow/gradient chrome.
 *
 *  Things beyond a static list:
 *  - Dependency connectors: each subtopic after the first shows a thin connecting line back to
 *    the one before it plus a short "builds on" tag, making the teaching ORDER visible as real
 *    structure — not just a flat stack of cards.
 *  - Low-confidence marker: a subtopic Aria genuinely wasn't sure about gets a dashed amber rail
 *    node instead of the default solid one, with an inline confirm/ask affordance — the student
 *    is confirming or correcting the plan they're already looking at, not answering an abstract
 *    questionnaire.
 *  - Scoping questions: 2-3 model-authored questions grounded in the ACTUAL drafted subtopics
 *    (never generic "more depth?" templates), rendered as chat bubbles with quick-reply chips.
 *    Picking one sends its ready-made instruction through the exact same revise pipeline
 *    freeform chat uses, patching the SAME outline object in place.
 *  - Ambiguity questions (rare — only when the topic itself is genuinely ambiguous) are seeded
 *    as the very first chat bubbles, answered the identical way — no separate gate screen.
 *  - The angle picker ("teach it differently"): rerolls the WHOLE outline through a different
 *    pedagogical framing (historical, first-principles, via a failure case, via analogy)
 *    instead of only letting the student add/remove rows from the same default structure. */
/** What Aria's live session is doing, and the way to silence it. */
type VoiceState = {
  status: string;
  speaking: boolean;
  muted: boolean;
  errorMessage: string | null;
  toggleMute: () => void;
  /** The most recent thing said, by either side. Shown so the voice is readable as well as audible. */
  lastLine: { role: "you" | "aria"; text: string } | null;
  /**
   * Stops what Aria is saying, at once. A tapped answer cuts her off the way a spoken one does: she
   * kept reading the remaining options after the student had picked one (2026-10-18).
   */
  interrupt: () => void;
};

/**
 * One readout, used on the planning screen and the build screen.
 *
 * Shared rather than written twice because the two screens are one continuous session: showing
 * "listening" on one and nothing on the other would make a single conversation look like it had
 * stopped and started.
 */
function VoiceStrip({ voice }: { voice: VoiceState }) {
  const label =
    voice.status === "live"
      ? voice.muted
        ? "Muted"
        : voice.speaking
          ? "Aria is speaking…"
          : "Listening — just talk"
      : voice.status === "connecting"
        ? "Connecting to Aria…"
        : voice.status === "mic-denied"
          ? "Microphone blocked — Aria can't hear you"
          : voice.errorMessage ?? "Aria's voice is off";
  const live = voice.status === "live";

  return (
    <div className="flex items-center gap-2 px-1 pb-2">
      <span
        aria-hidden
        className={`h-2 w-2 rounded-full ${live && !voice.muted ? "bg-[var(--hud-cyan)]" : "bg-[var(--hud-line-strong)]"}`}
      />
      <span className="text-xs text-[var(--hud-text-faint)]">{label}</span>
      {live && (
        <button
          type="button"
          onClick={voice.toggleMute}
          aria-pressed={voice.muted}
          className="rounded-full border border-[var(--hud-line)] px-2.5 py-1 text-[11px] text-[var(--hud-text-faint)] transition hover:text-[var(--hud-text)]"
        >
          {voice.muted ? "Unmute" : "Mute"}
        </button>
      )}
      {/* Captions, in effect. Spoken words vanish, and a student who missed one should not have to
          ask her to repeat herself — nor be left unsure whether she said anything at all. */}
      {voice.lastLine && (
        <span className="max-w-[42ch] truncate text-xs italic text-[var(--hud-text-faint)]" title={voice.lastLine.text}>
          {voice.lastLine.role === "aria" ? "" : "You: "}
          {voice.lastLine.text}
        </span>
      )}
    </div>
  );
}

/**
 * The pre-lesson diagnostic question, as the main event rather than a small aside.
 *
 * Answering by typing here calls the exact same onAnswerDiagnostic the side chat's chip/typed
 * path already called — this is a second, more prominent front-end onto the same interaction,
 * not a new mechanism. Quick-reply chips (when the question has any) sit right below the
 * question text; a free-text field is always available underneath for a real answer.
 */
/**
 * The document-scope/emphasis/fidelity chip questions, one at a time — same redesign as
 * DiagnosticQuestionCard, applied here for the same reason. This used to stack every question
 * into one small bordered box and make the student answer all of them before anything advanced,
 * which read exactly like filling out a form. Now only the current unanswered question is shown,
 * generously sized, and picking a chip immediately advances to the next.
 */
function PlanningQuestionsCard({
  questions,
  answers,
  documentPlanning,
  loading,
  onChoose,
  onAllAnswered,
  onSkip,
}: {
  questions: ScopingQuestion[];
  answers: Array<{ question: string; label: string; instruction: string; focus?: string | null; fidelity?: PdfFidelity; depthLevel?: DepthLevel }>;
  documentPlanning: boolean;
  loading: boolean;
  onChoose: (question: string, label: string, instruction: string, focus?: string | null, fidelity?: PdfFidelity, depthLevel?: DepthLevel) => void;
  onAllAnswered: () => void;
  onSkip: () => void;
}) {
  const current = questions.find((q) => !answers.some((a) => a.question === q.question));

  // All questions answered — advance automatically, the instant the last chip is picked, rather
  // than waiting on a second "continue" click. In an effect, not during render: onAllAnswered
  // itself calls setState, and render must stay free of side effects.
  useEffect(() => {
    if (!current) onAllAnswered();
  }, [current, onAllAnswered]);

  if (!current) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
        <p className="text-sm text-[var(--hud-text-dim)]">Drafting your lesson…</p>
      </div>
    );
  }

  const answeredCount = answers.length;
  const total = questions.length;

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center px-4 py-10 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--hud-text-faint)]">
        {documentPlanning ? "Planning from your source" : "Before we draft this outline"} · {answeredCount + 1} of {total}
      </p>

      <h2 className="mt-4 max-w-xl text-2xl font-medium leading-snug text-[var(--hud-text)]">
        {current.question}
      </h2>

      <div className="mt-6 flex max-w-lg flex-wrap justify-center gap-2.5">
        {current.options.map((option) => (
          <button
            key={option.label}
            type="button"
            disabled={loading}
            onClick={() => onChoose(current.question, option.label, option.instruction, option.focus, option.fidelity, option.depthLevel)}
            className="rounded-full border border-[var(--hud-line-strong)] bg-[var(--hud-surface)] px-4 py-2 text-sm font-medium text-[var(--hud-text-dim)] transition hover:border-[var(--hud-cyan)] hover:text-[var(--hud-text)] disabled:opacity-40"
          >
            {option.label}
          </button>
        ))}
      </div>

      <button
        onClick={onSkip}
        disabled={loading}
        className="mt-8 text-xs font-medium text-[var(--hud-text-faint)] hover:text-[var(--hud-text)] disabled:opacity-40"
      >
        {documentPlanning ? "Or just teach the whole source →" : "Or let Aria use her judgment →"}
      </button>
    </div>
  );
}


/**
 * The tutor's own live picture of the student, made visible instead of only baked silently into
 * later prompts. Every field here already existed in state (learnerProfile, learnerDepth,
 * sourceScope) — this is purely a rendering surface, so it can only ever show what the diagnostic
 * has genuinely established, never invent structure the conversation hasn't produced yet.
 *
 * conceptMap() (lib/learnerProfile.ts) is the same view masteredConcepts/weakConcepts/
 * prerequisiteGaps/misconceptions already were — grouped by status here rather than re-derived,
 * so a change to how the profile classifies a concept shows up here automatically.
 */
function StudentProfileCard({
  profile,
  depth,
  sourceScope,
}: {
  profile: LearnerProfile | null;
  depth: DepthLevel | null;
  sourceScope: SourceScope;
}) {
  if (!profile) return null;
  const map = conceptMap(profile);
  const groups: { status: ConceptMapEntry["status"]; label: string; dot: string }[] = [
    { status: "mastered", label: "Mastered", dot: "bg-[var(--hud-cyan)]" },
    { status: "weak", label: "Shaky on", dot: "bg-[var(--hud-warn)]" },
    { status: "missing", label: "Gap", dot: "bg-[var(--hud-danger)]" },
    { status: "misconception", label: "Misconception", dot: "bg-[var(--hud-danger)]" },
  ];
  const hasAnyConcepts = map.length > 0;
  const hasSourceInfo = sourceScope.documentLabels.length > 0 || sourceScope.breadth.kind !== "whole" || sourceScope.fidelity === "strict";

  if (!hasAnyConcepts && !profile.teachingHypothesis && !hasSourceInfo && profile.objective === "unknown") return null;

  /*
   * A DASHBOARD, NOT A STACK.
   *
   * This was a single narrow column: depth, then each concept group on its own row, then the
   * hypothesis, then the goal, then the scope chips — each one a full-width band, so reading "what
   * does Aria think of me and what is she about to teach" meant scrolling past the whole thing
   * before reaching the lesson itself.
   *
   * The same facts now sit in three columns that fill the width the page already has: who the
   * student is, what Aria concluded, and what she is drawing from. Nothing was removed; it is the
   * shape that changed, from a list to a panel that can be taken in at once.
   */
  const cells = groups
    .map((group) => ({ ...group, entries: map.filter((entry) => entry.status === group.status) }))
    .filter((group) => group.entries.length > 0);

  return (
    <div
      className="hud-materialize mb-6 overflow-hidden rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-surface)]"
      style={{ animationDelay: "0.05s" }}
    >
      <div className="grid gap-px bg-[var(--hud-line)] md:grid-cols-3">
        {/* WHO — the depth dial and the student's own goal. */}
        <div className="bg-[var(--hud-bg-2)] p-4">
          <p className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--hud-cyan)]">Student profile</p>
          {depth && <p className="mt-2 font-display text-xl leading-tight text-[var(--hud-text)]">{DEPTH_NAMES[depth]}</p>}
          {profile.objective !== "unknown" && (
            <p className="mt-2 text-[0.78rem] leading-snug text-[var(--hud-text-faint)]">
              Goal: <span className="text-[var(--hud-text-dim)]">{profile.objective}</span>
            </p>
          )}
          {profile.redirectedFocus && (
            <p className="mt-1 text-[0.78rem] leading-snug text-[var(--hud-text-faint)]">
              Focus: <span className="text-[var(--hud-text-dim)]">{profile.redirectedFocus}</span>
            </p>
          )}
        </div>

        {/* WHAT SHE FOUND — the concept map, the reason the lesson is shaped the way it is. */}
        <div className="bg-[var(--hud-bg-2)] p-4">
          <p className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--hud-text-faint)]">What Aria found</p>
          {cells.length > 0 ? (
            <div className="mt-2 space-y-2">
              {cells.map((group) => (
                <div key={group.status} className="flex items-start gap-2">
                  <span className={`mt-[0.3rem] h-1.5 w-1.5 shrink-0 rounded-full ${group.dot}`} aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="text-[0.64rem] font-semibold uppercase tracking-wide text-[var(--hud-text-faint)]">
                      {group.label}
                    </span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {group.entries.map((entry) => (
                        <span
                          key={entry.concept}
                          className="rounded-full border border-[var(--hud-line)] px-2 py-0.5 text-[0.7rem] text-[var(--hud-text-dim)]"
                        >
                          {entry.concept}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[0.78rem] text-[var(--hud-text-faint)]">Still working that out.</p>
          )}
        </div>

        {/* THE PLAN — the teaching hypothesis, and what it is being drawn from. */}
        <div className="bg-[var(--hud-bg-2)] p-4">
          <p className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--hud-text-faint)]">Teaching angle</p>
          {profile.teachingHypothesis ? (
            <p className="mt-2 text-[0.8rem] italic leading-relaxed text-[var(--hud-text-dim)]">
              &ldquo;{profile.teachingHypothesis}&rdquo;
            </p>
          ) : (
            <p className="mt-2 text-[0.78rem] text-[var(--hud-text-faint)]">Taking shape as you answer.</p>
          )}
          {hasSourceInfo && (
            <div className="mt-3 flex flex-wrap gap-1">
              <span className="rounded-full border border-[var(--hud-line)] px-2 py-0.5 text-[0.68rem] text-[var(--hud-text-dim)]">
                {sourceScope.breadth.kind === "whole" ? "Whole source" : sourceScope.breadth.focus}
              </span>
              <span className="rounded-full border border-[var(--hud-line)] px-2 py-0.5 text-[0.68rem] text-[var(--hud-text-dim)]">
                {sourceScope.fidelity === "strict" ? "Sticking to the pages" : "Explaining beyond the pages"}
              </span>
              {sourceScope.documentLabels.map((label) => (
                <span key={label} className="rounded-full border border-[var(--hud-line)] px-2 py-0.5 text-[0.68rem] text-[var(--hud-text-dim)]">
                  {label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The Final Lesson Preview — a synthesized "here's everything about you + here's the plan"
 * moment between drafting the outline and actually building the lecture. Reuses
 * StudentProfileCard verbatim (same data, same component) rather than re-deriving anything: this
 * screen's entire job is to SHOW what planning already produced, not to compute anything new.
 *
 * CONFIRM VS MODIFY, NOT INLINE EDITING HERE. Modify is pure back-navigation to the outline
 * screen — every piece of state (outline, learnerProfile, sourceScope) is still live, so nothing
 * needs to be reconstructed. A second, separate editing surface on this screen would duplicate
 * the outline editor for no requirement that asks for it.
 */
function LessonPreviewState({
  topic,
  outline,
  learnerProfile,
  learnerDepth,
  sourceScope,
  onModify,
  onConfirm,
  voice,
}: {
  topic: string;
  outline: PlanOutline | null;
  learnerProfile: LearnerProfile | null;
  learnerDepth: DepthLevel | null;
  sourceScope: SourceScope;
  onModify: () => void;
  onConfirm: () => void;
  voice: VoiceState;
}) {
  return (
    <section className="theme-glow relative z-10 min-h-screen w-full">
      <div className="mx-auto flex max-w-3xl items-center justify-between border-b border-[var(--hud-line)] px-6 py-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--hud-text-faint)]">Ready to teach</p>
          <h1 className="mt-1 truncate text-lg font-medium text-[var(--hud-text)]">{topic}</h1>
        </div>
        <VoiceStrip voice={voice} />
      </div>

      <div className="mx-auto max-w-3xl px-6 py-8">
        <StudentProfileCard profile={learnerProfile} depth={learnerDepth} sourceScope={sourceScope} />

        {outline && outline.subtopics.length > 0 && (
          <div className="rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-surface)] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--hud-cyan)]">Lesson structure</p>
            <ol className="mt-3 space-y-3">
              {outline.subtopics.map((subtopic, index) => (
                <li key={`${subtopic.title}-${index}`} className="text-sm">
                  <p className="font-medium text-[var(--hud-text)]">
                    {index + 1}. {subtopic.title}
                  </p>
                  <p className="mt-0.5 text-[var(--hud-text-dim)]">{subtopic.caption}</p>
                  {subtopic.reason && (
                    <p className="mt-0.5 text-[0.78rem] italic text-[var(--hud-text-faint)]">{subtopic.reason}</p>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            onClick={onModify}
            className="rounded-md border border-[var(--hud-line)] px-5 py-2.5 text-sm font-medium text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
          >
            Modify
          </button>
          <button onClick={onConfirm} className="hud-btn-primary px-6 py-2.5 text-sm">
            Confirm — start teaching
          </button>
        </div>
      </div>
    </section>
  );
}

function OutlineReviewState({
  topic,
  outline,
  loading,
  error,
  thoughts,
  scopingQuestions,
  angle,
  diagnosticQuestion,
  diagnosticRemark,
  diagnosticBusy,
  onAnswerDiagnostic,
  learnerSummary,
  learnerProfile,
  learnerDepth,
  sourceScope,
  initialAmbiguityQuestions,
  intentQuestion,
  onAnswerIntent,
  initialPlanningQuestions,
  planningAnswers,
  documentPlanning,
  onChoosePlanningAnswer,
  onSubmitPlanningQuestions,
  onSkipPlanningQuestions,
  onAnswerAmbiguity,
  onRevise,
  onApprove,
  onBack,
  onOutlineChange,
  onRerollAngle,
  voice,
  voiceLines,
  memoryNote,
  voicePick,
  intake,
  onIntakeAnswer,
  onIntakeTab,
  onIntakeSubmit,
}: {
  topic: string;
  /** The parts screen (lib/intake.ts): the topic's parts as chips the student marks. */
  intake?: IntakeState | null;
  onIntakeAnswer?: (questionId: string, labels: string[]) => void;
  onIntakeTab?: (tab: string) => void;
  onIntakeSubmit?: () => void;
  /** The answer card a spoken answer just picked, lit before the next question. */
  voicePick?: string | null;
  /** Aria's live session state, owned by LearnPage so it survives into the build screen. */
  voice: VoiceState;
  /** Everything said out loud, by either side — merged into the one transcript below. */
  voiceLines: { role: "you" | "aria"; text: string }[];
  /** What Aria remembers from earlier lessons, said first so the student can correct it. */
  memoryNote: string | null;
  outline: PlanOutline | null;
  loading: boolean;
  error: string | null;
  thoughts: string[];
  /** Scoping questions as they stream in mid-build, one per completed subtopic that got one —
   *  see streamOutlineRequest in LearnPage. Consumed into chat the instant each new one lands,
   *  not batched at the end. */
  scopingQuestions: { subtopicIndex: number; question: string; options: { label: string; instruction: string }[] }[];
  angle: PlanningAngleId;
  /** Rare — seeded into the side chat as the first bubbles when the topic is genuinely
   *  ambiguous. Mutually exclusive with initialPlanningQuestions (see startPlanning). */
  /** The one open question in the pre-lesson conversation, or null when there is nothing to ask. */
  diagnosticQuestion: { question: string; options: string[] } | null;
  /** An occasional teacher-style aside from the diagnostic ("noticing you're solid on X, let's
   *  focus on Y") — seeded as its own chat bubble just before the next question, when present. */
  diagnosticRemark: { text: string; turn: number } | null;
  diagnosticBusy: boolean;
  onAnswerDiagnostic: (answer: string) => void;
  /** "intermediate, skipping gradient descent" — what Aria concluded, in the student's terms. */
  learnerSummary: string;
  /** The full profile/depth, for the live-building StudentProfileCard — learnerSummary above
   *  stays as the terse one-line version used in a couple of narrower spots. */
  learnerProfile: LearnerProfile | null;
  learnerDepth: DepthLevel | null;
  sourceScope: SourceScope;
  initialAmbiguityQuestions: ClarifyQuestion[];
  /** "What do you want from this lesson?" (lib/lessonIntent.ts): the question on screen, if any. */
  intentQuestion: IntentQuestion | null;
  onAnswerIntent: (question: string, answer: string) => void;
  /** The ONE pre-draft gate, shown in the MAIN CANVAS (not the side chat) — topic-specific
   *  planning questions worth answering before drafting starts. Empty for most topics. */
  initialPlanningQuestions: ScopingQuestion[];
  planningAnswers: Array<{ question: string; label: string; instruction: string; focus?: string | null; fidelity?: PdfFidelity }>;
  documentPlanning: boolean;
  onChoosePlanningAnswer: (question: string, label: string, instruction: string, focus?: string | null, fidelity?: PdfFidelity) => void;
  onSubmitPlanningQuestions: () => void;
  onSkipPlanningQuestions: () => void;
  onAnswerAmbiguity: (question: string, answer: string) => void;
  onRevise: (instruction: string) => Promise<void>;
  onApprove: () => void;
  onBack: () => void;
  onOutlineChange: (outline: PlanOutline) => void;
  onRerollAngle: (angle: PlanningAngleId) => void;
}) {
  const [chatInput, setChatInput] = useState("");
  const [chatLog, setChatLog] = useState<OutlineChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  /** The outline is still streaming in: its parts show as they arrive, the rest as skeletons. */
  const drafting = loading;

  /*
   * The live session used to live HERE, and that was the bug.
   *
   * This component renders only while phase === "outline", so approving the plan unmounted it and
   * took the session with it — the voice died at exactly the build screen where the student was
   * waiting and most wanted company. It now lives in LearnPage, which spans both screens, and
   * arrives here as props.
   */
  const lastThoughtCountRef = useRef(0);
  const lastScopingCountRef = useRef(0);
  const seededAmbiguityRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Seed the rare ambiguity questions as the FIRST chat bubbles, once — same chip mechanic as
  // scoping questions, no separate gate screen.
  useEffect(() => {
    if (seededAmbiguityRef.current || initialAmbiguityQuestions.length === 0) return;
    seededAmbiguityRef.current = true;
    setChatLog((prev) => [
      ...initialAmbiguityQuestions.map((q): OutlineChatMessage => ({
        role: "aria",
        text: q.question,
        chips: q.options.map((label) => ({ label, instruction: label })),
        isAmbiguity: true,
      })),
      ...prev,
    ]);
  }, [initialAmbiguityQuestions]);

  /*
   * VOICE JOINS THE SAME TRANSCRIPT (lib/planningTranscript.ts).
   *
   * Spoken lines used to appear only as one truncated caption that the next line overwrote. Each
   * one is now a bubble — except Aria speaking the question already on screen, which would print it
   * twice. A spoken answer also marks the open question answered, exactly as a chip would.
   *
   * DECLARED BEFORE the question-seeding effect below, deliberately: effects run in declaration
   * order, and a spoken answer and the question it produces land in the same render. Declared
   * after, the next question was printed above the answer that caused it.
   */
  const seenVoiceCountRef = useRef(0);
  useEffect(() => {
    if (voiceLines.length < seenVoiceCountRef.current) seenVoiceCountRef.current = 0;
    if (voiceLines.length <= seenVoiceCountRef.current) return;
    const fresh = voiceLines.slice(seenVoiceCountRef.current);
    seenVoiceCountRef.current = voiceLines.length;
    setChatLog((prev) => {
      let next = prev;
      for (const line of fresh) {
        if (!shouldAddVoiceLine(next, line)) continue;
        if (line.role === "you") next = next.map((m) => (m.isDiagnostic && !m.answered ? { ...m, answered: true } : m));
        next = [...next, { role: line.role, text: line.text.trim() }];
      }
      return next;
    });
  }, [voiceLines]);

  /*
   * The pre-lesson conversation appears as chat bubbles, in the same place Aria already asks
   * everything else. Deliberately NOT a separate gate screen: this is a teacher asking a question
   * before class, and routing it through a different surface would make it feel like a form.
   *
   * Keyed by question text so re-renders cannot duplicate a bubble, and so a NEW question always
   * seeds even though the previous one is still in the log.
   */
  const seededDiagnosticRef = useRef<string>("");
  const seededRemarkTurnRef = useRef<number>(0);
  useEffect(() => {
    const q = diagnosticQuestion?.question;
    if (!q || seededDiagnosticRef.current === q) return;
    seededDiagnosticRef.current = q;
    // The remark (an occasional teacher-style aside — "noticing you're solid on X, let's focus on
    // Y") is seeded as its OWN bubble immediately before the question bubble it accompanies, in the
    // same update, so it always reads as a lead-in rather than appearing out of order.
    const remarkForThisTurn =
      diagnosticRemark && diagnosticRemark.turn > seededRemarkTurnRef.current ? diagnosticRemark.text : null;
    if (remarkForThisTurn) seededRemarkTurnRef.current = diagnosticRemark!.turn;
    setChatLog((prev) => [
      ...prev,
      ...(remarkForThisTurn ? [{ role: "aria" as const, text: remarkForThisTurn }] : []),
      {
        role: "aria",
        text: q,
        chips: (diagnosticQuestion?.options ?? []).map((label) => ({ label, instruction: label })),
        isDiagnostic: true,
      },
    ]);
  }, [diagnosticQuestion, diagnosticRemark]);

  // Stream Aria's per-subtopic planning reasoning into the chat log as it arrives, instead of a
  // separate floating panel — same underlying data (streamOutlineRequest), one conversation.
  useEffect(() => {
    // A shorter array than last time means a NEW outline stream started (streamOutlineRequest
    // resets thoughts/scopingQuestions to [] per call) — reset the counter so this stream's
    // items aren't skipped as "already seen".
    if (thoughts.length < lastThoughtCountRef.current) lastThoughtCountRef.current = 0;
    if (thoughts.length <= lastThoughtCountRef.current) return;
    lastThoughtCountRef.current = thoughts.length;
    // Not posted as chat bubbles any more. They are the planner's notes to itself ("Needed to
    // establish the foundation…"), and in a conversation they read as Aria muttering half-sentences
    // at the student. Drafting progress still shows under the transcript, and the finished plan is
    // proposed as one message with Accept / Change / Focus.
  }, [thoughts]);

  // Post each scoping question as a chat bubble the INSTANT it streams in — mid-build, while
  // later subtopics are still being drafted. This is the actual "engage during the build" fix:
  // a question about subtopic 2 can appear while subtopic 4 hasn't arrived yet, interleaved
  // with the thoughts above, not held back for a batch review pass on the finished outline.
  useEffect(() => {
    if (scopingQuestions.length < lastScopingCountRef.current) lastScopingCountRef.current = 0;
    if (scopingQuestions.length <= lastScopingCountRef.current) return;
    const fresh = scopingQuestions.slice(lastScopingCountRef.current);
    lastScopingCountRef.current = scopingQuestions.length;
    setChatLog((prev) => [
      ...prev,
      ...fresh.map((q): OutlineChatMessage => ({ role: "aria", text: q.question, chips: q.options })),
    ]);
  }, [scopingQuestions]);

  // What Aria remembers, said first — so a student can say "that's changed" before she relies on it.
  const seededMemoryRef = useRef(false);
  useEffect(() => {
    if (seededMemoryRef.current || !memoryNote) return;
    seededMemoryRef.current = true;
    setChatLog((prev) => [{ role: "aria", text: memoryNote }, ...prev]);
  }, [memoryNote]);

  /*
   * THE PLAN, PROPOSED IN THE CONVERSATION.
   *
   * Once the outline is drafted, Aria says what she understood about the student and what she
   * would teach, and offers Accept / Change / Focus. The full editable outline stays on the page
   * above; this is the moment of agreement, where the student is asked rather than left to find a
   * button. Posted once per drafted plan.
   */
  const postedPlanRef = useRef("");
  useEffect(() => {
    if (!outline || loading || outline.subtopics.length === 0) return;
    const key = outline.subtopics.map((sub) => sub.title).join("|");
    if (postedPlanRef.current === key) return;
    postedPlanRef.current = key;
    setChatLog((prev) => [
      ...prev,
      {
        role: "aria",
        text: planMessage(outline.subtopics.map((sub) => sub.title), learnerSummary),
        chips: [
          { label: PLAN_CHOICES.accept, instruction: "accept" },
          { label: PLAN_CHOICES.change, instruction: "change" },
          { label: PLAN_CHOICES.focus, instruction: "focus" },
        ],
        isPlan: true,
      },
    ]);
  }, [outline, loading, learnerSummary]);

  // Set by "Focus on…": the student's next message names what the lesson should centre on.
  const [awaitingFocus, setAwaitingFocus] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const composerRef = useRef<HTMLInputElement>(null);
  // Bumped when Aria asks the student to type or say something, so the input takes focus. Focus
  // happens in an effect, never from a render-time path.
  const [focusComposer, setFocusComposer] = useState(0);
  useEffect(() => {
    if (focusComposer > 0) composerRef.current?.focus();
  }, [focusComposer]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatLog]);

  async function sendChat(instruction: string) {
    const trimmed = instruction.trim();
    if (!trimmed || loading || sending) return;
    setChatLog((prev) => [...prev, { role: "you", text: trimmed }]);
    /*
     * While a pre-lesson question is open, what the student types is its ANSWER — there is no
     * outline to revise yet, so sending it down the revise pipeline would fail on an empty outline
     * and lose what they said.
     */
    if (diagnosticQuestion) {
      setChatLog((prev) => prev.map((m) => (m.isDiagnostic && !m.answered ? { ...m, answered: true } : m)));
      onAnswerDiagnostic(trimmed);
      return;
    }
    const request = awaitingFocus ? `Refocus the lesson on this, as the student asked: ${trimmed}` : trimmed;
    setAwaitingFocus(false);
    setSending(true);
    await onRevise(request);
    setSending(false);
    // Success needs no line of its own: the revised plan is proposed as a new message.
    if (error) setChatLog((prev) => [...prev, { role: "aria", text: `Couldn't apply that — ${error}` }]);
  }

  /** A chip click under an Aria question bubble. `isAmbiguity` chips re-draft the outline from
   *  scratch (the answer changes what subject it's even about, via onAnswerAmbiguity); scoping
   *  chips patch the same outline in place via the normal revise pipeline (onRevise). Either
   *  way the source bubble is marked answered so its chips disable without vanishing. */
  function sendChip(bubbleIndex: number, questionText: string, label: string, instruction: string, isAmbiguity: boolean, isDiagnostic = false, isPlan = false) {
    if (sending || loading) return;
    if (isPlan) {
      setChatLog((prev) => prev.map((m, i) => (i === bubbleIndex ? { ...m, answered: true } : m)));
      setChatLog((prev) => [...prev, { role: "you", text: label }]);
      if (instruction === "accept") {
        onApprove();
        return;
      }
      setAwaitingFocus(instruction === "focus");
      setChatLog((prev) => [
        ...prev,
        {
          role: "aria",
          text: instruction === "focus"
            ? "What should the lesson centre on? Say it or type it."
            : "What would you like to change? Say it or type it — add, drop, reorder, or go deeper somewhere.",
        },
      ]);
      setFocusComposer((n) => n + 1);
      return;
    }
    setChatLog((prev) => prev.map((m, i) => (i === bubbleIndex ? { ...m, answered: true } : m)));
    setChatLog((prev) => [...prev, { role: "you", text: label }]);
    if (isDiagnostic) {
      onAnswerDiagnostic(label);
      return;
    }
    if (isAmbiguity) {
      onAnswerAmbiguity(questionText, label);
      return;
    }
    setSending(true);
    onRevise(instruction).then(() => {
      setSending(false);
      if (error) setChatLog((prev) => [...prev, { role: "aria", text: `Couldn't apply that — ${error}` }]);
    });
  }

  /**
   * The one planning conversation: Aria's lines and the student's, spoken or typed, in order.
   *
   * `inline` is the conversation as the main event (while Aria is getting to know the student):
   * tall, in the page. Otherwise it is docked under the plan, shorter, for asking changes.
   */
  /**
   * The docked composer's real height, so the column above can reserve exactly that much.
   *
   * A ResizeObserver rather than a one-off measurement: the composer changes height as the
   * transcript fills, when the voice strip appears, and on viewport resize. Each of those would
   * otherwise re-create the overlap this fixes.
   */
  const dockRef = useRef<HTMLDivElement | null>(null);
  const [dockHeight, setDockHeight] = useState(0);
  useEffect(() => {
    const node = dockRef.current;
    if (!node) {
      setDockHeight(0);
      return;
    }
    const observer = new ResizeObserver(([entry]) => setDockHeight(entry.contentRect.height));
    observer.observe(node);
    setDockHeight(node.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, [outline, diagnosticQuestion, diagnosticBusy]);

  function renderConversation(inline: boolean) {
    return (
      <div
        data-planning-chat
        className={`pointer-events-auto overflow-hidden rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-bg-2)]/95 shadow-[var(--elev-2)] backdrop-blur-xl ${inline ? "mt-6" : ""}`}
      >
        {(chatLog.length > 0 || diagnosticBusy) && (
          <div className={`${inline ? "max-h-[55vh] min-h-[16rem]" : "max-h-44"} overflow-y-auto border-b border-[var(--hud-line)] px-4 py-3`}>
            <div className="space-y-2.5">
              {chatLog.map((m, i) => (
                <div key={i} data-chat-role={m.role} className={m.role === "you" ? "text-right" : ""}>
                  <p
                    className={`inline-block max-w-[85%] rounded-lg px-3 py-2 text-left leading-snug ${inline ? "text-[15px]" : "text-sm"} ${
                      m.role === "you" ? "bg-[var(--hud-surface-2)] text-[var(--hud-text)]" : "bg-[var(--hud-surface)] text-[var(--hud-text-dim)]"
                    }`}
                  >
                    {m.text}
                  </p>
                  {m.chips && (
                    <div className="mt-2">
                      <QuickReplyChips
                        options={m.chips.map((c) => c.label)}
                        disabled={m.answered || sending || loading || diagnosticBusy}
                        onSelect={(label) => {
                          voice.interrupt();
                          const chip = m.chips!.find((c) => c.label === label);
                          if (chip) sendChip(i, m.text, chip.label, chip.instruction, Boolean(m.isAmbiguity), Boolean(m.isDiagnostic), Boolean(m.isPlan));
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
              {(loading || sending || diagnosticBusy) && (
                <p className="text-sm text-[var(--hud-text-faint)]">
                  {diagnosticBusy
                    ? "Aria is thinking…"
                    : sending
                      ? "Updating…"
                      : !outline && thoughts.length > 0
                        ? `Drafting subtopic ${Math.min(thoughts.length + 1, ESTIMATED_SUBTOPICS)} of ~${ESTIMATED_SUBTOPICS}…`
                        : "Planning…"}
                </p>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>
        )}
        <VoiceStrip voice={voice} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendChat(chatInput);
            setChatInput("");
          }}
          className="border-t border-[var(--hud-line)] p-3"
        >
          <div className="flex gap-2">
            <input
              ref={composerRef}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={awaitingFocus ? "What should the lesson focus on?" : outline ? "Ask Aria to change the lesson…" : "Answer out loud, or type here…"}
              disabled={loading || sending || diagnosticBusy}
              className="min-w-0 flex-1 rounded-lg border border-[var(--hud-line)] bg-transparent px-3 py-2.5 text-sm text-[var(--hud-text)] placeholder:text-[var(--hud-text-faint)] focus:border-[var(--hud-line-strong)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || sending || diagnosticBusy || !chatInput.trim()}
              className="shrink-0 rounded-lg border border-[var(--hud-line)] px-4 py-2.5 text-sm font-medium text-[var(--hud-text-dim)] hover:text-[var(--hud-text)] disabled:opacity-40"
            >
              Send
            </button>
          </div>
        </form>
      </div>
    );
  }

  /**
   * Answer the open diagnostic question from the focused question screen — the same path a chip in
   * the transcript takes, so the conversation record, voice sync and the plan that follows are
   * unchanged. Only the screen is new.
   */
  function answerDiagnostic(answer: string) {
    const text = answer.trim();
    if (!text || sending || loading || diagnosticBusy) return;
    let open = -1;
    chatLog.forEach((m, i) => {
      if (m.isDiagnostic && !m.answered) open = i;
    });
    setChatLog((prev) => [
      ...prev.map((m, i) => (i === open ? { ...m, answered: true } : m)),
      { role: "you" as const, text },
    ]);
    onAnswerDiagnostic(text);
  }

  /*
   * THE PARTS SCREEN (lib/intake.ts, owner 2026-10-20): "which parts have you met before?" The
   * topic's parts as chips; a tap moves one through new to me, heard of it, I know this. Nothing is
   * graded here: parts marked "I know this" get one very basic check next, the rest are taught.
   */
  function renderIntakeParts() {
    if (!intake || intake.stage === "loading") {
      return (
        <div className="mx-auto flex w-full max-w-2xl flex-col pb-10 pt-[12vh]">
          <span className="mb-4 truncate font-[family-name:var(--font-hud-mono)] text-[0.6875rem] uppercase tracking-[0.1em] text-[var(--hud-text-faint)]">{topic}</span>
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-surface)] px-6 py-8 text-[var(--hud-text-dim)]">
            <span className="aria-breathe size-2.5 rounded-full bg-[var(--hud-cyan)]" />
            <span className="text-[1rem]">Getting a few quick questions ready…</span>
          </div>
        </div>
      );
    }
    const questions = cardQuestions(intake);
    const answers: Record<string, string[]> = {
      parts: [...(intake.allNew ? [ALL_NEW] : intake.parts.filter((p) => intake.known.includes(p.id)).map((p) => p.label)), ...(intake.other ? [intake.other] : [])],
      ...Object.fromEntries(Object.entries(intake.answers).map(([id, label]) => [`check-${id}`, label ? [label] : []])),
      ...(intake.meaningAnswer ? { [MEANING_TAB]: [intake.meaningAnswer] } : {}),
      ...(intake.goalAnswer ? { [GOAL_TAB]: [intake.goalAnswer] } : {}),
      ...Object.fromEntries(Object.entries(intake.teachingAnswers ?? {}).map(([id, labels]) => [`${TEACH_TAB_PREFIX}${id}`, labels])),
    };
    return (
      <QuestionCard
        questions={questions}
        answers={answers}
        tab={questions.some((q) => q.id === intake.tab) ? intake.tab : "submit"}
        onTab={(tab) => onIntakeTab?.(tab)}
        onAnswer={(id, labels) => onIntakeAnswer?.(id, labels)}
        onSubmit={() => { voice.interrupt(); onIntakeSubmit?.(); }}
        topic={topic}
        note={memoryNote ? memoryNote.replace(/\.$/, "") : null}
        voice={voice.status === "live" ? { live: true, muted: voice.muted, toggleMute: voice.toggleMute } : undefined}
        heard={voicePick}
      />
    );
  }

  /*
   * THE QUESTION SCREEN.
   *
   * It was a dashboard of profile columns above a chat transcript, a memory paragraph, a voice
   * strip and a text box — six things on screen to answer one question. Now it is one question at
   * a time, large, with its answers as cards and everything else reduced to a line: what Aria
   * remembers, whether she can hear you, and a way out ("just teach me").
   */
  /*
   * `ask` shows another question in the same screen — the "which one do you mean?" step for an
   * ambiguous topic ("CNN": the news network or the neural network) used to keep its own older
   * docked chat panel, which read as a different app (reported 2026-09-29: "why is this UI back?").
   */
  function renderDiagnosticFocus(ask?: { question: string; options: string[]; answer: (text: string) => void; skip: () => void }) {
    const answered = chatLog.filter((m) => m.isDiagnostic && m.answered).length;
    const shown = ask ? { question: ask.question, options: ask.options } : diagnosticQuestion;
    const busy = ask ? false : diagnosticBusy;
    const answerIt = ask ? ask.answer : answerDiagnostic;
    const options = shown?.options ?? [];
    const remark = ask ? undefined : diagnosticRemark?.text;
    const live = voice.status === "live";
    return (
      <div className="mx-auto flex min-h-[calc(100vh-12rem)] w-full max-w-2xl flex-col justify-center py-10">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex items-center gap-1.5" aria-label={`Question ${answered + 1}`}>
            {Array.from({ length: Math.max(3, answered + 1) }, (_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all duration-500 ${
                  i < answered ? "w-6 bg-[var(--hud-cyan)]" : i === answered ? "w-10 bg-[var(--hud-cyan)]/70" : "w-6 bg-[var(--hud-surface-2)]"
                }`}
              />
            ))}
          </div>
          <span className="truncate font-[family-name:var(--font-hud-mono)] text-[0.6875rem] uppercase tracking-[0.1em] text-[var(--hud-text-faint)]">
            {topic}
          </span>
        </div>

        {remark && (answered > 0 || !ask) && (
          <p className="beat-fade-in mb-4 text-[0.95rem] leading-relaxed text-[var(--hud-text-dim)]">{remark}</p>
        )}

        {busy || !shown ? (
          <div className="flex items-center gap-3 py-8 text-[var(--hud-text-dim)]">
            <span className="aria-breathe size-2.5 rounded-full bg-[var(--hud-cyan)]" />
            <span className="font-display text-[1.6rem] italic">Thinking…</span>
          </div>
        ) : (
          <>
            <h2 key={shown.question} className="beat-fade-in font-display text-balance text-[2.1rem] leading-[1.1] tracking-[-0.01em] text-[var(--hud-text)] sm:text-[2.7rem]">
              {shown.question}
            </h2>

            {options.length > 0 && (
              <div className="mt-8 grid gap-2.5">
                {options.map((option, i) => {
                  // The five level options read "Intermediate, I know the basics": name, then hint.
                  const level = option.match(/^(Foundation|Beginner|Intermediate|Advanced|Expert), (.+)$/);
                  const label = level ? level[1] : option;
                  const hint = level ? level[2] : "";
                  const heard = voicePick === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => {
                        voice.interrupt();
                        answerIt(option);
                      }}
                      disabled={sending || loading || Boolean(voicePick)}
                      className={`home-lift group flex items-center gap-4 rounded-[14px] border px-4 py-3.5 text-left transition hover:border-[var(--hud-cyan)] disabled:opacity-50 ${
                        heard ? "border-[var(--hud-cyan)] bg-[var(--hud-cyan)]/[0.14] !opacity-100" : "border-[var(--hud-line)] bg-[var(--hud-surface)]"
                      }`}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md border border-[var(--hud-line-strong)] text-xs font-semibold text-[var(--hud-text-faint)] group-hover:border-[var(--hud-cyan)] group-hover:text-[var(--hud-cyan)]">
                        {String.fromCharCode(65 + i)}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[1rem] font-medium text-[var(--hud-text)]">{label}</span>
                        {hint && <span className="mt-0.5 block text-[0.86rem] text-[var(--hud-text-faint)]">{hint}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/*
              * No typing here (the owner, 2026-09-29: "not to type the answer, just give the user
              * options so it can choose one"). Tap a card or say it — Aria is listening.
              */}
            {/* Tap a card, or say it: the mic glyph says whether Aria can hear you. */}
            {live && (
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={voice.toggleMute}
                  aria-pressed={voice.muted}
                  aria-label={voice.muted ? "Unmute: say your answer" : "Mute"}
                  title={voice.muted ? "Unmute: say your answer" : "Mute"}
                  className={`grid size-9 place-items-center rounded-full border transition-colors ${voice.muted ? "border-[var(--hud-line)] text-[var(--hud-text-faint)]" : "border-[var(--hud-cyan)] text-[var(--hud-cyan)]"}`}
                >
                  {voice.muted ? <MicOff size={15} /> : <Mic size={15} />}
                </button>
                {!voice.muted && <span aria-hidden className="aria-breathe size-1.5 rounded-full bg-[var(--hud-cyan)]" />}
              </div>
            )}
          </>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          {/* The pitch in one clause ("Explained for a Grade 10 student in Biology"), not a paragraph. */}
          <p className="min-w-0 flex-1 truncate text-[0.75rem] text-[var(--hud-text-faint)]">
            {memoryNote ? memoryNote.split(/(?<=\.)\s/)[0].replace(/, from your profile\.?$/, "").replace(/\.$/, "") : ""}
          </p>
          <button
            type="button"
            onClick={() => (ask ? ask.skip() : answerDiagnostic("Just teach me"))}
            disabled={sending || loading || busy}
            className="shrink-0 rounded-full border border-[var(--hud-line)] px-4 py-2 text-[0.8125rem] font-medium text-[var(--hud-text-dim)] transition hover:border-[var(--hud-line-strong)] hover:text-[var(--hud-text)] disabled:opacity-40"
          >
            Just teach me →
          </button>
        </div>
      </div>
    );
  }

  function updateSubtopics(next: PlanOutline["subtopics"]) {
    if (!outline) return;
    onOutlineChange({ ...outline, subtopics: next });
  }

  function move(i: number, dir: -1 | 1) {
    if (!outline) return;
    const next = [...outline.subtopics];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    updateSubtopics(next);
  }

  function remove(i: number) {
    if (!outline) return;
    updateSubtopics(outline.subtopics.filter((_, idx) => idx !== i));
  }

  function addBlank() {
    if (!outline) return;
    updateSubtopics([...outline.subtopics, { title: "New subtopic", caption: "" }]);
  }

  function editField(i: number, field: "title" | "caption", value: string) {
    if (!outline) return;
    updateSubtopics(outline.subtopics.map((s, idx) => (idx === i ? { ...s, [field]: value } : s)));
  }

  /** The document-scope gate for an uploaded PDF/PPT ONLY (see shouldPlanDocumentScope) — shown
   *  only while `!outline`, unmounts for good once drafting starts. A typed topic never reaches
   *  this; it goes through the adaptive diagnostic conversation instead (diagnosticQuestion).
   *  Questions here are model-generated and grounded in the actual source document (see
   *  DOCUMENT_SCOPE_SYSTEM_PROMPT), not a fixed generic set. */
  function renderPlanningQuestionsPanel() {
    if (initialPlanningQuestions.length === 0) return null;
    return (
      <PlanningQuestionsCard
        questions={initialPlanningQuestions}
        answers={planningAnswers}
        documentPlanning={documentPlanning}
        loading={loading}
        onChoose={onChoosePlanningAnswer}
        onAllAnswered={onSubmitPlanningQuestions}
        onSkip={onSkipPlanningQuestions}
      />
    );
  }

  return (
    <section className="theme-glow relative z-10 min-h-screen w-full">
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <button onClick={onBack} aria-label="Back" title="Back" className="grid size-10 shrink-0 place-items-center rounded-full text-[var(--hud-text-dim)] transition-colors hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)]">
            <ChevronLeft size={18} />
          </button>
          <h1 className="truncate font-display text-[1.25rem] text-[var(--hud-text)]">{topic}</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowMemory(true)}
          className="flex h-12 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius)] text-[var(--hud-text-dim)] transition-colors hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)]"
        >
          <Sparkles aria-hidden="true" size={17} strokeWidth={1.7} />
          <span className="text-[0.625rem] font-medium tracking-[0.02em]">Memory</span>
        </button>
      </div>
      {showMemory && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="What Aria remembers about you"
          className="fixed inset-0 z-50 overflow-y-auto bg-[var(--scrim)] px-6 py-12 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowMemory(false);
          }}
        >
          <div className="mx-auto max-w-lg rounded-2xl border border-[var(--hud-line)] bg-[var(--hud-bg-2)] p-6">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-medium text-[var(--hud-text)]">What Aria remembers about you</h2>
                <p className="mt-1 text-xs text-[var(--hud-text-faint)]">From earlier lessons. Correct anything that&apos;s wrong before she plans this one.</p>
              </div>
              <button type="button" onClick={() => setShowMemory(false)} className="text-sm text-[var(--hud-text-faint)] hover:text-[var(--hud-text)]">
                Close
              </button>
            </div>
            <LearnerMemoryPanel compact />
          </div>
        </div>
      )}

      {/*
       * ONE COLUMN. The 360px "Plan with Aria" rail is gone.
       *
       * It had become a duplicate: the diagnostic question moved into this column as a real card
       * (it has since become the conversation itself), so the rail was left mirroring the same conversation
       * into a narrow strip beside it — the student read the question large on the left and its
       * echo on the right, and the lesson structure they actually came to look at was squeezed into
       * whatever width was left over.
       *
       * What the rail genuinely owned — the voice session, the transcript, and the "ask for a
       * change" input — is now docked at the bottom of this column, where it belongs: the plan is
       * the page, and talking to Aria is something you do TO the plan rather than beside it.
       */}
      <div className="mx-auto max-w-[1100px]">
        {/*
         * The floating composer is `position: fixed`, so it takes no space in the flow and the
         * column must reserve its height explicitly or the last beats sit underneath it. A fixed
         * `pb-40` was that reservation and it was wrong: the composer grows with the transcript
         * (up to max-h-44) plus the voice strip and the input, ~318px at its tallest against 160px
         * reserved — so roughly 158px of the lesson was covered, which is what the screenshot shows.
         * Measured at runtime instead, with a floor for the first paint before the observer fires.
         */}
        <div className="min-w-0 px-6 pt-8 lg:px-10" style={{ paddingBottom: Math.max(dockHeight + 24, 96) }}>
          {!outline && (diagnosticQuestion || diagnosticBusy) ? (
            /*
             * THE CONVERSATION IS THE PAGE while Aria is getting to know the student.
             *
             * This used to be a large question card, with the same question repeated in a small
             * transcript docked below it and Aria's voice asking something else again — three
             * surfaces for one conversation. Now there is one: her questions and the student's
             * answers, spoken or typed, in order, with the quick answers under her question.
             */
            renderDiagnosticFocus()
          ) : !outline && intake ? (
            renderIntakeParts()
          ) : !outline && initialPlanningQuestions.length > 0 ? (
            renderPlanningQuestionsPanel()
          ) : !outline && initialAmbiguityQuestions.length > 0 ? (
            renderDiagnosticFocus({
              question: initialAmbiguityQuestions[0].question,
              options: initialAmbiguityQuestions[0].options,
              answer: (text) => { if (text.trim()) onAnswerAmbiguity(initialAmbiguityQuestions[0].question, text.trim()); },
              skip: () => onAnswerAmbiguity(initialAmbiguityQuestions[0].question, "Whichever meaning is most common"),
            })
          ) : !outline && intentQuestion ? (
            // What the student wants from the lesson, asked the way a tutor would, one thing at a time.
            renderDiagnosticFocus({
              question: intentQuestion.question,
              options: intentQuestion.options,
              answer: (text) => { if (text.trim()) onAnswerIntent(intentQuestion.question, text.trim()); },
              skip: () => onAnswerIntent(intentQuestion.question, "No preference, use your best judgement"),
            })
          ) : !outline && (loading || !error) ? (
            // Also covers the hand-offs between planning steps (clarify → memory → first question),
            // where nothing is loading yet no outline exists — that is not a failure.
            <div className="mx-auto flex min-h-[calc(100vh-12rem)] w-full max-w-2xl flex-col items-center justify-center text-center">
              <span className="aria-breathe size-3 rounded-full bg-[var(--hud-cyan)]" />
              <h2 className="mt-6 font-display text-[2rem] italic text-[var(--hud-text)]">Planning…</h2>
            </div>
          ) : outline ? (
            /*
             * THE PLAN, AND NOTHING ELSE. This screen carried a profile dashboard, a "lesson preview"
             * box, an adaptive-route banner, a "Builds on…" line, a reasoning line, safety-net and
             * low-confidence panels on every topic, and a chat transcript floating over the bottom —
             * all to say "here are the topics". It is now the topics: edit, reorder, remove, add,
             * ask Aria to change them, then Build. Nothing builds until the student presses it.
             */
            <div className="mx-auto max-w-3xl">
              <div className="mb-6 flex items-end justify-between gap-4">
                <div>
                  <h2 className="font-display text-[2.1rem] leading-none text-[var(--hud-text)]">
                    {outline.subtopics.length === 1 ? "1 part" : `${outline.subtopics.length} parts`}
                  </h2>
                  {/* What the questions showed, in one line: the lesson below is built around it. */}
                  {learnerProfile && (() => {
                    const map = conceptMap(learnerProfile);
                    // Short, distinct names only: not the lesson's own topic, not a restatement of a
                    // misconception, not one name inside another ("photosynthesis requirements").
                    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
                    const wrong = map.filter((e) => e.status === "misconception").map((e) => e.concept).slice(0, 2);
                    // Only what they met and are unsure of: a part they have never met ("None of these, it's all new
                    // to me" marks every part missing) is new, not shaky (tester, 2026-11-25).
                    const shaky = map
                      .filter((e) => e.status === "weak")
                      .map((e) => e.concept)
                      .filter((c) => norm(c) !== norm(topic) && c.split(/\s+/).length <= 5)
                      .filter((c) => !wrong.some((w) => norm(w).includes(norm(c)) || norm(c).includes(norm(w))))
                      .filter((c, i, all) => !all.some((o, j) => j !== i && norm(o).length < norm(c).length && norm(c).includes(norm(o))))
                      .slice(0, 3);
                    if (!shaky.length && !wrong.length) return null;
                    return (
                      <p className="mt-2 text-[0.82rem] text-[var(--hud-text-dim)]">
                        <span className="text-[var(--hud-text-faint)]">Aria noticed — </span>
                        {shaky.length > 0 && <>shaky on: <span className="text-[var(--hud-warn)]">{shaky.join(", ")}</span></>}
                        {shaky.length > 0 && wrong.length > 0 && " · "}
                        {wrong.length > 0 && <>to correct: <span className="text-[var(--hud-danger)]">{wrong.join(", ")}</span></>}
                      </p>
                    );
                  })()}
                  {/* What Aria read up on (lib/webResearch.ts), and how much of the syllabus the plan covers. */}
                  {outline.research && (
                    <details className="mt-2 text-[0.82rem] text-[var(--hud-text-dim)]" data-outline-research>
                      <summary className="cursor-pointer select-none">
                        {outline.research.audience ? <>Planned for <span className="text-[var(--hud-text)]">{outline.research.audience}</span> · from </> : "Planned from "}
                        {outline.research.sources.length} web source{outline.research.sources.length === 1 ? "" : "s"}
                        {outline.coverage && outline.coverage.total > 0 && (
                          <> · covers <span className="text-[var(--hud-text)]">{outline.coverage.covered}/{outline.coverage.total}</span> {outline.research.curriculum ?? "syllabus"} points</>
                        )}
                      </summary>
                      <ul className="mt-2 space-y-0.5">
                        {outline.research.sources.map((source) => (
                          <li key={source.url} className="truncate">
                            <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline decoration-[var(--hud-line-strong)] underline-offset-2 hover:text-[var(--hud-text)]">
                              {source.site}{source.title && source.title !== source.site ? ` — ${source.title}` : ""}
                            </a>
                          </li>
                        ))}
                      </ul>
                      {outline.coverage && outline.coverage.missing.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-[var(--hud-text-faint)]">Not in the plan yet:</span>
                          {outline.coverage.missing.slice(0, 8).map((point) => (
                            <button
                              key={point}
                              type="button"
                              disabled={loading || sending}
                              onClick={() => void onRevise(`Add "${point}" to the lesson, in the part it belongs to (or a new part if it fits none).`)}
                              className="rounded-full border border-[var(--hud-line)] px-2 py-0.5 text-[0.75rem] hover:border-[var(--hud-line-strong)] hover:text-[var(--hud-text)] disabled:opacity-50"
                            >
                              + {point}
                            </button>
                          ))}
                        </div>
                      )}
                    </details>
                  )}
                </div>
                {(loading || sending) && (
                  <span className="flex items-center gap-2 text-sm text-[var(--hud-text-faint)]">
                    <span className="size-2 animate-pulse rounded-full bg-[var(--hud-cyan)]" />
                    {sending ? "Updating…" : "Planning…"}
                  </span>
                )}
              </div>

              <ol className="space-y-2">
                {outline.subtopics.map((s, i) => (
                  <li
                    key={i}
                    className="group flex items-start gap-4 rounded-[14px] border border-[var(--hud-line)] bg-[var(--hud-surface)] px-4 py-3.5 transition focus-within:border-[var(--hud-line-strong)] hover:border-[var(--hud-line-strong)]"
                  >
                    <span className="mt-1 font-[family-name:var(--font-hud-mono)] text-[0.75rem] tabular-nums text-[var(--hud-text-faint)]">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    {/* WHILE THE PLAN IS STILL BEING WRITTEN, a part shows what has arrived and a skeleton for the rest
                        (QA 2026-11-28: every part read "From scratch, step by step" before its title came). */}
                    {drafting ? (
                      <div className="min-w-0 flex-1" data-plan-skeleton={s.title.trim() ? undefined : ""}>
                        {s.title.trim() ? <p className="text-[1.02rem] font-medium text-[var(--hud-text)]">{s.title}</p> : <span className="block h-[1.1rem] w-2/3 animate-pulse rounded bg-[var(--hud-surface-2)]" />}
                        {s.caption.trim() ? <p className="mt-0.5 text-sm text-[var(--hud-text-dim)]">{s.caption}</p> : <span className="mt-2 block h-3 w-5/6 animate-pulse rounded bg-[var(--hud-surface-2)]" />}
                      </div>
                    ) : (
                    <div className="min-w-0 flex-1">
                      <GrowText
                        value={s.title}
                        onChange={(v) => editField(i, "title", v)}
                        aria-label={`Topic ${i + 1} title`}
                        className="w-full bg-transparent text-[1.02rem] font-medium text-[var(--hud-text)] focus:outline-none"
                      />
                      <GrowText
                        value={s.caption}
                        onChange={(v) => editField(i, "caption", v)}
                        aria-label={`Topic ${i + 1} description`}
                        placeholder="What this part teaches"
                        className="mt-0.5 w-full bg-transparent text-sm text-[var(--hud-text-dim)] placeholder:text-[var(--hud-text-faint)] focus:outline-none"
                      />
                      {/* What the student told Aria about this part (lib/intake.ts): how deep it is built. */}
                      {s.status && (
                        <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[0.7rem] font-semibold ${s.status === "known" ? "bg-emerald-400/15 text-emerald-300" : s.status === "shaky" ? "bg-amber-400/15 text-amber-300" : "bg-[var(--hud-cyan)]/15 text-[var(--hud-cyan)]"}`}>
                          {s.status === "known" ? "Quick recap, you know this" : s.status === "shaky" ? "Refresh, step by step" : "From scratch, step by step"}
                        </span>
                      )}
                    </div>
                    )}
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition focus-within:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100">
                      <button onClick={() => move(i, -1)} disabled={i === 0} className="grid size-7 place-items-center rounded-full text-[var(--hud-text-faint)] hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)] disabled:opacity-20" aria-label="Move up"><ChevronUp size={14} /></button>
                      <button onClick={() => move(i, 1)} disabled={i === outline.subtopics.length - 1} className="grid size-7 place-items-center rounded-full text-[var(--hud-text-faint)] hover:bg-[var(--hud-surface-2)] hover:text-[var(--hud-text)] disabled:opacity-20" aria-label="Move down"><ChevronDown size={14} /></button>
                      <button onClick={() => remove(i)} className="grid size-7 place-items-center rounded-full text-[var(--hud-text-faint)] hover:bg-[var(--danger-dim)] hover:text-[var(--hud-danger)]" aria-label="Remove part"><X size={14} /></button>
                    </div>
                  </li>
                ))}
                {drafting && (
                  <li aria-label="Aria is writing the next part" data-plan-skeleton="" className="flex items-start gap-4 rounded-[14px] border border-dashed border-[var(--hud-line)] px-4 py-3.5">
                    <span className="mt-1 font-[family-name:var(--font-hud-mono)] text-[0.75rem] tabular-nums text-[var(--hud-text-faint)]">{String(outline.subtopics.length + 1).padStart(2, "0")}</span>
                    <div className="min-w-0 flex-1">
                      <span className="block h-[1.1rem] w-1/2 animate-pulse rounded bg-[var(--hud-surface-2)]" />
                      <span className="mt-2 block h-3 w-3/4 animate-pulse rounded bg-[var(--hud-surface-2)]" />
                    </div>
                  </li>
                )}
              </ol>

              <button
                onClick={addBlank}
                className="mt-2 w-full rounded-[14px] border border-dashed border-[var(--hud-line)] py-2.5 text-[0.8125rem] font-medium text-[var(--hud-text-faint)] transition hover:border-[var(--hud-line-strong)] hover:text-[var(--hud-text)]"
              >
                + Add
              </button>

              {/* One tap (or one sentence out loud) for the changes people ask for most. */}
              <div className="mt-6 flex flex-wrap gap-2">
                {PLAN_QUICK_CHANGES.map((change) => (
                  <button
                    key={change.label}
                    type="button"
                    onClick={() => sendChat(change.instruction)}
                    disabled={loading || sending}
                    className="rounded-full border border-[var(--hud-line)] px-3.5 py-1.5 text-sm text-[var(--hud-text-dim)] transition hover:border-[var(--hud-cyan)] hover:text-[var(--hud-text)] disabled:opacity-40"
                  >
                    {change.label}
                  </button>
                ))}
              </div>

              {voice.status === "live" && (
                <div className="mt-4 flex items-center gap-2 text-[0.82rem] text-[var(--hud-text-faint)]">
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${voice.muted ? "bg-[var(--hud-line-strong)]" : "animate-pulse bg-[var(--hud-cyan)]"}`} />
                  <span className="min-w-0 flex-1 truncate">
                    {voice.muted
                      ? "Aria's mic is muted"
                      : voice.lastLine?.role === "you"
                        ? `Aria heard: “${voice.lastLine.text}”`
                        : "Listening — say what to change, or “build it”"}
                  </span>
                  <button type="button" onClick={voice.toggleMute} aria-pressed={voice.muted} className="shrink-0 rounded-md px-2 py-1 hover:text-[var(--hud-text)]">
                    {voice.muted ? "Unmute" : "Mute"}
                  </button>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendChat(chatInput);
                  setChatInput("");
                }}
                className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--hud-line)] bg-[var(--hud-surface)] p-1.5 pl-4 focus-within:border-[var(--hud-line-strong)]"
              >
                <input
                  ref={composerRef}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask for a change…"
                  disabled={loading || sending}
                  className="min-w-0 flex-1 bg-transparent py-2 text-[0.95rem] text-[var(--hud-text)] placeholder:text-[var(--hud-text-faint)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || sending || !chatInput.trim()}
                  className="shrink-0 rounded-lg border border-[var(--hud-line)] px-4 py-2 text-sm font-medium text-[var(--hud-text-dim)] hover:text-[var(--hud-text)] disabled:opacity-30"
                >
                  Change
                </button>
              </form>

              {error && !sending && <p className="mt-4 text-sm text-[var(--hud-danger)]">{error}</p>}

              <button
                onClick={onApprove}
                disabled={loading || sending || outline.subtopics.length === 0}
                className="hud-btn-primary mt-8 inline-flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-[1rem] disabled:cursor-not-allowed"
              >
                <Play size={15} fill="currentColor" /> Start
              </button>
            </div>
          ) : (
            <p className="text-sm text-[var(--hud-danger)]">{error ?? "Couldn't plan an outline."}</p>
          )}
        </div>

        {/*
         * THE COMPOSER, DOCKED.
         *
         * Everything the side rail actually owned — the live voice session, the running transcript,
         * and the freeform "change this" input — without the column. It floats over the bottom of
         * the plan so the structure above stays full width and nothing has to be scrolled past to
         * reach it. The transcript is capped and scrolls internally: it is there to confirm what
         * Aria heard, not to be re-read, and the question itself is already on the card above.
         */}
        {/* The ambiguity question now uses the question screen above; planning shows no chat box. */}
      </div>
    </section>
  );
}

/**
 * Is a transcript a deliberate answer to the question on screen? For a multiple-choice question it
 * must name one of the options (by its first word, e.g. "intermediate", or its full text); for an
 * open question it must be at least three words. Stray noise and echoes fail both.
 */
/** The plan changes asked for most, one tap each; each is sent down the ordinary revise pipeline. */
const PLAN_QUICK_CHANGES: { label: string; instruction: string }[] = [
  { label: "Make it shorter", instruction: "Make the lesson shorter: fewer parts, keep only the essentials." },
  { label: "Go deeper", instruction: "Go deeper: more detail and more advanced parts." },
  { label: "More examples", instruction: "Add more worked, concrete examples throughout." },
  { label: "Simpler", instruction: "Make it simpler: plainer language and fewer technical terms." },
  { label: "More visual", instruction: "Make it more visual: favour parts that are best taught with a diagram or picture." },
];

/** The student's question that came with an upload, when it is a specific one (not "explain this PDF"). */
function questionFromUpload(start: { fresh?: { focus?: string; sourceDocument?: unknown } } | null): string | null {
  const focus = start?.fresh?.focus?.trim() ?? "";
  if (!focus || isWholeDocumentRequest(focus)) return null;
  return isSpecificDocumentRequest(focus, start?.fresh?.sourceDocument) ? focus : null;
}
