import { nameAt } from "../anim/visualTemplates";
import { splitNarrationSentences } from "../narrationText";
import type { BoardTemplate, BoardTemplateChoice, BoardTemplateKind, CanvasBoardSpec, CanvasNote, CanvasPlanBeat, PictureMotion, TemplateMoment } from "./types";

/**
 * BOARD TEMPLATES, the rules (owner, 2026-12-10: "implement all these … with an agent deciding which one to choose in
 * any situation"). How a whole board is composed and revealed — not only how its picture moves:
 *
 *   1 drawn       Drawn as spoken: each part of a diagram appears, drawn by the pen, as its name is said.
 *   2 drawn-on    Picture drawn on: the picture's ink outlines first, each named part coloured in, then the rest.
 *   3 opener      Full-screen scene opener: the picture fills the board, the title and one line on a dark gradient.
 *   4 callouts    Full-screen picture with callouts: the named part lit, its card popping up.
 *   5 key-idea    One short claim; its key phrases underlined or circled as they are said.
 *   6 timeline    A line drawn across; each event appears as its date is said.
 *   7 big-number  One number counting up as it is said, its working written under it.
 *   8 quote       A source's words written as they are read, then who said them.
 *
 * The board director (lib/canvas/boardDirector.ts) chooses; THIS FILE decides what may be chosen (by the board's kind,
 * limits per lecture, never twice in a row), and turns a choice into a timed template on the board's FINAL script —
 * every date, number, quote and phrase must be in what Aria says, or the board is drawn as before. Research behind the
 * rules: docs/dynamic-visuals-research.md and the board-templates page (2026-12-10).
 *
 * Pure: no I/O, so it is unit-tested directly (lib/anim/boardTemplates.test.ts).
 */

/** On unless BOARD_TEMPLATES=off (then every board is drawn as its stage draws it, as before). */
export function boardTemplatesOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.BOARD_TEMPLATES !== "off";
}

export const BOARD_TEMPLATE_KINDS: readonly BoardTemplateKind[] = ["drawn", "drawn-on", "opener", "callouts", "key-idea", "timeline", "big-number", "quote"];
export const PICTURE_TEMPLATES: ReadonlySet<BoardTemplateKind> = new Set(["drawn-on", "opener", "callouts"]);
export const CONTENT_TEMPLATES: ReadonlySet<BoardTemplateKind> = new Set(["key-idea", "timeline", "big-number", "quote"]);

export function isBoardTemplateKind(v: unknown): v is BoardTemplateKind {
  return typeof v === "string" && (BOARD_TEMPLATE_KINDS as readonly string[]).includes(v);
}

/** What the director reads about each template: what the student sees, when to use it, when not. */
export const TEMPLATE_INFO: Record<BoardTemplateKind, { name: string; look: string; useWhen: string; avoidWhen: string }> = {
  drawn: {
    name: "Drawn as spoken",
    look: "the board's diagram is drawn by Aria's pen, each box, arrow and label as she names it",
    useWhen: "a process, cycle, cause and effect or structure drawn as a diagram (flow, figure, diagram, compare, scene, sequence, states boards)",
    avoidWhen: "pictures, equations, graphs, code",
  },
  "drawn-on": {
    name: "Picture drawn on",
    look: "the picture is sketched in ink outlines first, then each part is coloured in as it is named, then labelled",
    useWhen: "a picture board about the PARTS of one thing (anatomy, a cell, a machine, a structure) for a learner seeing it for the first time",
    avoidWhen: "a scene or event (a battle, a street), or a picture with nothing to name",
  },
  opener: {
    name: "Full-screen scene opener",
    look: "the picture fills the whole board with a slow drift; only the title and one short line sit on it",
    useWhen: "the FIRST picture board of the lecture (board 1 or 2), or the first board of a new part of it, when it is a picture of a scene, place or event that sets the scene",
    avoidWhen: "any board that teaches detail; never later boards in a row",
  },
  callouts: {
    name: "Full-screen picture with callouts",
    look: "the picture fills the board; as each part is named it is lit and a card with its name and note pops up",
    useWhen: "a picture board where seeing the thing IS the lesson and the narration names several of its parts (a trench, a volcano, a cell, a machine)",
    avoidWhen: "a picture with fewer than two parts to name",
  },
  "key-idea": {
    name: "Key idea",
    look: "one short claim in big type (2 to 3 short lines); Aria's pen underlines or circles its key phrases as she says them",
    useWhen: "the board's point is one claim, definition or takeaway, or it sums up a section",
    avoidWhen: "boards that need their diagram, steps or comparison; more than one in four boards",
  },
  timeline: {
    name: "Timeline",
    look: "a line is drawn across the board; each event appears on it as its date is said",
    useWhen: "the narration gives three or more DATED events in order (history, discoveries)",
    avoidWhen: "steps without dates",
  },
  "big-number": {
    name: "Big number",
    look: "one huge number counts up as it is said, a line of context under it, and the working written by the pen",
    useWhen: "the board's point is one striking quantity (a scale, a rate, a total) that the narration states",
    avoidWhen: "a number the student must calculate; more than one number to compare",
  },
  quote: {
    name: "Source or quote card",
    look: "a quotation written out by hand as Aria reads it, then who said it and when",
    useWhen: "the narration reads out a real quotation, primary source or the wording of a law, word for word, and says who said it",
    avoidWhen: "paraphrase, or a quote the narration does not read out",
  },
};

