import { isLadder, ladderBoardBudget, ladderCanvasSection, strictLadderSection, withPartStatuses } from "./conceptLadder";
import { courseCodeDiagramsOff } from "./courseFigures";
import type { ProgressiveLectureInput } from "../progressiveLectureTypes";
import type { PlanningKnowledge } from "../knowledge/graph";
import { isDirectQuestion, isTopicRequest } from "../planPrompt";
import { resolveDepth } from "../learnerProfile";
import { buildTeachingPolicy, policyForCanvasPlan, type TeachingPolicy } from "../teachingPolicy";
import type { SuprnotesLessonInput } from "../suprnotes";
import { termsNotInDocument, substantivePages, CANVAS_CODE_LINES, documentForCanvas, documentListings, extraBoardsForListings, listingIndex } from "./documentContext";
import { strictPlanSection, videoParts, videoPlanSection } from "./sourceLessons";
import { documentFigures, figureIndex } from "./pdfFigures";
import { isVideoSource } from "../youtube/videoSource";
import { packForPrompt } from "../webSources";
import { isDataStructureTopic } from "./structure";
import { csPlanRule, isTypedDsaTopic } from "./csLessons";
import { asksToCompare, mathsNoRepeatRule } from "./repeatBoards";
import { isMathsTopic } from "./predictCard";
import { isCsTopic, isLabLookTopic } from "./subjectLook";
import { asCodeLesson, asMaths, asMathsOrCs, courseLessonSubject, type LessonSubject } from "./lessonSubject";
import { domainIsCs, domainIsLab, domainIsMaths } from "./subjectDomain";
import { labVisualsOn, view3dPlanSection } from "./labVisuals";
import { MATHS_STEP_BY_STEP, mathsLikeCoursesOn } from "./mathsCourse";
import { teachingLine } from "../teachingQuestions";
import { teachingOrdersOn } from "../teaching/courseOrders";
import { CS_TEACHING as CS_TEACHING_ORDERED, MATHS_TEACHING, TEACHING_EXAMPLES, TEACHING_RULES } from "../teaching/lessonTypes";
import { teacherStyleLine } from "../teachers";

/**
 * WHICH LECTURES ARE TAUGHT ON THE LESSON CANVAS, and what its planner is told about them.
 *
 * Pure, so it is unit-tested (lib/anim/lessonCanvas.test.ts). lib/progressiveLectureStore.ts reads
 * `canvasEngineFor` when a lecture is created; lib/canvas/progressive.ts sends `canvasPlanRequest`.
 */

/**
 * EVERY lecture from a typed prompt is taught on the canvas — programming included, now that the
 * canvas has a code stage (a listing walked through line by line, with its trace and output). One
 * engine means one way of deciding what a board needs; programming topics used to fall to the
 * ordinary boards, whose keyword rules made every board that named a construct a code board.
 * Lectures made from a document keep the ordinary boards (they quote and picture the pages).
 * CANVAS_LECTURES=0 puts every lecture back on the ordinary boards.
 */
export function canvasEngineFor(input: ProgressiveLectureInput, env: Record<string, string | undefined> = process.env): boolean {
  if (env.CANVAS_LECTURES === "0") return false;
  if (referenceDocumentOf(input) || strictDocumentOf(input) || videoDocumentOf(input) || curriculumDocumentOf(input)) return true;
  if (input.sourceType !== "prompt") return false;
  return !(input.suprnotes || input.context || input.transcript || input.documentId || input.selection || input.slideImages?.length);
}

/**
 * A PDF used "as a reference" is taught on the canvas too — the same boards, animations, code
 * stage and screen as a typed prompt — with the whole document as extra context
 * (lib/canvas/documentContext.ts). STRICT mode keeps the ordinary boards and its PDF workspace, and
 * so does a lecture on a region the student boxed on the page (a `selection`).
 */
export function referenceDocumentOf(input: ProgressiveLectureInput): SuprnotesLessonInput | null {
  if (input.sourceType !== "pdf" || input.sourceScope?.fidelity !== "reference" || input.selection) return null;
  const doc = input.suprnotes as SuprnotesLessonInput | undefined;
  return doc && typeof doc === "object" && Array.isArray(doc.contentBlocks) && doc.contentBlocks.length > 0 ? doc : null;
}

/**
 * A PDF taught STRICTLY from the source is on the canvas too (2026-10-10, the student's ask: the
 * same animation quality as a typed prompt), with its PDF panel beside the board boxing what is
 * being said (lib/canvas/sourceLessons.ts). A boxed region (`selection`) keeps the ordinary boards.
 */
export function strictDocumentOf(input: ProgressiveLectureInput): SuprnotesLessonInput | null {
  if (input.sourceType !== "pdf" || input.sourceScope?.fidelity !== "strict" || input.selection) return null;
  const doc = input.suprnotes as SuprnotesLessonInput | undefined;
  return doc && typeof doc === "object" && Array.isArray(doc.contentBlocks) && doc.contentBlocks.length > 0 ? doc : null;
}

/**
 * A COURSE LESSON (lib/curriculum/lessonSpec.ts): its official outcomes, planned as boards from the
 * syllabus, taught on the canvas like a typed prompt — one board per planned board, nothing outside
 * the outcomes or the level.
 */
export function curriculumDocumentOf(input: ProgressiveLectureInput): SuprnotesLessonInput | null {
  if (input.sourceType !== "suprnotes") return null;
  const doc = input.suprnotes as SuprnotesLessonInput | undefined;
  const plan = doc?.lessonPlan as { sourceType?: string; beats?: unknown[] } | undefined;
  return doc && typeof doc === "object" && plan?.sourceType === "curriculum" && Array.isArray(doc.contentBlocks) && doc.contentBlocks.length > 0 ? doc : null;
}

/**
 * A TYPED PROMPT TAUGHT EXACTLY LIKE A COURSE LESSON (owner, 2026-11-20: "I like the courses diagrams and
 * the way it appears … make it exactly like it is in the courses … according to the personalisation done
 * in prompting"; every subject but maths and CS; typed prompts only). Its planner gets the course's easy
 * words and pictures-only-where-needed rules on top of its own; its boards are chosen, drawn (gpt-image-2
 * from the board's context) and shown (fonts, pencil, written notes) as a course lesson's are. Its outline,
 * board count, intake and question-card choices stay the prompt's own. CANVAS_PROMPTS_LIKE_COURSES=on.
 */
export function promptTaughtLikeCourse(input: ProgressiveLectureInput, subject?: LessonSubject, env: Record<string, string | undefined> = process.env): boolean {
  if (env.CANVAS_PROMPTS_LIKE_COURSES !== "on") return false;
  if (input.sourceType !== "prompt" || referenceDocumentOf(input) || strictDocumentOf(input) || videoDocumentOf(input) || curriculumDocumentOf(input)) return false;
  if (subject) return subject !== "maths" && subject !== "cs";
  const words = [input.topic, input.focus ?? "", ...(input.outline?.subtopics ?? []).map((s) => s.title)].join(" ");
  return !domainIsCs(input.subjectDomain, words) && !domainIsMaths(input.subjectDomain, words) && !isLabLookTopic(words);
}

