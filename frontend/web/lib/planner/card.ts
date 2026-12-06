/**
 * THE OLD PLANNING CARD, ASKED IN THE CHAT (owner 2026-11-29: "it should ask more questions, exactly the way it used
 * to ask before"). Pure: the queue of questions and what each answer sets. The questions are written by the SAME
 * writers the card used (lib/planner/cardSources.ts): plan-lesson's clarify, intake (lib/intakeParts.ts), intent and
 * teaching modes, and the practice screen's plan options. The order is the card's (lib/intake.ts cardQuestions):
 *   lesson:   which one (ambiguous) → what you know → a check on each ticked part (≤ 3) → your goal → how to teach it
 *             (the topic's own questions; practice always, lib/teachingQuestions.ts) → the teacher (lib/teachers.ts)
 *   practice: level → topics → count → difficulty → styles → time (components/practice/PracticeExam.tsx steps)
 * A practice step their own words already answered ("8 questions") is not asked again (QA: re-asking was a bug).
 * Relative imports only: the tests import this file.
 */
import { ALL_NEW, INTAKE_QUESTION, MAX_INTAKE_CHECKS, NOT_SURE, gradeCheck, typedParts, type IntakePart } from "../intake";
import { practiceValue, teachingChoices, withPracticeQuestion, type TeachingChoice, type TeachingQuestion } from "../teachingQuestions";
import { TEACHERS, TEACHER_QUESTION_ID, teacherQuestion } from "../teachers";
import type { PlanOptions, Style } from "../practice/types";
import type { CardItem, ChipAbout, PlanCard, PlannerOption, PlannerSlots, PlannerUi, TeacherKey } from "./types";
import { knownFromChips, plannerTrait, sameLabel } from "./worksheet";