/** Stages whose drawing the pen can draw element by element as each is named. */
export const DRAWABLE_STAGES: ReadonlySet<string> = new Set(["flow", "figure", "diagram", "scene", "compare", "sequence", "states"]);
/** Boards whose own drawing is the lesson: never replaced by a content template. */
const KEEP_STAGE: ReadonlySet<string> = new Set(["code", "equation", "graph", "structure", "exam", "molecule", "atom-map", "illustration", "memory", "gantt", "mapping"]);

/** Whether a template may be chosen for a planned board at all (by what the board is). */
export function eligible(kind: BoardTemplateKind, beat: Pick<CanvasPlanBeat, "stage" | "mathsPicture" | "course" | "foundImage" | "pdfFigure" | "pictureBeside" | "source">): boolean {
  if (beat.course || beat.source) return false;
  if (PICTURE_TEMPLATES.has(kind)) return beat.stage === "illustration" && !beat.mathsPicture && !beat.foundImage && !beat.pdfFigure;
  if (kind === "drawn") return DRAWABLE_STAGES.has(beat.stage);
  return !KEEP_STAGE.has(beat.stage) && !beat.mathsPicture && !beat.pictureBeside;
}

/** At most this many of a template in one lecture of `n` boards. */
export function capFor(kind: BoardTemplateKind, n: number): number {
  switch (kind) {
    case "opener": return 2;
    case "key-idea": return Math.max(1, Math.floor(n / 4));
    case "big-number":
    case "quote":
    case "timeline":
    case "drawn-on": return 2;
    case "callouts": return 3;
    case "drawn": return n;
  }
}

/**
 * The director's choices made lawful: eligible for the board, within the lecture's limits (the first ones win), never
 * the same template on two boards in a row (the drawn pen may continue — it is how diagrams are drawn), and an opener
 * only where a part of the lecture begins (the first board, or at least three boards after the last opener).
 */
export function enforceTemplateRules(beats: CanvasPlanBeat[], chosen: Map<string, BoardTemplateChoice>): { beats: CanvasPlanBeat[]; dropped: string[] } {
  const counts = new Map<BoardTemplateKind, number>();
  const dropped: string[] = [];
  let previous: BoardTemplateKind | undefined;
  let lastOpener = -Infinity;
  const out = beats.map((beat, index) => {
    const c = chosen.get(beat.id);
    const { boardTemplate: _old, ...rest } = beat;
    void _old;
    if (!c) { previous = undefined; return rest as CanvasPlanBeat; }
    const why = (reason: string) => { dropped.push(`#${beat.id} ${c.kind}: ${reason}`); previous = undefined; return rest as CanvasPlanBeat; };
    if (!eligible(c.kind, beat)) return why(`not for a ${beat.stage} board`);
    if ((counts.get(c.kind) ?? 0) >= capFor(c.kind, beats.length)) return why("over the lecture's limit");
    if (c.kind !== "drawn" && c.kind === previous) return why("same as the board before");
    if (c.kind === "opener" && index !== 0 && index - lastOpener < 3) return why("an opener starts a part of the lecture");
    counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
    previous = c.kind;
    if (c.kind === "opener") lastOpener = index;
    return { ...rest, boardTemplate: c } as CanvasPlanBeat;
  });
  return { beats: out, dropped };
}