/**
 * A TYPED LECTURE'S BOARD IN THE COURSE HAND (owner, 2026-12-11: "change the font as it was in the earlier
 * deployment"). While typed prompts ran as course lessons (CANVAS_PROMPTS_LIKE_COURSES) their boards were written
 * in Patrick Hand; with that off they keep the font alone, for the same subjects (every one but maths and CS).
 * CANVAS_PROMPT_HAND=off goes back to Nunito/Outfit.
 */
export function typedBoardInHand(topic: string, domain: ProgressiveLectureInput["subjectDomain"], subject?: LessonSubject, env: Record<string, string | undefined> = process.env): boolean {
  if (env.CANVAS_PROMPT_HAND === "off") return false;
  if (subject) return subject !== "maths" && subject !== "cs";
  return !domainIsCs(domain, topic) && !domainIsMaths(domain, topic) && !isLabLookTopic(topic);
}

/** The course lesson's planned boards, as outline parts (title + what it teaches). */
function curriculumParts(doc: SuprnotesLessonInput): Array<{ title: string; caption?: string }> {
  const beats = ((doc.lessonPlan as { beats?: Array<{ title?: string; objective?: string }> } | undefined)?.beats ?? []);
  return beats.filter((b) => b.title?.trim()).map((b) => ({ title: b.title!.trim(), caption: b.objective?.trim() || undefined }));
}

/** A YouTube video's lesson, on the canvas: one board per part of the video, strictly from it. */
export function videoDocumentOf(input: ProgressiveLectureInput): SuprnotesLessonInput | null {
  if (input.sourceType !== "youtube" || !isVideoSource(input.suprnotes)) return null;
  const doc = input.suprnotes as SuprnotesLessonInput;
  return videoParts(doc).length > 0 ? doc : null;
}

/**
 * The planner's request: the topic, the student, and — what makes it THIS lecture rather than a
 * generic one — the outline the student approved in the planning conversation, at the depth they
 * chose. The system prompt's "6 to 8 boards" is the default these lines override.
 */
