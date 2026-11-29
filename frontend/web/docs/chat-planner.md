# Chat planner (owner 2026-11-29)

One agentic, chat-style planner for every way a lesson or a practice test starts: typed prompts, uploaded PDFs, slides and photos (strict and reference modes), and practice questions. The interface is a chatbot like Claude's. The student types or says anything. The agent asks insightful questions, and attachments, the phone QR and answer chips appear inline in the conversation. When the plan is ready, the existing builders run unchanged.

## Owner decisions
- It replaces today's planning cards in every mode, behind a switch: `CHAT_PLANNER=on` (server) and `NEXT_PUBLIC_CHAT_PLANNER=on` (client; in development also `localStorage["aria.chatPlanner"]="on"`). The owner said deploy: since web v154 (2026-11-29) the live build has `NEXT_PUBLIC_CHAT_PLANNER=on`, so the chat is on for everyone and the `localStorage` switch works in development only (QA 2026-11-30 found "off" ignored live: that is by design). Rolling back live means a build with the switch off.
- The model is luna (`gpt-5.6-luna`, `PLANNER_MODEL` overrides it), through `createOpenAI`, so spend is logged.
- The agent decides how long the chat runs, usually 2–5 questions. "Start now" is always visible. Starting early fills any missing must-haves with sensible defaults, and the plan strip shows them.
- These must always be settled before building: (1) level/exam and goal; (2) what the student already knows; (3) teacher, plus how much practice (quick checks) for lessons; (4) the source and how it is used (strict or reference, and the whole thing or a question or part), whenever a file or photo is attached.

## Design (research)
- **The worksheet is kept by code, not by the model.** This is the slot-filling pattern from Google CX and Genie Worksheets. The plan is a typed `PlannerSlots` object. The model only reads what the student says and calls tools that set slots. Code decides what is still missing and refuses `ready` until the must-haves are set or defaulted.
- **Interactive pieces are tools the client renders.** The model calls `ask_student` (chips), `offer_upload` (file or phone QR) and `propose_plan`. The client draws them inline. The student's click, upload or typed text becomes the next user turn (the human-in-the-loop "client tool" pattern).
- **Infer before asking.** Anything already given — in the request, an attachment or the learner profile (student card, teacher, level) — is filled silently and only confirmed in the plan strip.

## Types (lib/planner/types.ts; pure, shared by server, client and tests)
```ts
type PlannerMode = "lesson" | "practice";
type Fidelity = "strict" | "reference";
type Attachment = {
  id: string;                    // client id
  kind: "pdf" | "pptx" | "photos" | "notes";
  name: string;
  documentId?: string;           // page images held server-side (lib/pageImageStore)
  pageCount?: number;
  title?: string;                // what the document is about (from parse)
  sections?: string[];           // its headings / parts, for the agent to talk about
  excerpt?: string;              // ≤ 4000 chars of its text, for the agent
  purpose?: "teach-from" | "example-questions" | "answers"; // what the student said it is for
};
type PlannerSlots = {
  mode: PlannerMode;
  topic?: string;                // the subject's proper name
  request?: string;              // the student's own words, first message
  goal?: "understand" | "exam" | "homework" | "revise" | "curious";
  level?: string;                // "Cambridge IGCSE", "Class 1–5 (primary school)", "Undergraduate"…
  exam?: string;                 // a board/syllabus when named ("Cambridge 0620")
  known?: { allNew: boolean; parts: Array<{ label: string; status: "known" | "shaky" | "new" }> };
  teacher?: "aria" | "zara" | "kai";
  practice?: "none" | "some" | "lots";            // lessons: quick checks
  depth?: "overview" | "balanced" | "deep";
  focus?: string[];              // parts to stress
  style?: "practical" | "conceptual" | "visual" | "mixed";
  code?: string;                 // "none" | language, for code topics
  source?: { attachmentId: string; fidelity?: Fidelity; scope?: { kind: "whole" } | { kind: "question"; text: string } | { kind: "pages"; pages: number[] } };
  // practice tests
  count?: number;                // 3–15
  difficulty?: "easy" | "balanced" | "hard";
  styles?: Array<"mcq" | "short" | "worked">;
  minutes?: number | null;
  exampleAttachmentId?: string;  // "questions like this photo"
  notes?: string[];              // anything else the student asked for, in their words (≤ 8)
};
type PlannerTurnRequest = {
  slots: PlannerSlots;
  attachments: Attachment[];
  history: Array<{ role: "student" | "aria"; text: string }>;   // the visible chat (≤ 24 turns kept)
  message: { text: string; choice?: string[]; attachmentId?: string; startNow?: boolean };
  learner?: unknown;             // learnerBasics from the page (fallback when the profile read is slow)
  rememberedTeacher?: string | null; // ADDED 2026-11-29: voiceChoice() from the browser; filled silently when this server offers it
};
type PlannerUi =
  | { kind: "options"; question: string; options: Array<{ label: string; description?: string; value?: string }>; multi?: boolean; allowOther?: boolean }
  | { kind: "upload"; prompt: string; accept: Array<"file" | "phone">; purpose: Attachment["purpose"] }
  | { kind: "ready"; summary: string };            // the plan is complete: the page builds
type PlannerTurnResponse = {
  reply: string;                 // what Aria says (1–3 short sentences; may end with a question)
  ui?: PlannerUi;                // at most one interactive piece per turn
  slots: PlannerSlots;           // updated (code-validated)
  missing: string[];             // must-haves still open, by name (MustHave)
  costUsd: number;
  attachments?: Attachment[];    // ADDED 2026-11-29: present when the server changed one (a practice example read into its excerpt); the client replaces its list
};
// ADDED 2026-11-29 (lib/planner/types.ts also exports TeacherKey, KnownPart, SourceScopeSlot, PlannerOption, PlannerResult):
type MustHave = "topic" | "level" | "goal" | "known" | "teacher" | "practice" | "source" | "fidelity" | "scope" | "count" | "difficulty";
type AttachmentParse = { sourceDocument: unknown | null; documentId: string | null; ocrTranscript: string; fullDocumentText: string; title: string; pageCount: number };
```

