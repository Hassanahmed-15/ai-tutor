/**
 * DOES THE STUDENT'S MATERIAL COVER THE TOPIC? (owner, 2026-12-04). With a file added, every question is written from
 * that file only (lib/practice/generate.ts sourceBlock). A topic the file never mentions ("The Umayyad Dynasty" with a
 * product pitch deck) left the writer nothing to write: "Only 0 of 6 questions passed the examiner's check". So before
 * writing, the topic is checked against the file, and when it is not there the student chooses: questions from the
 * file, or from the topic.
 *
 * The free check first (`wordsCover`): most of the topic's own words found in the file means it is covered, with no
 * model call. Only when they are not found does one cheap model call decide (a file can teach a topic without naming it
 * word for word), in lib/practice/coverageCheck.ts.
 */

const STOP = new Set([
  "the", "and", "for", "with", "from", "into", "onto", "over", "under", "about", "of", "on", "in", "to", "a", "an", "or",
  "its", "their", "how", "what", "why", "when", "where", "which", "who", "does", "do", "is", "are", "was", "were", "be",
  "all", "any", "some", "part", "parts", "topic", "topics", "introduction", "intro", "basics", "overview", "revision",
  "revise", "explain", "explained", "practice", "practise", "questions", "question", "test", "exam", "lesson", "notes",
  "chapter", "unit", "simple", "simply", "example", "examples", "using", "use", "comes", "after", "before", "between",
]);

/** The words of a topic that say what it is about: lower case, singular-ish, no filler. */
export function topicWords(topic: string): string[] {
  const words = topic
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  return [...new Set(words)];
}

/**
 * True when the file plainly covers the topic by its own words: the whole topic phrase appears, or at least 60% of its
 * meaningful words do. False means "not plainly" (the model decides), never "certainly not".
 */
export function wordsCover(topic: string, material: string): boolean {
  const text = material.toLowerCase();
  const phrase = topic.toLowerCase().replace(/\s+/g, " ").trim();
  if (phrase.length >= 3 && text.includes(phrase)) return true;
  const words = topicWords(topic);
  if (!words.length) return true; // nothing specific asked for: the file is the topic
  const found = words.filter((w) => text.includes(w)).length;
  return found / words.length >= 0.6;
}

/** Whether a check is needed at all: a file added, and a topic that is not simply the file's own title. */
export function needsCoverageCheck(topic: string, source: { kind: string; title: string } | undefined): boolean {
  if (!source || source.kind !== "document") return false;
  const t = topic.trim().toLowerCase();
  if (!t) return false;
  const title = source.title.trim().toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "");
  return t !== title;
}