export function canvasPlanRequest(input: ProgressiveLectureInput, knowledge?: PlanningKnowledge, decidedSubject?: LessonSubject): string {
  const lines = [`Topic: ${input.topic}`];
  const asked = input.focus?.replace(/\s+/g, " ").trim();
  if (asked && asked.toLowerCase() !== input.topic.toLowerCase()) lines.push(`The student asked: "${asked.slice(0, 400)}"`);

  const p = input.learnerProfile;
  // THE TEACHING POLICY (lib/teachingPolicy.ts) — grade, preferences, support and this lesson's
  // evidence as rules — before the portrait, which is background and may be cut. Without a profile,
  // the planning conversation's summary is all there is.
  const policy = canvasPolicy(input);
  lines.push(
    "",
    policy
      ? `${policyForCanvasPlan(policy, referenceDocumentOf(input) || strictDocumentOf(input) ? "pdf" : curriculumDocumentOf(input) ? "course" : undefined)}\nOn this topic they are ${p.expertise}. Pitch every script — its words, its examples, how much it assumes — for this student.`
      : `THE STUDENT: ${p.expertise}, learning for ${p.goal === "curiosity" ? "curiosity" : `${p.goal} reasons`}, who learns best from ${p.preferredExamples === "mixed" ? "a mix of" : p.preferredExamples} examples. Pitch every script — its words, its examples, how much it assumes — for this student.`,
  );
  // Lessons taught strictly from a source (lib/canvas/sourceLessons.ts) — no persona: its interests
  // and examples are exactly the outside material a strict lesson may not bring in.
  const strictDoc = strictDocumentOf(input);
  const video = videoDocumentOf(input);
  const persona = input.learnerPersona?.trim();
  if (persona && !strictDoc && !video) lines.push("", persona.slice(0, 2000));
  // THE TEACHER the student chose (lib/teachers.ts): how every script is spoken — the words, not what is taught.
  const teacher = teacherStyleLine(input.voice);
  if (teacher) lines.push("", teacher);

  const course = curriculumDocumentOf(input);
  const parts = course && !input.outline ? curriculumParts(course) : input.outline?.subtopics.filter((s) => s.title.trim()) ?? [];
  const request = `${input.topic} ${input.focus ?? ""}`;
  // The planner's own reading of the request (lib/planPrompt.ts) when there is no approved outline.
  // A strict PDF lesson is a question exactly when the page narrowed it to one (LearnPage
  // questionFromUpload); a video lesson never is.
  const strictQuestion = strictDoc && input.sourceScope && input.sourceScope.breadth.kind !== "whole" ? input.sourceScope.breadth.focus : null;
  const question = strictDoc ? Boolean(strictQuestion) : video || course ? false : input.outline ? input.outline.scope === "question" : isDirectQuestion(input.focus || input.topic) && !isTopicRequest(input.focus || input.topic);
  const boards = canvasBoardCount(input);

  // How much to teach is the PLANNER'S decision (the outline the student approved). The canvas
  // renders it — one board per part — and never pads it into a lesson-shaped template.
  const doc = referenceDocumentOf(input);
  const listings = doc ? documentListings(doc) : [];
  const splits = extraBoardsForListings(listings);
  // A strict lecture on the whole selection teaches every page: when its outline's parts do not reach
  // them all, boards for the remaining pages follow the parts (PDF bench, 2026-10-18: 2 of 10 pages).
  const pageBoards = strictDoc && !question && input.sourceScope?.breadth.kind === "whole" ? Math.max(0, Math.min(14, substantivePages(strictDoc).length) - boards) : 0;
  if (parts.length > 0 && isLadder(input.outline?.subtopics)) {
    // THE CONCEPT LADDER (owner, 2026-10-20): what the student does not know is built from scratch.
    lines.push(...ladderCanvasSection(input.outline!.subtopics, compactLadder(input), input.learnerProfile.depth === "concise"));
    if (doc && question) lines.push(`- These parts are what the answer to the student's question needs, and nothing more: stay on the question.`);
  } else if (parts.length > 0) {
    lines.push(
      "",
      `THE APPROVED OUTLINE — ${pageBoards ? `${boards} board${boards === 1 ? "" : "s"} for its parts` : `exactly ${boards} board${boards === 1 ? "" : "s"}`}, one per part, in this order (ids b1 to b${boards}). Each board teaches its part — what its line below says — and nothing that belongs to another part:`,
      ...parts.slice(0, boards).map((s, i) => `b${i + 1}. ${s.title}${s.caption ? ` — ${s.caption}` : ""}`),
    );
    if (pageBoards > 0) lines.push(`EVERY SELECTED PAGE IS TAUGHT: after b${boards}, add up to ${pageBoards} more board${pageBoards === 1 ? "" : "s"} (b${boards + 1} on), one for each selected page the parts above do not reach, in page order, each teaching that page from its own words and naming it in "source.pages".`);
    if (splits > 0) lines.push(`The one exception: a part that teaches a code listing too long for one board (more than ${CANVAS_CODE_LINES} lines of code) takes CONSECUTIVE boards, one per piece of the listing — at most ${splits} extra board${splits === 1 ? "" : "s"} in the whole lesson for this, and none for anything else.`);
  } else if (strictDoc || video) {
    lines.push("", "HOW MANY BOARDS: as the section about the student's source below says.");
  } else {
    lines.push(
      "",
      question
        ? "HOW MANY BOARDS: this is one focused question. Answer it completely and with nothing more: ONE board for a narrow fact, meaning or single cause; two or three for a how or why about a process, each a different step of the answer."
        : `HOW MANY BOARDS: as many as "${request.trim()}" genuinely contains — one per distinct idea, in teaching order, no padding and no maximum. A narrow topic may need two or three; a broad one more.`,
    );
  }
  // What the knowledge graph says about this student and topic (lib/knowledge/planning.ts).
  const refresher = canvasRefresherAllowed(input, knowledge);
  // Not for a lesson strictly from a source: earlier lessons and refreshers are outside material.
  if (knowledge && !strictDoc && !video && (knowledge.mastered.length || knowledge.shaky.length || knowledge.earlier.length)) {
    lines.push("", "WHAT THIS STUDENT ALREADY KNOWS (from their earlier lessons):");
    if (knowledge.mastered.length) lines.push(`- Already solid: ${knowledge.mastered.join(", ")}. Do not teach these again — mention them in passing as things they know.`);
    if (knowledge.earlier.length) lines.push(`- Learned in earlier lessons: ${knowledge.earlier.map((e) => `${e.label} (in "${e.topic}")`).join(", ")}. Where one of these is genuinely part of this topic, build on it instead of re-explaining it and name the earlier lesson out loud. Never force a link to an unrelated subject: a complex-numbers lesson that said "remember electron shells from your lesson on atoms" taught nothing (audit 2026-10-17).`);
    if (refresher) lines.push(`- Shaky on what this builds on: ${knowledge.shaky.map((s) => `${s.label} (needed for ${s.for})`).join(", ")}. Put ONE short extra board FIRST that refreshes ${knowledge.shaky[0].label} — 3 sentences, "refresher": true — then the lesson's own boards. It is the only board you may add.`);
  }
  // What Aria read up on before planning (lib/webResearch.ts): the scripts teach FROM it, and each
  // slide shows the links it drew on. Not for a lesson from the student's own document or video.
  const pack = input.webSources;
  if (pack && !strictDoc && !video && !doc) {
    lines.push(
      "",
      `TEACH FROM THIS MATERIAL — what Aria read up on for this lesson; the slides show the links they drew on by themselves. The [S1]-style tags are for you only: never put a source tag or a "Sources:" line in a script — every word of a script is spoken aloud. Every fact a script states comes from this material (plain connecting explanation, analogies and worked examples in your own words are fine; a new fact, number or claim is not).${
        pack.checklist.length ? " Name every syllabus point below on the board where it belongs, in the syllabus's own terms." : ""
      }`,
      packForPrompt(pack, 8_000),
    );
    // The student's level from their profile's Study level (lib/lessonIntent.ts): a rule, not a hint.
    if (pack.audience) lines.push("", `THE LEVEL: ${pack.audience}. Teach exactly at this level — its depth, terms and expectations: nothing from a higher level, and nothing it takes for granted explained as if new.`);
  }
  // Strict: a question about something the pages never mention is answered by saying so (2026-10-18).
  const absent = strictDoc && question ? termsNotInDocument(strictQuestion || input.focus || input.topic, strictDoc) : [];
  if (absent.length) lines.push(`THE STUDENT'S DOCUMENT NEVER MENTIONS: ${absent.join(", ")}. The first sentence says so plainly ("Your document does not mention ${absent[0]}."); then, only if its pages say something closely related, teach that from the pages — never calling it "${absent[0]}" or by any name the pages do not use. Keep it to one short board.`);
  if (question) lines.push(`This lesson ANSWERS ONE QUESTION: "${(strictQuestion || input.focus || input.topic).trim()}". ${doc && isLadder(input.outline?.subtopics) ? "It is built on the ladder above, part by part, for what this student does not know yet; together the boards answer it completely." : doc || strictDoc ? "The first board answers it directly; anything after only completes the answer." : 'Each board is one step of the answer, in order, and together they answer it completely: the first gets straight to it (no introduction), a "how" explains the mechanism itself (what moves, contracts or changes), and no board repeats another.'} No interaction unless the student asked to practise.`);

  // Depth buys WORDS PER BOARD, never boards (the rule the ordinary lecture planner follows too).
  const depth = p.depth;
  const length = video
    ? "as long as its part's key points need — every one of them taught — usually 5 to 10 sentences"
    // A course board teaches its listed key points: a fixed 4 to 6 sentences left 2 to 4 for up to
    // nine key points once the prediction and its answer were said, and outcomes went untaught
    // (coverage audit 2026-10-17). Each board's own length is given in its plan block.
    : course
    ? "as long as its key points need — the sentence count given for each board in THE LESSON PLAN below"
    : isLadder(input.outline?.subtopics)
    ? "4 to 7 sentences (60 to 120 words): the rungs it climbs, each step said plainly, never rushed"
    : boards === 1
    ? "5 to 8 sentences (80 to 140 words) — the whole answer, complete on this one board"
    : depth === "concise" ? "3 or 4 sentences (45 to 70 words)"
    : depth === "deep" ? "6 to 8 sentences (90 to 140 words), going further than a first introduction would"
    : "4 to 6 sentences (60 to 100 words)";
  lines.push("", `SCRIPT LENGTH: each board's script is ${length}.`);
  // WORKING IS NEVER SQUEEZED (owner, 2026-10-22: "it shows direct steps"). The length above made
  // the writer compress an eight-step derivation into "this gives the result"; working boards are as
  // long as their steps — the board wipes when full and a longer one continues on the next board
  // (lib/canvas/splitWorking.ts).
  // A course lesson is taught as its course's subject (lib/canvas/lessonSubject.ts); other lectures guess from their words.
  const subject = decidedSubject ?? courseLessonSubject(curriculumDocumentOf(input), input.topic) ?? undefined;
  const planWords = [input.topic, asked, ...(input.outline?.subtopics ?? []).map((s) => s.title)].join(" ");
  // A typed-prompt computer-science lesson (lib/canvas/csLessons.ts): niche CS topics the shared checks
  // miss (KMP, Bloom filters, Raft, paging…) get the CS rules too. PDF, video and course lessons keep the shared checks.
  const typedPrompt = !doc && !strictDoc && !video && !course;
  // A computer-science PDF used as a reference gets the typed CS rules too, with the document's own example and code.
  const referenceCs = referenceCsLesson(input);
  const lessonText = planWords;
  // How the student asked for it to be taught, on the question card (lib/teachingQuestions.ts).
  // A reference PDF's question was asked the same (owner, 2026-10-27); strict, video and course lessons never are.
  if ((typedPrompt || doc) && input.teachingChoices?.length) lines.push(teachingLine(input.teachingChoices).trim());
  // The subject was asked of a model when the lesson was created (lib/canvas/subjectDomain.ts): CS, maths or
  // neither — neither is the normal pipeline. The lecture's judged subject decides first; an older lecture
  // with neither keeps the keyword checks.
  const domain = typedPrompt || referenceCs ? input.subjectDomain : undefined;
  const typedCs = (typedPrompt || referenceCs) && (subject ? subject === "cs" : domainIsCs(domain, lessonText));
  const labLesson = typedCs || asMathsOrCs(subject, () => (typedPrompt ? domainIsLab(domain, lessonText) : isLabLookTopic(lessonText)));
  if (!strictDoc && !video && labLesson) {
    lines.push("A board that WORKS something out — a proof, a derivation, a worked example, a rearrangement — is as long as its steps, past the length above: ONE sentence per step, every step a textbook shows (each expansion, substitution, cancelling, rearrangement and the result), with its reason, up to 10 sentences; longer working continues on the next board by itself. Never compress working to fit a length (\"this gives the result\", \"simplifying, we get\" with the line missing).");
  }
  // DATA STRUCTURES are taught with the structure itself on the board (owner's direction, 2026-10-15).
  // A source lesson keeps its own rules: its boards follow the document or the video.
  // A typed prompt (no PDF, video or course behind it) also counts the graph algorithms the shared list
  // misses: "BFT in Bipartite Graphs" got none of this and drew no graph (owner, 2026-10-23).
  const typedDsa = typedCs && isTypedDsaTopic(lessonText);
  if (typedDsa) lines.push("", doc ? REFERENCE_DSA_PLAN : TYPED_DSA_PLAN);
  // The picture each kind of CS topic needs: a protocol as machines and messages, KMP as cells and pointers.
  const picture = typedCs ? csPlanRule(lessonText) : null;
  if (picture) lines.push("", picture);
  if (!strictDoc && !video && (typedPrompt || referenceCs ? typedDsa : asCodeLesson(subject, () => isDataStructureTopic(planWords)))) {
    lines.push(
      "",
      `THIS IS A DATA STRUCTURES / ALGORITHMS LESSON: every board that runs an operation (insert, search, delete, traverse, rotate, push, pop, swap, BFS, DFS) is a "code" board in REAL code — ${doc ? "the document's own listing, in its own language" : "Python, or the exam board's pseudocode when the syllabus uses it"} — every line a statement, never a description (\"shift 7 right\", \"search cost: inspect up to n nodes\") — with the structure drawn beside it, changing line by line; a board that explains the structure itself is a \"structure\" board; never illustration, flow or scene for a data structure. Each brief names the starting values and the operation, and the script walks it one step per sentence with those same values — a board that runs an operation may take up to 10 sentences for that.`,
    );
  }
  // MATHS AND COMPUTER SCIENCE are taught in a visible structure (owner, 2026-10-21: "keep your
  // intentions clear and teach in a structured way — I really don't get how you teach"; "if there is
  // any proof it should build step by step"). Not for a lesson strictly from a source: its order is the source's.
  // A course lesson taught in teaching order (CANVAS_TEACHING_ORDERS=on) takes the rewritten maths and CS
  // rules instead (lib/teaching/lessonTypes.ts; owner, 2026-11-08: clearer, never an overview).
  const ordered = Boolean(course) && teachingOrdersOn();
  const codeLesson = !strictDoc && !video && (typedPrompt ? typedCs : asCodeLesson(subject, () => isCsTopic(subject ? `${planWords} ${(curriculumDocumentOf(input)?.lesson?.learningGoals ?? []).join(" ")}` : planWords)));
  if (ordered) {
    // CANVAS_MATHS_LIKE_COURSES=on: maths keeps only the step-by-step rules on top of the course rules every subject gets.
    if (subject === "maths") lines.push("", mathsLikeCoursesOn() ? MATHS_STEP_BY_STEP : MATHS_TEACHING);
    else if (codeLesson) lines.push("", CS_TEACHING_ORDERED);
  } else if (!strictDoc && !video && labLesson) lines.push("", MATHS_CS_TEACHING);
  // A TYPED LESSON IN ANY OTHER SUBJECT is taught as a course lesson is (owner, 2026-11-12: "make the courses change I
  // did to the subjects to prompting, except CS and maths"): theory first, every idea built up, never an overview.
  if (typedPrompt && !typedCs && !asMaths(subject, () => isMathsTopic(lessonText)) && teachingOrdersOn()) lines.push("", ...TYPED_TEACHING_ORDER, ...TEACHING_RULES, "", ...TEACHING_EXAMPLES);
  // …and, taught like a course lesson (promptTaughtLikeCourse), with the course's easy words and its pictures only where needed.
  if (typedPrompt && !typedCs && promptTaughtLikeCourse(input, subject)) lines.push("", ...COURSE_EASY_WORDS, ...(courseCodeDiagramsOff() ? ["", ...COURSE_PICTURES_WHERE_NEEDED] : []));
  // A typed maths lesson: every board moves the argument on, and "compare both" gets its own board (lib/canvas/repeatBoards.ts).
  if (typedPrompt && !typedCs && asMaths(subject, () => isMathsTopic(lessonText))) lines.push("", mathsNoRepeatRule(asksToCompare((input.teachingChoices ?? []).map((c) => c.answer))));
  // COMPUTER SCIENCE is taught as a CS teacher teaches it (owner's manager, a CS teacher, 2026-10-22:
  // the visuals and code were nice but it "never really teaches" and did not explain its visuals).
  // Inside a CS course only a programming, algorithm or data-structure lesson is taught through code.
  if (!ordered && codeLesson) lines.push("", CS_TEACHING);
  if (doc) lines.push("", documentPlanSection(doc, listings, Boolean(question), isLadder(input.outline?.subtopics)));
  if (strictDoc) lines.push("", strictPlanSection(strictDoc, strictQuestion));
  // What the student already knows of these pages (lib/intake.ts): how deep each part goes.
  if (strictDoc && !strictQuestion && input.learner?.parts?.length) lines.push(...strictLadderSection(input.learner.parts));
  if (video) lines.push("", videoPlanSection(video));
  if (course) lines.push("", curriculumPlanSection(course));
  // 3-D views from the lab templates (lib/canvas/labVisuals.ts), only with CANVAS_LAB_VISUALS=on.
  if (labVisualsOn() && !strictDoc && !video && (course ? subject === "maths" : labLesson)) lines.push("", view3dPlanSection());
  return lines.join("\n");
}