const norm = (t: string | undefined) => (t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/* ── building ───────────────────────────────────────────────────────────────────────────────────────────── */

export type LessonCardSources = {
  topic: string;
  meaning?: { question: string; options: string[] } | null;
  parts: IntakePart[];
  goal?: { question: string; options: string[] } | null;
  brief?: Record<string, unknown> | null;
};

/** The card's first questions (the teaching questions come later: written while the student answers these). */
export function lessonCard(src: LessonCardSources): PlanCard {
  const pending: CardItem[] = [];
  if (src.meaning && src.meaning.options.length >= 2) {
    pending.push({ id: "meaning", kind: "meaning", question: src.meaning.question, options: src.meaning.options.slice(0, 5).map((label) => ({ label })) });
  }
  if (src.parts.length >= 2) pending.push(partsItem(src.parts));
  if (src.goal && src.goal.options.length >= 2) {
    pending.push({ id: "goal", kind: "goal", question: src.goal.question, options: src.goal.options.slice(0, 5).map((label) => ({ label })) });
  }
  return {
    topic: src.topic,
    pending,
    parts: src.parts.map((p) => ({ label: p.label, ...(p.about ? { about: p.about } : {}), check: p.check })),
    teachingAnswers: {},
    ...(src.brief ? { brief: src.brief } : {}),
    asked: 0,
  };
}

function partsItem(parts: IntakePart[]): CardItem {
  return {
    id: "parts",
    kind: "parts",
    question: INTAKE_QUESTION,
    multi: true,
    options: [...parts.map((p) => ({ label: p.label, ...(p.about ? { description: p.about } : {}) })), { label: ALL_NEW, description: "Your tutor builds every part from the very beginning" }],
  };
}

/**
 * WHAT THEY KNOW, ALREADY SAID IN THE CHAT (e2e, 2026-12-06: with a file attached, Aria asked "What do you know?"
 * from the file's headings, then the card asked "Which parts have you met before?" again — and the parts the student
 * ticked were never checked). The card's own parts question is dropped, and each part the student said they know
 * that has a check gets it, at the front of the queue — as if they had ticked it on the card.
 */
export function withKnownFromChat(card: PlanCard, known: PlannerSlots["known"]): PlanCard {
  if (!known || !card.pending.some((i) => i.kind === "parts")) return card;
  const rest = card.pending.filter((i) => i.kind !== "parts");
  const claimed = known.allNew ? [] : known.parts.filter((p) => p.status === "known").map((p) => p.label);
  const asked = new Set(card.pending.filter((i) => i.kind === "check").map((i) => norm(i.part)));
  const checks: CardItem[] = (card.parts ?? [])
    .filter((p) => p.check && !asked.has(norm(p.label)) && claimed.some((c) => sameLabel(c, p.label)))
    .slice(0, MAX_INTAKE_CHECKS)
    .map((p, i) => ({ id: `check-chat-${i}`, kind: "check" as const, question: p.check!.question, part: p.label, answer: p.check!.answer, options: [...p.check!.options.map((label) => ({ label })), { label: NOT_SURE, description: "No problem: your tutor teaches it properly" }] }));
  return { ...card, pending: [...checks, ...rest] };
}

/** A new meaning ("Which one?") rewrites the parts: the old parts question is replaced in place. */
export function withNewParts(card: PlanCard, parts: IntakePart[], topic: string): PlanCard {
  const pending = card.pending.filter((i) => i.kind !== "parts" && i.kind !== "check");
  if (parts.length >= 2) pending.unshift(partsItem(parts));
  const { missed: _missed, ...rest } = card;
  void _missed;
  return { ...rest, topic, pending, parts: parts.map((p) => ({ label: p.label, ...(p.about ? { about: p.about } : {}), check: p.check })) };
}

/** Are the teaching questions still to be written (the queue has reached them)? */
export function teachingDue(card: PlanCard | undefined): boolean {
  return Boolean(card) && !card!.teaching && !card!.pending.length;
}

/**
 * The topic's teaching questions, the practice question always (lib/teachingQuestions.ts withPracticeQuestion), and
 * "Who would you like to learn with?" last when there are two or more teachers — as the card's withTeacherQuestion.
 */
export function withTeaching(card: PlanCard, asked: TeachingQuestion[], teachers: TeacherKey[], remembered?: string | null): PlanCard {
  const questions = withPracticeQuestion(asked.filter((q) => q.id !== TEACHER_QUESTION_ID));
  if (teachers.length >= 2) {
    const q = teacherQuestion(teachers, remembered ?? null) as TeachingQuestion;
    // "Strict" is the file option's word: Kai is described without it here (lib/planner/worksheet.ts plannerTrait).
    q.options = q.options.map((o) => {
      const t = TEACHERS.find((x) => x.key === o.value);
      return t && o.description ? { ...o, description: o.description.replace(t.trait, plannerTrait(t)) } : o;
    });
    questions.push(q);
  }
  const items: CardItem[] = questions.map((q) => ({
    id: `teach-${q.id}`,
    kind: "teaching",
    question: q.question,
    options: q.options.map((o) => ({ label: o.label, ...(o.description ? { description: o.description } : {}), ...(o.value ? { value: o.value } : {}) })),
    ...(q.multi ? { multi: true } : {}),
    ...(q.id === TEACHER_QUESTION_ID ? { noOther: true } : {}),
    teaching: { id: q.id, kind: q.kind, header: q.header },
  }));
  return {
    ...card,
    pending: [...card.pending, ...items],
    teaching: questions.map((q) => ({ id: q.id, kind: q.kind, header: q.header, question: q.question, options: q.options, ...(q.multi ? { multi: true } : {}) })),
  };
}

const EVERYTHING = "Everything";
const CLASS_LEVELS: PlannerOption[] = [
  { label: "Class 1–5 (primary school)", description: "Simple questions for young children" },
  { label: "Class 6 and above (secondary school)", description: "School-test questions, not one exam board" },
];
const STYLE_LABEL: Record<Style, string> = { mcq: "Multiple choice", short: "Short answers", worked: "Long worked questions" };
const STYLE_HINT: Record<Style, string> = { mcq: "Pick A, B, C or D", short: "A word, a number or a sentence, typed", worked: "Full working on paper, then a photo" };
const DIFFICULTY: Array<PlannerOption & { key: "easy" | "balanced" | "hard" }> = [
  { label: "Mostly easy", description: "Warm up: mostly straightforward questions", key: "easy" },
  { label: "Balanced", description: "Easy, medium and hard, like a real paper", key: "balanced" },
  { label: "Exam-hard", description: "Mostly the questions that separate the top grades", key: "hard" },
];
const cleanLevel = (l: string) => l.replace(/[^\p{Script=Latin}\p{N}\s&()/.,+'’:\-–—·]/gu, "").replace(/\s+/g, " ").trim();

/**
 * The practice screen's six steps, ALL of them, in its order (owner 2026-11-29: "add questions exactly the way it was
 * before"). What their words already said is not skipped but marked on its chip ("As you said", cardUi).
 */
export function practiceCard(topic: string, options: PlanOptions, slots: PlannerSlots, profileLevel?: string): PlanCard {
  const pending: CardItem[] = [];
  // THE STUDENT'S OWN MATERIAL FIRST (owner, 2026-11-30: "add an option that the user can upload or scan a PDF or
  // anything from which those questions shall be made, rather than bombarding them with random questions"). Asked
  // only when no file is attached yet; a file attached is the test's material (agent.ts prefill).
  if (!slots.source && !slots.exampleAttachmentId) {
    pending.push({
      id: "material",
      kind: "material",
      question: "Should the questions come from your own notes or book? Add them and every question will be written from them.",
      noOther: true,
      options: [
        { label: "Upload a file", description: "A PDF, slides or a document", value: "file" },
        { label: "Scan pages with my phone", description: "Photos of your book or notes", value: "phone" },
        { label: "No, just the topic", description: `Questions on ${topic} in general`, value: "none" },
      ],
    });
  }
  {
    const seen = new Set<string>();
    const list = [profileLevel ?? "", ...options.levels.map(cleanLevel)].filter((l) => {
      const k = l.trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    pending.push({ id: "level", kind: "level", question: "Which exam or level is this for?", options: [...list.slice(0, 5).map((label) => ({ label, ...(label === profileLevel ? { description: "From your profile" } : {}) })), ...CLASS_LEVELS.filter((c) => !seen.has(c.label.toLowerCase()))] });
  }
  if (options.subtopics.length) {
    pending.push({ id: "topics", kind: "topics", question: `Which parts of ${topic} should the test cover?`, multi: true, options: [{ label: EVERYTHING, description: `All of ${topic}` }, ...options.subtopics.map((label) => ({ label }))] });
  }
  pending.push({ id: "count", kind: "count", question: "How many questions?", options: [5, 8, 10].map((n) => ({ label: `${n} questions`, value: String(n), ...(n === options.suggestion?.count ? { description: "Aria suggests this" } : {}) })) });
  pending.push({ id: "difficulty", kind: "difficulty", question: "And how hard?", options: DIFFICULTY.map(({ key, ...o }) => ({ ...o, value: key })) });
  pending.push({ id: "styles", kind: "styles", question: "Which kinds of question?", multi: true, options: (Object.keys(STYLE_LABEL) as Style[]).map((s) => ({ label: STYLE_LABEL[s], description: STYLE_HINT[s], value: s })) });
  pending.push({ id: "time", kind: "time", question: "Timed, or at your own pace?", options: [] });
  const s = options.suggestion;
  return { topic, pending, ...(s?.minutes && s.count ? { examMinutes: s.minutes / s.count } : {}), asked: 0 };
}

/** Is this open question one whose answer is a plan value their words can settle (so typed words go to the model)? */
export function slotItem(item: CardItem | undefined): boolean {
  return Boolean(item) && ["count", "difficulty", "styles", "time", "level", "topics"].includes(item!.kind);
}

/* ── asking ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** What each card question settles, as the chips' `about` (QA 2026-11-30: practice and teacher came back "other"). */
function aboutOf(item: CardItem): ChipAbout {
  if (item.kind === "parts") return "known";
  if (item.kind === "goal" || item.kind === "count" || item.kind === "difficulty" || item.kind === "level") return item.kind;
  if (item.teaching?.kind === "practice") return "practice";
  if (item.teaching?.id === TEACHER_QUESTION_ID) return "teacher";
  return "other";
}

/** Parts their own words already placed (known or shaky): never offered again as "what you know" chips. */
function placedParts(slots: PlannerSlots): string[] {
  return (slots.known?.parts ?? []).filter((p) => p.status !== "new").map((p) => p.label);
}

/** The open question as a chat turn: the card's own words, its chips. */
export function cardUi(card: PlanCard, slots: PlannerSlots, opts: { remembered?: string | null } = {}): { question: string; ui: PlannerUi } | null {
  const item = card.pending[0];
  if (!item) return null;
  let options = item.options;
  if (item.kind === "time") {
    const count = slots.count ?? 8;
    const minutes = card.examMinutes ? Math.max(5, Math.round((card.examMinutes * count) / 5) * 5) : Math.max(10, Math.round((count * 3) / 5) * 5);
    options = [{ label: "Untimed", description: "Take as long as you need", value: "untimed" }, { label: `Timed like the exam (${minutes} min)`, description: "A countdown, as in the exam room", value: String(minutes) }];
  }
  if (item.kind === "parts") {
    // "base cases confuse me" is already placed (shaky): not offered as a chip that would make it "known" or "new".
    const placed = placedParts(slots);
    options = options.filter((o) => o.label === ALL_NEW || !placed.some((p) => sameLabel(p, o.label)));
  }
  options = markSaid(item, options, slots, opts);
  return {
    question: item.question,
    ui: { kind: "options", question: headerOf(item), options, ...(item.multi ? { multi: true } : {}), allowOther: !item.noOther, about: aboutOf(item) },
  };
}

const SAID = "As you said";
/**
 * Every question is still asked (owner: exactly as before), but the chip that is what their own words already said is
 * marked "As you said" AND comes first (QA 2026-11-30: "8 questions, hard" tapped through on the first chips became
 * 5 easy ones). A level or count they said that no chip offers is added as its own first chip.
 */
export function markSaid(item: CardItem, options: PlannerOption[], slots: PlannerSlots, opts: { remembered?: string | null } = {}): PlannerOption[] {
  // A remembered teacher is not something they said: its chip already says "your teacher last time" and comes first.
  const teacherSaid = Boolean(slots.teacher) && slots.teacher !== (opts.remembered ?? "").toLowerCase();
  const said = (o: PlannerOption): boolean => {
    const v = (o.value ?? "").toLowerCase();
    switch (item.kind) {
      case "count": return slots.count !== undefined && Number.parseInt(v || o.label, 10) === slots.count;
      case "difficulty": return Boolean(slots.difficulty) && v === slots.difficulty;
      case "styles": return Boolean(slots.styles?.length) && (slots.styles as string[]).includes(v);
      case "time": return slots.minutes === null ? v === "untimed" : slots.minutes !== undefined && v !== "untimed";
      case "level": return Boolean(slots.exam || slots.level) && [slots.exam, slots.level].some((l) => l && norm(l) === norm(o.label));
      case "topics": return Boolean(slots.focus?.length) && slots.focus!.some((f) => norm(f) === norm(o.label));
      case "teaching":
        if (item.teaching?.kind === "practice") return Boolean(slots.practice) && practiceValue(o) === slots.practice;
        if (item.teaching?.id === TEACHER_QUESTION_ID) return teacherSaid && v === slots.teacher;
        return false;
      default: return false;
    }
  };
  let list = options;
  // What they said, offered as a chip when none of the card's chips is it ("for IGCSE", "12 questions").
  if (item.kind === "level") {
    const theirs = slots.exam ?? slots.level;
    if (theirs && !list.some(said)) list = [{ label: theirs.slice(0, 80) }, ...list];
  }
  if (item.kind === "count" && slots.count !== undefined && !list.some(said)) list = [{ label: `${slots.count} questions`, value: String(slots.count) }, ...list];
  const marked = list.map((o) => (said(o) ? { ...o, description: o.description ? `${SAID} · ${o.description}` : SAID } : o));
  return [...marked.filter((o) => o.description?.startsWith(SAID)), ...marked.filter((o) => !o.description?.startsWith(SAID))];
}

function headerOf(item: CardItem): string {
  if (item.teaching?.header) return item.teaching.header;
  return ({ meaning: "Which one", parts: "What you know", check: item.part ? (item.part.length > 16 ? `${item.part.slice(0, 15).trimEnd()}…` : item.part) : "Quick check", goal: "Your goal", level: "Level", topics: "Topics", count: "Questions", difficulty: "Difficulty", styles: "Kinds", time: "Time", teaching: "How to teach", material: "Your material" } as const)[item.kind];
}

/* ── answering ──────────────────────────────────────────────────────────────────────────────────────────── */

export type CardAnswer = {
  slots: PlannerSlots;
  /** What Aria says before the next question ("That's right."). */
  say?: string;
  /** A meaning was chosen: the parts are written again for it. */
  rewriteParts?: string;
  /** The goal was answered: the intent is read again with it (as the card did on submit). */
  rereadIntent?: { question: string; answer: string };
  /** The material step: they will add their pages this way — the chat shows the upload card next. */
  upload?: Array<"file" | "phone">;
};

/** Did this message answer the open question (a chip, or words that are an answer rather than a change or a question)? */
export function answersOpenItem(card: PlanCard | undefined, message: { text: string; choice?: string[] }): boolean {
  const item = card?.pending[0];
  if (!item) return false;
  if (message.choice?.length) return true;
  const t = message.text.trim();
  if (!t || /^change\b/i.test(t) || /\?\s*$/.test(t)) return false;
  // A pick with no "Other" box takes only one of its options.
  return !item.noOther || Boolean(picked(item, [], t).length);
}

/** A time step's chips are built when it is asked, so its stored options are empty: any answer counts. */
export function isTimeItem(item: CardItem | undefined): boolean {
  return item?.kind === "time";
}

/** The options picked, matched by label or value; typed words that name an option count as that option. */
function picked(item: CardItem, choice: string[], text: string): PlannerOption[] {
  const out: PlannerOption[] = [];
  const said = [...choice, ...(choice.length ? [] : [text])].map(norm).filter(Boolean);
  for (const o of item.options) if (said.some((s) => s === norm(o.label) || (o.value && s === norm(o.value)))) out.push(o);
  return out;
}

export function answerCard(slots: PlannerSlots, message: { text: string; choice?: string[] }): CardAnswer {
  const card = slots.card;
  const item = card?.pending[0];
  if (!card || !item) return { slots };
  const choice = message.choice ?? [];
  const text = message.text.trim();
  const chosen = picked(item, choice, text);
  const labels = chosen.length ? chosen.map((o) => o.label) : text ? [text] : choice;
  const rest = card.pending.slice(1);
  let next: PlanCard = { ...card, pending: rest };
  const s: PlannerSlots = { ...slots };
  let say: string | undefined;
  const out: CardAnswer = { slots: s };

  switch (item.kind) {
    case "meaning": {
      const meant = labels[0] ?? text;
      s.topic = meant.slice(0, 120);
      s.notes = [...(s.notes ?? []), `Meaning: ${meant}`].slice(-8);
      out.rewriteParts = meant;
      break;
    }
    case "parts": {
      const placed = placedParts(s);
      // Only the chips shown were offered: a part their words placed was not (cardUi), so it keeps its status.
      const parts = (card.parts ?? []).filter((p) => !placed.some((x) => sameLabel(x, p.label)));
      const offered = parts.map((p) => p.label);
      let ticked: string[];
      if (chosen.length || choice.length) ticked = labels.filter((l) => l !== ALL_NEW);
      else {
        // Typed: the parts it names (lib/intake.ts typedParts), as the card read its Other box.
        const asParts: IntakePart[] = parts.map((p, i) => ({ id: `p${i}`, label: p.label, check: p.check ?? null }));
        const read = typedParts(text, asParts);
        ticked = read.allNew ? [] : read.known.map((id) => asParts.find((p) => p.id === id)?.label ?? "").filter(Boolean);
        if (!read.allNew && !ticked.length) s.notes = [...(s.notes ?? []), `What I know: ${text}`].slice(-8);
      }
      s.known = knownFromChips(s.known, ticked.length ? ticked : [ALL_NEW], offered);
      // A check on each ticked part that has one (lib/intake.ts checksToAsk), right after this question.
      const checks: CardItem[] = parts
        .filter((p) => p.check && ticked.some((t) => norm(t) === norm(p.label)))
        .slice(0, MAX_INTAKE_CHECKS)
        .map((p, i) => ({ id: `check-${i}`, kind: "check" as const, question: p.check!.question, part: p.label, answer: p.check!.answer, options: [...p.check!.options.map((label) => ({ label })), { label: NOT_SURE, description: "No problem: your tutor teaches it properly" }] }));
      next = { ...next, pending: [...checks, ...rest] };
      if (checks.length) say = checks.length === 1 ? "Nice. One quick check on that." : `Nice. ${checks.length} quick checks on those.`;
      break;
    }
    case "check": {
      const options = item.options.filter((o) => o.label !== NOT_SURE).map((o) => o.label);
      const outcome = gradeCheck({ id: item.id, label: item.part ?? "", check: { question: item.question, options, answer: item.answer ?? 0 } }, labels[0] ?? text);
      const status = outcome === "right" ? "known" : "shaky";
      s.known = { allNew: false, parts: (s.known?.parts ?? []).map((p) => (norm(p.label) === norm(item.part) ? { ...p, status } : p)) };
      // A MISSED CHECK SHAPES THE LESSON (owner, 2026-12-06: "focus more on that if the user fails to answer it"): the
      // part is taught in full (shaky, never the known part's one-line recap) and stressed — it joins `focus`, which
      // the reference PDF's emphasis (lib/pdfEmphasis.ts) and a typed lesson's brief and teaching choices read.
      let stressed = false;
      if (outcome !== "right" && item.part) {
        next = { ...next, missed: [...(next.missed ?? []).filter((m) => !sameLabel(m, item.part!)), item.part].slice(-MAX_INTAKE_CHECKS * 2) };
        const focus = s.source?.fidelity === "strict" ? null : focusAfterMiss(s.focus, item.part, (card.parts ?? []).map((p) => p.label));
        if (focus) {
          s.focus = focus;
          stressed = true;
        }
      }
      const extra = stressed ? "I'll give that part extra time." : "I'll go over it.";
      say = outcome === "right" ? "That's right." : outcome === "wrong" ? `Not quite: it's “${options[item.answer ?? 0]}”. ${extra}` : stressed ? "No problem, I'll teach it properly and give it extra time." : "No problem, I'll teach it properly.";
      break;
    }
    case "goal": {
      const answer = labels.join(", ");
      next = { ...next, goalExchange: { question: item.question, answer } };
      if (!s.goal) s.goal = goalOf(answer);
      out.rereadIntent = { question: item.question, answer };
      break;
    }
    case "teaching": {
      next = { ...next, teachingAnswers: { ...(card.teachingAnswers ?? {}), [item.teaching!.id]: labels } };
      if (item.teaching?.kind === "practice") s.practice = practiceValue(chosen[0] ?? { label: text });
      if (item.teaching?.id === TEACHER_QUESTION_ID) {
        const key = (chosen[0]?.value ?? "").toLowerCase();
        if ((["aria", "zara", "kai"] as string[]).includes(key)) {
          s.teacher = key as TeacherKey;
          // Said back (QA 2026-11-29: she repeated her question instead).
          say = `${TEACHERS.find((t) => t.key === key)?.name ?? "Lovely"} it is.`;
        }
      }
      break;
    }
    case "material": {
      const way = chosen[0]?.value ?? (/\b(?:phone|scan|photo|camera)\b/i.test(text) ? "phone" : /\b(?:upload|file|pdf|document|slides?)\b/i.test(text) ? "file" : "none");
      if (way === "file" || way === "phone") out.upload = [way];
      break;
    }
    case "level":
      s.level = labels[0]?.slice(0, 80) ?? s.level;
      break;
    case "topics":
      s.focus = labels.some((l) => norm(l) === norm(EVERYTHING)) ? [] : labels.slice(0, 6);
      if (!s.focus.length) delete s.focus;
      break;
    case "count": {
      const n = Number.parseInt(chosen[0]?.value ?? labels[0] ?? "", 10);
      if (Number.isFinite(n)) s.count = Math.max(3, Math.min(15, n));
      break;
    }
    case "difficulty": {
      const key = DIFFICULTY.find((d) => norm(d.label) === norm(labels[0]) || d.key === chosen[0]?.value)?.key;
      s.difficulty = key ?? (/hard/i.test(text) ? "hard" : /easy/i.test(text) ? "easy" : "balanced");
      break;
    }
    case "styles": {
      const keys = chosen.map((o) => o.value).filter((v): v is Style => v === "mcq" || v === "short" || v === "worked");
      s.styles = keys.length ? keys : (Object.keys(STYLE_LABEL) as Style[]);
      break;
    }
    case "time": {
      // Its chips are built when it is asked (cardUi), so the tapped value is the minutes, or "untimed".
      const n = Number.parseInt(choice[0] ?? (/(\d+)\s*min/i.exec(text)?.[1] ?? ""), 10);
      s.minutes = Number.isFinite(n) && n > 0 ? n : null;
      break;
    }
  }
  s.card = { ...next, asked: card.asked + 1 };
  out.slots = s;
  if (say) out.say = say;
  return out;
}

function goalOf(answer: string): PlannerSlots["goal"] {
  const a = answer.toLowerCase();
  if (/\b(exam|test|paper|grade|marks?)\b/.test(a)) return "exam";
  if (/\b(revis|recap|refresh)/.test(a)) return "revise";
  if (/\b(homework|assignment|coursework|project)\b/.test(a)) return "homework";
  if (/\b(curious|interest|fun|for myself)\b/.test(a)) return "curious";
  return "understand";
}

/**
 * At most this many focus items take a missed part: the reference emphasis (lib/pdfEmphasis.ts MAX_EMPHASIS) and the
 * teaching choices (lib/teachingQuestions.ts teachingSettings) read five.
 */
export const CHECK_FOCUS_MAX = 5;

/**
 * The focus with a missed part added, or null when it is not added: already there, the focus is full, or it would
 * then stress EVERY part of the lesson — emphasis is relative to the other parts, so stressing all is stressing none.
 * (When every ticked part was missed but other parts are left, they are all added.)
 */
export function focusAfterMiss(focus: string[] | undefined, part: string, parts: string[]): string[] | null {
  const list = focus ?? [];
  const label = part.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!label || list.some((f) => sameLabel(f, label)) || list.length >= CHECK_FOCUS_MAX) return null;
  const next = [...list, label];
  if (parts.length >= 1 && parts.every((p) => next.some((f) => sameLabel(f, p)))) return null;
  return next;
}

/**
 * Strict teaching never changes (owner): a missed check's part leaves `focus` once the file is to be taught strictly
 * (fidelity may be settled after the checks). The part stays shaky. Everything else is returned as it was.
 */
export function withoutStrictCheckFocus(slots: PlannerSlots): PlannerSlots {
  const missed = slots.card?.missed ?? [];
  if (slots.source?.fidelity !== "strict" || !missed.length || !slots.focus?.length) return slots;
  const focus = slots.focus.filter((f) => !missed.some((m) => sameLabel(m, f)));
  if (focus.length === slots.focus.length) return slots;
  const out: PlannerSlots = { ...slots, focus };
  if (!focus.length) delete out.focus;
  return out;
}

/** The intent's brief goal as the plan's goal (when no goal question was asked: the request said it). */
export function goalFromBrief(brief: Record<string, unknown> | null | undefined): PlannerSlots["goal"] | undefined {
  const g = brief?.goal;
  return g === "exam" ? "exam" : g === "understand" || g === "question" ? "understand" : undefined;
}

/** How they want it taught, exactly as the card handed it on (lib/teachingQuestions.ts teachingChoices). */
export function cardTeachingChoices(card: PlanCard | undefined): TeachingChoice[] | null {
  if (!card?.teaching?.length) return null;
  return teachingChoices(card.teaching as TeachingQuestion[], card.teachingAnswers ?? {});
}

/* ── validation (the card round-trips through the browser) ──────────────────────────────────────────────── */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const KINDS = ["meaning", "parts", "check", "goal", "teaching", "level", "topics", "count", "difficulty", "styles", "time", "material"] as const;

function cleanOptions(v: unknown): PlannerOption[] {
  return (Array.isArray(v) ? v : []).filter(isRec).slice(0, 12).flatMap((o) => {
    const label = str(o.label, 160);
    if (!label) return [];
    const description = str(o.description, 200);
    const value = str(o.value, 200);
    return [{ label, ...(description ? { description } : {}), ...(value ? { value } : {}) }];
  });
}

/** `slots.partChecks` as it comes back from the browser: label + a well-formed check, at most 8 (the model never sets it). */
export function cleanPartChecks(raw: unknown): NonNullable<PlannerSlots["partChecks"]> {
  if (!Array.isArray(raw)) return [];
  const out: NonNullable<PlannerSlots["partChecks"]> = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const { label, check } = r as { label?: unknown; check?: unknown };
    const c = check && typeof check === "object" ? (check as { question?: unknown; options?: unknown; answer?: unknown }) : null;
    if (typeof label !== "string" || !label.trim() || !c || typeof c.question !== "string" || !Array.isArray(c.options)) continue;
    const options = c.options.filter((o): o is string => typeof o === "string" && Boolean(o.trim())).map((o) => o.slice(0, 120)).slice(0, 4);
    const answer = Number(c.answer);
    if (options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) continue;
    out.push({ label: label.slice(0, 160), check: { question: c.question.slice(0, 300), options, answer } });
    if (out.length >= 8) break;
  }
  return out;
}

export function cleanCard(raw: unknown): PlanCard | undefined {
  if (!isRec(raw)) return undefined;
  const pending: CardItem[] = (Array.isArray(raw.pending) ? raw.pending : []).filter(isRec).slice(0, 20).flatMap((i): CardItem[] => {
    const kind = (KINDS as readonly string[]).includes(String(i.kind)) ? (i.kind as CardItem["kind"]) : null;
    const question = str(i.question, 400);
    if (!kind || !question) return [];
    const t = isRec(i.teaching) ? { id: str(i.teaching.id, 60), kind: str(i.teaching.kind, 20), header: str(i.teaching.header, 40) } : undefined;
    return [{
      id: str(i.id, 60) || kind,
      kind,
      question,
      options: cleanOptions(i.options),
      ...(i.multi === true ? { multi: true } : {}),
      ...(i.noOther === true ? { noOther: true } : {}),
      ...(str(i.part, 160) ? { part: str(i.part, 160) } : {}),
      ...(typeof i.answer === "number" && Number.isInteger(i.answer) ? { answer: i.answer } : {}),
      ...(t?.id ? { teaching: t } : {}),
    }];
  });
  const parts = (Array.isArray(raw.parts) ? raw.parts : []).filter(isRec).slice(0, 12).flatMap((p) => {
    const label = str(p.label, 160);
    if (!label) return [];
    const c = isRec(p.check) ? p.check : null;
    const check = c && str(c.question, 400) && Array.isArray(c.options) && typeof c.answer === "number"
      ? { question: str(c.question, 400), options: c.options.map((o) => str(o, 200)).filter(Boolean).slice(0, 6), answer: c.answer }
      : null;
    return [{ label, ...(str(p.about, 200) ? { about: str(p.about, 200) } : {}), check }];
  });
  const answers: Record<string, string[]> = {};
  if (isRec(raw.teachingAnswers)) for (const [k, v] of Object.entries(raw.teachingAnswers).slice(0, 10)) if (Array.isArray(v)) answers[k.slice(0, 60)] = v.map((x) => str(x, 300)).filter(Boolean).slice(0, 8);
  const teaching = Array.isArray(raw.teaching)
    ? raw.teaching.filter(isRec).slice(0, 8).flatMap((q) => (str(q.id, 60) && str(q.question, 400) ? [{ id: str(q.id, 60), kind: str(q.kind, 20) || "other", header: str(q.header, 40), question: str(q.question, 400), options: cleanOptions(q.options), ...(q.multi === true ? { multi: true } : {}) }] : []))
    : undefined;
  const goal = isRec(raw.goalExchange) && str(raw.goalExchange.question, 300) ? { question: str(raw.goalExchange.question, 300), answer: str(raw.goalExchange.answer, 400) } : undefined;
  const missed = Array.isArray(raw.missed) ? raw.missed.map((m) => str(m, 160)).filter(Boolean).slice(0, MAX_INTAKE_CHECKS * 2) : [];
  return {
    topic: str(raw.topic, 200),
    pending,
    ...(parts.length ? { parts } : {}),
    ...(missed.length ? { missed } : {}),
    teachingAnswers: answers,
    ...(teaching ? { teaching } : {}),
    ...(isRec(raw.brief) ? { brief: raw.brief } : {}),
    ...(goal ? { goalExchange: goal } : {}),
    ...(typeof raw.examMinutes === "number" && raw.examMinutes > 0 ? { examMinutes: raw.examMinutes } : {}),
    asked: typeof raw.asked === "number" ? Math.max(0, Math.min(40, Math.floor(raw.asked))) : 0,
  };
}
