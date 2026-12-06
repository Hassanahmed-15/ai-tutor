/**
 * AFTER THE LECTURE, A CHAT (owner, 2026-12-06): the "Lecture complete — what would you like to do next?" cards are
 * replaced by the planning chat's look. Aria asks whether it all made sense, offers the same next steps as chips, and
 * takes anything the student still wants to know: a question is answered in the chat from what the lecture taught; a
 * new subject, or a big step beyond the lecture, becomes a lesson planned in the usual planning chat.
 *
 * Pure: the scripted steps (what she asks, which chips), the lecture digest the model reads, and the check of the
 * model's reply. The model call is app/api/lesson-wrapup/route.ts; the screen is components/wrapup/WrapUpChat.tsx.
 * Tested in lib/anim/wrapup.test.ts.
 */

/** The end screen's own choices, as chips. Each is a local action: no model call. */
export type WrapUpAction = "next" | "practice" | "deeper" | "replay" | "mindmap" | "summary" | "home";

export type WrapUpOption = { label: string; value: string; description?: string };

/** One part of the lecture, as the chat shows and the model reads it. `index` is the first board of the part. */
export type WrapUpPart = { title: string; index: number; claims: string[]; said: string };

export type WrapUpContext = {
  topic: string;
  parts: WrapUpPart[];
  /** Ended with End lesson before the last board. */
  stoppedAt?: { part: number; of: number } | null;
  /** What the page can do (a chip is offered only when its handler exists). */
  can: Partial<Record<WrapUpAction, boolean>>;
  /** The course's next lesson, when there is one ("Next: Lesson 3 of 5"). */
  nextLabel?: string;
};

/** What the model sends back, checked (lib/wrapup/wrapup.ts cleanWrapUpReply). */
export type WrapUpReply =
  | { kind: "answer"; reply: string; part?: number }
  | { kind: "lesson"; reply: string; lessonTopic: string }
  | { kind: "action"; reply: string; action: WrapUpAction };

export type WrapUpTurnRequest = {
  topic: string;
  parts: WrapUpPart[];
  history: Array<{ role: "student" | "aria"; text: string }>;
  message: string;
  teacher?: string;
};

/* ── the scripted steps ─────────────────────────────────────────────────────────────────────────────────── */

export const CHECK_VALUES = { clear: "all-clear", unclear: "unclear", more: "learn-more" } as const;

/** Her first words: well done, and did it all make sense? */
export function openingLine(ctx: Pick<WrapUpContext, "topic" | "stoppedAt">): string {
  const topic = ctx.topic.trim();
  if (ctx.stoppedAt) {
    return `You stopped at part ${ctx.stoppedAt.part} of ${ctx.stoppedAt.of}${topic ? ` of ${topic}` : ""}. Did everything so far make sense?`;
  }
  return `Nice work, you just finished ${topic || "the lecture"}! Did everything make sense?`;
}

export function understoodOptions(): WrapUpOption[] {
  return [
    { label: "Yes, I understood everything", value: CHECK_VALUES.clear },
    { label: "Some parts weren't clear", value: CHECK_VALUES.unclear },
    { label: "I want to learn more about something", value: CHECK_VALUES.more },
  ];
}

/** The old end screen's choices, in its order, each only when the page can do it. */
export function nextStepOptions(ctx: Pick<WrapUpContext, "can" | "nextLabel">): WrapUpOption[] {
  const out: WrapUpOption[] = [];
  const add = (action: WrapUpAction, label: string, description?: string) => {
    if (ctx.can[action]) out.push({ label, value: `action:${action}`, ...(description ? { description } : {}) });
  };
  add("next", ctx.nextLabel || "Next lesson", "Carry on with the course.");
  add("practice", "Practice sheet", "Six exam-style questions, easy to hard. I mark them.");
  add("deeper", "Go deeper", "A more detailed lesson on this topic.");
  add("replay", "Replay", "Watch this lecture again from the start.");
  add("mindmap", "Mind map");
  add("summary", "One-slide summary");
  add("home", "I'm done for now");
  return out;
}

