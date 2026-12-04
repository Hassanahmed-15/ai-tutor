import test from "node:test";
import assert from "node:assert/strict";
import { needsCoverageCheck, topicWords, wordsCover } from "../practice/coverage";

/*
 * PRACTICE FROM THE STUDENT'S FILE (owner, 2026-12-04): a topic the file never covers is caught before writing, so the
 * student chooses "from my file" or "from the topic" instead of getting "Only 0 of 6 questions passed".
 */
const PITCH = "Aria LiveTutor. A live AI tutor that draws on a board as it explains. Attention tracking measures student engagement. The market for tutoring is competitive. Accessibility widens the addressable market.";
const NOTES = "The Umayyad Caliphate was founded by Muawiya in 661. Its capital was Damascus. The Umayyads expanded Islamic rule into Spain and Central Asia, and reformed the administration with Arabic coinage.";

test("the topic's own words: filler and plurals dropped", () => {
  assert.deepEqual(topicWords("The Umayyad Dynasty"), ["umayyad", "dynasty"]);
  assert.deepEqual(topicWords("Explain photosynthesis simply"), ["photosynthesi"]);
});

test("a file plainly about the topic needs no model call; one that never names it is not plainly covered", () => {
  assert.equal(wordsCover("The Umayyad capital, Damascus", NOTES), true);
  assert.equal(wordsCover("Umayyad expansion", NOTES), false); // "expanded", not "expansion": the model decides that one
  assert.equal(wordsCover("The Umayyad Dynasty", PITCH), false);
  assert.equal(wordsCover("attention tracking", PITCH), true);
});

test("checked only with a file added and a topic that is not the file's own title", () => {
  assert.equal(needsCoverageCheck("The Umayyad Dynasty", { kind: "document", title: "Aria-LiveTutor" }), true);
  assert.equal(needsCoverageCheck("Aria-LiveTutor", { kind: "document", title: "Aria-LiveTutor.pdf" }), false);
  assert.equal(needsCoverageCheck("Moles", { kind: "lecture", title: "Moles" }), false);
  assert.equal(needsCoverageCheck("Moles", undefined), false);
});
