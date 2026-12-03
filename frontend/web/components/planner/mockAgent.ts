/**
 * A SCRIPTED FAKE PLANNER AGENT for /planner-lab (free: no model, no network). It fills the same worksheet the real
 * agent does (docs/chat-planner.md) with a fixed question order, so the lab can walk every client piece:
 *   - a typed lesson ("Photosynthesis for my IGCSE exam"): goal → what you know (multi) → teacher → practice → ready;
 *   - a PDF in reference mode ("teach me from my notes"): upload card → strict/reference → whole or a part → level …;
 *   - practice with an example photo ("questions like my worksheet"): upload card → count → difficulty … → ready.
 * Stateless between turns: what was asked is the first missing thing of the slots it was given, like the server's
 * code-kept worksheet. "Change <thing>: …" clears that slot and reads the rest as its new value. Start now fills
 * defaults. The topic parts and fixtures are lab data only.
 */
import { TEACHERS } from "../../lib/teachers";
import { attachmentKindOf, stripChips } from "./strip";
import type { AttachFn, Attachment, PlannerSlots, PlannerTurnRequest, PlannerTurnResponse, PlannerUi, TurnFn } from "./types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PARTS: Array<[RegExp, string[]]> = [
  [/photosynth/i, ["Light and chlorophyll", "The word and symbol equations", "Limiting factors", "Leaf structure", "Testing a leaf for starch"]],
  [/quadratic/i, ["Factorising", "Completing the square", "The quadratic formula", "Graphs of quadratics"]],
];
function partsFor(slots: PlannerSlots, attachments: Attachment[]): string[] {
  const t = `${slots.topic ?? ""} ${slots.request ?? ""}`;
  for (const [re, parts] of PARTS) if (re.test(t)) return parts;
  const src = attachments.find((a) => a.id === slots.source?.attachmentId);
  if (src?.sections?.length) return src.sections.slice(0, 5);
  return ["The basic idea", "The key words", "How it works", "Worked examples"];
}

type Need = "topic" | "fidelity" | "scope" | "level" | "goal" | "known" | "teacher" | "practice" | "count" | "difficulty";

function needs(slots: PlannerSlots): Need[] {
  const out: Need[] = [];
  if (!slots.topic && !slots.source) out.push("topic");
  if (slots.source && !slots.source.fidelity) out.push("fidelity");
  if (slots.source && !slots.source.scope) out.push("scope");
  if (!slots.level) out.push("level");
  if (!slots.goal) out.push("goal");
  if (!slots.known) out.push("known");
  if (slots.mode === "practice") {
    if (!slots.count) out.push("count");
    if (!slots.difficulty) out.push("difficulty");
  } else if (!slots.practice) out.push("practice");
  if (!slots.teacher) out.push("teacher");
  return out;
}

const LEVELS: Array<[RegExp, string]> = [
  [/igcse/i, "Cambridge IGCSE"],
  [/\bo[ -]?level/i, "Cambridge O Level"],
  [/\ba[ -]?level/i, "Cambridge A Level"],
  [/\bgcse/i, "GCSE"],
  [/universit|undergrad|college/i, "Undergraduate"],
  [/primary|class [1-5]\b/i, "Class 1–5 (primary school)"],
];
function readLevel(t: string): string | undefined {
  return LEVELS.find(([re]) => re.test(t))?.[1];
}
function readGoal(t: string): PlannerSlots["goal"] | undefined {
  if (/exam|test|paper/i.test(t)) return "exam";
  if (/homework|assignment/i.test(t)) return "homework";
  if (/revis/i.test(t)) return "revise";
  if (/curious|fun|interest/i.test(t)) return "curious";
  if (/understand|learn|class|lesson/i.test(t)) return "understand";
  return undefined;
}
function readTeacher(t: string): PlannerSlots["teacher"] | undefined {
  const m = /\b(aria|zara|kai)\b/i.exec(t);
  return m ? (m[1].toLowerCase() as PlannerSlots["teacher"]) : undefined;
}
const wantsUpload = (t: string) => /\b(notes?|pdf|file|slides?|photo|picture|worksheet|my book|like these|like this|from my)\b/i.test(t);