export function actionOf(value: string): WrapUpAction | null {
  const m = /^action:(next|practice|deeper|replay|mindmap|summary|home)$/.exec(value);
  return m ? (m[1] as WrapUpAction) : null;
}

/** "Which part wasn't clear?": the lecture's parts, as chips (value part:<index>). */
export function partOptions(parts: WrapUpPart[]): WrapUpOption[] {
  return parts.slice(0, 8).map((p) => ({ label: p.title, value: `part:${p.index}` }));
}

export function partOf(value: string, parts: WrapUpPart[]): WrapUpPart | null {
  const m = /^part:(\d+)$/.exec(value);
  if (!m) return null;
  return parts.find((p) => p.index === Number(m[1])) ?? null;
}

/** After an answer: what the student can do with it. */
export function afterAnswerOptions(part?: WrapUpPart | null, lessonTopic?: string): WrapUpOption[] {
  return [
    { label: "Got it, thanks", value: "got-it" },
    ...(part ? [{ label: `Watch "${part.title}" again`, value: `replay:${part.index}` }] : []),
    ...(lessonTopic ? [{ label: "Make a lesson on this", value: `lesson:${lessonTopic}` }] : []),
    { label: "I have another question", value: "another" },
  ];
}

/* ── what the model reads ───────────────────────────────────────────────────────────────────────────────── */

type BeatLike = { title?: string; stepLabel?: string; conceptId?: string; keyClaims?: string[]; script?: string; slideKind?: string };

const PART_SAID = 420;
const DIGEST_MAX = 7000;

/**
 * The lecture's parts from its boards: consecutive boards of one concept (or one title) are one part; each keeps its
 * key claims and the start of what was said. Fix-up and quiz boards add nothing new, so they are left out.
 */
export function lectureParts(beats: BeatLike[]): WrapUpPart[] {
  const parts: WrapUpPart[] = [];
  let key = "";
  beats.forEach((b, i) => {
    const title = clean(b.title) || clean(b.stepLabel);
    if (!title || /quiz|checkpoint/i.test(b.slideKind ?? "")) return;
    const k = b.conceptId || title.toLowerCase();
    const said = clean(b.script);
    const claims = (b.keyClaims ?? []).map(clean).filter(Boolean);
    if (k === key && parts.length) {
      const last = parts[parts.length - 1];
      last.claims.push(...claims.filter((c) => !last.claims.includes(c)));
      if (last.said.length < PART_SAID) last.said = `${last.said} ${said}`.trim().slice(0, PART_SAID);
      return;
    }
    key = k;
    parts.push({ title: title.slice(0, 80), index: i, claims, said: said.slice(0, PART_SAID) });
  });
  return parts;
}

/** The lecture, as the model reads it: each part's title, claims and the start of what Aria said, ≤ 7000 chars. */
export function lectureDigest(parts: WrapUpPart[]): string {
  let out = "";
  for (const [n, p] of parts.entries()) {
    const block = `Part ${n + 1}: ${p.title}\n${p.claims.length ? `Taught: ${p.claims.slice(0, 5).join("; ")}\n` : ""}${p.said ? `Said: ${p.said}\n` : ""}`;
    if (out.length + block.length > DIGEST_MAX) break;
    out += `${block}\n`;
  }
  return out.trim();
}