/** What the picture should leave room for, added to the picture's brief when a picture template is chosen. */
export function compositionHint(kind: BoardTemplateKind): string {
  if (kind === "opener") return " Composition: a wide scene filling the frame, its main subject in the upper and right parts, with calm, uncluttered space along the lower left for a title.";
  if (kind === "callouts") return " Composition: the parts to name large and spread across the whole frame, none hidden behind another.";
  if (kind === "drawn-on") return " Composition: clear dark outlines around every part, flat colours, plain light background.";
  return "";
}

/** A drawn board's mark goes up no later than this share of its sentence, so the pen finishes it while she speaks. */
export const DRAWN_LATEST = 0.7;
/**
 * A typed lecture's drawn board: the pen, fitted to her voice, may go as fast as this share of its natural pace (a maths
 * or CS board's pen keeps 0.7): its boxes, sticky notes and arrows are traced slowly, and at 0.7 the pen fell behind
 * her and held her voice (IELTS lecture, 2026-12-10).
 */
export const DRAWN_PEN_SQUEEZE = 0.4;

/* ── reading the narration ─────────────────────────────────────────────────────────────────────── */

const STOP = new Set(["the", "and", "that", "this", "with", "from", "into", "they", "their", "there", "were", "was", "are", "for", "its", "it's", "has", "have", "had", "but", "not", "you", "your", "our", "his", "her", "who", "what", "when", "which", "will", "can", "been", "than", "then", "them", "these", "those", "also", "very", "just", "about", "over", "only", "some", "each", "every", "more", "most", "such"]);
const norm = (t: string) => t.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9%.'\s-]+/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);
const contentWords = (t: string) => norm(t).split(" ").filter((w) => w.length > 2 && !STOP.has(w));

/** How much of a text's content is in the narration (0–1): no new facts on a template's board. */
export function coverage(text: string, script: string): number {
  const want = contentWords(text);
  if (!want.length) return 0;
  const have = new Set(contentWords(script).map(stem));
  return want.filter((w) => have.has(stem(w))).length / want.length;
}

/** Where a phrase is first said, from sentence `from` on: the sentence and the place in it (0–1). */
export function findPhrase(sentences: string[], phrase: string, from = 0): TemplateMoment | null {
  const p = norm(phrase);
  if (!p) return null;
  for (let s = Math.max(0, from); s < sentences.length; s++) {
    const text = norm(sentences[s]);
    const k = text.indexOf(p);
    if (k >= 0) return { s, at: round(Math.min(0.95, k / Math.max(1, text.length))) };
  }
  return null;
}

const UNITS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, a: 1, an: 1 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

/** A number as the narration says it: "100,000", "1.5 million", "45%", "one hundred thousand", "seventy". */
export function parseSpokenNumber(phrase: string): number | null {
  const t = phrase.toLowerCase().replace(/[–—]/g, "-").trim();
  const digits = t.match(/-?\d[\d,]*(?:\.\d+)?/);
  if (digits) {
    let v = Number(digits[0].replace(/,/g, ""));
    if (!Number.isFinite(v)) return null;
    const after = t.slice((digits.index ?? 0) + digits[0].length);
    const scale = after.match(/^\s*(hundred|thousand|million|billion|trillion)\b/);
    if (scale) v *= SCALES[scale[1]];
    return v;
  }
  let total = 0;
  let current = 0;
  let seen = false;
  for (const w of t.replace(/-/g, " ").split(/\s+/)) {
    if (w === "and") continue;
    if (w in UNITS) { current += UNITS[w]; seen = true; }
    else if (w in TENS) { current += TENS[w]; seen = true; }
    else if (w === "hundred") { current = (current || 1) * 100; seen = true; }
    else if (w in SCALES) { total += (current || 1) * SCALES[w]; current = 0; seen = true; }
    else if (seen) break;
  }
  return seen ? total + current : null;
}

