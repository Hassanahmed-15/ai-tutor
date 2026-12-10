import { figureComponent } from "../figures/registry";
import { prettyPowers } from "../text/fit";
import { canvasSentences } from "./plan";
import type { CanvasBoardSpec, CanvasPlanBeat } from "./types";

/**
 * THE BOARD SHOWS WHAT ARIA SAYS, WHEN SHE SAYS IT.
 *
 * The voice is timed exactly — one audio clip per sentence (lib/narrationClock.ts) — but WHEN each
 * thing appears was the board writer's guess, and it guessed wrong a third of the time: measured on
 * 1,769 items of 50 audited lectures (2026-10-17), 49% appeared on the sentence that first names
 * them, 16% before it and 19% after it, and 20% of spoken sentences had nothing on the board at all.
 *
 * This puts every named item on the sentence that first names it, keeps arrows from appearing before
 * what they join, and keeps the pen from pointing at something not yet drawn. Pure.
 */

const STOP = new Set("the a an and or of to in on for with by as at from is are be that this which what will would does do if when it its you your they their them can more less than into only also so because then next there here have has was were been being not but all any each how why about these those such very just like".split(" "));
// A board writes "O₂" and "CO₂" where Aria says "oxygen" and "carbon dioxide" ("O₂ used in respiration" waited a
// sentence past "the body cells use the oxygen for aerobic respiration": heart lecture 3, 2026-12-10).
const norm = (t: string) => t.toLowerCase()
  .replace(/\bco[₂2](?![a-z0-9])/g, "carbon dioxide").replace(/\bo[₂2](?![a-z0-9])/g, "oxygen")
  .replace(/(\d),(\d{3})(?!\d)/g, "$1$2").replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080));
// "arteries" and "artery", "valves" and "valve", "used" and "use" are one word (same lecture: "Blood enters
// arteries" waited two sentences past "force blood into the pulmonary artery and aorta").
const stem = (w: string) => w.replace(/ies$/, "y").replace(/(es|s|ed|ing)$/, "").replace(/e$/, "").slice(0, 6);
function stems(text: string): string[] {
  return [...new Set((norm(text).match(/[a-z]{3,}|\d+(?:\.\d+)?/g) ?? []).filter((w) => !STOP.has(w)).map((w) => (/\d/.test(w) ? w : stem(w))))];
}

/** The sentence that first says most of this text's words; -1 when no sentence does. */
export function firstSentenceNaming(text: string, sentenceStems: Array<Set<string>>, from = 0): number {
  const want = stems(text);
  if (!want.length) return -1;
  // A short name is named only when all of it is said ("sperm duct" is not named by "sperm cells");
  // a longer label or note when two thirds of its words are.
  const find = (need: number) => {
    const at = sentenceStems.slice(from).findIndex((said) => want.filter((w) => said.has(w)).length >= need);
    return at < 0 ? -1 : at + from;
  };
  const strict = find(want.length <= 2 ? want.length : Math.ceil(want.length * 0.67));
  // A longer label Aria paraphrases ("Imposed, unrealistic target" said as "an imposed or unrealistic
  // target") still lands on the sentence that says most of it.
  return strict >= 0 || want.length < 3 ? strict : find(Math.ceil(want.length * 0.5));
}

/** `name` is what the element is called (its label), `text` everything it shows (label and sub-line). */
type Timed = { holder: Record<string, unknown>; text: string; name: string };

/**
 * The first sentence that says a short name (two or three words) with its words together — "the ventricles
 * contract" says "Ventricular contraction"; "the atria contract and push blood into the ventricles" does not
 * (heart lecture, 2026-12-10). -1 when no sentence does, or the name is not two or three words.
 */
function firstSentenceSayingTogether(name: string, sentences: string[]): number {
  const want = stems(name);
  if (want.length < 2 || want.length > 3) return -1;
  // Words said together: one place per word, spanning at most the name's length plus one.
  return sentences.map(orderedStems).findIndex((words) => spanOf(want, words) <= want.length);
}

/** A sentence's content words in the order said (stemmed as `stems` stems them). */
function orderedStems(sentence: string): string[] {
  return (norm(sentence).match(/[a-z]{3,}|\d+(?:\.\d+)?/g) ?? []).filter((w) => !STOP.has(w)).map((w) => (/\d/.test(w) ? w : stem(w)));
}

