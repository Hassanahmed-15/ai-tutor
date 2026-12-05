import { canvasSentences } from "./plan";
import { runStructure, type DsFrame } from "./structure";
import type { CanvasBoardSpec, DsOp, DsStart } from "./types";

/**
 * THE DRAWING, THE WRITING AND THE VOICE TELL ONE TRACE (hashing lecture, 2026-12-05, board 3 "Quadratic
 * probing spreads the checks"). The notes wrote "49: 9 → 0", but Aria never said 49 and cell 0 stayed
 * empty; she said 69 passed cell 0 (still empty in the drawing) and 69 was only marked at cell 3, never
 * put there. The student: "There is a mismatch between what is shown in the drawing and what is written
 * on the board. It was confusing."
 *
 * A free check (no model) of an ARRAY board that is filled step by step (a hash table, a table being
 * built): the trace lines written on it ("K: a → b → c", "K → c", "K → c; K2 → c2", "->" too), the
 * array's cells as the board draws them, and the narration.
 *   - a key a trace line ends in cell c is put in cell c by a "set" op (the drawing shows it there);
 *   - every cell a trace passes on its way is already full when the key passes it;
 *   - a key a trace line places is one Aria says;
 *   - a key Aria says "enters cell N" (goes into, is stored in, lands in…) is put in cell N.
 * Cell N is the array's N-th cell in the drawing's order (lib/canvas/structure.ts placeStructure numbers
 * array cells 0, 1, 2… left to right in node order). Only clear faults: anything else on the board
 * (tables, graphs, equations, trees, lists, arrays that are searched or sorted) is not checked.
 *
 * Each problem says who can fix it: "stage" (the board writer, by its steps' ops), "voice" (what Aria
 * says, which the board writer cannot change) or "notes" (when a note goes up).
 */
export type TraceFix = "stage" | "voice" | "notes";
export type TraceProblem = {
  kind: "not-placed" | "passes-empty" | "said-not-placed" | "not-said" | "note-order";
  key: string;
  fix: TraceFix;
  text: string;
};

/** One trace line: a key and the cells it checks, the last being where it ends. */
type Trace = { key: string; path: number[]; written: string; s: number };

