import { test } from "node:test";
import assert from "node:assert/strict";
import { CUE_GESTURE, GESTURES, MOUTH_REST, blinkAmount, easeMouth, gestureGap, talkingGesture, tutorFor, tutorMouth, tutorUrl } from "../avatar/tutorFace";

/* The 3D tutors (owner, 2026-12-06): which tutor teaches as which teacher, the gestures, the mouth. */

test("each teacher has her own tutor; anything unknown is Aria's", () => {
  assert.equal(tutorFor("kai"), "hassan");
  assert.equal(tutorFor("zara"), "zara");
  assert.equal(tutorFor("aria"), "sana");
  assert.equal(tutorFor(null), "sana");
  assert.equal(tutorFor("someone"), "sana");
  assert.equal(tutorUrl("zara"), "/avatars/tutor-zara.glb");
});

test("talking gestures never repeat, never judge, and fit where she stands", () => {
  for (const where of ["board", "home"] as const) {
    for (let i = 0; i < 50; i++) {
      const last = talkingGesture(where, null, i / 50);
      const next = talkingGesture(where, last, (i * 7 % 50) / 50);
      assert.notEqual(next, last);
      for (const g of [last, next]) assert.ok(!["ThumbsDown", "Facepalm", "Stop", "Wave"].includes(g), g);
      assert.ok(GESTURES.includes(next));
    }
  }
  assert.ok(gestureGap("board", 0) < gestureGap("home", 0), "beside the board she shows more often");
  for (const g of Object.values(CUE_GESTURE)) assert.ok(GESTURES.includes(g));
});

test("the mouth: quiet at rest, lips sealed on p/b/m even when loud, open on 'ah', round on 'oo'", () => {
  assert.deepEqual(tutorMouth({ open: 0.9, width: 0.5 }, { aa: 1 }, false), MOUTH_REST);
  const ah = tutorMouth({ open: 0.8, width: 0.5 }, { aa: 1 }, true);
  const m = tutorMouth({ open: 0.8, width: 0.5 }, { PP: 1 }, true);
  const oo = tutorMouth({ open: 0.4, width: 0.5 }, { U: 1 }, true);
  const ee = tutorMouth({ open: 0.4, width: 0.5 }, { I: 1 }, true);
  const f = tutorMouth({ open: 0.5, width: 0.5 }, { FF: 1 }, true);
  assert.ok(ah.Open > 0.5, `ah opens: ${ah.Open}`);
  assert.ok(m.Open < 0.05 && m.Press > 0.8, `m seals: open ${m.Open}, press ${m.Press}`);
  assert.ok(oo.Round > 0.6 && oo.Wide < 0.1);
  assert.ok(ee.Wide > 0.5 && ee.Round < 0.1);
  assert.ok(f.Tuck > 0.7 && f.Open < 0.3);
  // Never a shout.
  for (const x of [ah, m, oo, ee, f]) for (const v of Object.values(x)) assert.ok(v <= 0.85, String(v));
  // No visemes yet (the listener is still loading): the voice's width gives a coarse vowel.
  assert.ok(tutorMouth({ open: 0.5, width: 0.1 }, {}, true).Round > 0.5);
});

test("easing opens fast and closes a little slower; a blink is ~170 ms", () => {
  const open = easeMouth(MOUTH_REST, { ...MOUTH_REST, Open: 0.8 }, 0.05);
  const shut = easeMouth({ ...MOUTH_REST, Open: 0.8 }, MOUTH_REST, 0.05);
  assert.ok(open.Open > 0.8 - shut.Open, "opening covers more ground in the same time");
  assert.equal(blinkAmount(-0.1), 0);
  assert.ok(blinkAmount(0.085) > 0.95);
  assert.equal(blinkAmount(0.2), 0);
});