/**
 * A TYPED DATA-STRUCTURES LESSON, PLANNED THE WAY DSA IS TAUGHT WELL (owner, 2026-10-23: a bipartite
 * lecture drew no graph and drifted into maximum matching; a linked-list reversal "made no sense").
 * One small example from start to finish (textbook figures, VisuAlgo), the structure on every working
 * board, and every board on the question asked.
 */
export const TYPED_DSA_PLAN = [
  "THIS LESSON TEACHES A DATA STRUCTURE OR ALGORITHM FROM A TYPED REQUEST:",
  "- Choose ONE small example before planning — 4 to 7 nodes with short names (A–G, or small numbers), e.g. a 5-vertex graph with one odd cycle for bipartite checking, or the list 1 → 2 → 3 → None for reversal — and name it, with its values AND its links (\"A→C, B→C, B→E, C→D, D→F\"), in EVERY board's brief. Every board uses that same example; a later board continues from the state the earlier one ended in.",
  "- Every board that explains or runs the algorithm DRAWS THE STRUCTURE ITSELF (a \"code\" board with the structure beside the code, or a \"structure\" board) — a graph lesson draws the graph, a linked-list lesson draws the list. Never teach a structure only in words or as a dictionary of values.",
  "- Two-colouring (bipartite checks, graph colouring) is SHOWN: the brief says which vertex goes in Set A and which in Set B, step by step, and where the same-set edge is when the graph is not bipartite.",
  "- Linked-list operations are shown ONE POINTER AT A TIME: the brief says which link turns on which sentence (\"1.next now points to None\"), and pointers that hold None are named.",
  "- OPERATIONS BUILD ON EACH OTHER: a board starts from the structure the last board left (after inserting 5, the deletion board's tree has 5 in it). A board that goes back to the original example says so in its first sentence (\"Back to our original tree:\").",
  "- EACH OPERATION HAS ITS OWN BOARD THAT SHOWS IT HAPPEN: a deletion lesson removes a leaf, re-links a one-child node and replaces a two-child node with its successor ON the structure, one case per sentence or board. A traversal visits the nodes one by one. An applications or comparison board is words and pictures, never a re-run of the operations.",
  "- STAY ON THE QUESTION ASKED: every board serves it. Never add a board on a different problem (asked how to detect a bipartite graph, there is no board on maximum matching, Hopcroft–Karp or flows).",
  "- Code is Python unless the student named another language.",
].join("\n");

