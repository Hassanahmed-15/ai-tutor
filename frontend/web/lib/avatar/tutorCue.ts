/**
 * MOMENTS THE TUTOR REACTS TO (lib/avatar/tutorFace.ts CUE_GESTURE): the lesson says "correct",
 * "wrong", "greet", "done" and the 3D tutor (components/avatar/TutorAvatar.tsx) plays the gesture.
 * A window event, so anything on the page can cue her without knowing whether she is shown.
 */
import type { Gesture, TutorCue } from "./tutorFace";

const EVENT = "aria:tutor-cue";

/** A lesson moment, or one gesture by name (the lab plays any of the 20). */
export function cueTutor(cue: TutorCue | Gesture): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<TutorCue | Gesture>(EVENT, { detail: cue }));
}

export function onTutorCue(fn: (cue: TutorCue | Gesture) => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<TutorCue | Gesture>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
