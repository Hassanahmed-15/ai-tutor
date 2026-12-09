/**
 * TEACHER MODE, PHASE 3: THE TEACHER'S OWN VOICE (owner brief 2026-12-09). At set-up a teacher may clone their voice:
 * they record the consent sentence (Google checks it word for word) and read a short passage; Aria's lessons then speak
 * in it (lib/voices.ts "v-<id>" keys). Only the teacher's OWN voice, with THEIR recorded consent: never anyone else's,
 * never spliced or made up (memory voice-choice). Pure: the words they read, the checks, and a WAV writer for the
 * browser's recordings. Tested in lib/anim/teachVoice.test.ts.
 */

/** Google's consent check needs exactly this sentence (it rejected a paraphrase, 2026-11-28). */
export const CONSENT_SENTENCE = "I'm the owner of this voice and I consent to Google using this voice to create a synthetic voice model.";

/** What the teacher reads for the voice sample: a teacher's everyday sentences, about 40–60 seconds read aloud. */
export const SAMPLE_SCRIPT = [
  "Good morning, everyone. Today we are going to learn something new, and I want you to think along with me as we go.",
  "First, let's look at the big idea. Don't worry about remembering every word; try to understand why it works.",
  "Here is an example. Notice what changes, and what stays the same. Can you see the pattern?",
  "Now it's your turn. Take a moment, try the next one on your own, and then we'll check it together.",
  "If something isn't clear, that's completely fine. Ask me, and we'll go through it again, step by step.",
  "Well done. You've worked hard today, and I'm proud of how much you have learned.",
].join(" ");

export const CONSENT_MIN_S = 3;
export const CONSENT_MAX_S = 20;
export const SAMPLE_MIN_S = 20;
export const SAMPLE_MAX_S = 120;

/** A recording's problem, or null: too short, too long, or silent. */
export function recordingProblem(kind: "consent" | "sample", seconds: number, peak: number): string | null {
  const [min, max] = kind === "consent" ? [CONSENT_MIN_S, CONSENT_MAX_S] : [SAMPLE_MIN_S, SAMPLE_MAX_S];
  if (peak < 0.02) return "That recording is silent. Check your microphone and try again.";
  if (seconds < min) return kind === "consent" ? "Please read the whole sentence." : `Please read for at least ${SAMPLE_MIN_S} seconds.`;
  if (seconds > max) return `That is a little long: keep it under ${max} seconds.`;
  return null;
}

/** 16-bit PCM mono WAV from samples in -1..1 (the browser's recording, resampled), as Google's voice API takes. */
export function wavFromSamples(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = samples.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const text = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + data, true); text(8, "WAVE"); text(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return out;
}

/** The PCM part of a WAV this app wrote (44-byte header), and its sample rate; null for anything else. */
export function wavPcm(wav: Uint8Array): { pcm: Uint8Array; sampleRate: number } | null {
  if (wav.length < 44) return null;
  const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(36) !== "data") return null;
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  if (v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint16(34, true) !== 16) return null;
  return { pcm: wav.subarray(44, 44 + v.getUint32(40, true)), sampleRate: v.getUint32(24, true) };
}

/** Two of this app's WAVs one after the other (the consent, then the passage: what Google matched for Aria). */
export function joinWavs(a: Uint8Array, b: Uint8Array): Uint8Array | null {
  const x = wavPcm(a);
  const y = wavPcm(b);
  if (!x || !y || x.sampleRate !== y.sampleRate) return null;
  const samples = new Float32Array((x.pcm.length + y.pcm.length) / 2);
  const read = (pcm: Uint8Array, at: number) => { const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength); for (let i = 0; i < pcm.length / 2; i++) samples[at + i] = v.getInt16(i * 2, true) / 0x8000; };
  read(x.pcm, 0);
  read(y.pcm, x.pcm.length / 2);
  return wavFromSamples(samples, x.sampleRate);
}
