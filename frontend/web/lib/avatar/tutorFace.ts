/**
 * THE 3D TUTORS (owner, 2026-12-06): three cartoon teachers in one style — Hassan, Zara and Sana —
 * each a GLB in public/avatars/ with 20 gesture clips, a Mouth mesh with eight shapes (Open, Wide,
 * Round, Press, Tuck, Tongue, Smile, Frown), a Face mesh with two (Open, Smile) and eyelids that
 * close by rotation (Blink_L / Blink_R, rotation.x 2.5 = shut). components/avatar/TutorAvatar.tsx
 * draws them; this file is the pure part: which tutor teaches as which teacher, which gesture fits
 * which moment, and what her voice does to her mouth. Tested in lib/anim/tutorFace.test.ts.
 */
import type { TeacherKey } from "../teachers";

export type TutorKey = "hassan" | "zara" | "sana";

/** Each teacher's tutor: Kai is Hassan's voice, Zara is Zara, Aria is Sana. */
export const TUTOR_FOR_TEACHER: Record<TeacherKey, TutorKey> = { aria: "sana", zara: "zara", kai: "hassan" };

export function tutorFor(teacher: string | null | undefined): TutorKey {
  return TUTOR_FOR_TEACHER[(teacher ?? "aria") as TeacherKey] ?? "sana";
}

export const tutorUrl = (key: TutorKey) => `/avatars/tutor-${key}.glb`;

/** The clips in every tutor file (played once each, never looped). */
export const GESTURES = [
  "Wave", "Explain", "Present", "Count", "PointYou", "Idea", "ThumbsUp", "ThumbsDown", "OK", "Clap",
  "FistPump", "Shrug", "Think", "Scratch", "Facepalm", "Hips", "CrossArms", "HandChest", "Stop", "Surprised",
] as const;
export type Gesture = (typeof GESTURES)[number];

/**
 * WHAT SHE DOES WITH HER HANDS WHILE SHE TALKS. Beside something on the board she shows it (Present,
 * then Explain or Count); in her corner she talks with her hands (Explain, Idea, Count, HandChest).
 * Never the same gesture twice running, and never a "judging" one (ThumbsDown, Facepalm, Stop) by
 * itself: those are only for a cue.
 */
const AT_BOARD: Gesture[] = ["Present", "Explain", "Count"];
const AT_HOME: Gesture[] = ["Explain", "Idea", "Count", "HandChest", "Present"];

export function talkingGesture(where: "board" | "home", last: Gesture | null, pick: number): Gesture {
  const list = (where === "board" ? AT_BOARD : AT_HOME).filter((g) => g !== last);
  return list[Math.floor(Math.max(0, Math.min(0.9999, pick)) * list.length)];
}

/** Seconds between talking gestures: often enough to look alive, not so often she never stands still. */
export function gestureGap(where: "board" | "home", pick: number): number {
  return where === "board" ? 3.2 + pick * 1.6 : 5 + pick * 4;
}

/** Cues from the lesson (lib/avatar/tutorCue.ts) and what each one plays. */
export type TutorCue = "greet" | "correct" | "wrong" | "think" | "done";
export const CUE_GESTURE: Record<TutorCue, Gesture> = { greet: "Wave", correct: "ThumbsUp", wrong: "Scratch", think: "Think", done: "Clap" };

/** The mouth's eight shapes and the face's chin drop, from her voice. */
export type TutorMouth = { Open: number; Wide: number; Round: number; Press: number; Tuck: number; Tongue: number; Smile: number; Frown: number; FaceOpen: number };

export const MOUTH_REST: TutorMouth = { Open: 0, Wide: 0, Round: 0, Press: 0, Tuck: 0, Tongue: 0, Smile: 0.18, Frown: 0, FaceOpen: 0 };

/**
 * Her mouth from the voice bus (lib/adhd/mouth.ts): `open` 0..1 is loudness, `width` 0 round … 1
 * spread, and `visemes` the Oculus mouth shapes the listener hears (aa, E, I, O, U, PP, FF, TH, …),
 * each weighted 0..1. A sealed p/b/m wins over the jaw (lips shut even on a loud hum); f/v tucks the
 * lower lip; "oo"/"sh" round; "ee"/"s" spread. Nothing passes 0.85, so she never looks like she shouts.
 */
export function tutorMouth(voice: { open: number; width: number }, visemes: Partial<Record<string, number>>, talking: boolean): TutorMouth {
  if (!talking) return { ...MOUTH_REST };
  const v = (k: string) => clamp01(visemes[k] ?? 0);
  const open = clamp01(voice.open);
  const spreadV = Math.max(v("E"), v("I"), v("SS") * 0.8);
  const roundV = Math.max(v("O") * 0.8, v("U"), v("CH") * 0.8, v("RR") * 0.7);
  const hasVisemes = Object.values(visemes).some((x) => (x ?? 0) > 0.05);
  // Without visemes the width from the voice's bands gives a coarse vowel.
  const spread = hasVisemes ? spreadV : clamp01((voice.width - 0.5) * 2);
  const round = hasVisemes ? roundV : clamp01((0.5 - voice.width) * 2);
  const press = v("PP");
  const tuck = v("FF");
  const tongue = Math.max(v("TH"), v("nn") * 0.35);
  const vowelJaw = Math.max(v("aa") * 0.85, v("O") * 0.6, v("E") * 0.5, v("I") * 0.3, v("U") * 0.3);
  // The jaw follows loudness, shaped by the vowel; a closure (p/b/m) or a tuck (f/v) shuts it.
  const jaw = Math.min(0.85, Math.max(open * 0.75, vowelJaw) * (1 - Math.min(1, press * 1.6)) * (1 - tuck * 0.6));
  return {
    Open: jaw,
    Wide: Math.min(0.85, spread * 0.8),
    Round: Math.min(0.85, round * 0.85),
    Press: Math.min(0.85, press),
    Tuck: Math.min(0.85, tuck * 0.9),
    Tongue: Math.min(0.6, tongue * 0.6),
    Smile: 0.12 + spread * 0.1,
    Frown: 0,
    FaceOpen: jaw * 0.8,
  };
}

/** Eases one mouth toward another: opening fast (a syllable lands), closing a little slower. */
export function easeMouth(from: TutorMouth, to: TutorMouth, dt: number): TutorMouth {
  const out = { ...from };
  for (const k of Object.keys(to) as Array<keyof TutorMouth>) {
    const rate = to[k] > from[k] ? 28 : 18;
    out[k] = from[k] + (to[k] - from[k]) * (1 - Math.exp(-rate * dt));
  }
  return out;
}

/** A blink 0 (open) … 1 (shut) from how long ago it began: ~170 ms down and up. */
export function blinkAmount(sinceStart: number): number {
  if (sinceStart < 0 || sinceStart > 0.17) return 0;
  return Math.sin((sinceStart / 0.17) * Math.PI);
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
}
