import "server-only";
import OpenAI from "openai";
import { createOpenAI } from "@/lib/openaiClient";
import { costFor } from "@/lib/modelPricing";
import { getDocumentImages } from "@/lib/pageImageStore";
import { writeIntakeParts } from "@/lib/intakeParts";
import type { StudentCard } from "@/lib/studentCard";
import { EXAMPLE_MARK, type AgentDeps, type AgentMessage, type Complete, type ReadExampleFn, type ToolSpec, type TopicPartsFn } from "./agent";
import { EXCERPT_MAX } from "./worksheet";
import type { Attachment, AttachmentParse } from "./types";

/**
 * The chat planner's real model and server tools (lib/planner/agent.ts takes them injected, so the tests never pay):
 * luna through createOpenAI (spend logged, luna's parameters adapted), the intake's parts (lib/intakeParts.ts), the
 * one-time read of a practice example, and the attachment cache.
 */

export const plannerModel = () => process.env.PLANNER_MODEL ?? "gpt-5.6-luna";

export function plannerClient(): OpenAI {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  return createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

function toOpenAi(messages: AgentMessage[]): OpenAI.Chat.ChatCompletionMessageParam[] {
  return messages.map((m): OpenAI.Chat.ChatCompletionMessageParam => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant") {
      return m.toolCalls?.length
        ? { role: "assistant", content: m.content ?? null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })) }
        : { role: "assistant", content: m.content ?? "" };
    }
    return { role: m.role, content: m.content };
  });
}

/** One luna round with the planner's tools. luna rejects temperature/max_tokens: max_completion_tokens + reasoning_effort. */
export function openAiComplete(client: OpenAI = plannerClient(), model = plannerModel()): Complete {
  return async (messages: AgentMessage[], tools: ToolSpec[]) => {
    const res = await client.chat.completions.create({
      model,
      messages: toOpenAi(messages),
      tools: tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
      tool_choice: "auto",
      max_completion_tokens: 2000,
      // luna refuses function tools with any other reasoning effort on /v1/chat/completions (400, 2026-11-29).
      reasoning_effort: "none",
    } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
    const msg = res.choices[0]?.message;
    const toolCalls = (msg?.tool_calls ?? []).flatMap((c) => (c.type === "function" ? [{ id: c.id, name: c.function.name, arguments: c.function.arguments }] : []));
    return { content: msg?.content ?? null, toolCalls, costUsd: costFor(model, res.usage) };
  };
}

/* ── the attachment cache ───────────────────────────────────────────────────────────────────────────────── */

/**
 * Full parses kept for 30 minutes by attachment id, so the page can build from them (GET /api/planner/attach/[id]).
 * IN MEMORY, like lib/pageImageStore.ts and for the same reason (on globalThis, so every route bundle shares one
 * map): it does not survive a restart and does not span replicas. A miss means the student uploads again; moving it
 * to blob storage is the next step if the planner runs on more than one replica.
 */
export const ATTACHMENT_TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 200;
type Entry = { userId: string; attachment: Attachment; parse: AttachmentParse; createdAt: number };
const KEY = Symbol.for("aria.plannerAttachments");
const g = globalThis as typeof globalThis & { [KEY]?: Map<string, Entry> };
const store: Map<string, Entry> = g[KEY] ?? new Map();
g[KEY] = store;

function evict(now: number) {
  for (const [id, e] of store) if (now - e.createdAt > ATTACHMENT_TTL_MS) store.delete(id);
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
  }
}

export function putAttachment(userId: string, attachment: Attachment, parse: AttachmentParse): void {
  const now = Date.now();
  evict(now);
  store.delete(attachment.id);
  store.set(attachment.id, { userId, attachment, parse, createdAt: now });
}

export function getAttachment(id: string, userId: string): { attachment: Attachment; parse: AttachmentParse } | null {
  const e = store.get(id);
  if (!e || e.userId !== userId) return null;
  if (Date.now() - e.createdAt > ATTACHMENT_TTL_MS) {
    store.delete(id);
    return null;
  }
  return { attachment: e.attachment, parse: e.parse };
}

