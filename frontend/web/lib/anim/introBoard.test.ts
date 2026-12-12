import assert from "node:assert/strict";
import test from "node:test";
import { introFromReply, opensOnIntro, withIntroBoard } from "../canvas/introBoard";
import type { CanvasPlanBeat } from "../canvas/types";

const beat = (id: string, extra: Partial<CanvasPlanBeat> = {}): CanvasPlanBeat => ({ id, title: id, script: "One. Two. Three.", stage: "flow", brief: "", objects: [], inside: null, carry: [], interaction: null, overview: false, ...extra });

const reply = {
  title: "IELTS From Scratch",
  script: "IELTS can open the door to study and work abroad. We will cover its four parts, how each one is timed, and how band scores work. Let's begin with the four parts of the test.",
  subtitle: "its four parts, how each one is timed",
  picture: "A student with headphones at a desk in a calm exam hall, other candidates writing nearby.",
};

test("the introduction: a picture board with an opener whose subtitle is said word for word", () => {
  const intro = introFromReply(reply, beat("b1", { audience: "beginner" }));
  assert.ok(intro);
  assert.equal(intro.stage, "illustration");
  assert.equal(intro.boardTemplate?.kind, "opener");
  assert.match(intro.brief, /No words, letters, numbers or labels/);
  assert.match(intro.brief, /space along the lower left for a title/, "composed for the title");
  assert.equal(intro.audience, "beginner");
  // A subtitle Aria never says is dropped (the board still opens on its picture and title).
  const unsaid = introFromReply({ ...reply, subtitle: "Everything about the exam" }, undefined);
  assert.ok(unsaid && !unsaid.boardTemplate);
});

test("the introduction is refused when it breaks a rule: a question, too long, no picture", () => {
  assert.equal(introFromReply({ ...reply, script: "Have you ever wondered about IELTS? We will cover its parts. Let's begin." }, undefined), null);
  assert.equal(introFromReply({ ...reply, script: `${"word ".repeat(80)}.` }, undefined), null);
  assert.equal(introFromReply({ ...reply, picture: "" }, undefined), null);
});

test("it goes in front and the boards are numbered again, a board inside another following its new id", () => {
  const plan = [beat("b1"), beat("b2", { inside: { beat: "b1", object: "x" } })];
  const intro = introFromReply(reply, plan[0])!;
  const out = withIntroBoard(plan, intro);
  assert.deepEqual(out.map((b) => b.id), ["b1", "b2", "b3"]);
  assert.equal(out[0].title, "IELTS From Scratch");
  assert.equal(out[2].inside?.beat, "b2", "b2 was inside the old b1, now b2");
  assert.ok(opensOnIntro(out));
  assert.ok(!opensOnIntro(plan));
});