const ARROW = /\s*(?:→|->|⟶|➝|➔)\s*/;
const HAS_ARROW = /→|->|⟶|➝|➔/;
/** A cell drawn empty ("·" is what the board writer uses for an empty slot). */
const EMPTY_CELL = /^(?:|·|•|∙|\.|-|–|—|_|∅|\?|empty|null|none|nil)$/i;
const NUMBER_KEY = /^-?\d{1,6}$/;
const WORD_KEY = /^[A-Za-z][A-Za-z']{1,7}$/;
/** Names that are pointers or counters, never keys ("lo: 0 → 4" moves a pointer). */
const NOT_KEYS = new Set(["lo", "hi", "low", "high", "mid", "left", "right", "top", "front", "rear", "head", "tail", "ptr", "curr", "cur", "prev", "next", "slow", "fast", "step", "index", "idx", "cell", "slot", "probe", "pos", "start", "end"]);
const POSITION = /^(?:(?:cell|slot|index|bucket|position|pos)\s*)?\[?\s*(\d{1,3})\s*\]?$/i;
/** "The key 89 enters cell 9", "18 is stored in slot 8", "58 lands in cell 2". */
const SAID_PLACED = /\b(-?\d{1,6})\s+(?:then\s+|finally\s+|now\s+)?(?:enters|goes into|is (?:stored|placed|put|inserted|written|saved) (?:in|into|at)|lands (?:in|at)|settles (?:in|at)|ends up (?:in|at))\s+(?:cell|slot|index|bucket|position)\s+(\d{1,3})\b/gi;

const normKey = (v: string): string => {
  const t = v.trim();
  return NUMBER_KEY.test(t) ? String(Number(t)) : t.toLowerCase();
};
const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence that first says the key, or -1: "49" as a number of its own, never inside "149" or "4.9". */
function firstSaid(key: string, sentences: string[]): number {
  const re = NUMBER_KEY.test(key) ? new RegExp(`(?<![\\d.,])${escape(key)}(?!\\d|[.,]\\d)`) : new RegExp(`\\b${escape(key)}\\b`, "i");
  return sentences.findIndex((x) => re.test(x));
}

/**
 * The trace lines in one piece of writing. Without the array's size (a plan's notes), "K → c" counts only
 * when K cannot be a cell number itself ("89 → 9" is key 89 in cell 9; "5 → 6" may be a probe moving on).
 */
function parseTraces(text: string, s: number, cells: number | undefined, wordKeys: Set<string>): Trace[] {
  if (!HAS_ARROW.test(text)) return [];
  const out: Trace[] = [];
  for (const raw of text.split(/[;,]|\s+and\s+/)) {
    const seg = raw.trim().replace(/[.!]+$/, "");
    if (!HAS_ARROW.test(seg)) continue;
    const colon = /^(?:key\s+)?([^:\s]+)\s*:\s*(.+)$/i.exec(seg);
    const parts = colon ? colon[2].split(ARROW) : seg.split(ARROW);
    const keyText = (colon ? colon[1] : parts.shift() ?? "").trim().replace(/^key\s+/i, "");
    const key = NUMBER_KEY.test(keyText) ? normKey(keyText) : WORD_KEY.test(keyText) && !NOT_KEYS.has(keyText.toLowerCase()) && wordKeys.has(keyText.toLowerCase()) ? keyText : null;
    if (!key) continue;
    const path = parts.map((p) => POSITION.exec(p.trim())).map((m) => (m ? Number(m[1]) : NaN));
    if (!path.length || path.some((p) => !Number.isInteger(p))) continue;
    if (cells !== undefined && path.some((p) => p >= cells)) continue;
    // "49: 9 → 0" names its key; "a → b" with no colon is a key only when the key cannot be a cell.
    if (colon && path.length < 2) continue;
    if (!colon && NUMBER_KEY.test(key)) {
      const k = Number(key);
      if (cells !== undefined ? k >= 0 && k < cells : k < 10 || k <= Math.max(...path)) continue;
    }
    out.push({ key, path, written: seg, s });
  }
  return out;
}

/** An array filled step by step, its cells fixed: the only board this check reads. */
function filledArray(spec: CanvasBoardSpec): { start: DsStart; steps: Array<{ s: number; ops?: DsOp[]; note?: string }> } | null {
  const st = spec.stage;
  if ((st.kind !== "structure" && st.kind !== "code") || !st.structure || st.structure.kind !== "array") return null;
  const ops = st.steps.flatMap((x) => x.ops ?? []);
  // Cells that move (a sort's swaps, a removal) are not a table being filled.
  if (ops.some((o) => o.op !== "set" && o.op !== "mark" && o.op !== "point")) return null;
  const fills = st.structure.nodes.some((n) => EMPTY_CELL.test(n.value.trim())) || ops.some((o) => o.op === "set");
  return fills ? { start: st.structure, steps: st.steps } : null;
}

/** Every disagreement between an array trace's drawing, its written trace lines and Aria's words. */
export function traceAgreement(spec: CanvasBoardSpec, script: string): TraceProblem[] {
  const board = filledArray(spec);
  if (!board) return [];
  const { start, steps } = board;
  const { frames, problem } = runStructure(start, steps);
  // A structure that cannot even be run is another gate's fault (lib/canvas/structure.ts).
  if (problem || !frames.length) return [];
  const cells = start.nodes.length;
  const sentences = canvasSentences(script);
  const pointerNames = new Set([...(start.pointers ?? []).map((p) => p.name.toLowerCase()), ...steps.flatMap((x) => (x.ops ?? []).flatMap((o) => (o.op === "point" ? [o.name.toLowerCase()] : [])))]);
  const wordKeys = new Set(
    [...start.nodes.map((n) => n.value), ...steps.flatMap((x) => (x.ops ?? []).flatMap((o) => (o.op === "set" ? [o.value] : [])))]
      .map((v) => v.trim().toLowerCase())
      .filter((v) => WORD_KEY.test(v) && !pointerNames.has(v)),
  );
  const traces = [
    ...spec.notes.flatMap((n) => parseTraces(n.text, n.s, cells, wordKeys)),
    ...steps.flatMap((x) => (x.note ? parseTraces(x.note, x.s, cells, wordKeys) : [])),
  ];
  // A trace written part-way ("69: 9 → 0") and later in full ("69: 9 → 0 → 3") ends where the full one does.
  const prefixOf = (a: number[], b: number[]) => a.length < b.length && a.every((p, i) => p === b[i]);
  const finals = traces.filter((t, i) => !traces.some((u, j) => u.key === t.key && (prefixOf(t.path, u.path) || (j < i && u.path.join() === t.path.join()))));

  const value = (f: DsFrame, cell: number) => f.nodes[cell]?.value?.trim() ?? "";
  const holds = (f: DsFrame, cell: number, key: string) => normKey(value(f, cell)) === normKey(key);
  const idAt = (cell: number) => start.nodes[cell]?.id ?? String(cell);
  // The drawing when a sentence ends: the last step at or before it.
  const frameAt = (s: number) => {
    let at = 0;
    frames.forEach((f, i) => { if (f.s <= s) at = i; });
    return frames[at];
  };
  const out: TraceProblem[] = [];
  const seen = new Set<string>();
  const add = (p: TraceProblem, id: string) => { if (!seen.has(id)) { seen.add(id); out.push(p); } };

  for (const t of finals) {
    const end = t.path[t.path.length - 1];
    const placed = frames.findIndex((f) => holds(f, end, t.key));
    const heard = firstSaid(t.key, sentences);
    if (placed < 0) {
      const elsewhere = frames.flatMap((f) => f.nodes.map((n, i) => (normKey(n.value) === normKey(t.key) ? i : -1))).find((i) => i >= 0 && i !== end);
      add({
        kind: "not-placed", key: t.key, fix: "stage",
        text: `the board writes "${t.written}", so key ${t.key} ends in cell ${end}, but no step puts ${t.key} in cell ${end}${elsewhere !== undefined ? ` (the drawing puts it in cell ${elsewhere})` : ""}: give the step on sentence ${t.s} (where the board writes it) {"op": "set", "id": "${idAt(end)}", "value": "${t.key}"}`,
      }, `placed|${normKey(t.key)}|${end}`);
    }
    // The cells it passes are full by the time it passes them (when it is put down, else when the line is written).
    const when = placed >= 0 ? frames[placed] : frameAt(t.s);
    for (const cell of [...new Set(t.path.slice(0, -1))].filter((c) => c !== end)) {
      const v = value(when, cell);
      if (!EMPTY_CELL.test(v) && !holds(when, cell, t.key)) continue;
      const occupant = finals.find((u) => u !== t && u.key !== t.key && u.path[u.path.length - 1] === cell)?.key;
      add({
        kind: "passes-empty", key: t.key, fix: "stage",
        text: `key ${t.key} passes cell ${cell} on its way to cell ${end} ("${t.written}"), but cell ${cell} is still empty in the drawing then (sentence ${when.s < 0 ? 0 : when.s}); a key only moves on from a FULL cell: ${occupant ? `put ${occupant} in cell ${cell} ({"op": "set", "id": "${idAt(cell)}", "value": "${occupant}"}) on an earlier sentence` : `put the key that fills cell ${cell} there on an earlier sentence`}`,
      }, `passes|${normKey(t.key)}|${cell}`);
    }
    if (heard < 0) {
      add({
        kind: "not-said", key: t.key, fix: "voice",
        text: `the board writes "${t.written}" (key ${t.key} ending in cell ${end}), but Aria never says ${t.key}: the narration must say where ${t.key} goes and why, in its place among the other keys`,
      }, `said|${normKey(t.key)}`);
    }
  }

  // What Aria says is put somewhere is put there.
  sentences.forEach((sentence, i) => {
    for (const m of sentence.matchAll(SAID_PLACED)) {
      const key = normKey(m[1]);
      const cell = Number(m[2]);
      if (cell >= cells || frames.some((f) => holds(f, cell, key))) continue;
      add({
        kind: "said-not-placed", key, fix: "stage",
        text: `Aria says "${m[0].trim()}" (sentence ${i}), but no step puts ${key} in cell ${cell}: give that sentence's step {"op": "set", "id": "${idAt(cell)}", "value": "${key}"}`,
      }, `placed|${key}|${cell}`);
    }
  });

  out.push(...noteOrderProblems(spec.notes, sentences, cells, wordKeys));
  return out;
}

/**
 * NOTES IN THE ORDER SHE SAYS THEM: a worked value ("f(1) = 1") or a trace line written before another
 * note whose content Aria says first. Only notes whose first saying is certain count: a worked value found
 * word for word (spaces aside) in a sentence, a trace line by its key.
 */
function noteOrderProblems(notes: CanvasBoardSpec["notes"], sentences: string[], cells: number, wordKeys: Set<string>): TraceProblem[] {
  const compact = (t: string) => t.toLowerCase().replace(/\s+/g, "").replace(/[−–]/g, "-");
  const saidAt = (text: string): number => {
    const trace = parseTraces(text, 0, cells, wordKeys)[0];
    if (trace) return firstSaid(trace.key, sentences);
    if (HAS_ARROW.test(text) || !/=/.test(text) || !/\d/.test(text) || compact(text).length < 4) return -1;
    return sentences.findIndex((x) => compact(x).includes(compact(text)));
  };
  const timed = notes.map((n, i) => ({ n, i, at: saidAt(n.text) })).filter((x) => x.at >= 0).sort((a, b) => a.n.s - b.n.s || a.i - b.i);
  const out: TraceProblem[] = [];
  for (const a of timed) {
    const b = timed.find((x) => x.n.s > a.n.s && x.at < a.at);
    if (!b) continue;
    out.push({
      kind: "note-order", key: a.n.text, fix: "notes",
      text: `"${a.n.text}" is written on sentence ${a.n.s}, before "${b.n.text}" (sentence ${b.n.s}), but Aria says "${b.n.text}" first (sentence ${b.at}) and "${a.n.text}" only on sentence ${a.at}: each note goes up on the sentence that says it`,
    });
    if (out.length >= 3) break;
  }
  return out;
}

/** The problems as instructions for a rewrite, one line each. */
export function traceAgreementProblems(spec: CanvasBoardSpec, script: string): string[] {
  return traceAgreement(spec, script).map((p) => p.text);
}

/**
 * The board writer's gate (lib/canvas/generate.ts): what is sent back is what the writer can fix — its
 * steps' ops. What Aria says and when a note goes up are not the board writer's to change (the notes
 * column is written from the narration): those are only logged, never a rewrite that cannot fix them.
 */
export function traceGate(spec: CanvasBoardSpec, script: string): { sendBack: string | null; logged: string[] } {
  const all = traceAgreement(spec, script);
  const stage = all.filter((p) => p.fix === "stage");
  return {
    sendBack: stage.length
      ? `the drawing does not do what the board writes and Aria says — fix ALL of these with the steps' ops (the notes and the narration stay as they are): ${stage.map((p, i) => `${i + 1}. ${p.text}`).join(" ")}`
      : null,
    logged: all.filter((p) => p.fix !== "stage").map((p) => p.text),
  };
}

/**
 * A PLANNED BOARD'S TRACE KEYS THAT ARIA NEVER SAYS (before the board is drawn: its planned notes and its
 * narration only). "49: 9 → 0" in the notes of a board whose narration never names 49.
 */
export function unsaidTraceKeys(notes: Array<{ text: string; s?: number }>, script: string): Array<{ key: string; written: string }> {
  const sentences = canvasSentences(script);
  const out: Array<{ key: string; written: string }> = [];
  for (const n of notes) {
    for (const t of parseTraces(n.text, n.s ?? 0, undefined, new Set())) {
      if (out.some((o) => o.key === t.key) || firstSaid(t.key, sentences) >= 0) continue;
      out.push({ key: t.key, written: t.written });
    }
  }
  return out;
}

/** What a board's script repair is asked to add (lib/canvas/progressive.ts repairBoardScripts): each unsaid key, said. */
export function traceVoiceGap(board: string, unsaid: Array<{ key: string; written: string }>): { board: string; missing: string[]; depth: string[] } {
  return {
    board,
    missing: unsaid.map((u) => `key ${u.key}: the board writes "${u.written}" but Aria never says ${u.key} — say, in its place among the other keys, which cells ${u.key} checks and the cell it ends in, and why`),
    depth: ["keep every key, cell and number the narration already has; each board note that traces a key is said by the narration"],
  };
}
