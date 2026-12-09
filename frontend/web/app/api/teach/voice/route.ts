import { NextResponse } from "next/server";
import { caller } from "@/lib/teach/server";
import { saveTeacherProfile, teacherProfile } from "@/lib/teach/store";
import { cloneTeacherVoice } from "@/lib/teach/voice";
import { wavPcm, CONSENT_MAX_S, SAMPLE_MAX_S, SAMPLE_MIN_S, CONSENT_MIN_S } from "@/lib/teach/voiceRules";

/**
 * POST /api/teach/voice {consent, sample, agree: true} — the teacher's own voice cloned (lib/teach/voice.ts) from their
 * two recordings (WAV, base64): the consent sentence and the passage. Only for the signed-in teacher's own voice, with
 * their recorded consent and their confirmation. Their lessons then speak in it. DELETE: their voice is no longer used.
 * In development, the header `x-teach-voice-dry-run: 1` makes a test id without calling Google.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const seconds = (wav: Uint8Array) => { const p = wavPcm(wav); return p ? p.pcm.length / 2 / p.sampleRate : 0; };

export async function POST(req: Request) {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Set up Teacher mode first." }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { consent?: unknown; sample?: unknown; agree?: unknown } | null;
  if (body?.agree !== true) return NextResponse.json({ error: "Please confirm this is your own voice." }, { status: 400 });
  const wav = (v: unknown) => (typeof v === "string" && v.length < 16_000_000 ? new Uint8Array(Buffer.from(v, "base64")) : null);
  const consent = wav(body.consent);
  const sample = wav(body.sample);
  const cs = consent ? seconds(consent) : 0;
  const ss = sample ? seconds(sample) : 0;
  if (!consent || cs < CONSENT_MIN_S || cs > CONSENT_MAX_S) return NextResponse.json({ error: "Please record the consent sentence again." }, { status: 400 });
  if (!sample || ss < SAMPLE_MIN_S || ss > SAMPLE_MAX_S) return NextResponse.json({ error: `Please read the passage for ${SAMPLE_MIN_S}–${SAMPLE_MAX_S} seconds.` }, { status: 400 });
  const dryRun = process.env.NODE_ENV !== "production" && req.headers.get("x-teach-voice-dry-run") === "1";
  try {
    const made = await cloneTeacherVoice({ sample, consent, displayName: profile.displayName, dryRun });
    console.log(`[teach-voice] ${me.id.slice(0, 8)}: voice made (${made.key}${dryRun ? ", dry run" : ""}) from ${cs.toFixed(1)} s consent + ${ss.toFixed(1)} s passage`);
    const saved = await saveTeacherProfile(me.id, { voice: { voiceId: made.voiceId, key: made.key, createdAt: new Date().toISOString() }, lessonVoice: "own" });
    return NextResponse.json({ profile: saved });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Your voice could not be made." }, { status: 502 });
  }
}

export async function DELETE() {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const profile = await teacherProfile(me.id);
  if (!profile) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ profile: await saveTeacherProfile(me.id, { voice: null, lessonVoice: "aria" }) });
}