/** How a number is shown: the narration's own digits when it used digits ("1.5 million", "45%"), else grouped digits. */
export function displayNumber(said: string, value: number): string {
  const d = said.match(/-?\d[\d,]*(?:\.\d+)?(\s*(?:%|per ?cent|hundred|thousand|million|billion|trillion))?/i);
  if (d) {
    const unit = (d[1] ?? "").trim().toLowerCase();
    const num = d[0].slice(0, d[0].length - (d[1]?.length ?? 0)).trim();
    const shown = /^\d{4,}$/.test(num) && !/^(1[0-9]|20)\d\d$/.test(num) ? Number(num).toLocaleString("en-GB") : num;
    return unit === "%" || unit.startsWith("per") ? `${shown}%` : unit ? `${shown} ${unit}` : shown;
  }
  if (value >= 1e9 && value % 1e8 === 0) return `${value / 1e9} billion`;
  if (value >= 1e6 && value % 1e5 === 0) return `${value / 1e6} million`;
  return value.toLocaleString("en-GB");
}

/* ── a choice made into a timed template ───────────────────────────────────────────────────────── */

type FinalizeInput = {
  choice: BoardTemplateChoice;
  script: string;
  spec: Pick<CanvasBoardSpec, "stage" | "notes" | "heading">;
  /** The laid-out board (lib/canvas/layout.ts), for the drawn template: its marks and the sentence each appears on. */
  marks?: Array<{ type: string; id: string; s: number; label?: string; text?: string; title?: string; lines?: string[]; name?: string }>;
};

/**
 * The director's choice, checked against the board's final narration and timed. Every date, number, quote and phrase
 * must be in what Aria says; a choice that fails is not used (the board is drawn as its stage draws it).
 */