/** The fewest places between the first and last of these words as said in `words`; Infinity if one is not said. */
function spanOf(want: string[], words: string[]): number {
  const at = want.slice(0, 6).map((w) => words.map((x, i) => (x === w ? i : -1)).filter((i) => i >= 0).slice(0, 6));
  if (!at.length || at.some((list) => !list.length)) return Infinity;
  let best = Infinity;
  const walk = (k: number, lo: number, hi: number): void => {
    if (hi - lo >= best) return;
    if (k === at.length) { best = hi - lo; return; }
    for (const i of at[k]) walk(k + 1, Math.min(lo, i), Math.max(hi, i));
  };
  walk(0, Infinity, -Infinity);
  return best;
}

/** Every element that carries its own sentence and some visible text. */
function timedElements(spec: CanvasBoardSpec): Timed[] {
  const out: Timed[] = [];
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const record = value as Record<string, unknown>;
    const text = ["label", "name", "text", "sub", "detail", "title"].map((k) => (typeof record[k] === "string" ? record[k] : "")).join(" ").trim();
    const name = ["label", "name", "title"].map((k) => (typeof record[k] === "string" ? (record[k] as string).trim() : "")).find(Boolean) ?? "";
    if (typeof record.s === "number" && text) out.push({ holder: record, text, name });
    for (const [key, child] of Object.entries(record)) if (key !== "becomes" && child && typeof child === "object") walk(child);
  };
  walk(spec.notes);
  // Code steps follow the execution order the writer gave; an exam board is timed by its own builder.
  if (spec.stage.kind !== "code" && spec.stage.kind !== "exam") walk(spec.stage);
  return out;
}

/**
 * Re-times the board to its narration. Returns how many elements moved. An element is only moved
 * when a sentence clearly names it; anything Aria never names keeps the writer's timing.
 */
export function alignToNarration(spec: CanvasBoardSpec, beat: Pick<CanvasPlanBeat, "script">): number {
  const sentences = canvasSentences(beat.script);
  if (sentences.length < 2) return 0;
  const said = sentences.map((s) => new Set(stems(s)));
  let moved = 0;
  for (const { holder, text, name } of timedElements(spec)) {
    // A labelled thing appears when its label is said: its sub-line held it back — the heart lecture's
    // "Ventricular contraction / AV closed; semilunar open" card waited from "the ventricles contract"
    // (sentence 2) to the closing example (sentence 12), and "Lungs / oxygen in; CO₂ out" four sentences
    // (live test, 2026-12-10). The whole text still times an element whose label is never said.
    const at = whenSaid(name, text, sentences, said);
    if (at >= 0 && holder.s !== at) { holder.s = at; moved++; }
  }
  // A figure whose shapes move with the narration times its own steps (lib/figures/types.ts
  // timeFromScript), in teaching order — the slide on the sentence that says "rearranging".
  if (spec.stage.kind === "figure") {
    const stage = spec.stage;
    const component = figureComponent(stage.component);
    const timing = component?.timeFromScript?.(sentences, stage.params) ?? {};
    for (const [id, at] of Object.entries(timing)) {
      if (!(at >= 0 && at < sentences.length)) continue;
      const part = stage.parts.find((p) => p.id === id);
      if (part) {
        if (part.s !== at) { part.s = at; moved++; }
      } else {
        const known = component!.parts.find((p) => p.id === id);
        if (known) { stage.parts.push({ id, name: known.name, s: at }); moved++; }
      }
    }
  }
  // An equation builds step by step as Aria works it: each step appears on the sentence that says
  // what it adds (its new terms or numbers), never before the step it follows.
  if (spec.stage.kind === "equation") {
    const text = new Map(spec.stage.tokens.map((t) => [t.id, t.text]));
    const seen = new Set<string>();
    let floor = 0;
    for (const step of [...spec.stage.steps].sort((a, b) => a.s - b.s)) {
      const added = step.order.filter((id) => !seen.has(id)).map((id) => text.get(id) ?? "").join(" ");
      step.order.forEach((id) => seen.add(id));
      const at = firstSentenceNaming(`${added} ${step.caption ?? ""}`, said, floor);
      if (at >= 0 && at !== step.s) { step.s = at; moved++; }
      if (step.s < floor) { step.s = floor; moved++; }
      floor = step.s;
    }
  }
  moved += stepsInOrder(spec, said);
  moved += settleArrows(spec);
  // Something is on the board while the first sentence is spoken.
  const all = timedElements(spec);
  if (all.length && !all.some((e) => (e.holder.s as number) === 0)) {
    const first = all.reduce((a, b) => ((a.holder.s as number) <= (b.holder.s as number) ? a : b));
    first.holder.s = 0;
  }
  return moved + settlePen(spec);
}