function topicFrom(text: string): string | undefined {
  const t = text
    .replace(/^(can you |please |i want to |i'd like to |help me )?(teach me|learn|practise|practice|explain|revise)( about)?\s*/i, "")
    .replace(/\b(for|in) (my )?(cambridge )?(igcse|gcse|o level|a level|exam|test|homework|class)\b.*$/i, "")
    .replace(/[.?!]+$/, "")
    .trim();
  if (!t || wantsUpload(t)) return undefined;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Apply the student's answer to the thing that was asked; true when it said something usable. */
function apply(need: Need, slots: PlannerSlots, attachments: Attachment[], text: string, choice?: string[]): boolean {
  const c = choice?.[0];
  const v = (c ?? text).trim();
  if (!v) return false;
  switch (need) {
    case "topic": {
      const topic = topicFrom(v);
      if (!topic) return false;
      slots.topic = topic;
      return true;
    }
    case "fidelity":
      if (/strict|exact/i.test(v)) slots.source = { ...slots.source!, fidelity: "strict" };
      else if (/ref/i.test(v)) slots.source = { ...slots.source!, fidelity: "reference" };
      else return false;
      return true;
    case "scope":
      if (/whole|all|everything/i.test(v)) slots.source = { ...slots.source!, scope: { kind: "whole" } };
      else slots.source = { ...slots.source!, scope: { kind: "question", text: v.replace(/^section:/, "") } };
      return true;
    case "level":
      slots.level = readLevel(v) ?? v;
      return true;
    case "goal": {
      const g = (["understand", "exam", "homework", "revise", "curious"] as const).find((x) => x === c) ?? readGoal(v);
      if (!g) return false;
      slots.goal = g;
      return true;
    }
    case "known": {
      const parts = partsFor(slots, attachments);
      const picked = choice ?? [];
      if (picked.includes("__allnew") || /all new|none|nothing|no idea/i.test(text)) {
        slots.known = { allNew: true, parts: parts.map((label) => ({ label, status: "new" })) };
      } else {
        const said = picked.length ? picked : parts.filter((p) => text.toLowerCase().includes(p.toLowerCase().split(" ")[0]));
        slots.known = { allNew: false, parts: parts.map((label) => ({ label, status: said.includes(label) ? "known" : "new" })) };
      }
      return true;
    }
    case "teacher": {
      const t = readTeacher(v);
      if (!t) return false;
      slots.teacher = t;
      return true;
    }
    case "practice":
      if (/none|no\b/i.test(v)) slots.practice = "none";
      else if (/lots|many|loads/i.test(v)) slots.practice = "lots";
      else slots.practice = "some";
      return true;
    case "count": {
      const n = Number(/\d+/.exec(v)?.[0]);
      if (!n) return false;
      slots.count = Math.max(3, Math.min(15, n));
      return true;
    }
    case "difficulty":
      slots.difficulty = /easy/i.test(v) ? "easy" : /hard|tough/i.test(v) ? "hard" : "balanced";
      return true;
  }
}

const THING: Record<string, Need> = {
  topic: "topic", level: "level", goal: "goal", "what you know": "known", teacher: "teacher", practice: "practice",
  source: "fidelity", "number of questions": "count", difficulty: "difficulty",
};
function clearNeed(slots: PlannerSlots, need: Need) {
  if (need === "fidelity" || need === "scope") { if (slots.source) slots.source = { attachmentId: slots.source.attachmentId }; return; }
  delete (slots as Record<string, unknown>)[need];
}

function question(need: Need, slots: PlannerSlots, attachments: Attachment[]): { reply: string; ui?: PlannerUi } {
  const src = attachments.find((a) => a.id === slots.source?.attachmentId);
  switch (need) {
    case "topic":
      return slots.mode === "practice"
        ? { reply: "What topic should the questions be on? If you have questions you like, show me and I'll write new ones in the same style.", ui: { kind: "upload", prompt: "Add a photo or PDF of example questions", accept: ["file", "phone"], purpose: "example-questions" } }
        : { reply: "What would you like to learn? You can also give me your notes or slides and I'll teach from them." };
    case "fidelity":
      return { reply: `I've read ${src?.title ? `“${src.title}”` : "your file"}${src?.pageCount ? ` (${src.pageCount} pages)` : ""}. How should I use it?`, ui: { kind: "options", question: "How should I use it?", options: [{ label: "Teach exactly what it says", description: "Strict: only what is on the pages", value: "strict" }, { label: "Use it as a reference", description: "I can explain more and add examples", value: "reference" }] } };
    case "scope":
      return { reply: "The whole thing, or one part of it?", ui: { kind: "options", question: "Which part?", options: [{ label: "The whole thing", value: "whole" }, ...(src?.sections ?? []).slice(0, 4).map((s) => ({ label: s, value: `section:${s}` }))], allowOther: true } };
    case "level":
      return { reply: "What level are you studying at?", ui: { kind: "options", question: "Your level", options: [{ label: "Cambridge IGCSE" }, { label: "Cambridge O Level" }, { label: "Cambridge A Level" }, { label: "University" }], allowOther: true } };
    case "goal":
      return { reply: "What is this for?", ui: { kind: "options", question: "Your goal", options: [{ label: "An exam coming up", value: "exam" }, { label: "Homework", value: "homework" }, { label: "Understand it properly", value: "understand" }, { label: "Quick revision", value: "revise" }] } };
    case "known":
      return { reply: `Which parts of ${slots.topic ?? "this"} do you already know? Pick any, or say it's all new.`, ui: { kind: "options", question: "What you already know", options: [...partsFor(slots, attachments).map((p) => ({ label: p })), { label: "It's all new", value: "__allnew" }], multi: true, allowOther: true } };
    case "practice":
      return { reply: "How many quick checks would you like along the way?", ui: { kind: "options", question: "Quick checks", options: [{ label: "None", value: "none" }, { label: "Some", description: "One every few boards", value: "some" }, { label: "Lots", description: "Check me often", value: "lots" }] } };
    case "count":
      return { reply: "How many questions should I write?", ui: { kind: "options", question: "Number of questions", options: [{ label: "5" }, { label: "8" }, { label: "12" }], allowOther: true } };
    case "difficulty":
      return { reply: "And how hard?", ui: { kind: "options", question: "Difficulty", options: [{ label: "Easy", value: "easy" }, { label: "Like the real exam", value: "balanced" }, { label: "Hard", value: "hard" }] } };
    case "teacher":
      return { reply: "Last thing: who would you like to learn with?", ui: { kind: "options", question: "Your teacher", options: TEACHERS.map((t) => ({ label: t.name, description: t.trait, value: t.key })) } };
  }
}

function fillDefaults(slots: PlannerSlots, attachments: Attachment[]) {
  if (!slots.topic) slots.topic = attachments.find((a) => a.id === (slots.source?.attachmentId ?? slots.exampleAttachmentId))?.title ?? "Your topic";
  if (slots.source && !slots.source.fidelity) slots.source = { ...slots.source, fidelity: "reference" };
  if (slots.source && !slots.source.scope) slots.source = { ...slots.source, scope: { kind: "whole" } };
  slots.level ??= "Cambridge IGCSE";
  slots.goal ??= "understand";
  slots.known ??= { allNew: true, parts: [] };
  slots.teacher ??= "aria";
  if (slots.mode === "practice") {
    slots.count ??= 6;
    slots.difficulty ??= "balanced";
    slots.styles ??= ["mcq", "short", "worked"];
    if (slots.minutes === undefined) slots.minutes = null;
  } else slots.practice ??= "some";
}

function readyResponse(slots: PlannerSlots, attachments: Attachment[], reply: string): PlannerTurnResponse {
  const summary = stripChips(slots, attachments).map((c) => `${c.label}: ${c.value}`).join(" · ");
  return { reply, ui: { kind: "ready", summary }, slots, missing: [], costUsd: 0 };
}

const ACK = ["Got it.", "Great.", "Thanks.", "Perfect.", "Okay."];

export function mockTurn(req: PlannerTurnRequest): PlannerTurnResponse {
  const slots: PlannerSlots = JSON.parse(JSON.stringify(req.slots));
  const { attachments, message } = req;
  const text = message.text ?? "";
  if (!slots.request && text && !message.choice && !message.startNow) slots.request = text;
  // Infer before asking: the teacher chosen last time (as the server does).
  const remembered = req.rememberedTeacher;
  if (!slots.teacher && (remembered === "aria" || remembered === "zara" || remembered === "kai")) slots.teacher = remembered;

  if (message.startNow) {
    fillDefaults(slots, attachments);
    return readyResponse(slots, attachments, "Starting now. I filled the rest with sensible choices — you can see them in the plan strip.");
  }

  // A new attachment: teaching material or example questions.
  const att = message.attachmentId ? attachments.find((a) => a.id === message.attachmentId) : undefined;
  if (att) {
    if (att.purpose === "example-questions" || (slots.mode === "practice" && att.purpose !== "teach-from" && att.purpose !== "answers")) {
      slots.exampleAttachmentId = att.id;
      slots.topic ??= att.title;
    } else if (att.purpose !== "answers") {
      slots.source = { attachmentId: att.id };
      slots.topic ??= att.title;
    }
  }

  let acked = Boolean(att);
  const change = /^change ([a-z ]+?):\s*([\s\S]*)$/i.exec(text);
  if (change) {
    const need = THING[change[1].toLowerCase().trim()];
    if (need) {
      clearNeed(slots, need);
      if (change[2].trim()) acked = apply(need, slots, attachments, change[2]) || acked;
    }
  } else if (!att && (text || message.choice?.length)) {
    const asked = needs(slots)[0];
    if (asked) acked = apply(asked, slots, attachments, text, message.choice) || acked;
    // Infer before asking: anything else the words already give.
    if (!message.choice) {
      slots.level ??= readLevel(text);
      if (!slots.goal && asked !== "topic") slots.goal = readGoal(text);
      if (asked === "topic") slots.goal ??= /exam|test/i.test(text) ? "exam" : undefined;
      slots.teacher ??= readTeacher(text);
      if (!slots.topic && !slots.source && wantsUpload(text)) {
        return {
          reply: slots.mode === "practice" ? "Sure — show me the questions and I'll write new ones just like them." : "Happy to. Add your notes, slides or a photo of the pages.",
          ui: { kind: "upload", prompt: slots.mode === "practice" ? "Add a photo or PDF of example questions" : "Add your notes or slides", accept: ["file", "phone"], purpose: slots.mode === "practice" ? "example-questions" : "teach-from" },
          slots, missing: needs(slots), costUsd: 0,
        };
      }
    }
  }
  for (const k of Object.keys(slots) as Array<keyof PlannerSlots>) if (slots[k] === undefined) delete slots[k];

  const missing = needs(slots);
  if (!missing.length) return readyResponse(slots, attachments, "That's everything I need. Here's the plan — press Start, or tell me anything to change.");
  const q = question(missing[0], slots, attachments);
  const ack = acked && req.history.length ? `${ACK[req.history.length % ACK.length]} ` : "";
  return { reply: ack + q.reply, ui: q.ui, slots, missing, costUsd: 0 };
}

/** The lab's turn and attach: the scripted agent behind a short "thinking" pause, and a fake upload with progress. */
export function createMockPlanner(opts: { thinkMs?: number; uploadMs?: number } = {}): { turn: TurnFn; attach: AttachFn } {
  const thinkMs = opts.thinkMs ?? 900;
  const uploadMs = opts.uploadMs ?? 1400;
  let n = 0;
  const turn: TurnFn = async (req) => {
    await sleep(thinkMs);
    if (/\bfail\b/i.test(req.message.text)) throw new Error("Aria could not answer (mock failure — type anything else).");
    return mockTurn(req);
  };
  const attach: AttachFn = async (input, options) => {
    for (let i = 1; i <= 7; i++) {
      await sleep(uploadMs / 7);
      options?.onProgress?.(i / 7);
    }
    const id = `att-${++n}`;
    const examples = options?.purpose === "example-questions";
    if (input instanceof File) {
      return examples
        ? { id, kind: attachmentKindOf(input.name, input.type), name: input.name, pageCount: 1, title: "Quadratic equations", sections: ["Q1 Factorise", "Q2 Use the formula", "Q3 Complete the square"], excerpt: "1. Factorise x² + 5x + 6. 2. Solve 2x² − 3x − 4 = 0, giving answers to 2 d.p. 3. Write x² + 6x + 1 in the form (x + a)² + b.", purpose: "example-questions" }
        : { id, kind: attachmentKindOf(input.name, input.type), name: input.name, pageCount: 6, title: "Photosynthesis", sections: ["Chlorophyll and light", "The equation", "Limiting factors", "Leaf adaptations"], excerpt: "Photosynthesis is the process by which green plants make glucose from carbon dioxide and water using light energy…", purpose: options?.purpose ?? "teach-from" };
    }
    if ("photos" in input) return { id, kind: "photos", name: input.name ?? `Photos (${input.photos.length})`, pageCount: input.photos.length, title: "Your photographed pages", sections: input.photos.map((_, i) => `Page ${i + 1}`), excerpt: "", purpose: options?.purpose ?? "teach-from" };
    return { id, kind: "photos", name: input.name ?? `Phone photos (${input.pageCount ?? 2})`, documentId: input.documentId, pageCount: input.pageCount ?? 2, title: examples ? "Quadratic equations" : "Your photographed pages", sections: examples ? ["Q1 Factorise", "Q2 Use the formula"] : ["Page 1", "Page 2"], excerpt: examples ? "1. Factorise x² − 7x + 12. 2. Solve x² + 4x − 1 = 0." : "", purpose: options?.purpose ?? (examples ? "example-questions" : "teach-from") };
  };
  return { turn, attach };
}