export function finalizeTemplate({ choice, script, spec, marks }: FinalizeInput): { template: BoardTemplate } | { reason: string } {
  const sentences = splitNarrationSentences(script);
  if (!sentences.length) return { reason: "no narration" };
  const words = sentences.map((s) => s.split(/\s+/).filter(Boolean).length);
  const base = { words, ...(choice.why ? { why: choice.why.slice(0, 160) } : {}) };
  const stage = spec.stage;
  switch (choice.kind) {
    case "drawn": {
      if (!DRAWABLE_STAGES.has(stage.kind)) return { reason: `a ${stage.kind} board is not drawn by the pen` };
      const drawAt: Record<string, number> = {};
      const firstNote = new Set<number>();
      for (const m of marks ?? []) {
        if (m.s < 0 || m.s >= sentences.length || m.type === "heading") continue;
        // A sentence's FIRST note is written as the sentence starts (her voice waits for the writing to begin,
        // lib/canvas/textLead.ts); every later note on that sentence waits for its own words — three notes appearing at
        // once ahead of the words was the browser test's sync fault (2026-12-10).
        if (m.type === "note" && !firstNote.has(m.s)) { firstNote.add(m.s); continue; }
        const text = m.label ?? m.text ?? m.title ?? m.name ?? m.lines?.join(" ");
        if (!text) continue;
        const at = nameAt(sentences[m.s], text);
        if (at > 0.02) drawAt[m.id] = round(Math.max(0, at - 0.03));
      }
      // An arrow is drawn when both its ends are there: never before the later of the two.
      if (stage.kind === "flow") {
        for (const a of stage.arrows) {
          const ends = [a.from, a.to].map((id) => ({ at: drawAt[id] ?? 0, s: stage.nodes.find((n) => n.id === id)?.s ?? 0 })).filter((e) => e.s === a.s);
          const after = Math.max(drawAt[a.id] ?? 0, ...ends.map((e) => e.at));
          if (after > 0.02) drawAt[a.id] = round(after);
        }
      }
      // EVERY SENTENCE STARTS WITH SOMETHING BEING WRITTEN, and nothing waits past 70% of it. Her voice waits for its
      // sentence's writing to begin (lib/canvas/textLead.ts), so a sentence whose every mark waited for its words held
      // her voice until the 4-second cap — the writing waited for the voice, the voice for the writing — and a mark put
      // up at 90% left the pen drawing into the next sentence: the IELTS lecture paused 3 to 5 seconds on 30 of its 98
      // sentences (2026-12-10).
      const bySentence = new Map<number, string[]>();
      for (const m of marks ?? []) if (m.type !== "heading" && m.s >= 0) bySentence.set(m.s, [...(bySentence.get(m.s) ?? []), m.id]);
      for (const ids of bySentence.values()) {
        const first = ids.reduce((a, b) => ((drawAt[b] ?? 0) < (drawAt[a] ?? 0) ? b : a));
        delete drawAt[first];
        for (const id of ids) if ((drawAt[id] ?? 0) > DRAWN_LATEST) drawAt[id] = DRAWN_LATEST;
      }
      return { template: { ...base, kind: "drawn", drawAt } };
    }
    case "drawn-on":
      return stage.kind === "illustration" && stage.inkSrc ? { template: { ...base, kind: "drawn-on", ink: stage.inkSrc } } : { reason: "no ink made for the picture" };
    case "opener": {
      if (stage.kind !== "illustration" || !stage.src) return { reason: "an opener needs its picture" };
      const subtitle = trimWords(choice.subtitle, 9);
      if (!subtitle) return { reason: "no subtitle" };
      if (coverage(subtitle, script) < 0.5) return { reason: `subtitle "${subtitle}" is not what Aria says` };
      const key = contentWords(subtitle).sort((a, b) => b.length - a.length)[0];
      const at = (key && findPhrase(sentences, key)) || { s: Math.min(1, sentences.length - 1), at: 0 };
      return { template: { ...base, kind: "opener", subtitle, subtitleAt: at } };
    }
    case "callouts": {
      if (stage.kind !== "illustration" || !stage.src) return { reason: "callouts need a picture" };
      const motion = stage.motion as PictureMotion | undefined;
      const seen = new Set<string>();
      const used = new Set<string>();
      const cards: Array<{ part: string; note?: string } & TemplateMoment> = [];
      for (const k of motion?.keyframes ?? []) {
        if (!k.target || seen.has(k.target.toLowerCase())) continue;
        seen.add(k.target.toLowerCase());
        const note = cardNote(spec.notes, k.sentence, k.target, used);
        cards.push({ part: k.target, ...(note ? { note } : {}), s: k.sentence, at: k.at });
      }
      if (cards.length < 2) return { reason: "fewer than two parts named on the picture" };
      return { template: { ...base, kind: "callouts", cards: cards.slice(0, 6) } };
    }
    case "key-idea": {
      const lines = choice.lines.map((l) => trimWords(l, 7)).filter(Boolean).slice(0, 3);
      if (!lines.length) return { reason: "no statement" };
      if (coverage(lines.join(" "), script) < 0.6) return { reason: "the statement is not what Aria says" };
      const marksOut: Array<{ line: number; phrase: string; style: "underline" | "circle" } & TemplateMoment> = [];
      for (const m of choice.marks.slice(0, 3)) {
        const line = lines.findIndex((l) => l.toLowerCase().includes(m.phrase.toLowerCase()));
        if (line < 0) continue;
        const exact = lines[line].slice(lines[line].toLowerCase().indexOf(m.phrase.toLowerCase()), lines[line].toLowerCase().indexOf(m.phrase.toLowerCase()) + m.phrase.length);
        const longest = contentWords(m.phrase).sort((a, b) => b.length - a.length)[0];
        const when = findPhrase(sentences, m.phrase) ?? (longest ? findPhrase(sentences, longest) : null);
        if (!when) continue;
        marksOut.push({ line, phrase: exact, style: m.style === "circle" ? "circle" : "underline", ...when });
      }
      if (!marksOut.length) return { reason: "no key phrase is said" };
      return { template: { ...base, kind: "key-idea", lines, marks: marksOut.sort((a, b) => a.s - b.s || a.at - b.at) } };
    }
    case "timeline": {
      const events: Array<{ date: string; label: string } & TemplateMoment> = [];
      for (const e of choice.events.slice(0, 6)) {
        // A date is a point in time with its number, month or era ("1914", "28 June 1914", "13.8 billion years ago"),
        // never words alone ("hundreds of millions of" was offered as a date on the universe's timeline, 2026-12-10).
        // A dangling end word is trimmed ("380,000 years after the" → "380,000 years"); a range is one point
        // ("July 1 to July 3, 1863" — Gettysburg, 2026-12-10).
        const date = e.date.trim().replace(/(\s+(of|after|before|later|in|on|at|the|a|an|from|to))+$/i, "").slice(0, 40);
        if (!isDate(date)) continue;
        const when = findPhrase(sentences, date);
        if (!when || events.some((x) => x.date.toLowerCase() === date.toLowerCase())) continue;
        const label = trimWords(e.label, 5);
        if (!label || coverage(label, script) < 0.5) continue;
        events.push({ date, label, ...when });
      }
      if (events.length < 3) return { reason: `only ${events.length} dated event(s) are said` };
      // Placed along the line in TIME order (the director lists them earliest first; real years are sorted by year), and
      // each appears when it is said — the universe's narration named the light of 380,000 years before the beginning.
      const years = events.map((e) => Number(e.date.match(/\b(\d{3,4})\b(?!\s*(?:years|million|billion))/)?.[1] ?? NaN));
      const ordered = years.every((y) => Number.isFinite(y)) ? events.map((e, i) => ({ e, y: years[i], i })).sort((a, b) => a.y - b.y || a.i - b.i).map((x) => x.e) : events;
      return { template: { ...base, kind: "timeline", events: ordered } };
    }
    case "big-number": {
      const said = choice.said.trim();
      const at = findPhrase(sentences, said);
      const value = parseSpokenNumber(said);
      if (!at || value === null || !Number.isFinite(value)) return { reason: `"${said}" is not a number Aria says` };
      const label = trimWords(choice.label, 6);
      if (!label || coverage(label, script) < 0.5) return { reason: "the number's label is not what Aria says" };
      const working = choice.working ? trimWords(choice.working, 9) : undefined;
      const workingAt = working ? (findPhrase(sentences, contentWords(working)[0] ?? "", at.s) ?? { s: Math.min(at.s + 1, sentences.length - 1), at: 0.1 }) : undefined;
      const workingOk = working && coverage(working.replace(/[×x÷=≈+\-*/]/g, " "), script) >= 0.5;
      return { template: { ...base, kind: "big-number", value, display: displayNumber(said, value), label, at, ...(workingOk && workingAt ? { working, workingAt } : {}) } };
    }
    case "quote": {
      const text = choice.text.trim().replace(/^["“'‘]+|["”'’]+$/g, "");
      const where = quoteSpan(sentences, text);
      if (!where) return { reason: "the quote is not read out word for word" };
      const who = choice.who.trim().slice(0, 60);
      const surname = who.split(/\s+/).filter((w) => w.length > 2).pop() ?? "";
      if (!who || !norm(script).includes(norm(surname))) return { reason: "who said it is not named" };
      const source = choice.source && coverage(choice.source, script) >= 0.6 ? choice.source.trim().slice(0, 70) : undefined;
      const whoSaid = findPhrase(sentences, surname, where.to.s);
      const whoAt = whoSaid && (whoSaid.s > where.to.s || (whoSaid.s === where.to.s && whoSaid.at >= where.to.at)) ? whoSaid : { s: Math.min(where.to.s + 1, sentences.length - 1), at: 0 };
      return { template: { ...base, kind: "quote", text, who, ...(source ? { source } : {}), from: where.from, to: where.to, whoAt } };
    }
  }
}

/** Where a quote is read out: it must be said word for word (spacing and punctuation aside). */
function quoteSpan(sentences: string[], text: string): { from: TemplateMoment; to: TemplateMoment } | null {
  const q = norm(text);
  if (q.split(" ").length < 4) return null;
  const all = sentences.map(norm);
  const joined = all.join(" ");
  const k = joined.indexOf(q);
  if (k < 0) return null;
  const locate = (offset: number): TemplateMoment => {
    let start = 0;
    for (let s = 0; s < all.length; s++) {
      const end = start + all[s].length;
      if (offset <= end) return { s, at: round(Math.min(1, (offset - start) / Math.max(1, all[s].length))) };
      start = end + 1;
    }
    return { s: all.length - 1, at: 1 };
  };
  return { from: locate(k), to: locate(k + q.length) };
}

/**
 * A callout card's note: the board's note about the part (one that names it), else the note written on the sentence
 * that names it — never a note another card already shows, and without the part's name it repeats ("Duckboards above
 * water" → "Above water": the card's title already says "Duckboards").
 */
function cardNote(notes: CanvasNote[], sentence: number, part: string, used: Set<string>): string | undefined {
  const free = notes.filter((x) => !used.has(x.id) && norm(x.text) !== norm(part));
  const n = free.find((x) => norm(x.text).includes(norm(part))) ?? free.find((x) => x.s === sentence && !startsWithOtherName(x.text, part));
  if (!n) return undefined;
  used.add(n.id);
  let text = n.text.trim();
  const lower = text.toLowerCase();
  const name = part.trim().toLowerCase();
  if (lower.startsWith(name) && !/[a-z0-9]/i.test(text.charAt(name.length))) text = text.slice(name.length).replace(/^[\s:—–→=-]+/, "").replace(/^(is|are)\s+/i, "");
  if (text.split(/\s+/).filter(Boolean).length < 2) return undefined;
  return trimWords(text.charAt(0).toUpperCase() + text.slice(1), 7) || undefined;
}
/** A note that begins with some other thing's name ("Duckboards above water" is not the standing water's note). */
function startsWithOtherName(text: string, part: string): boolean {
  const first = norm(text).split(" ")[0] ?? "";
  return first.length > 3 && !norm(part).split(" ").includes(first) && /^[A-Z]/.test(text.trim()) && !/^(the|a|an)$/i.test(first);
}

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;
/** A point in time: a number (in digits, or a small number said as a word: "zero years ago"), a month or an era, in at
 * most six words. "hundreds of millions of" is still not one. */
function isDate(date: string): boolean {
  if (!date || date.split(/\s+/).length > 6) return false;
  return /\d/.test(date) || MONTHS.test(date) || /\b(BCE?|AD|CE|century|centuries)\b/i.test(date)
    || /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty)\b/i.test(date);
}

function trimWords(t: string, n: number): string {
  return (t ?? "").replace(/\s+/g, " ").trim().split(" ").slice(0, n).join(" ").replace(/[,;:–—-]+$/, "");
}
function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** A board without its template (the accessible players and reduced settings show boards as their stage draws them). */
export function withoutBoardTemplate(spec: CanvasBoardSpec): CanvasBoardSpec {
  if (!spec.template) return spec;
  const { template: _t, ...rest } = spec;
  void _t;
  return rest;
}

/**
 * The board's narration clock from its sentences' word counts (≈ Aria's pace), and the time of a moment on it — the
 * same clock the picture templates run on, so templates and pictures keep one pace. The voice's own sentence and
 * progress are mapped onto it by the player (lib/anim/visualTemplates.ts timeOf).
 */
export function momentTime(timings: Array<{ start: number; end: number }>, m: TemplateMoment, lead = 0.2): number {
  const t = timings[Math.max(0, Math.min(timings.length - 1, m.s))];
  if (!t) return 0;
  return Math.max(t.start, t.start + m.at * (t.end - t.start) - (m.at > 0 ? lead : 0));
}

/**
 * Where a picture of `aspect` sits when it fills `rect` edge to edge (cropped, never squashed): a full-board picture
 * (opener, callouts) is cut at the top and bottom, so its parts' points are placed with this, not with the rect.
 */
export function coverBox(rect: { x: number; y: number; w: number; h: number }, aspect = 1.5): { x: number; y: number; w: number; h: number } {
  if (rect.w / rect.h > aspect) {
    const h = rect.w / aspect;
    return { x: rect.x, y: rect.y + (rect.h - h) / 2, w: rect.w, h };
  }
  const w = rect.h * aspect;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y, w, h: rect.h };
}