/** When a timed element is first said: its label said together, else its label, else all its text; -1 never. */
function whenSaid(name: string, text: string, sentences: string[], said: Array<Set<string>>): number {
  const together = name && name !== text ? firstSentenceSayingTogether(name, sentences) : -1;
  const byName = together >= 0 ? together : name && name !== text ? firstSentenceNaming(name, said) : -1;
  return byName >= 0 ? byName : firstSentenceNaming(text, said);
}

/**
 * A chain's or cycle's steps go up in their order. A step whose name Aria says only in the closing example came
 * after the step it leads to: the heart's "Ventricular systole" card was missing from the three-step cycle for
 * eight sentences, between "Atrial systole" and "Diastole", while Aria explained it as "the ventricles contract"
 * (heart lecture 4, 2026-12-10). Such a step goes on the sentence between its neighbours that says most of it.
 */
function stepsInOrder(spec: CanvasBoardSpec, said: Array<Set<string>>): number {
  if (spec.stage.kind !== "flow" || spec.stage.arrangement === "inputs-core-outputs") return 0;
  const nodes = spec.stage.nodes as Array<{ id: string; s: number; label: string; sub?: string }>;
  const joined = new Set(spec.stage.arrows.map((a) => `${a.from}>${a.to}`));
  let moved = 0;
  for (let k = 1; k < nodes.length - 1; k++) {
    const prev = nodes[k - 1].s, next = nodes[k + 1].s, node = nodes[k];
    // Only steps: arrows run from the step before to this one and on to the next, and those two are in order
    // with room between them (Heart, Lungs and Body are places, not steps).
    if (node.s <= next || prev >= next) continue;
    if (!joined.has(`${nodes[k - 1].id}>${node.id}`) || !joined.has(`${node.id}>${nodes[k + 1].id}`)) continue;
    const want = stems(`${node.label} ${node.sub ?? ""}`);
    // After the step before it when there is room, else with it; never after the step that follows.
    const from = prev < next ? prev + 1 : prev;
    let best = from, bestScore = -1;
    for (let i = from; i <= next; i++) {
      const score = want.filter((w) => said[i]?.has(w)).length;
      if (score > bestScore) { best = i; bestScore = score; }
    }
    node.s = best;
    moved++;
  }
  return moved;
}

/** Arrows with, never before, what they join. Returns how many moved. */
function settleArrows(spec: CanvasBoardSpec): number {
  let moved = 0;
  // An arrow appears with — never before — the later of the two things it joins. An arrow with no words
  // of its own has nothing else to wait for: the writer's guess left a cycle's two unlabelled arrows
  // waiting for the last sentence, long after both ends were said (heart lecture, 2026-12-10).
  if (spec.stage.kind === "flow" || spec.stage.kind === "scene") {
    const nodes = (spec.stage.kind === "flow" ? spec.stage.nodes : spec.stage.items) as Array<{ id: string; s: number }>;
    const at = new Map(nodes.map((n) => [n.id, n.s]));
    for (const arrow of spec.stage.arrows as Array<{ s: number; from: string; to: string; label?: string }>) {
      const ends = Math.max(at.get(arrow.from) ?? 0, at.get(arrow.to) ?? 0);
      // "then" or "next" is no words of its own either (the heart cycle's two "then" arrows waited for the last
      // sentence: heart lecture 4, 2026-12-10).
      const s = stems(arrow.label ?? "").length ? Math.max(arrow.s, ends) : ends;
      if (s !== arrow.s) { arrow.s = s; moved++; }
    }
  }
  return moved;
}

/** The pen never points at something that is not drawn yet. Returns how many cues moved. */
function settlePen(spec: CanvasBoardSpec): number {
  let moved = 0;
  const shownAt = new Map(timedElements(spec).map((e) => [String(e.holder.id ?? ""), e.holder.s as number]));
  for (const cue of spec.cues) {
    const s = cue.target ? shownAt.get(cue.target) : undefined;
    if (s !== undefined && cue.s < s) { cue.s = s; moved++; }
  }
  return moved;
}

/**
 * Once the spoken notes are on the board, nothing else needs pulling onto the first sentence. The diagram is
 * timed before the notes are written, so "something is on the board while the first sentence is spoken" put
 * its first item there: "Lungs" and "Atrial systole" went up a sentence or two before Aria said them (heart
 * lecture, 2026-12-10). With a note on the first sentence, each such item goes back to where it is said.
 */