export function wrapUpSystemPrompt(topic: string, parts: WrapUpPart[], teacher = "Aria"): string {
  return `You are ${teacher}, a friendly teacher. Your student has just finished your lecture on "${topic}". You are now chatting with them after it.

What the lecture taught:
${lectureDigest(parts) || "(no detail kept)"}

Decide what the student's message needs, and reply with JSON only:
- {"kind":"answer","reply":"...","part":N} when they ask a question, say something was unclear, or want a bit more on something. Answer it yourself, right here: plain simple words, short sentences, at most 120 words, a tiny example when it helps, built on what the lecture taught (say "in the lecture we saw…" when it links). Keep exam terms. Never invent facts; if unsure, say so simply. "part" is the 1-based number of the lecture part it is about, or omit it. End with a short check like "Does that make sense?".
- {"kind":"lesson","reply":"...","lessonTopic":"..."} only when they want to learn a whole NEW topic, or something far bigger than a chat answer (a full topic beyond this lecture). "reply" is one or two sentences saying you will plan a lesson on it; "lessonTopic" is a short title in their words.
- {"kind":"action","reply":"...","action":"practice|deeper|replay|mindmap|summary|next|home"} when they ask for one of these: practice questions, a deeper lesson on this same topic, watching the lecture again, the mind map, the one-slide summary, the next lesson, or stopping for now. "reply" is one short sentence.
Write to the student directly. No markdown headings, no bullet lists longer than 4 items, no LaTeX.`;
}

/* ── the model's reply, checked ─────────────────────────────────────────────────────────────────────────── */

const ACTIONS: WrapUpAction[] = ["next", "practice", "deeper", "replay", "mindmap", "summary", "home"];

/** The model's JSON, made safe: a known kind with its fields, else a plain answer from whatever text it gave. */
export function cleanWrapUpReply(raw: unknown, partCount: number): WrapUpReply | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const text = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    try {
      obj = JSON.parse(text);
    } catch {
      return text ? { kind: "answer", reply: text.slice(0, 1500) } : null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const reply = typeof o.reply === "string" ? o.reply.trim().slice(0, 1500) : "";
  if (!reply) return null;
  if (o.kind === "lesson" && typeof o.lessonTopic === "string" && o.lessonTopic.trim()) {
    return { kind: "lesson", reply, lessonTopic: o.lessonTopic.trim().slice(0, 160) };
  }
  if (o.kind === "action" && typeof o.action === "string" && (ACTIONS as string[]).includes(o.action)) {
    return { kind: "action", reply, action: o.action as WrapUpAction };
  }
  const part = typeof o.part === "number" && Number.isInteger(o.part) && o.part >= 1 && o.part <= partCount ? o.part : undefined;
  return { kind: "answer", reply, ...(part ? { part } : {}) };
}

/** The request as the server accepts it: trimmed, bounded, only the fields it reads. */
export function sanitizeWrapUpRequest(raw: unknown): WrapUpTurnRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const message = typeof r.message === "string" ? r.message.trim().slice(0, 2000) : "";
  if (!message) return null;
  const parts = (Array.isArray(r.parts) ? r.parts : []).slice(0, 40).flatMap((p): WrapUpPart[] => {
    if (!p || typeof p !== "object") return [];
    const x = p as Record<string, unknown>;
    const title = typeof x.title === "string" ? x.title.trim().slice(0, 80) : "";
    if (!title) return [];
    return [{
      title,
      index: typeof x.index === "number" && Number.isFinite(x.index) ? Math.max(0, Math.floor(x.index)) : 0,
      claims: (Array.isArray(x.claims) ? x.claims : []).filter((c): c is string => typeof c === "string").map((c) => c.slice(0, 240)).slice(0, 8),
      said: typeof x.said === "string" ? x.said.slice(0, PART_SAID) : "",
    }];
  });
  const history = (Array.isArray(r.history) ? r.history : []).slice(-16).flatMap((h): WrapUpTurnRequest["history"] => {
    if (!h || typeof h !== "object") return [];
    const x = h as Record<string, unknown>;
    return (x.role === "student" || x.role === "aria") && typeof x.text === "string" && x.text.trim()
      ? [{ role: x.role as "student" | "aria", text: x.text.trim().slice(0, 1500) }]
      : [];
  });
  return {
    topic: typeof r.topic === "string" ? r.topic.trim().slice(0, 200) : "",
    parts,
    history,
    message,
    teacher: typeof r.teacher === "string" ? r.teacher.trim().slice(0, 20) : undefined,
  };
}

function clean(s: unknown): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
}