### Contract changes made while building the server (2026-11-29)
- `PlannerTurnRequest.rememberedTeacher` and `PlannerTurnResponse.attachments` (above); both optional.
- `missing` names: `topic` is a must-have too (nothing can be built without it; a teaching file's title fills it on Start now). `level` is met by `level` or `exam`.
- Practice-test must-haves: topic, level/exam, goal, count, difficulty; every attachment must be placed (example questions → `exampleAttachmentId`, material → `source` + `scope`). A practice test does NOT ask what the student knows (the test finds that out; a weak spot they name goes into `focus`), nor a teacher, nor strict/reference (questions from material always stay inside it).
- `ask_student` and `offer_upload` also take `reply` (Aria's bubble, ending with the question); `question`/`prompt` is the short heading of the chips. For `ready`, the model's `summary` becomes `reply`, and `ui.summary` is code's `planSummary` (so the plan shown is always the plan kept).
- A read practice example's `excerpt` starts with `QUESTION STYLE:` (that is how "read once" is known).
- Silently filled by code each turn: the first message as `request`; the profile's level; for lessons the remembered teacher (or the only teacher offered); the only teaching file as `source.attachmentId`; a file sent with purpose `example-questions` as `exampleAttachmentId`.
- After 8 Aria turns the plan is finished with defaults (`ready`); when the model fails, runs out of its 4 rounds or of time, code asks for the first missing must-have itself.
- `POST /api/planner/attach` answers the `Attachment` plus `costUsd`. Multipart may also carry `id`, `purpose`, several JPEG/PNG photos (repeated `file`), or a .txt/.md file (kind `notes`). The JSON form is `{ documentId, captureId?, parse?, name?, id?, purpose? }`: `parse` is the body `/api/capture/[id]/finish` answered (the capture session is deleted on finish, so the server no longer has its text). With `purpose: "example-questions"` the example is read at attach time.

### Contract changes after QA round 2 (2026-11-29)
- `PlannerUi.options.about` (`ChipAbout`: known, teacher, practice, goal, difficulty, count, level, other) and `message.about` + `message.offered`. A tapped chip's answer is saved BY CODE: "known" via `knownFromChips` (tapped = known, the other offered parts new, parts placed from their own words kept), the others via `cleanSlots`. The model's `set_plan known` is ignored on such a turn. "What you know" chips never offer a part already placed (`withoutPlacedParts`).
- The profile's level is applied only after the model (`withProfileLevel`), and `reconcileLevel` drops a profile level the student never said that sits beside an exam they named. `topic_parts` writes the parts at the plan's level (`writeIntakeParts({ level })`).
- luna needs `reasoning_effort: "none"` with function tools on chat completions (400 otherwise); model errors are logged (`[planner] model round failed`).
- LearnPage starts a chat plan one tick late (React's development double mount aborted the outline: "Planning…" forever).

### The old card's questions in the chat (owner 2026-11-29: "ask more questions, exactly the way it used to")
- `lib/planner/card.ts` (pure) keeps a queue in `slots.card` (round-trips through the browser, validated by `cleanCard`). Lesson order = lib/intake.ts cardQuestions: Which one (clarify, ambiguous only) → What you know (parts) → a check on each ticked part (≤ 3, graded by `gradeCheck`: right = known, wrong/not sure = shaky, said back) → Your goal (intent, only when it is not settled) → the topic's teaching questions (+ practice always) → the teacher. Practice order = PracticeExam's steps: level (profile first) → topics → count → difficulty → styles → time. EVERY step is asked (owner 2026-11-29: "exactly the way it was before"); what their words already said is marked "As you said" on its chip (`markSaid`), and typed words at a step are read by the model (a step they answered moves on).
- `lib/planner/cardSources.ts` (server): the SAME writers — plan-lesson modes clarify / intent / teaching over HTTP on this server with the student's cookie, `writeIntakeParts` for the parts, `planOptions` for practice.
- A tapped chip (or words that answer the open question) is saved by code with no model call (~0.3 s a turn). Words that are a change ("Change …") or a question go to the model (`set_plan` only). Strict files ask no card. A reference file's card starts once strict/reference and the part are settled (no teaching questions for a whole file, as startIntake).
- The handoff uses the card's intent brief and `teachingChoices` (LearnPage applyChatPlan).
- Measured (real, QA account): first reply 5–9 s, a meaning re-written ~10 s, every tapped answer 0.3 s; a whole chat costs ~$0.002–0.006. `scripts/qa/.probe/planner-card-walk.mts "<message>" [practice]` walks one.

## Server (lib/planner/*, app/api/planner/turn/route.ts)
- `worksheet.ts`, which is pure:
  - `cleanSlots(raw, prev, attachments?)` validates and merges, keeping valid values only (`null` clears a slot; notes are added to; a source or example must name a known attachment).
  - `missingMustHaves(slots, attachments)` returns the 4 owner must-haves for the mode.
  - `defaultsFor(slots, { rememberedTeacher, learner, attachments, teachers })` fills anything missing on "Start now": the teacher comes from the remembered choice, else aria; practice is "some"; known is `allNew` when no answer was given; strict/reference defaults to reference; practice tests default to 6 questions, balanced, every style, untimed.
  - `planSummary(slots, attachments?)` returns the plan strip text.
  - Handoffs: `toTeachingChoices`, `toBrief`, `toLearnerParts`, `toExamPlan(slots, attachments, fullText?)`, `toSourceScope`; `fallbackQuestion(name, …)` is code's own question for a must-have.
- `agent.ts` runs one turn:
  - The system prompt holds the persona and rules (insightful, warm, short; ask what matters for THIS student and topic; never ask what is known), the current slots, the missing list, the attachment summaries, the learner card (`studentCardFor`) and the remembered teacher.
  - Tools:
    - `set_plan(fields)`: a partial `PlannerSlots`. Server-side; the result is the new missing list.
    - `topic_parts(topic)`: server-side. The topic's 4–6 teachable parts, reusing the intake logic (`/api/plan-lesson` mode `intake`'s function), so "what you know" can be asked with real parts.
    - `ask_student(question, options[], multi?, allowOther?)`: client-rendered; ends the turn.
    - `offer_upload(prompt, accept[], purpose)`: client-rendered; ends the turn.
    - `ready(summary)`: refused by code while `missing` is not empty, and the model is told what is missing.
  - The loop runs at most 4 tool rounds per turn, then returns `{reply, ui, slots, missing}`. On `startNow`, defaults are filled and `ready` is returned without a model call.
  - A practice example photo or PDF is read once, with one luna vision or text call, into `attachment.excerpt`, so the agent and the exam writer know the style of question.
- `route.ts`:
  - `POST /api/planner/turn` takes a `PlannerTurnRequest` and returns a `PlannerTurnResponse`.
  - It is gated by `CHAT_PLANNER=on` (404 otherwise) and `lessonCaller()`.
  - It is bounded at 30 s per turn.
- `POST /api/planner/attach` takes form data `file` (a PDF, PPTX or image) or `{ documentId }` from a phone capture. It returns an `Attachment`: it parses with the existing `/api/parse-pdf` and `/api/parse-pptx` logic (whole document, ≤ 20 pages) and fills title, sections, excerpt and `documentId`. The parsed `sourceDocument` is kept server-side, cached by `attachment.id` for 30 minutes, so the build can use it. `GET /api/planner/attach/[id]` returns the full parse (`{ sourceDocument, documentId, ocrTranscript, fullDocumentText, title, pageCount }`) for the page to build from.

## Client (components/planner/*)
- `ChatPlanner.tsx` takes props `{ mode, initialText?, initialAttachment?, onReady(plan: PlannerResult), onExit }`.
  - The transcript is Aria's and the student's bubbles. Aria's bubble has the small Dot and the teacher's name; her `ui` piece renders under her bubble.
  - The composer has a textarea, a 📎 file button, a 📱 phone button (`PhoneCapturePanel`, purpose `"lesson"` or `"answers"`), the mic (`VoicePromptButton`) and send.
  - The plan strip above the composer shows chips for every set slot. Tapping a chip puts "Change <slot>: " in the box.
  - "Start now" is on the right of the strip.
  - Option chips send `message.choice`. The "Other…" chip focuses the box.
  - It must work at phone width, in dark and light. It has no `globals.css` dependency (component styles or Tailwind only).
- `PlannerResult = { slots: PlannerSlots; attachments: Attachment[]; transcript: string }`, handed to the page.

## Handoffs (unchanged builders; docs/practice-exam.md, LearnPage build)
- **Typed lesson** (no source):
  - Set `briefRef` from `{goal, curriculum: exam ?? level, level}`, `teachingChoicesRef` (practice, depth, focus, style, code as `TeachingChoice`s), the learner profile from `known` (`profileFromIntake`), the voice choice from `teacher`, and `requestTextRef` from `request`.
  - Then call `requestOutline(topic, [])`. The streaming outline appears INSIDE the chat as an "Aria's plan" card, with Start and changes made by chat (`mode:"revise"`), then `build`.
- **Reference source:**
  - Fetch the full parse, then call `applyParsedDocuments`-equivalent state.
  - Set `sourceScopeRef = { fidelity: "reference", breadth }` (whole → `{kind:"whole"}`; question → `{kind:"section", focus}`) and `sourceModeChosenRef = true`.
  - Then call `requestOutline` with the source, which gives the plan card in the chat, then `build(topic, outline, fresh)`.
- **Strict source:** the same state with strict fidelity, then `build(subject, undefined, fresh, [])` (strict has no outline).
- **Practice test:**
  - Build `ExamPlan {topic, level, board: exam, subtopics: focus ?? [], count, mix: from difficulty, styles, minutes}`.
  - Add `source` when there is an example attachment (`kind:"lecture"`, `title`, `text: "Write questions in the style of these examples:\n" + excerpt`) or teaching material.
  - Then show `<PracticeExam preset={{ plan }}>`, which opens at the summary, or start it straight away.

## Rollout steps
1. Server: types, worksheet, agent, routes, unit tests (mocked model).
2. Client `ChatPlanner` plus a free `/planner-lab` page with a mocked turn route.
3. Wire it into LandingPage and LearnPage (typed, PDF and phone, practice) behind the switch. DONE 2026-11-29:
   - `components/planner/switch.ts` `chatPlannerOn()`; LandingPage opens the chat from the box, a dropped/chosen file, the phone's pages, Practice and the practice picker's topics; `planReady` hands a lesson to LearnPage as `PendingBrief.planned`, a test to `PracticeExam` (preset, opens at its summary).
   - LearnPage `startFromChatPlan`: no file → `applyChatPlan` + `requestOutline` (the usual outline screen, not yet inside the chat); a file → GET attach/[id] → `ingestCaptured` → the source-mode screen is answered by an effect (`chatSourceChoiceRef`) → strict builds, reference outlines (startPlanning skips intake prefetch, clarify, intent and the card when `chatPlanRef` is set).
   - Free check: `npx tsx scripts/qa/.probe/chat-planner-e2e.mts` (planner routes mocked, every other POST blocked): typed, strict PDF, reference question and practice all reach their builder with the chat's answers and no old planning calls.
4. Real chats and lessons in every mode, with the owner's spend approval.
