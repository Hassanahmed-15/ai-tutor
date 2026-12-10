import test from "node:test";
import assert from "node:assert/strict";
import type OpenAI from "openai";
import { directBoards, readChoice } from "../canvas/boardDirector";
import type { CanvasPlanBeat, CanvasStage } from "../canvas/types";

/* The board director (owner, 2026-12-10): one call chooses every board's template; code keeps it lawful. */

const beat = (id: string, title: string, stage: CanvasStage, script = `${title}.`): CanvasPlanBeat => ({ id, title, stage, script, brief: title, objects: [] }) as unknown as CanvasPlanBeat;
const fake = (reply: unknown, seen: string[] = []) => ({
  chat: { completions: { create: async (body: { messages: Array<{ content: string }> }) => { seen.push(body.messages.map((m) => m.content).join("\n")); return { choices: [{ message: { content: JSON.stringify(reply) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }; } } },
}) as unknown as OpenAI;
const failing = { chat: { completions: { create: async () => { throw new Error("network down"); } } } } as unknown as OpenAI;

const lecture = [
  beat("b1", "Life in the trenches", "illustration"),
  beat("b2", "How the war began", "flow"),
  beat("b3", "Key dates", "flow", "It began in 1914. The Somme came in 1916. America joined in 1917. It ended in 1918."),
  beat("b4", "Binary search in Python", "code"),
];

test("each board gets the template chosen for it; a picture board's brief asks for its composition", async () => {
  const seen: string[] = [];
  const { beats, log } = await directBoards(fake({ boards: [
    { id: "b1", template: "opener", why: "sets the scene", subtitle: "Wet, cold and dangerous" },
    { id: "b2", template: "drawn", why: "a chain of causes" },
    { id: "b3", template: "timeline", events: [{ date: "1914", label: "War begins" }, { date: "1916", label: "The Somme" }, { date: "1917", label: "America joins" }] },
    { id: "b4", template: "key-idea", lines: ["x"], marks: [] },
  ] }, seen), "World War One", lecture);
  assert.deepEqual(beats.map((b) => b.boardTemplate?.kind ?? "-"), ["opener", "drawn", "timeline", "-"]);
  assert.match(beats[0].brief ?? "", /space along the lower left for a title/);
  assert.match(log, /#b4 key-idea: not for a code board/);
  // Each board is offered only the templates it may use.
  assert.match(seen[0], /id: b4[\s\S]*may use: standard/);
  assert.match(seen[0], /id: b1[\s\S]*may use: drawn-on, opener, callouts, standard/);
});

test("replies are read strictly: unknown templates and empty content are standard", () => {
  assert.equal(readChoice({ template: "fireworks" }), null);
  assert.equal(readChoice({ template: "standard" }), null);
  assert.equal(readChoice({ template: "opener" }), null, "an opener needs its line");
  assert.equal(readChoice({ template: "quote", text: "words" }), null, "a quote needs who said it");
  assert.deepEqual(readChoice({ template: "big-number", said: "100,000", label: "beats a day", why: "scale" }), { kind: "big-number", said: "100,000", label: "beats a day", why: "scale" });
  const k = readChoice({ template: "key-idea", lines: ["Left ventricle:", "thickest wall"], marks: [{ phrase: "thickest wall", style: "circle" }, { nope: 1 }] });
  assert.deepEqual(k, { kind: "key-idea", lines: ["Left ventricle:", "thickest wall"], marks: [{ phrase: "thickest wall", style: "circle" }] });
});

test("fails open: an error leaves every board as planned", async () => {
  const { beats, log } = await directBoards(failing, "x", lecture);
  assert.deepEqual(beats, lecture);
  assert.match(log, /director failed/);
});
