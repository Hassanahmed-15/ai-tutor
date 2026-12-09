import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSENT_SENTENCE, SAMPLE_SCRIPT, joinWavs, recordingProblem, wavFromSamples, wavPcm } from "../teach/voiceRules";

/* Teacher mode phase 3 (owner 2026-12-09): the teacher's own voice — what they read, the checks, the WAV files. */

test("the consent sentence is Google's exact one; the passage is a minute of a teacher's words", () => {
  assert.equal(CONSENT_SENTENCE, "I'm the owner of this voice and I consent to Google using this voice to create a synthetic voice model.");
  const words = SAMPLE_SCRIPT.split(/\s+/).length;
  assert.ok(words > 90 && words < 180, `${words} words`);
});

test("recordings: silent, too short and too long are refused", () => {
  assert.match(recordingProblem("consent", 6, 0.001)!, /silent/);
  assert.match(recordingProblem("consent", 1.5, 0.5)!, /whole sentence/);
  assert.match(recordingProblem("sample", 12, 0.5)!, /at least 20/);
  assert.match(recordingProblem("sample", 200, 0.5)!, /under 120/);
  assert.equal(recordingProblem("sample", 45, 0.4), null);
});

test("WAV: written as 16-bit mono PCM, read back, and two joined end to end", () => {
  const a = wavFromSamples(new Float32Array([0, 0.5, -0.5, 1]), 24000);
  assert.equal(a.length, 44 + 8);
  const pa = wavPcm(a)!;
  assert.equal(pa.sampleRate, 24000);
  assert.equal(pa.pcm.length, 8);
  const b = wavFromSamples(new Float32Array([0.25, -1]), 24000);
  const j = joinWavs(a, b)!;
  assert.equal(wavPcm(j)!.pcm.length, 12);
  assert.equal(joinWavs(a, wavFromSamples(new Float32Array([0]), 16000)), null, "different rates are not joined");
  assert.equal(wavPcm(new Uint8Array(10)), null);
});