/**
 * The same, for a data-structures PDF used as a reference (owner, 2026-10-27): the structure is drawn on
 * every working board as in a typed lesson, but the example, the values and the code are the document's.
 */
export const REFERENCE_DSA_PLAN = [
  "THIS LESSON TEACHES A DATA STRUCTURE OR ALGORITHM FROM THE STUDENT'S DOCUMENT:",
  "- Use the DOCUMENT'S OWN example (its figure's values, e.g. the tree its rotation figure starts from), and name it, with its values AND its links (\"3→1 left, 1→2 right\"), in EVERY board's brief. Every board uses that example; a later board continues from the state the earlier one ended in. Only when the document draws no example, choose one small one (4 to 7 nodes) and say it is yours.",
  "- Every board that explains or runs an operation DRAWS THE STRUCTURE ITSELF (a \"code\" board with the structure beside the document's code, or a \"structure\" board) — a tree lesson draws the tree, a list lesson the list. Never teach a structure only in words, and never as a free sketch.",
  "- EACH OPERATION HAS ITS OWN BOARD THAT SHOWS IT HAPPEN, on the structure, one step per sentence: an insertion places the node, a rotation re-links the nodes it moves (which child moves up, which subtree changes parent), a deletion removes and re-links. A rotation is shown on a tree that is really out of balance, and the brief names the node whose balance breaks.",
  "- Linked-list and tree operations are shown ONE LINK AT A TIME: the brief says which link turns on which sentence.",
  "- Code is the document's own listing, in its own language, as the section about the document below says — never rewritten in Python.",
  // The AVL chapter's double rotation (2026-10-27): the example was the right-left case and the document's routine
  // doubleWithLeftChild the left-right one, so its code board contradicted its own tree and lost the tree.
  "- THE EXAMPLE IS THE CASE THE DOCUMENT'S CODE HANDLES: when the document gives code for only one of two mirror cases (doubleWithLeftChild is the left-right case: a node's LEFT child with a deeper RIGHT subtree; rotateWithLeftChild the left-left case), every board teaches that case, so the code and the tree say the same thing. The mirror case is named in one sentence, never drawn.",
].join("\n");

/** How a maths or computer-science lesson is taught: its structure said out loud, proofs built step by step. */
/**
 * HOW A COURSE LESSON TALKS AND WHAT IT DRAWS (owner, 2026-10-24): "simpler doesn't mean the text will be
 * small, it means easy wording"; "not every lecture gets a diagram, only those which are necessary";
 * "simple diagrams, don't make them over-complicated"; "check the board actually explains the diagram".
 * Every course picture is drawn by gpt-image-2 (lib/canvas/courseFigures.ts), so a picture is chosen only
 * where the student must SEE something, kept simple, and talked through.
 */
export const COURSE_EASY_WORDS = [
  "EASY WORDS — simple means easy wording, never smaller writing or less content:",
  "- Short spoken sentences of about 8 to 15 words, one idea each. Everyday words a 12-year-old knows; the syllabus term comes AFTER the plain idea, with what it means (\"the gas traps heat, like a blanket — this is the greenhouse effect\").",
  "- At most ONE new term per sentence. Every technical term is explained in plain words the first time it is said.",
  "- A comparison from the student's own life before the formal rule. No stacked clauses, no \"which\" chains, no textbook phrasing (\"it is essential that\", \"this results in\").",
  "- The board's notes are short and easy too, in the same plain words, with the key term written exactly.",
];

/** Only where the course's pictures are generated (lib/canvas/courseFigures.ts courseCodeDiagramsOff). */
export const COURSE_PICTURES_WHERE_NEEDED = [
  "PICTURES ONLY WHERE NEEDED — every picture on a course board is drawn by an image model, so a board gets one ONLY when the student must SEE something to understand it:",
  "- \"visual\": \"thing\" — a real structure, organism, organ, cell, apparatus, set-up, machine or place whose look or parts matter;",
  "- \"visual\": \"quantity\" — a graph or chart of data the board reads;",
  "- \"visual\": \"diagram\" — a cycle, pathway or flow of stuff the student must follow with their eyes (the carbon cycle, the path of blood).",
  "- Everything else gets NO picture: a definition, a list of facts, causes or effects, ways to reduce something, a method's steps, a rule, an argument — \"visual\": \"concept\" or \"sequence\" (written notes as Aria speaks), \"comparison\" (a table) or \"math\" (working). A lesson may have only one or two pictures, or none; never draw just to have a picture.",
  "- A picture is SIMPLE: one idea, the fewest parts that teach it (two to six), nothing the board does not talk about — no extra scenery, no side panels, no second diagram inside it.",
  "- A board with a picture TALKS THE STUDENT THROUGH IT: its script names each labelled part as the eye should go to it and says what each part, arrow or line shows — the picture is explained, never just shown.",
  "- Say WHERE each part is as you name it (\"at the top\", \"on the left\", \"where the tube joins the flask\") and come back to a part when a later sentence is about it again — the pointer goes to every part as you name it.",
  "- On a picture board, a note about a part names that part exactly as the picture labels it (\"Left ventricle: thickest wall\"), so the board can draw a line from the note to the part.",
];

/** The course teaching order, for a typed lesson: the boards the outline sized take each idea through it. */
export const TYPED_TEACHING_ORDER = [
  "EACH NEW IDEA IS TAUGHT IN THIS ORDER, THEORY FIRST — on one board or over the boards the outline gives it:",
  "1. WHY IT MATTERS: one real situation from the student's life or the world where the idea matters, and the question it answers.",
  "2. THE IDEA ITSELF: what it is and why it works, in plain words, with its correct term explained the first time and used the same way after. No worked numbers yet.",
  "3. A REAL EXAMPLE: one real case walked one step per sentence, each step with its reason — and, where it helps, a non-example or the common mistake and why it is wrong.",
  "4. A CHECK: one question the student answers — ask it, say \"pause and think\", then give the answer with its reason.",
  "",
];

