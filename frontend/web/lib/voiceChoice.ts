/**
 * THE STUDENT'S CHOSEN VOICE in the browser (Settings → Preferences → Voice; lib/voices.ts has the voices). Kept on
 * this device, like the theme; sent with every voice request (/api/tts, /api/voice/say) and every new lecture, so
 * the board narration and the planning chat speak in it. No choice = Aria's own voice.
 */
const KEY = "aria.voice";

/**
 * A lesson's own voice, for as long as it plays (Teacher mode, lib/teach: a student watching a teacher's link hears
 * the teacher's voice, whatever voice the student chose; and reuses the narration already made for it). Not stored.
 */
let forced: string | null = null;
let forcedName: string | null = null;
/** `name`: who that voice is, when it is a teacher's own cloned voice ("v-<id>"), so the lesson names them, not Aria. */
export function forceVoice(key: string | null, name?: string | null): void {
  forced = key;
  // (A mood may ride on the key, "v-<id>+funny": lib/teachers.ts.)
  forcedName = key && /^v-[a-z0-9]{6,21}(\+[a-z]+)?$/.test(key) && name?.trim() ? name.trim().slice(0, 60) : null;
}

/**
 * THE TEACHER WHOSE OWN VOICE IS SPEAKING (owner, 2026-12-12: "I have saved my voice and using it so ideally instead of
 * Aria, Zara my name … should be used"): their name while a lesson made in their cloned voice plays, else null.
 */
export function forcedSpeakerName(): string | null {
  return forced ? forcedName : null;
}

export function voiceChoice(): string | null {
  if (typeof window === "undefined") return null;
  if (forced) return forced;
  try { return window.localStorage.getItem(KEY); } catch { return null; }
}

export function setVoiceChoice(key: string | null): void {
  try {
    if (key && key !== "aria") window.localStorage.setItem(KEY, key);
    else window.localStorage.removeItem(KEY);
  } catch { /* private mode: Aria's voice */ }
  window.dispatchEvent(new CustomEvent("aria:voice-changed", { detail: key ?? "aria" }));
}

/** The JSON body fields for a voice request: `{ voice }` when the student chose one. */
export function voiceField(): { voice?: string } {
  const v = voiceChoice();
  return v ? { voice: v } : {};
}
