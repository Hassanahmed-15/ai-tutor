/**
 * A LESSON CARD'S PICTURES (owner 2026-12-12: "I don't like the cover"): an Aria-made lesson shows a fan of its own
 * pictures, like a narrated deck shows its slides — the first, one from the middle and one near the end, from boards
 * the teacher kept. A lesson with no pictures keeps the chalkboard with its title.
 */
const PICTURE = /"src":"(\/api\/canvas-lecture\/image\/[A-Za-z0-9_-]+)"/g;

export function coverPictures(docs: Array<{ sequence: number }>, hidden: number[] = []): string[] {
  const all: string[] = [];
  for (const d of [...docs].sort((a, b) => a.sequence - b.sequence)) {
    if (hidden.includes(d.sequence)) continue;
    for (const m of JSON.stringify(d).matchAll(PICTURE)) if (!all.includes(m[1])) all.push(m[1]);
  }
  if (all.length <= 3) return all;
  return [...new Set([0, Math.round((all.length - 1) * 0.5), all.length - 1])].map((i) => all[i]);
}

export type CoverBeat = { draw?: unknown; script?: string };
const SHOWN_PICTURE = /"src":"\/api\/(?:canvas-lecture|l\/[A-Za-z0-9_-]+)\/image\/([A-Za-z0-9._-]+)"/g;

/** The board a lesson's link shows on its cover: the first with a picture (a teacher's slide too), else the first after
 * the plan, else the first. */
export function coverBoard<B extends CoverBeat>(beats: B[]): B | null {
  return beats.find((b) => pictureNames(b).length > 0) ?? beats[1] ?? beats[0] ?? null;
}

/** The picture names a board shows (its src values, under either picture route). */
export function pictureNames(beat: CoverBeat | null | undefined): string[] {
  return beat ? [...new Set([...JSON.stringify(beat.draw ?? {}).matchAll(SHOWN_PICTURE)].map((m) => m[1]))] : [];
}

/** About how long the lesson takes to say: its words at a teaching pace (~140 a minute). */
export function lessonMinutes(beats: CoverBeat[]): number {
  return Math.max(1, Math.round(beats.reduce((n, b) => n + (b.script ?? "").split(/\s+/).filter(Boolean).length, 0) / 140));
}

/** What the lesson is made of, for its cover: a teacher's own slides, or Aria's boards. */
export function lessonUnit(beats: CoverBeat[]): "slides" | "boards" {
  return beats.some((b) => pictureNames(b).some((n) => n.startsWith("slide-sl-"))) ? "slides" : "boards";
}
