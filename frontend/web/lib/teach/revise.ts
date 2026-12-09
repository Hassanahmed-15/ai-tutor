import "server-only";
import type OpenAI from "openai";
import { plannerClient, plannerModel } from "@/lib/planner/server";
import { cleanRevision, type BoardRevision } from "./types";

/**
 * A board's words revised for the teacher's instruction (one luna call, < 1¢): the title, what Aria says, what the
 * board shows, and the notes written as each sentence is said. Only what the instruction asks changes. A lesson made
 * strictly from the teacher's pages gets no new facts unless the teacher supplies them in the instruction.
 */
export async function reviseBoard(before: BoardRevision, instruction: string, opts: { topic: string; strict: boolean }): Promise<BoardRevision> {
  const system = `You revise ONE board of a lesson that a teacher will give their class. The lesson is "${opts.topic}".
The board has: "title"; "script" (exactly what the teacher's voice says, plain spoken sentences); "brief" (what the board shows and draws); "boardNotes" (short phrases written on the board, each with "s", the 0-based index of the script sentence that says it).
Apply the teacher's instruction and return JSON only: {"title","script","brief","boardNotes"}.
Rules:
- Change only what the instruction asks. Keep everything else word for word.
- If the instruction is only about the look (a picture, layout, colours, size, position), keep the script and notes as they are and put the change in "brief".
- Simple, clear words; keep exam terms. Every note must be said in its sentence.
${opts.strict ? "- This lesson is taught strictly from the teacher's own pages: add no facts, numbers or examples that are not already on the board, unless the teacher gives them in the instruction." : "- You may add accurate explanation or examples when asked."}`;
  const res = await plannerClient().chat.completions.create({
    model: plannerModel(),
    messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify({ board: before, instruction }) }],
    response_format: { type: "json_object" },
    max_completion_tokens: 2500,
    reasoning_effort: "low",
  } as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
  let parsed: unknown = null;
  try { parsed = JSON.parse(res.choices[0]?.message?.content ?? ""); } catch { parsed = null; }
  const revised = cleanRevision(parsed, before);
  if (!revised) throw new Error("The change could not be written. Please say it another way.");
  return revised;
}
