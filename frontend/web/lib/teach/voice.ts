import "server-only";
import { randomBytes } from "node:crypto";
import { customVoiceKey } from "@/lib/voices";
import { joinWavs } from "./voiceRules";

/**
 * A teacher's own voice cloned by Google (Gemini TTS "replicated" voices, POST /v1beta/voices — the same call that made
 * Zara's and Kai's voices: persona-lab/tools/clone_voice.py). Their passage is the source; their recorded consent
 * sentence is checked by Google against the words on screen. When Google says the voices don't match, it is tried once
 * more with the consent first and then the passage (what matched for Aria, 2026-11-12). `dryRun` (development only)
 * answers with a made-up id and calls no one, for tests.
 */
export async function cloneTeacherVoice(input: { sample: Uint8Array; consent: Uint8Array; displayName: string; dryRun?: boolean }): Promise<{ voiceId: string; key: string }> {
  if (input.dryRun) {
    const voiceId = `voice_test${randomBytes(5).toString("hex")}`;
    return { voiceId, key: customVoiceKey(voiceId)! };
  }
  const apiKey = process.env.GEMINI_TTS_API_KEY?.trim();
  if (!apiKey) throw new Error("Voice cloning is not set up on this server.");
  const call = async (source: Uint8Array) => {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/voices", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ store: true, voice: { model: process.env.GEMINI_TTS_CLONE_MODEL ?? "gemini-3.8-flash-tts", type: "replicated", display_name: input.displayName.slice(0, 60), replicated: {
        source_audio: { mime_type: "audio/wav", data: Buffer.from(source).toString("base64") },
        consent_audio: { mime_type: "audio/wav", data: Buffer.from(input.consent).toString("base64") },
      } } }),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, body, text };
  };
  let r = await call(input.sample);
  if (!r.ok && /mismatch/i.test(r.text)) {
    const joined = joinWavs(input.consent, input.sample);
    if (joined) r = await call(joined);
  }
  if (!r.ok) {
    const msg = String((r.body.error as { message?: string } | undefined)?.message ?? r.text).slice(0, 300);
    console.warn(`[teach-voice] clone refused (${r.status}): ${msg}`);
    if (/phrase|consent|match/i.test(msg)) throw new Error("Google could not match your consent recording to the sentence on screen. Please read it again, exactly as written.");
    throw new Error("Your voice could not be made just now. Please try again in a minute.");
  }
  const v = (r.body.replicated_voice ?? r.body) as { id?: string; name?: string };
  const voiceId = String(v.id ?? v.name ?? "").split("/").pop() ?? "";
  const key = customVoiceKey(voiceId);
  if (!key) throw new Error("Google made the voice but sent back an id this app does not recognise.");
  return { voiceId, key };
}