export const MATHS_CS_TEACHING = [
  "THIS IS A MATHS / COMPUTER SCIENCE LESSON — TEACH IT IN A STRUCTURE THE STUDENT CAN SEE:",
  "- Each board's FIRST sentence says what this board is going to do, in plain words, and how it follows from the last board (\"We found the gradient; now we use it to find the tangent.\"). Never open with a bare fact.",
  "- Each new idea is taught THEORY FIRST, in this order (owner, 2026-11-11): what it is and why it works, with a picture of it; the general rule or method, every symbol said in words; THEN a worked example with real numbers or values; then a quick check for the student — on one board or over several, as the boards above are sized. Never numbers before the idea they use. A board never starts a second new idea.",
  "- Each step is said with its PURPOSE first, then the step: \"To get x on its own, we subtract 3 from both sides.\" Never a step without its reason.",
  "- A PROOF is built step by step, never stated whole: first say what will be proved; then draw the figure; then ONE step per sentence, each saying what we do and why it is allowed; the result is said only at the end (\"So a² + b² = c².\"), earned by the steps before it. Never skip a line of algebra: each rearrangement is its own sentence (\"so 360° − 2x − 2y = 180°, so 2x + 2y = 180°, so x + y = 90°\"). A general proof stays general — letters, no example numbers. A long proof takes consecutive boards, each continuing the same figure.",
  "- Say a matrix by its rows, never as brackets read aloud (\"the matrix with rows 1, 2 and 3, 4\", not \"[[1, 2], [3, 4]]\"); the board writes it as a matrix. Say every answer as an equation (\"so c = 10 centimetres\", \"so f′(x) = 2x\"): the board writes what is said.",
  "- Never skip a line of algebra — in a proof, a derivation or a worked example: each expansion, cancellation or rearrangement is said (\"(2 + h)² − 4 = 4h + h², and dividing by h gives 4 + h\"). Rearranging a formula, each operation on both sides is its own line, and the operation named is the one that gives that line (\"a ÷ sin A = b ÷ sin B; multiplying both sides by sin A sin B gives a sin B = b sin A; dividing by a gives sin B = b sin A ÷ a\") — never one named step that actually needs two.",
  "- State every condition a conclusion needs, as a mark scheme does: parallel vectors AND a shared point for collinear points; a ≠ 0 for a quadratic; a right-angled triangle for Pythagoras.",
  "- The standard case comes first: a normal worked example before any special case (an impossible or ambiguous triangle, a zero denominator, no real roots).",
  "- Code: say what the code is for, then what each line does, then trace it with real values, one step per sentence.",
  "- Each board's LAST sentence says, in plain words, what the student can now do or knows — the result the next board builds on. Say it naturally and differently on each board, never the same stock phrase (\"We now know that…\") on every board.",
].join("\n");

/** How a computer-science lesson is taught: as a CS teacher teaches, explaining everything it draws. */
export const CS_TEACHING = [
  "THIS IS A COMPUTER SCIENCE LESSON — TEACH IT AS A GOOD CS TEACHER DOES. A student who has never seen the topic must understand WHAT it is, WHY it works and HOW to write and trace it.",
  "- Each concept, over as many boards as it needs, in this order: WHY (the problem it solves, in one concrete situation) → THE IDEA (a real-world analogy, then a picture board of the idea with real values: the structure itself, boxes for memory and variables, arrows for references and pointers — a \"structure\", \"sequence\" or \"flow\" board, which code lays out, never a free \"sketch\") → HOW IT WORKS (the rule or algorithm in plain steps, done by hand on that picture with small real values, one step per sentence) → THE CODE (each line written and explained in its own sentence) → THE TRACE (the code run on concrete input, one executed line per sentence) → EDGE CASES AND MISTAKES (the empty input, the boundary, the classic bug and its fix) → COST (time and space complexity, with the reason, when the level includes it) → a CHECK (predict what a small change does).",
  "- THE CODE is real and runnable — Python unless the student or the syllabus names another language or the exam board's pseudocode, which then follows that board's conventions. Never prose dressed as code (\"push(stack, item): add item to top\"). Each line gets its OWN sentence saying what it does and WHY it is needed (\"Line 2 checks for the base case, because without it the calls would never stop\"); never \"the rest of the code\", never several lines in one sentence.",
  "- THE TRACE says, one executed line per sentence, what changes: each variable's new value, each call pushed or returned on the call stack, each node, pointer or element added, moved or removed, and what is printed. The values are the ones the code really produces. One loop pass or one call per sentence at least — never a whole loop in one sentence (\"the loop compares 9, then 2 and 7, and returns 9\"); a long run traces its first passes in full, then says the rest briefly.",
  "- ONE FUNCTION PER CODE BOARD, written whole — never split or squeezed to fit (the code card scrolls past 10 lines and follows the line being read), up to about 20 lines. A board about boundary cases or mistakes shows only the lines it adds or changes (the guard, the fixed line), never every function again.",
  "- EXPLAIN THE VISUAL AS IT IS DRAWN: every box, arrow, pointer, value, label and line of code on a board is named in the sentence that draws or lights it, and what it MEANS is said (\"this arrow is next — the address of the following node\"). Nothing appears on a board that Aria does not say.",
  "- Every term is defined in plain words the first time it is used (stack frame, pointer, index, base case, LIFO, mutable), with what it looks like on the board.",
  "- A code board shows the program working beside the code — the data structure it changes, the call stack for recursion (one frame per call, pushed and popped), or the variables with their values — so the student sees each line's effect as it is said. A code board is as long as its lines and its trace need (one sentence each, up to 10); a longer one continues on the next board by itself.",
].join("\n");

/** The steps of a block's worked example ("Worked example: 1. … 2. …" or sentences), at most 6. */
export function workedSteps(text = ""): number {
  const worked = /Worked example:\s*([\s\S]*?)(?:\n\n|$)/.exec(text)?.[1] ?? "";
  if (!worked.trim()) return 0;
  const numbered = worked.match(/(?:^|\s)\d+[.)]\s/g)?.length ?? 0;
  const sentences = worked.split(/(?<=[.!?;])\s+/).filter((x) => x.trim().length > 3).length;
  return Math.min(6, Math.max(2, numbered || sentences));
}

/**
 * Sentences a course board needs — enough to explain its content completely, never more. Depth is
 * that nothing is missed (every key point explained, the worked case done, the standard cases
 * covered), not length: one sentence per key point, one per worked step, plus the prediction and
 * its answer, capped at 11 (a board with more to say is two boards in the lesson plan). Owner,
 * 2026-10-17: "length shouldn't be the goal".
 */
export function courseBoardSentences(block: { keyIdeas?: string[]; text?: string }): number {
  const points = block.keyIdeas?.length ?? 0;
  return Math.max(6, Math.min(11, points + Math.min(4, workedSteps(block.text)) + 3));
}