export function releaseFirstSentence(spec: CanvasBoardSpec, beat: Pick<CanvasPlanBeat, "script">): number {
  if (!spec.notes.some((n) => n.s === 0)) return 0;
  // Stages that time themselves (a figure's steps, working, code, a structure's trace, an exam) keep theirs.
  if (["figure", "equation", "code", "structure", "exam"].includes(spec.stage.kind)) return 0;
  const sentences = canvasSentences(beat.script);
  if (sentences.length < 2) return 0;
  const said = sentences.map((x) => new Set(stems(x)));
  const notes = new Set<unknown>(spec.notes);
  let moved = 0;
  for (const { holder, text, name } of timedElements(spec)) {
    if (notes.has(holder) || holder.s !== 0) continue;
    const at = whenSaid(name, text, sentences, said);
    if (at > 0) { holder.s = at; moved++; }
  }
  return moved ? moved + stepsInOrder(spec, said) + settleArrows(spec) + settlePen(spec) : 0;
}

/** Spoken teaching sentences with nothing about them on the board (not questions, not the reveal's working). */
export function unshownSentences(spec: CanvasBoardSpec, beat: Pick<CanvasPlanBeat, "script">): number[] {
  const sentences = canvasSentences(beat.script);
  const board = timedElements(spec).map((e) => new Set(stems(e.text)));
  if (spec.stage.kind === "code") board.push(new Set(stems(spec.stage.lines.join(" "))));
  if (spec.stage.kind === "equation") board.push(new Set(stems(spec.stage.tokens.map((t) => t.text).join(" "))));
  if (spec.stage.kind === "illustration") board.push(new Set(stems(spec.stage.subject)));
  board.push(new Set(stems(spec.heading)));
  return sentences
    .map((s, i) => ({ i, w: stems(s), q: /[?؟]\s*$/.test(s) }))
    .filter(({ w, q }) => !q && w.length >= 4)
    // Shown when an element shares two of its words, or the sentence says a whole label ("anode").
    .filter(({ w }) => !board.some((b) => { const shared = w.filter((x) => b.has(x)); return shared.length >= Math.min(2, w.length) || (b.size > 0 && b.size <= 3 && [...b].every((x) => w.includes(x)) && [...b].some((x) => x.length >= 5)); }))
    .map(({ i }) => i);
}

/**
 * Each spoken note on the sentence that says it. The planner numbers its notes by position, and its
 * count drifts when a sentence carries two ideas: half the boards of a round ran a sentence late
 * (audit 2026-10-17). A note goes to the sentence sharing most of its words (the planner's sentence
 * breaks a tie), and notes keep their written order.
 */
export function anchorNotes<T extends { text: string; s: number }>(notes: T[], script: string): T[] {
  const sentences = canvasSentences(script);
  const said = sentences.map((x) => new Set(stems(x)));
  const ordered = sentences.map(orderedStems);
  let floor = 0;
  return notes.map((note) => {
    const want = stems(note.text);
    let best = note.s, bestScore = 0, bestSpan = Infinity;
    said.forEach((words, i) => {
      // Within two sentences of the planner's own: a closing summary sentence repeats every idea and
      // pulled all of a board's notes onto itself (live test, 2026-10-17).
      if (i < floor || i > note.s + 2) return;
      const score = want.filter((w) => words.has(w)).length;
      // Further back than two sentences only to a sentence that says two or more words and two thirds of the
      // note: the note writer numbered a whole board three late ("Chambers fill" 6 when Aria says "the
      // chambers fill again" on sentence 3: heart lecture, 2026-12-10). Never before the note written ahead of it.
      if (i < note.s - 2 && !(score >= 2 && score * 3 >= want.length * 2)) return;
      // A tie goes to the sentence that says the words together, then to the first that says them: the
      // planner's own number broke ties before, and it ran late — "Ventricles contract" went up on "close
      // when the ventricles contract" after "Next, the ventricles contract", and "Blood enters ventricles"
      // on "force blood into the artery" after "push blood into the ventricles" (heart lecture 3, 2026-12-10).
      // One shared word is too weak to pick between sentences ("Oxygenated: more O₂" belongs on the sentence that
      // defines it, not the one before that only says "oxygenated"): it keeps the planner's nearest.
      const span = score > 0 ? spanOf(want.filter((w) => words.has(w)), ordered[i]) : Infinity;
      const tieWins = score >= 2 ? span < bestSpan : Math.abs(i - note.s) < Math.abs(best - note.s);
      if (score > bestScore || (score === bestScore && score > 0 && tieWins)) { best = i; bestScore = score; bestSpan = span; }
    });
    // Only a clear match moves a note: one shared word put a note on the last sentence, and every note
    // after it piled onto that sentence too (all thirteen notes of a board on sentence 12).
    const clear = bestScore >= 2 || (bestScore === 1 && want.length <= 2);
    const s = Math.min(Math.max(floor, clear ? best : note.s), Math.max(floor, said.length - 1));
    floor = s;
    return { ...note, text: prettyPowers(note.text), s };
  });
}