function updateStoredExcerpt(id: string, userId: string, excerpt: string) {
  const e = store.get(id);
  if (e && e.userId === userId) e.attachment = { ...e.attachment, excerpt };
}

/* ── the server tools ───────────────────────────────────────────────────────────────────────────────────── */

/** topic_parts: the intake's parts (lib/intakeParts.ts) — a teaching file's own sections when the whole file is taught. */
export function topicPartsFor(card: StudentCard | null): TopicPartsFn {
  return async (topic, { request, slots, attachment }) => {
    const scope = slots.source?.attachmentId === attachment?.id ? slots.source?.scope : undefined;
    const question = scope?.kind === "question";
    const documentSummary = attachment ? [attachment.title ? `Title: ${attachment.title}` : "", attachment.sections?.length ? `Sections: ${attachment.sections.join("; ")}` : "", attachment.excerpt ?? ""].filter(Boolean).join("\n") || "(no readable content extracted)" : null;
    return writeIntakeParts({
      topic,
      request: question && scope?.kind === "question" ? scope.text : request,
      card,
      given: attachment && !question ? attachment.sections ?? [] : [],
      documentSummary,
      strict: slots.source?.fidelity === "strict",
      question,
      ...(slots.exam || slots.level ? { level: (slots.exam ?? slots.level)! } : {}),
    });
  };
}

const EXAMPLE_PROMPT = `A student attached these as EXAMPLE QUESTIONS: they want a practice test with questions like them. Read them (the page images and their transcript). Reply in plain text, two parts:
${EXAMPLE_MARK} 2 to 4 sentences on what kind of questions these are: subject and level, the style (multiple choice, short answer, long worked or structured questions, data or diagram questions), command words, how marks are given, and how hard they are.
THE QUESTIONS: each question copied as written (numbers, options and marks kept; a diagram described in one bracketed line). Never answer them.`;

/** Reads a practice example once with one luna call (its page images at low detail, plus its transcript); cached by attachment. */
export function readExampleFor(userId: string, client?: OpenAI, model = plannerModel()): ReadExampleFn {
  return async (attachment) => {
    const cached = getAttachment(attachment.id, userId)?.attachment.excerpt;
    if (cached?.startsWith(EXAMPLE_MARK)) return { excerpt: cached, costUsd: 0 };
    const pages = (getDocumentImages(attachment.documentId)?.pages ?? []).slice(0, 4);
    const transcript = getAttachment(attachment.id, userId)?.parse;
    const words = (transcript?.ocrTranscript || transcript?.fullDocumentText || attachment.excerpt || "").slice(0, 6000);
    if (!pages.length && !words) return { excerpt: "", costUsd: 0 };
    const openai = client ?? plannerClient();
    const content: OpenAI.Chat.ChatCompletionContentPart[] = [
      { type: "text", text: `File: ${attachment.name}${words ? `\n\nTranscript:\n${words}` : ""}` },
      ...pages.map((p) => ({ type: "image_url" as const, image_url: { url: p.dataUrl, detail: "low" as const } })),
    ];
    const res = await openai.chat.completions.create({
      model,
      messages: [{ role: "system", content: EXAMPLE_PROMPT }, { role: "user", content }],
      max_completion_tokens: 2500,
      reasoning_effort: "low",
    } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
    const out = (res.choices[0]?.message?.content ?? "").trim();
    const excerpt = (out.startsWith(EXAMPLE_MARK) ? out : out ? `${EXAMPLE_MARK} ${out}` : "").slice(0, EXCERPT_MAX);
    if (excerpt) updateStoredExcerpt(attachment.id, userId, excerpt);
    return { excerpt, costUsd: costFor(model, res.usage) };
  };
}

/** Everything a real turn needs. */
export function plannerDeps(userId: string, card: StudentCard | null): AgentDeps {
  const client = plannerClient();
  return { complete: openAiComplete(client), topicParts: topicPartsFor(card), readExample: readExampleFor(userId, client) };
}