/** What the planner reads for a course lesson: its official outcomes and the board plan made from the syllabus. */
function curriculumPlanSection(doc: SuprnotesLessonInput): string {
  const goals = doc.lesson?.learningGoals ?? [];
  const plan = doc.lessonPlan as { beats?: Array<{ title?: string; objective?: string; outcomeRefs?: number[]; visualRequirement?: Array<{ preferredStages?: string[]; mustShow?: string[] }> }>; visualRequirements?: Array<{ outcomeRef?: number; preferredStages?: string[]; mustShow?: string[]; reason?: string }> } | undefined;
  const planBeats = plan?.beats ?? [];
  return [
    `THIS IS A LESSON OF AN OFFICIAL COURSE (${doc.lesson?.level ?? "its level"}). Its learning outcomes are fixed by the syllabus:`,
    ...goals.map((g, i) => `${i + 1}. ${g}`),
    "- Teach EXACTLY these outcomes, at this level: every outcome is taught on the board planned for it, with the key points, worked example, terms and depth given below. Use the course's vocabulary and notation.",
    "- Nothing outside them: what the lesson plan lists under \"Do not teach\" is beyond this level — leave it out even if it seems helpful.",
    "- Every board also carries \"source\": {\"pages\": [the syllabus page numbers it draws on], \"listing\": null, \"lines\": null}.",
    "",
    "THE LESSON PLAN (one block per board, in order):",
    documentForCanvas(doc),
    "",
    "WHAT EACH BOARD'S SCRIPT MUST DO — explain its part of the topic so completely that nothing is missed, and say nothing twice:",
    "  1. every key point of its block, said in EASY EVERYDAY WORDS (see EASY WORDS below) with the mark scheme's key term said too and what it means; a point about HOW or WHY (a process, cause, adaptation, method or effect) is said with its reason or mechanism (\"because…\", \"which means…\"); a definition or plain fact is just stated;",
    "  2. its worked example walked one step per sentence, with every number, unit or named detail it uses, to its answer;",
    "  3. the prediction question and its answer.",
    "  A common mistake from a \"Watch for\" line is corrected only on the board it belongs to (two or three in the whole lesson). Never restate what an earlier board said, never add a summary of the board, never pad.",
    "Sentence counts per board (a ceiling as well as a guide):",
    ...(doc.contentBlocks ?? []).map((block, i) => {
      const n = courseBoardSentences(block);
      // A lesson of a series opens on its plan and ends on its quiz (lib/curriculum/lessonSpec.ts lessonPartDocument).
      if (block.type === "lesson-plan") {
        const last = /LAST TIME/.test(block.text ?? "");
        const before = /BEFORE WE START/.test(block.text ?? "");
        return `- b${i + 1} (${block.heading}): a written board, interaction null, "visual": "concept", no picture. The script: ${last ? "first recap LAST TIME in about one minute — one or two sentences per idea, saying its key point; then " : ""}${before ? "first remind the student, one sentence each, of what this lesson builds on (BEFORE WE START); then " : ""}say what TODAY teaches, one sentence per idea in the order given, each with why it matters in plain words; then one sentence on what comes NEXT TIME (if given) → ${last ? "8 to 11" : before ? "6 to 9" : "5 to 7"} sentences. It is the lesson's planned opening, not a summary board.`;
      }
      if (block.type === "lesson-recap") {
        const questions = block.keyIdeas?.length ?? 0;
        return `- b${i + 1} (${block.heading}): a written board, interaction null, "visual": "concept", no picture. The script asks each QUIZ question in turn (${questions} of them): the question, then "Pause and think.", then the answer with its reason — three sentences each; then one sentence recapping each idea taught today; then one sentence on what's next → ${questions * 3 + 3} to ${questions * 3 + 5} sentences. It is the lesson's planned ending, not a summary board.`;
      }
      if (block.exam) return `- b${i + 1} (${block.heading}): stage "exam", interaction null, diagram "none". The board shows the question, its marks and the mark scheme by itself. The script: read the question and say it is worth ${block.exam.marks} marks; say what the command word "${block.exam.commandWord}" asks for; then ${block.exam.levels?.length ? `say what lifts an answer from each level to the next, top level first, naming each level (${block.exam.levels.length} sentences), then the points a top answer makes` : `give the full-mark answer, ONE sentence per marking point, in the mark scheme's order and wording (${block.exam.markPoints.length} sentences)`}; then say how candidates lose marks and what examiners want instead → ${n} to ${n + 2} sentences.`;
      const steps = workedSteps(block.text);
      // The last board of each outcome closes with how that outcome is examined; the others end on their answer.
      const refs = planBeats[i]?.outcomeRefs ?? [];
      const lastOfOutcome = refs.some((r) => !planBeats.slice(i + 1).some((b) => b.outcomeRefs?.includes(r)));
      return `- b${i + 1} (${block.heading}): ${block.keyIdeas?.length ?? 0} key points${steps ? ` + a ${steps}-step worked example` : ""}${lastOfOutcome ? ' + a closing exam-style question as its "How it is examined" line sets it (command word first, marks said)' : ""} → at most ${n + 1} sentences.`;
    }),
    "",
    ...COURSE_EASY_WORDS,
    // Taught in teaching order (lib/teaching/courseOrders.ts): each block says which step of its idea's order
    // its board is; these are the rules every board follows, with what teaching looks like next to an overview.
    ...(teachingOrdersOn() ? [
      "",
      'EACH IDEA IS TAUGHT OVER SEVERAL BOARDS, IN ITS TEACHING ORDER: a block that starts "TEACHING ORDER — board k of n" is one step of its idea; its board does exactly what that block says, in that order, and leaves the other steps to their own boards (it never jumps ahead to the rule, and never repeats an earlier board).',
      ...TEACHING_RULES,
      "",
      ...TEACHING_EXAMPLES,
    ] : []),
    ...(courseCodeDiagramsOff() ? ["", ...COURSE_PICTURES_WHERE_NEEDED] : []),
    "",
    courseCodeDiagramsOff()
      ? "WHAT THE SYLLABUS SUGGESTS EACH BOARD SHOWS — a suggestion, not a demand: a board gets a picture only when PICTURES ONLY WHERE NEEDED says it needs one:"
      : "PHASE 3 VISUAL CONTRACT — enforce these requirements in the board stage and visible content:",
    ...(plan?.beats ?? []).map((beat, i) => {
      const refs = beat.outcomeRefs?.length ? `outcomes ${beat.outcomeRefs.join(", ")}` : `board ${i + 1}`;
      const reqs = (beat.visualRequirement ?? []).flatMap((r) => [
        ...(r.preferredStages ?? []),
        ...(r.mustShow ?? []),
      ]);
      return `- ${refs} (${beat.title ?? `board ${i + 1}`}): ${reqs.length ? [...new Set(reqs)].join("; ") : "show the central relationship clearly"}. Do not substitute a decorative icon for required structure, labels, steps or evidence.`;
    }),
  ].join("\n");
}

/**
 * What the planner reads when the lesson is taught from the student's PDF: the rules, the code
 * listings it must not lose, and the whole document. The system prompt stays the typed prompt's.
 */
function documentPlanSection(doc: SuprnotesLessonInput, listings: ReturnType<typeof documentListings>, question: boolean, ladder = false): string {
  const figures = documentFigures(doc);
  const lines = [
    "THE STUDENT'S DOCUMENT — they uploaded it and asked you to teach FROM it, as a reference. It is printed in full at the end of this request, page by page.",
    `- Teach what the document teaches, in its order, with its own examples, numbers, names and figures (${figures.length ? "SHOW the figures listed under THE DOCUMENT'S OWN FIGURES below; redraw any other diagram" : "redraw its diagrams"} on the board — a tree, a table, a process — with its own values). Say where it comes from when it helps ("your notes put it like this…", "the example on page 4…"). You may explain beyond the document to make an idea clear, but never contradict it and never swap its example for a different one.`,
    // Prompt bench, 2026-10-18: "In the document's example, inserting 30 into a tree rooted at 40" — the
    // PDF had no such example; and two questions the PDF does not cover were answered with no word saying so.
    // Trunking slides: Erlang C written without its denominator, Erlang B never shown (PDF bench, 2026-10-18).
    "- A FORMULA THE DOCUMENT GIVES is written exactly as the document prints it — every term, the denominator included, its own symbols — never shortened or rewritten from memory; a board that names one of the document's formulas shows it, not only its shorthand.",
    "- NEVER CREDIT THE DOCUMENT WITH WHAT IT DOES NOT SAY: \"the document's example\", \"your notes show\", \"on page 4\" only for what is really on its pages. An example of your own is yours (\"take the values 10, 20, 30\"), never the document's. When the student asks about something the document does not cover, say so in one short phrase first (\"Your notes don't cover this, but…\") and keep the answer short.",
    question
      ? "- The student's words are a QUESTION about this document: answer exactly that, completely, using everything the document says about it — every page that bears on it, not only the first."
      : "- No question was asked: the lesson covers the selected pages as a whole.",
    // The student's marks from planning decide how deep each part goes (owner, 2026-10-27).
    ...(ladder ? ["- THE STUDENT'S MARKS COME FIRST: how deep each part goes is the ladder's (above). A part they already KNOW is one recap sentence on the board of the part that builds on it — never boards of its own — and that board lists the known part's pages in \"source.pages\" too, so every page is still accounted for."] : []),
    `- Every board also carries "source": {"pages": [the page numbers it teaches from], "listing": the LISTING number it shows or null, "lines": [first, last] printed line numbers of that listing shown on this board, or null${figures.length ? `, "figure": the id of the document's figure it shows (below) or null` : ""}}.`,
  ];
  // The document's own figures, cropped from its pages: a board that teaches one shows it (owner, 2026-11-25).
  if (figures.length) lines.push("", figureIndex(figures));
  if (listings.length) {
    lines.push(
      "",
      "CODE IN THE DOCUMENT — these are ALL its code listings:",
      listingIndex(listings),
      "- A board about code is a \"code\" board that shows the document's OWN listing, copied exactly, in its language — never rewritten in Python, never shortened into pseudo-code, never invented when the document has the code.",
      question
        ? "- When the question is about the document's code (\"explain the code\", \"explain the AVL code\", \"the implementation\"), it means EVERY listing above that the question covers — all of them when it names no particular routine — in the document's order. Never stop after the first routine: insertion, deletion and the helpers they call are all part of \"the code\"."
        : "- Every listing above is taught on a code board, in the document's order.",
      `- A board shows at most ${CANVAS_CODE_LINES} lines of code. A longer listing is taught on CONSECUTIVE code boards, split where one function ends or between two complete statements — never between an if or else and the line it controls, and never between a { and the lines it opens — each board naming its "lines". A board may leave out the comment block above a function (say what it says instead).`,
      "- A code board's script walks through its lines in order — what each part does and why — with 6 to 10 sentences, so every few lines get their own sentence.",
      "- NEVER say a line number aloud (\"line 27\", \"lines 1 through 6\"): each board numbers its own lines from 1, so a spoken number points at the wrong line. Name the code instead (\"the null check\", \"the call to balance\", \"the two recursive calls\") — the board lights the lines as you say them.",
    );
  }
  lines.push("", "THE DOCUMENT:", documentForCanvas(doc));
  return lines.join("\n");
}

/** How many boards beyond the outline a PDF's long code listings may add (reference or strict: the code is on its pages). */
export function documentExtraBoards(input: ProgressiveLectureInput): number {
  const doc = referenceDocumentOf(input) ?? strictDocumentOf(input);
  return doc ? extraBoardsForListings(documentListings(doc)) : 0;
}

/** The lecture's Teaching Policy, or null for a student without a profile. */
export function canvasPolicy(input: ProgressiveLectureInput): TeachingPolicy | null {
  if (!input.studentCard) return null;
  return buildTeachingPolicy(input.studentCard, { learner: input.learner, depth: input.learner ? resolveDepth(input.learner) : null, beginner: input.learnerProfile?.expertise === "beginner" });
}

/**
 * How many boards the plan is told to write: the approved outline's parts, one each (the planner
 * already sized it — a question is 1-2, a topic as many as it contains); with no outline, a ceiling
 * the model plans under. Never a floor: one board is a complete lesson when one board answers it.
 */
/**
 * No refresher boards (owner, 2026-10-18: "I don't want any quick refresher from anywhere"). Every
 * caller still asks here, so this one switch keeps them out of every lecture: the planner is never
 * offered one, and a board it marks as a refresher anyway is taught as an ordinary board (lib/canvas/plan.ts).
 */
export function canvasRefresherAllowed(_input: ProgressiveLectureInput, _knowledge?: PlanningKnowledge): boolean {
  return false;
}

/**
 * A computer-science lesson from a typed prompt (no PDF, video or course behind it; lib/canvas/csLessons.ts):
 * its ladder is compact, one or two boards a new part and ten at most.
 */
export function typedCsLesson(input: ProgressiveLectureInput): boolean {
  if (referenceDocumentOf(input) || strictDocumentOf(input) || videoDocumentOf(input) || curriculumDocumentOf(input)) return false;
  return domainIsCs(input.subjectDomain, [input.topic, input.focus ?? "", ...(input.outline?.subtopics ?? []).map((s) => s.title)].join(" "));
}

/**
 * A COMPUTER-SCIENCE PDF USED AS A REFERENCE (owner, 2026-10-27: a DSA PDF's lecture drew no tree "as in
 * the prompt lec… visuals should be at par with prompt"): its boards get the typed CS pipeline —
 * structures, no free sketches, the CS checks and their retries — with the document's own example and
 * code. Its subject is asked when it is created (app/api/progressive-lectures). Never a strict PDF.
 */
export function referenceCsLesson(input: ProgressiveLectureInput): boolean {
  return Boolean(referenceDocumentOf(input)) && input.subjectDomain === "cs";
}

/**
 * The compact ladder (one or two boards a new part, ten at most): a typed CS lesson, a CS reference PDF,
 * and a question asked of a reference PDF, which stays an answer however much of it is new.
 */
export function compactLadder(input: ProgressiveLectureInput): boolean {
  // A practice test's mistakes lecture: each mistake (a "shaky" part) gets exactly one board.
  if (input.practiceReview) return true;
  return typedCsLesson(input) || referenceCsLesson(input) || Boolean(referenceDocumentOf(input) && input.outline?.scope === "question");
}

/**
 * A REFERENCE PDF'S PARTS CARRY THE STUDENT'S MARKS (owner, 2026-10-27: what the student answers in
 * planning never reached the lecture). The outline planner attaches them, but an outline can arrive
 * without them (the whole PDF's coverage rewrite once dropped every one): the intake's parts are then
 * matched to the approved subtopics here, so the lecture climbs the ladder as a typed prompt's does.
 */
export function withLearnerStatuses(input: ProgressiveLectureInput): ProgressiveLectureInput {
  const parts = input.learner?.parts ?? [];
  if (!referenceDocumentOf(input) || !parts.length || !input.outline?.subtopics.length || isLadder(input.outline.subtopics)) return input;
  return { ...input, outline: { ...input.outline, subtopics: withPartStatuses(input.outline.subtopics, parts, { keepAll: true }) } };
}

export function canvasBoardCount(input: ProgressiveLectureInput): number {
  // A lesson on the concept ladder (lib/canvas/conceptLadder.ts) may take up to its ladder's boards.
  if (isLadder(input.outline?.subtopics)) return ladderBoardBudget(input.outline!.subtopics, compactLadder(input)).max;
  const course = curriculumDocumentOf(input);
  const parts = course && !input.outline ? curriculumParts(course).length : input.outline?.subtopics.filter((s) => s.title.trim()).length ?? 0;
  if (parts > 0) return Math.min(14, parts);
  return 0;
}

/** How long a board's narration runs, at a teacher's ~150 words a minute, plus the pauses. */
export function canvasBoardDurationMs(script: string): number {
  const words = script.split(/\s+/).filter(Boolean).length;
  return Math.round(words * 400 + 3000);
}
