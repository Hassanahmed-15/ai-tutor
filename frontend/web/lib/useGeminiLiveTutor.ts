"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { isPauseIntent, isResumeIntent } from "./voice/lectureIntent";
import { ensureRunning, registerAudioContext } from "./voice/audioOutput";
import type { DrawScript } from "@/components/sketch/LiveSketch";
// RELATIVE, not "@/lib/adhd/mouth". This module is pulled into the CJS test build, where the "@/"
// alias has no runtime resolver — the existing "@/components/..." line above survives only because
// it is `import type` and erases at compile time. A value import must be relative or two unrelated
// test files fail with "Cannot find module".
import { appendSpeechText, attachMouthAnalyser, beginSpeechScript, clearMouthTimeline, detachMouthAnalyser, endSpeechScript, extendSpeechAudio, scheduleMouthFrames, type MouthToken } from "./adhd/mouth";
import { addCost, recordJsonCost } from "./costLedger";
import { geminiLiveCostFor, type GeminiLiveUsage } from "./modelPricing";
import {
  isDrawingRequest,
  PAUSE_LECTURE_TOOL,
  RESUME_LECTURE_TOOL,
  SHOW_BOARD_TOOL,
} from "./geminiLiveContract";
import { topicWordsFrom } from "./voice/addressing";
import { HeuristicVoiceprint, NoSpeakerVerifier } from "./voice/runtime/speakerProfile";
import { SharedVoiceGate as VoiceGate, type GateDecision, type GateProfile, type SharedGateDiagnostics } from "./voice/sharedVoiceGate";
import { SileroVad } from "./voice/sileroVad";
import { VoiceSessionMachine, type VoiceSessionSnapshot, type VoiceSurface } from "./voice/sessionMachine";
import { PlaybackGenerationController, type PlaybackToken } from "./voice/playbackGeneration";
import { profileForSurface } from "./voice/surfacePolicy";
import {
  browserSemanticPrefilterAvailable,
  createBrowserLocalTranscriber,
  type LocalTranscriber,
} from "./voice/localTranscriber";
import { reportClientSpend } from "./spendTag";
import { voiceField } from "./voiceChoice";

const LIVE_MODEL_FOR_SPEND = "gemini-live";

/** Which Live models take a thinkingConfig. The 3.8 line rejects it at the socket. */
/** The live voice every surface had: the accessibility players keep it. */
export const DEFAULT_LIVE_VOICE = "Kore";
/**
 * Aria's live voice in the standard lecture and the home page's planning chat: the Gemini voice
 * closest to the lecture's OpenAI "nova" (bright, warm), so answering a spoken question does not
 * sound like a different person (owner, 2026-10-17).
 */
export const ARIA_LIVE_VOICE = "Zephyr";

/** How long after a say() the server's closing of the PREVIOUS turn is still expected (lib/useGeminiLiveTutor.ts say). */
export const OLD_TURN_CLOSE_MS = 3_000;

export function supportsThinkingLevel(model: string): boolean {
  return !/gemini-3\.8-live/.test(model);
}

export type GeminiLiveStatus =
  | "idle"
  | "connecting"
  | "live"
  | "drawing"
  | "mic-denied"
  | "blocked"
  | "error";

export type GeminiLiveBoard = {
  script: string;
  draw?: DrawScript;
  concept?: string;
  reuseContext?: boolean;
  /** The student spoke while it was being drawn: show it, but do not start talking over them. */
  interrupted?: boolean;
};

type TranscriptRole = "student" | "tutor";
type SessionEndReason = "user" | "idle" | "timeout" | "error";

/**
 * Is this utterance actually aimed at the teacher?
 *
 * WHY THIS IS NOT A MODEL CALL. The decision has to be made in the gap between the student
 * finishing a sentence and the lecture resuming — a round trip would cost more time than the
 * pause it is trying to avoid. So it is a cheap local heuristic, and it is deliberately biased
 * toward answering YES: treating a real question as incidental would ignore the student, which is
 * far worse than pausing briefly for a cough.
 *
 * It runs on the FINAL transcript only, never on interim text, because interim results routinely
 * truncate mid-word and a half-word would classify as noise.
 */
const BACKCHANNEL = new Set([
  "mm", "mmm", "mhm", "mm-hm", "uh", "uh-huh", "um", "hmm", "huh", "ah", "oh", "ok", "okay",
  "yeah", "yep", "yes", "no", "right", "sure", "cool", "nice", "wow", "hm", "eh", "haha",
]);

/** Openers that make an utterance an instruction even without a question mark. */
const IMPERATIVE = /^(?:can|could|would|will|please|explain|show|draw|tell|repeat|say|go|stop|pause|resume|wait|hold|skip|slow|speed|why|what|how|when|where|who|which|is|are|does|do|did|should|am)\b/i;
const PAUSE_COMMAND = /^(?:aria\s+|teacher\s+|please\s+)*(?:pause|stop|wait|hold(?:\s+on)?)(?:\s+(?:the\s+)?lecture)?[.!\s]*$/i;
// A leading acknowledgement ("okay okay, carry on") is still a resume command: that is how people
// actually say it, and treating it as a question re-planned the lecture instead of resuming it.
const RESUME_COMMAND = /^(?:(?:ok(?:ay)?|alright|all\s+right|yes|yeah|right|sure|fine)[,.!\s]+)*(?:aria\s+|teacher\s+|please\s+)*(?:continue|resume|keep\s+going|carry\s+on|start\s+again|go\s+on)(?:\s+(?:the\s+)?lecture)?[.!\s]*$/i;

export type StudentTurnKind = "incidental" | "pause" | "resume" | "drawing" | "question";

/**
 * "Slow down", "too fast", "explain it slowly", "speed up" (owner, 2026-11-11: asked Aria to slow down on
 * a drawn slide and nothing happened — speed had no spoken control, and the slide's narration plays at
 * the player's speed). The question in the same sentence is still answered.
 */
export function speedRequestOf(raw: string): "slower" | "faster" | null {
  const t = raw.toLowerCase();
  if (/\b(?:slow(?:er)?\s+(?:it\s+)?down|slower|too\s+(?:fast|quick(?:ly)?|rapid(?:ly)?)|(?:more\s+)?slowly|less\s+fast|not\s+so\s+fast)\b/.test(t)) return "slower";
  if (/\b(?:speed\s+(?:it\s+)?up|faster|too\s+slow(?:ly)?|go\s+quicker|more\s+quickly)\b/.test(t)) return "faster";
  return null;
}

export function classifyStudentTurn(raw: string): StudentTurnKind {
  const text = raw.trim();
  if (!text || !isAddressedToTeacher(text)) return "incidental";
  // Judged as requests in a sentence ("Aria, can you pause the lecture?"), not exact phrases:
  // the anchored patterns let a polite pause through as a question, which then auto-resumed.
  if (PAUSE_COMMAND.test(text) || isPauseIntent(text)) return "pause";
  if (RESUME_COMMAND.test(text) || isResumeIntent(text)) return "resume";
  if (isDrawingRequest(text)) return "drawing";
  return "question";
}

export type TutorTurnCompletionAction = "resume-lecture" | "complete-turn";

export function getTutorTurnCompletionActions(
  pendingLectureResume: boolean,
  studentSpeaking: boolean,
  studentTurnKind: StudentTurnKind = "question",
): TutorTurnCompletionAction[] {
  return pendingLectureResume && !studentSpeaking && studentTurnKind !== "pause"
    ? ["resume-lecture", "complete-turn"]
    : ["complete-turn"];
}

/**
 * SUPERSEDED FOR GATING by lib/voice/addressing.ts, which judges words in context (is Aria talking,
 * is she waiting for an answer, what is the lesson about). This remains only for
 * `classifyStudentTurn`, which routes a turn the gate has ALREADY accepted into pause / resume /
 * drawing / question — where its generous defaults are harmless because nothing here decides
 * whether to interrupt.
 */
export function isAddressedToTeacher(raw: string): boolean {
  const text = raw.trim().toLowerCase().replace(/[.,!]+$/g, "");
  if (!text) return false;

  // A question mark settles it.
  if (raw.includes("?")) return true;

  const words = text.split(/\s+/).filter(Boolean);

  // One or two words that are pure acknowledgement — "mm-hm", "okay", "yeah yeah".
  if (words.length <= 2 && words.every((w) => BACKCHANNEL.has(w.replace(/[^a-z-]/g, "")))) return false;

  // A single word that is not an acknowledgement is ambiguous; err toward listening.
  if (words.length <= 2) return true;

  // Interrogative or imperative opener — "what does that mean", "draw the cycle", "slow down".
  if (IMPERATIVE.test(text)) return true;

  // Addressed by name.
  if (/\b(aria|teacher)\b/.test(text)) return true;

  // Anything else of real length is treated as addressed. Three or more words directed at nobody
  // is uncommon enough that the cost of being wrong here is low.
  return words.length >= 3;
}

export type UseGeminiLiveTutorOptions = {
  topic: string;
  getBeatContext: () => string;
  getLessonContext?: () => string;
  /**
   * The student's uploaded document, read when the session connects.
   *
   * Added because the voice tutor had no document at all while the text chat did — so the same
   * question about the same paper got a grounded answer typed and a general one spoken.
   */
  getDocumentContext?: () => string;
  /** What the lesson was built to answer — the student's question, or the area they selected. */
  lessonQuestion?: string;
  /**
   * The upload's page-image handle (from parse-pdf). When set, the session is shown the pages
   * themselves once it is live — the only way Aria can know a scanned document, which has no text.
   * Watched, not read once: planning connects before the upload has finished parsing.
   */
  documentId?: string;
  mood?: string;
  onBoardRequest: (board: GeminiLiveBoard) => void;
  /** The board section on screen now, so a follow-up drawing can continue it rather than start over. */
  getPreviousBoard?: () => string;
  onTranscript?: (role: TranscriptRole, text: string, final: boolean) => void;
  onSessionEnded?: (reason: SessionEndReason) => void;
  onStudentSpeechStarted?: () => void;
  onStudentSpeechStopped?: () => void;
  /** Fired when finalised student speech was NOT addressed to the teacher (a cough, an
   *  acknowledgement, someone else in the room). The caller should resume the lecture rather than
   *  stay paused for a turn that is not coming. */
  onIncidentalSpeech?: () => void;
  /**
   * Every barge-in decision, with the reason it was made.
   *
   * Exposed so a room where the tutor stops too readily — or not readily enough — can be diagnosed
   * from the decision trail instead of guesswork. See `lib/interruptionGate.ts`.
   */
  onInterruptionDecision?: (decision: GateDecision) => void;
  onExplicitPause?: () => void;
  onExplicitResume?: () => void;
  onTutorTurnComplete?: () => void;
  onPauseLecture?: () => void;
  onResumeLecture?: () => void;
  alwaysOn?: boolean;
  /**
   * While this returns true, Aria speaks only when asked to by `say()` or `sendText()`; a reply she
   * generates on her own to something the student said is neither played nor transcribed.
   *
   * For the planning conversation, where the question on screen must be the question she asks. The
   * live model answers every finished student turn by itself, and measured in real runs it asked
   * questions of its own ("Are you familiar with dynamic programming in this context?") while a
   * different one was on screen — an instruction not to did not stop it. The reply is already
   * spoken by the time the student's transcript reaches the page, so it cannot be silenced from
   * there; it has to be held here, as it arrives. Unset everywhere else, which is unchanged.
   */
  holdUnpromptedReplies?: () => boolean;
  /**
   * The browser is holding Aria's audio output (and the microphone capture that shares it) stopped
   * until the student interacts. Surfaced so the page can ask for a tap; any tap resumes it.
   */
  onOutputBlocked?: () => void;
  /** The student asked for the lecture to go slower or faster (speedRequestOf). */
  onSpeedRequest?: (direction: "slower" | "faster") => void;
  /** A reply was expected and never made a sound, even after asking again. */
  onSilentReply?: () => void;
  /**
   * How suspicious the voice gate is of sound in the room. See lib/voice/voiceGate.ts.
   *
   * "lecture": Aria narrates for minutes at a time; nothing stops her without positive evidence.
   * "conversation": Aria asks and waits; a plain answer in the student's voice is a turn.
   */
  gateProfile?: GateProfile;
  /** Enrol and match the student's voice (default on). Off means the gate judges words alone. */
  speakerVerification?: boolean;
  /** A call by name is never lost (lib/voice/runtime/arbiter.ts). Off by default. */
  callByNameAlwaysHeard?: boolean;
  /**
   * Is the tutor audibly speaking right now, beyond the Live audio this hook plays itself?
   *
   * The lecture player narrates through its own TTS path, which this hook cannot see. Without
   * this the gate believed the tutor was silent for the whole lecture and lowered its bar exactly
   * when it should have been highest.
   */
  getTutorSpeaking?: () => boolean;
  /** True while what is being read aloud answers the student's own request (a slide they asked for). */
  getInConversation?: () => boolean;
  adhdMode?: boolean;
  /**
   * Opens the session with the CASUAL check-in persona instead of the tutor one, and with
   * `resume_lecture` as its only tool.
   *
   * Read at connect time, like every other option here, so flipping it on a live session does
   * nothing — the caller must `stop()` and `start()` again to change persona. That is not a
   * limitation to work around: the system instruction is fixed for the life of a Live socket, so a
   * reconnect is the only honest way to change who is talking.
   */
  checkinMode?: boolean;
  /**
   * Opens the session with the LESSON-DESIGN persona: the tutor who keeps the student company while
   * their lesson is generated, with no lecture and no board to talk about.
   *
   * Read at connect time like checkinMode above, and for the same reason — a Live socket's system
   * instruction is fixed for its lifetime, so changing persona means reconnecting.
   */
  designMode?: boolean;
  /** Design mode only: the student cannot see the screen, so progress must be spoken. */
  blindMode?: boolean;
  /** Design mode only: what the lesson is being built from, so the persona can refer to it. */
  sourceKind?: "pdf" | "pptx" | "pages" | "topic";
  /** Optional first name, so the tutor can address the student naturally. */
  studentName?: string;
  boardTextOnly?: boolean;
  /** A canvas lecture: a slide asked for is drawn as a canvas board (lib/canvas/questionBoard.ts). Null otherwise. */
  getCanvasBoard?: () => { sessionId?: string | null } | null;
  lectureControlTools?: boolean;
  startMuted?: boolean;
  examMode?: boolean;
  examQuestions?: string[];
  /** Exam mode: the line that opens the session (default: greet and ask question 1). A viva resuming after a dropped
   * connection passes "carry on from question N" instead. */
  examOpening?: string;
  /** Overrides for this session's caps (a teacher's viva may run longer than an oral test). Unset = as before. */
  maxSessionMs?: number;
  idleTimeoutMs?: number;

  /**
   * Extra tools this session can call, and the handler that runs them.
   *
   * Added so a caller can make Gemini the ORCHESTRATOR of the app rather than just the narrator of
   * a lecture — the voice-first mode declares navigation, lecture control and status tools this
   * way. They are additive: when omitted, the session offers exactly the tools it always did, so
   * every existing player is unaffected.
   *
   * `onCustomToolCall` returns the string Gemini receives back as the tool's output. Returning a
   * sentence rather than a status code matters: it is fed straight back into the conversation, so
   * "The lecture is ready — 8 sections" lets Gemini say something useful, where "ok" leaves it
   * guessing.
   */
  customTools?: GeminiToolDeclaration[];
  onCustomToolCall?: (name: string, args: Record<string, unknown>) => Promise<string> | string;
  /** Replaces the built-in system instruction when provided. */
  systemInstruction?: string;
  /** Overrides the prebuilt voice name. */
  voiceName?: string;
  /**
   * Speak in Aria's CLONED voice instead of Live's own (the planning chat; owner, 2026-11-27). No Live model takes
   * a cloned voice, so Live still listens and thinks, its audio is never played, and each sentence of its
   * transcript is spoken by /api/voice/say as soon as it is complete. Falls back to Live's voice when the server
   * has no clone set up, or for the rest of the session once a sentence fails.
   */
  clonedVoice?: boolean;
  /** Identifies the UI surface in diagnostics; turn-taking remains identical on every surface. */
  voiceSurface?: VoiceSurface;
  /** Enables the richer internal diagnostics panel without changing voice policy. */
  debugVoice?: boolean;
};

/**
 * The subset of Gemini's function-declaration schema this app uses.
 *
 * `parametersJsonSchema` rather than `parameters`, matching the built-in tools in
 * geminiLiveContract.ts — the two forms are not interchangeable in the SDK.
 */
export type GeminiToolDeclaration = {
  name: string;
  description: string;
  parametersJsonSchema?: {
    type: "object";
    properties?: Record<string, { type: string; description?: string; enum?: readonly string[] }>;
    required?: readonly string[];
    additionalProperties?: boolean;
  };
};

type GeminiSession = {
  sendRealtimeInput: (input: {
    text?: string;
    audio?: { data: string; mimeType: string };
    audioStreamEnd?: boolean;
    /**
     * Manual turn boundaries, valid only while `automaticActivityDetection.disabled` is true.
     *
     * The empty objects are the whole payload — the signal is the presence of the field. They
     * replace `audioStreamEnd`, which belongs to the automatic mode this session no longer uses.
     */
    activityStart?: Record<string, never>;
    activityEnd?: Record<string, never>;
  }) => void;
  sendClientContent: (input: {
    turns: Array<{ role: "user" | "model"; parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> }>;
    turnComplete?: boolean;
  }) => void;
  sendToolResponse: (input: {
    functionResponses:
      | { id?: string; name?: string; response?: Record<string, unknown> }
      | Array<{ id?: string; name?: string; response?: Record<string, unknown> }>;
  }) => void;
  close: () => void;
};

type GeminiFunctionCall = {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
};

type GeminiServerMessage = {
  /** Per-turn token usage — not cumulative, so every message's figure is added. */
  usageMetadata?: GeminiLiveUsage;
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string }; text?: string }> };
    inputTranscription?: { text?: string };
    interimInputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    generationComplete?: boolean;
    turnComplete?: boolean;
    interrupted?: boolean;
  };
  toolCall?: { functionCalls?: GeminiFunctionCall[] };
  toolCallCancellation?: { ids?: string[] };
  voiceActivity?: { voiceActivityType?: string };
};

type AudioWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };

/**
 * Keeps the learner's latest microphone intent even before a MediaStreamTrack exists.
 *
 * Token minting, permission and the Live socket resolve independently. Previously an unmute during
 * that window found no track and returned, then `startMicrophone` blindly applied `startMuted`.
 * The UI said Listening while the physical track stayed disabled. This small state holder makes
 * the eventual track consume the latest intent instead of the connection-time default.
 */
export class MicrophoneIntent {
  private enabled: boolean;

  constructor(startMuted: boolean) {
    this.enabled = !startMuted;
  }

  set(next: boolean) {
    this.enabled = next;
  }

  get() {
    return this.enabled;
  }

  apply(track: Pick<MediaStreamTrack, "enabled">) {
    track.enabled = this.enabled;
  }
}

const INPUT_SAMPLE_RATE = 16_000;

/** 16-bit mono WAV from float PCM frames — the second-opinion clip sent to /api/voice-transcribe. */
function pcmToWav(frames: Float32Array[], sampleRate: number): ArrayBuffer {
  const total = frames.reduce((n, f) => n + f.length, 0);
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + total * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, total * 2, true);
  let offset = 44;
  for (const frame of frames) for (let i = 0; i < frame.length; i++, offset += 2) {
    const v = Math.max(-1, Math.min(1, frame[i]));
    view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return buffer;
}
/** One gate frame: 20 ms at 16 kHz. Matches public/voice/capture-worklet.js. */
const FRAME_SAMPLES = 320;
const OUTPUT_SAMPLE_RATE = 24_000;

/**
 * How loud the tutor stays while the gate is waiting to hear whether it was addressed.
 *
 * Must match `DEFAULT_GATE_CONFIG.duckGain` — the gate reports the figure through `onDuck`, but a
 * reply that starts mid-episode has to build its bus at the same level before any callback runs.
 */
const DUCKED_GAIN = 0.25;



/**
 * Fade applied to each end of every PCM chunk, and to an interrupted stop, in seconds.
 *
 * Long enough to remove the step discontinuity that makes a click, short enough to be inaudible as
 * a fade — 1.5 ms is roughly one cycle at 650 Hz, well under the ~20 ms the ear needs to hear an
 * amplitude change as anything but a transient.
 */
const CHUNK_FADE_S = 0.0015;

/**
 * Fade applied when the tutor is cut off mid-word, in seconds.
 *
 * Longer than the chunk seam because it happens at an arbitrary point in a vowel, where amplitude
 * is at its highest — the discontinuity is correspondingly bigger. Still short enough that a
 * barge-in feels instant.
 */
const STOP_FADE_S = 0.012;
const IDLE_TIMEOUT_MS = 60_000;
const MAX_SESSION_MS = 5 * 60_000;
const EXAM_MAX_SESSION_MS = 12 * 60_000;
const SETTLE_MS = 500;
/** A reply marked as coming that has made no sound for this long is not coming. */
const NO_AUDIO_MS = 12_000;
/** The cloned voice (`clonedVoice`): pieces being made at once, and how long a piece may take to start sounding. */
const CLONE_IN_FLIGHT = 2;
const CLONE_FIRST_AUDIO_MS = 8_000;
/**
 * Google closes a session after about two minutes with nothing from the client. One silent 20 ms
 * frame this often kept an idle session open past 6.5 minutes, and she said nothing unprompted.
 */
const KEEP_ALIVE_MS = 20_000;

/**
 * Automatic recovery from a dropped Live socket.
 *
 * WHY THIS EXISTS. Every close was terminal: `onclose` called teardown, nothing dialled again, and
 * the student was left with a dead microphone and "Gemini Live disconnected." A lesson build runs
 * four to six minutes, and a Live session does not reliably last that long — the dev logs for a
 * single planning session show twenty separate token mints, which is this failure happening over
 * and over and being papered over by the student pressing the button again.
 *
 * Every active voice surface recovers. Deliberate stop, idle timeout, and session-cap teardowns set
 * `endedRef` before the socket closes, so their close callbacks cannot schedule a resurrection.
 *
 * BACKOFF, AND A CEILING. A server refusing connections (bad key, revoked project, quota) must not
 * be hammered: each attempt waits longer, and after MAX_RECONNECTS the session stays down with the
 * real reason on screen. Recovery is for transient drops, not for a misconfiguration that will
 * never succeed however many times it is retried.
 */
const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const MAX_RECONNECTS = RECONNECT_DELAYS_MS.length;

/**
 * Close codes that mean "do not bother trying again".
 *
 * 1000/1005 are ordinary end-of-session closes. 1008 is a policy close — denied access, revoked
 * key, quota — and retrying it produces the same refusal five more times while telling the student
 * it is reconnecting. Everything else (1006 abnormal, 1011 server error, network drops) is exactly
 * what recovery is for.
 */
const FATAL_CLOSE_CODES = new Set([1000, 1005, 1008]);

function getAudioContextConstructor() {
  return window.AudioContext || (window as AudioWindow).webkitAudioContext;
}

/** 16-bit little-endian PCM bytes (the cloned voice's stream) as Web Audio samples. */
function pcmBytesToFloat32(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const output = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let index = 0; index < output.length; index += 1) output[index] = Math.max(-1, Math.min(1, view.getInt16(index * 2, true) / 32768));
  return output;
}

/**
 * The finished pieces at the front of a transcript still arriving, and what is left over (the cloned voice speaks
 * one piece per call, starting at the first). A piece is a sentence — it ends at . ! or ? followed by a space — or,
 * in a long sentence, a clause: Live's transcript arrives at about speaking pace, so waiting for the full stop of a
 * 12-second sentence left 9 s of silence after the one before it (measured 2026-11-27). A clause is cut at a
 * comma, semicolon, colon or dash once it has `clauseChars` characters. A very short sentence ("Nice.") waits to be
 * joined to the next: one call sounds better and costs one wait, not two.
 * Pure, so it is unit-tested (lib/anim/clonedVoice.test.ts).
 */
export function takeSentences(buffer: string, minChars = 18, clauseChars = 55): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  const end = /[.!?]+["')\]]*\s+|[,;:]\s+|\s*[—–]\s*/g;
  let match: RegExpExecArray | null;
  while ((match = end.exec(buffer))) {
    const stop = match.index + match[0].length;
    const piece = buffer.slice(start, stop).trim();
    const sentenceEnd = /[.!?]/.test(match[0]);
    if (piece.length < (sentenceEnd ? minChars : clauseChars)) continue;
    sentences.push(piece);
    start = stop;
  }
  return { sentences, rest: buffer.slice(start) };
}

/** Whether this server has the cloned voice set up (/api/voice/say). Asked once per page. */
let clonedVoiceAvailable: Promise<boolean> | null = null;
function clonedVoiceOn(): Promise<boolean> {
  clonedVoiceAvailable ??= fetch("/api/voice/say", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : { on: false }))
    .then((json: { on?: boolean }) => json.on === true)
    .catch(() => false);
  return clonedVoiceAvailable;
}

function base64ToFloat32(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const output = new Float32Array(pcm.length);
  for (let index = 0; index < pcm.length; index += 1) {
    output[index] = Math.max(-1, Math.min(1, pcm[index] / 32768));
  }
  return output;
}

function downsample(samples: Float32Array, sourceRate: number) {
  if (sourceRate === INPUT_SAMPLE_RATE) return samples;
  const ratio = sourceRate / INPUT_SAMPLE_RATE;
  const output = new Float32Array(Math.max(1, Math.round(samples.length / ratio)));
  for (let outputIndex = 0; outputIndex < output.length; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio);
    const end = Math.min(samples.length, Math.floor((outputIndex + 1) * ratio));
    let sum = 0;
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) sum += samples[inputIndex];
    output[outputIndex] = sum / Math.max(1, end - start);
  }
  return output;
}

function float32ToPcm16Base64(samples: Float32Array) {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function appendTranscript(current: string, fragment: string) {
  const next = fragment.trimStart();
  if (!next) return current;
  if (!current) return next;
  if (next.startsWith(current)) return next;
  if (current.endsWith(next)) return current;
  const separator = /\s$/.test(current) || /^[,.;:!?]/.test(next) ? "" : " ";
  return `${current}${separator}${next}`;
}

export function useGeminiLiveTutor(options: UseGeminiLiveTutorOptions) {
  const [status, setStatus] = useState<GeminiLiveStatus>("idle");
  const [speaking, setSpeaking] = useState(false);
  /** Her audio is actually playing: `speaking` also covers the moment a reply is only expected. */
  const [audible, setAudible] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micAvailable, setMicAvailable] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const reactSessionId = useId();
  const machineRef = useRef<VoiceSessionMachine | null>(null);
  if (!machineRef.current) machineRef.current = new VoiceSessionMachine(options.voiceSurface ?? "shared", `voice-${reactSessionId}`);
  const [voiceSession, setVoiceSession] = useState<VoiceSessionSnapshot>(() => machineRef.current!.value);
  const playbackControllerRef = useRef<PlaybackGenerationController | null>(null);
  if (!playbackControllerRef.current) playbackControllerRef.current = new PlaybackGenerationController(machineRef.current.value.sessionId);
  const playbackTokenRef = useRef<PlaybackToken | null>(null);
  const sileroRef = useRef<SileroVad | null>(null);
  const vadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const micWatchdogRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const optionsRef = useRef(options);
  const sessionRef = useRef<GeminiSession | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  /** The capture node: an AudioWorkletNode, or a ScriptProcessorNode where worklets are unavailable. */
  const micProcessorRef = useRef<AudioNode | null>(null);
  const localTranscriberRef = useRef<LocalTranscriber | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const micIntentRef = useRef<MicrophoneIntent | null>(null);
  if (micIntentRef.current === null) micIntentRef.current = new MicrophoneIntent(options.startMuted === true);
  const playingSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  /**
   * A single node every reply chunk plays through, so the avatar's mouth follows the tutor's voice
   * as well as the scripted narration.
   *
   * Per-chunk analysers would be wrong: replies arrive as a stream of short buffers, so the mouth
   * would be re-attached and torn down several times a second. One persistent node on this context
   * gives a continuous envelope across the whole reply.
   */
  const mouthBusRef = useRef<GainNode | null>(null);
  const mouthTokenRef = useRef<MouthToken | undefined>(undefined);
  /** True from a reply's first accepted chunk until its first scheduled one: the lip-sync script begins there. */
  const speechScriptPendingRef = useRef(false);
  const nextPlayTimeRef = useRef(0);
  const responseInFlightRef = useRef(false);
  const turnCompleteRef = useRef(false);
  const turnCompletedRef = useRef(false);
  /**
   * A say() whose reply has not started yet. The server keeps a turn open about as long as its audio
   * would take to play, and a say() arriving inside it closes that OLD turn with `interrupted` +
   * `turnComplete`. Handled as usual, those muted the NEW reply: a student who tapped an answer while
   * Aria read the options heard nothing back (2026-10-18, measured: 37 chunks of "That's right"
   * received, none played). In this window an interruption can only be the old turn closing — a
   * student talking over her goes through beginStudentSpeech, which mutes on its own.
   */
  const sayAwaitingAudioRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** That old turn's `turnComplete`, still to come after its `interrupted`. */
  const oldTurnCompleteDueRef = useRef(false);
  const endSayWait = useCallback(() => {
    if (sayAwaitingAudioRef.current) clearTimeout(sayAwaitingAudioRef.current);
    sayAwaitingAudioRef.current = null;
    oldTurnCompleteDueRef.current = false;
  }, []);
  const boardChainPendingRef = useRef(false);
  const pendingLectureResumeRef = useRef(false);
  const studentSpeakingRef = useRef(false);
  const suppressCurrentTurnRef = useRef(false);
  /** True once say()/sendText() asked for a reply; cleared when the student addresses her again. */
  const promptedTurnRef = useRef(false);
  /**
   * Output mute: the tutor's VOICE is silenced, the session stays fully alive.
   *
   * Distinct from `muted`, which is the microphone. Muting the mic stops Gemini hearing the
   * student; it does nothing about Gemini talking, so a "Mute" button wired only to the mic leaves
   * the tutor audibly speaking over someone who just asked for quiet. Both exist because they are
   * genuinely different requests, and the UI now offers each by name.
   */
  const outputMutedRef = useRef(false);
  /*
   * THE CLONED VOICE (`clonedVoice`). `cloneOnRef`: on for this session (the server has it, nothing failed).
   * `cloneTextRef`: her transcript not yet a whole sentence. `cloneQueueRef`: sentences being made, spoken in
   * order by `pumpClone`. `cloneGenRef` moves on whenever playback is cut, so a sentence still arriving from an
   * old reply is dropped. `cloneHeldTurnRef`: Live has finished its turn but the clone is still speaking it, so
   * the turn is kept open (responseInFlightRef) until the last sentence is in. `liveTurnAudioRef`: Live's own
   * audio for the reply, kept only to fall back on when the clone fails before saying anything of it.
   */
  const cloneOnRef = useRef(false);
  const cloneTextRef = useRef("");
  const cloneQueueRef = useRef<Array<{ text: string; chunks: Uint8Array[]; started: boolean; done: boolean; failed: boolean; wake: (() => void) | null }>>([]);
  const clonePumpingRef = useRef(false);
  const cloneGenRef = useRef(0);
  const cloneAbortRef = useRef(new Set<AbortController>());
  const cloneHeldTurnRef = useRef(false);
  const cloneSpokeThisTurnRef = useRef(false);
  const liveTurnAudioRef = useRef<string[]>([]);
  const cloneBusy = () => cloneOnRef.current && (cloneQueueRef.current.length > 0 || clonePumpingRef.current || cloneTextRef.current.trim().length > 0);
  /** Everything the clone was saying or about to say is dropped (a barge-in, a stop, a teardown). */
  const resetClone = () => {
    cloneGenRef.current += 1;
    for (const controller of cloneAbortRef.current) controller.abort();
    cloneAbortRef.current.clear();
    for (const line of cloneQueueRef.current) line.wake?.();
    cloneQueueRef.current = [];
    cloneTextRef.current = "";
    clonePumpingRef.current = false;
    cloneHeldTurnRef.current = false;
    cloneSpokeThisTurnRef.current = false;
    liveTurnAudioRef.current = [];
  };
  /** How many times this session has auto-reconnected. Reset by a successful connect. */
  const reconnectCountRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** True while a recovery is pending, so the UI can say "reconnecting" rather than "error". */
  const [reconnecting, setReconnecting] = useState(false);
  const [outputMuted, setOutputMuted] = useState(false);
  const contextOnlyTurnRef = useRef(false);
  /*
   * The student's "continue" was already carried out locally (the lecture is running again). Aria's
   * spoken acknowledgement of it — "okay, carrying on" — made her `speaking`, which froze the lecture
   * again until she finished: a stutter on every spoken resume. Her audio for that turn is skipped;
   * her tool calls still run (resuming is idempotent). Also set when a board she asked for is being
   * explained by the lesson's own synced narration (see show_board): one voice at a time, and the
   * narration is the one that knows where the drawing is. Cleared by the next student turn or by a turn
   * the app cues (say / sendText) — NOT at turn end: the model answers its own resume_lecture tool
   * response with a second generation ("great, let's keep going") after the first turnComplete, and
   * that played over the resumed narration.
   */
  const muteRepliesUntilStudentRef = useRef(false);
  /** This turn's words came from the second opinion; the model's transcript of it is a duplicate. */
  const turnWordsSettledRef = useRef(false);
  /** The last student turn's words, kept until her reply to it finishes (see finishTutorTurn). */
  const lastStudentTurnRef = useRef<{ text: string; turnKind: StudentTurnKind } | null>(null);
  /** A turn was discarded while a reply was playing; mute the reply that follows it (see onDiscard). */
  const discardAfterReplyRef = useRef(false);
  /*
   * THE LAST QUESTION SURVIVES A DROPPED CONNECTION. The preview Live model sometimes closes the
   * socket (1011 "Internal error") right after it has received a student's turn and before it
   * answers — measured: the question transcribed, then the close. The reconnect worked, but the
   * question was gone and Aria never answered. The turn's audio is kept until the model starts to
   * respond, and replayed once into the reconnected session if it never did.
   */
  const turnAudioRef = useRef<Float32Array[] | null>(null);
  const unansweredTurnRef = useRef<Float32Array[] | null>(null);
  const replaysRef = useRef(0);
  const sendFrameRef = useRef<((pcm: Float32Array) => void) | null>(null);
  const studentTranscriptRef = useRef("");
  const tutorTranscriptRef = useRef("");
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noAudioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keepAliveRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionOpenedAtRef = useRef(0);
  /** Sessions Google ended almost as soon as they opened: a loop, not a pause. */
  const quickClosesRef = useRef(0);
  /**
   * The barge-in decision, owned entirely by the client. See `lib/interruptionGate.ts`.
   *
   * Constructed lazily on the first mic frame because its callbacks close over `stopPlayback` and
   * the duck helpers, which are not defined yet at this point in the hook body.
   */
  const gateRef = useRef<VoiceGate | null>(null);
  /** The student's voiceprint. Outlives the gate and the session: the voice does not change on reconnect. */
  const verifierRef = useRef<HeuristicVoiceprint | null>(null);
  /** Every gate decision, kept so a wrong call in a real room can be explained afterwards. */
  const gateLogRef = useRef<GateDecision[]>([]);
  const gateEventsRef = useRef<SharedGateDiagnostics["events"]>([]);
  /**
   * Whether the tutor's voice is currently ducked rather than stopped.
   *
   * Tracked separately from the gate's own stage because teardown, mute and reconnect all need to
   * restore the gain without consulting the state machine.
   */
  const duckedRef = useRef(false);
  /**
   * Whether we have told the server a turn is in progress.
   *
   * With automatic VAD disabled the server does nothing until we say so, and an `activityEnd`
   * without a matching `activityStart` is a protocol error rather than a no-op.
   */
  const activityOpenRef = useRef(false);
  /**
   * Indirection so `endStudentSpeech` can close the turn.
   *
   * `closeActivity` is declared further down because it reads `sessionRef`, and the two would
   * otherwise form a declaration cycle. The ref is assigned once `closeActivity` exists.
   */
  const closeActivityRef = useRef<() => void>(() => undefined);
  /** Same indirection as `closeActivityRef`: the mic callback runs before `openActivity` exists. */
  const openActivityRef = useRef<() => void>(() => undefined);
  /**
   * Same indirection again, for the end-of-utterance close in the mic callback.
   *
   * That close must go through `endStudentSpeech` — it is the only thing that clears
   * `suppressCurrentTurnRef`, the hard mute on playback — and `endStudentSpeech` is a useCallback
   * declared further down.
   */
  const endStudentSpeechRef = useRef<() => void>(() => undefined);
  /** Same indirection: the gate is built before `flushStudentTranscript` exists. */
  const flushStudentTranscriptRef = useRef<() => void>(() => undefined);
  const endedRef = useRef(false);
  const connectingRef = useRef(false);
  /** Bumped on every start() and every teardown, so a stale in-flight connect can abandon itself. */
  const connectAttemptRef = useRef(0);
  const toolAbortControllersRef = useRef(new Map<string, AbortController>());
  const boardHandledThisTurnRef = useRef(false);
  const fallbackDrawingRef = useRef<(concept: string) => Promise<void>>(async () => undefined);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  useEffect(() => machineRef.current!.subscribe((snapshot) => setVoiceSession(snapshot)), []);

  const clearTimers = useCallback((preserveReconnect = false) => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (maxTimerRef.current) clearTimeout(maxTimerRef.current);
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    if (noAudioTimerRef.current) clearTimeout(noAudioTimerRef.current);
    noAudioTimerRef.current = null;
    if (keepAliveRef.current) clearInterval(keepAliveRef.current);
    keepAliveRef.current = null;
    // A pending reconnect is a timer like any other: an explicit stop must cancel it, or the
    // session the student just ended dials itself back a second later.
    if (!preserveReconnect && reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    if (micWatchdogRef.current) clearInterval(micWatchdogRef.current);
    idleTimerRef.current = null;
    maxTimerRef.current = null;
    settleTimerRef.current = null;
    if (!preserveReconnect) reconnectTimerRef.current = null;
    micWatchdogRef.current = null;
  }, []);

  /**
   * Called via a ref because `start` is defined below this point and the close handler is created
   * above it. A ref is the smallest way to break that cycle without reordering the whole hook.
   */
  const startRef = useRef<(() => Promise<void>) | null>(null);

  /**
   * Bring a dropped session back, or give up honestly.
   *
   * Returns true when a retry was scheduled, so the caller knows whether to report an error to the
   * student or to say it is reconnecting. Deliberate endings cannot enter this callback because
   * teardown marks them ended before closing the transport.
   */
  const scheduleReconnect = useCallback((closeCode?: number, reason?: string): boolean => {
    /*
     * GOOGLE ENDING AN IDLE SESSION IS NOT A REFUSAL. Measured on the live site: about two minutes
     * with nobody talking closes the session with 1008 "Session closed due to client inactivity.",
     * the same code as a revoked key, so it counted as permanent. The microphone stayed off for the
     * rest of the lecture while the screen said "Listening". Every other 1008 stays final.
     */
    const idleClose = closeCode === 1008 && /inactiv/i.test(reason ?? "");
    const comesBack = optionsRef.current.alwaysOn === true && (idleClose || closeCode === 1000 || closeCode === 1005);
    if (closeCode !== undefined && FATAL_CLOSE_CODES.has(closeCode) && !comesBack) return false;
    if (comesBack) {
      quickClosesRef.current = performance.now() - sessionOpenedAtRef.current < 20_000 ? quickClosesRef.current + 1 : 0;
      if (quickClosesRef.current >= 3) return false;
    }
    if (reconnectCountRef.current >= MAX_RECONNECTS) return false;

    const delay = RECONNECT_DELAYS_MS[reconnectCountRef.current];
    reconnectCountRef.current += 1;
    setReconnecting(true);
    setStatus("connecting");
    machineRef.current?.dispatch({ type: "DISCONNECTED", at: performance.now(), reason: `socket closed${closeCode ? ` (${closeCode})` : ""}` });

    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      /*
       * `endedRef` is cleared by start() itself. Reaching here means the drop was not the
       * student's doing, so the session is allowed to come back — but if something tore it down
       * deliberately in the meantime, clearTimers above has already cancelled this.
       */
      void startRef.current?.();
    }, delay);
    return true;
  }, []);

  const flushStudentTranscript = useCallback(() => {
    const text = studentTranscriptRef.current.trim();
    let turnKind: StudentTurnKind = "incidental";
    if (text) {
      optionsRef.current.onTranscript?.("student", text, true);
      turnKind = classifyStudentTurn(text);
      const speed = turnKind !== "incidental" ? speedRequestOf(text) : null;
      if (speed) optionsRef.current.onSpeedRequest?.(speed);
      if (turnKind === "incidental") {
        // Not a question or an instruction — a cough, a "mm-hm", or someone else in the room. The
        // audio already stopped (see beginStudentSpeech), but the lecture should pick up rather
        // than sit paused waiting for a turn that is not coming.
        optionsRef.current.onIncidentalSpeech?.();
      } else if (turnKind === "pause") {
        optionsRef.current.onExplicitPause?.();
      } else if (turnKind === "resume") {
        muteRepliesUntilStudentRef.current = true;
        optionsRef.current.onExplicitResume?.();
      }
    }
    studentTranscriptRef.current = "";
    if (text) lastStudentTurnRef.current = { text, turnKind };
    return { text, turnKind };
  }, []);

  flushStudentTranscriptRef.current = flushStudentTranscript;

  const flushTutorTranscript = useCallback(() => {
    const text = tutorTranscriptRef.current.trim();
    if (text) optionsRef.current.onTranscript?.("tutor", text, true);
    tutorTranscriptRef.current = "";
  }, []);

  /**
   * Ride the tutor's volume down without stopping it.
   *
   * This is the whole reason the gate can afford to wait for words. Ducking is instant and cheap to
   * be wrong about — a brief dip if the neighbour coughs — where stopping is not. The ramp is short
   * enough to feel immediate but not so abrupt that it clicks.
   *
   * The target is `mouthBusRef`, the one gain node every reply chunk already routes through. It is
   * null whenever the tutor is not speaking, in which case there is nothing to duck and the gate's
   * request is simply a no-op that `restoreTutorVolume` will not have to undo.
   */
  const duckTutorVolume = useCallback((gain: number) => {
    duckedRef.current = true;
    const bus = mouthBusRef.current;
    const context = audioContextRef.current;
    if (!bus || !context) return;
    try {
      bus.gain.cancelScheduledValues(context.currentTime);
      bus.gain.setTargetAtTime(gain, context.currentTime, 0.02);
    } catch {
      // A node belonging to a closed context cannot be scheduled against.
    }
  }, []);

  const restoreTutorVolume = useCallback(() => {
    duckedRef.current = false;
    const bus = mouthBusRef.current;
    const context = audioContextRef.current;
    if (!bus || !context) return;
    try {
      bus.gain.cancelScheduledValues(context.currentTime);
      bus.gain.setTargetAtTime(1, context.currentTime, 0.04);
    } catch {
      // Same as above: a torn-down context has nothing left to restore.
    }
  }, []);

  const stopPlayback = useCallback(() => {
    resetClone();
    playbackControllerRef.current?.invalidate();
    playbackTokenRef.current = null;
    endSpeechScript();
    clearMouthTimeline();
    const context = audioContextRef.current;
    const bus = mouthBusRef.current;
    /*
     * Fade the bus out before stopping the sources, rather than cutting them dead.
     *
     * A barge-in lands mid-vowel, where the waveform is nowhere near zero, so `source.stop()` on
     * its own leaves a full-amplitude step — the pop heard every time the tutor is interrupted.
     * Ramping the one node they all share takes every source down together, then the stop happens
     * just after the ramp has reached silence and is inaudible.
     *
     * The sources are still stopped explicitly: a fade alone would leave them playing silently,
     * holding the graph and the `onended` bookkeeping open.
     */
    const stopAt = context && bus ? context.currentTime + STOP_FADE_S : 0;
    if (context && bus) {
      try {
        bus.gain.cancelScheduledValues(context.currentTime);
        bus.gain.setValueAtTime(bus.gain.value, context.currentTime);
        bus.gain.linearRampToValueAtTime(0, stopAt);
      } catch {
        // A closed context cannot be scheduled against; fall through to the hard stop.
      }
    }
    for (const source of playingSourcesRef.current) {
      try {
        source.stop(stopAt);
      } catch {
        // A source that just ended cannot be stopped again.
      }
    }
    playingSourcesRef.current.clear();
    setAudible(false);
    if (noAudioTimerRef.current) clearTimeout(noAudioTimerRef.current);
    noAudioTimerRef.current = null;
    nextPlayTimeRef.current = audioContextRef.current?.currentTime ?? 0;
    setSpeaking(false);
    // The bus this duck applied to is about to be discarded, so the gain never needs unwinding —
    // but the flag must clear, or the next reply would build a fresh bus while we still believe the
    // tutor is ducked and never restore it.
    duckedRef.current = false;
    // Interruption and teardown both land here. Detaching is idempotent — a token that no longer
    // owns the analyser is ignored — so it is safe alongside the same call in `source.onended`.
    detachMouthAnalyser(mouthTokenRef.current);
    mouthTokenRef.current = undefined;
    mouthBusRef.current = null;
  }, []);

  const finishTutorTurn = useCallback(() => {
    if (turnCompletedRef.current) return;
    if (noAudioTimerRef.current) clearTimeout(noAudioTimerRef.current);
    noAudioTimerRef.current = null;
    turnCompletedRef.current = true;
    responseInFlightRef.current = false;
    turnCompleteRef.current = false;
    setSpeaking(false);
    /*
     * The student's words were usually flushed already, when their turn ended (onTurnEnd) — so
     * flushing again here found nothing, the turn read as "incidental", and an explicit "can you
     * draw this?" that the model answered with words alone was never drawn by the fallback below.
     */
    const flushed = flushStudentTranscript();
    const studentTurn = flushed.text ? flushed : lastStudentTurnRef.current ?? flushed;
    lastStudentTurnRef.current = null;
    flushTutorTranscript();

    const completeTurn = () => {
      const completionActions = getTutorTurnCompletionActions(
        pendingLectureResumeRef.current,
        studentSpeakingRef.current,
        studentTurn.turnKind,
      );
      for (const action of completionActions) {
        if (action === "resume-lecture") {
          pendingLectureResumeRef.current = false;
          optionsRef.current.onResumeLecture?.();
        } else {
          // requestResume can deliberately defer while React still mirrors the just-finished tutor
          // audio as speaking. Always release that deferred request after the resume tool handoff.
          optionsRef.current.onTutorTurnComplete?.();
        }
      }
      if (studentTurn.turnKind === "pause") pendingLectureResumeRef.current = false;
    };

    if (studentTurn.turnKind === "drawing" && !boardHandledThisTurnRef.current) {
      // Tool use is probabilistic even under a strict system instruction. Never let a model omit a
      // board the student explicitly requested: hold completion/resume and run the same async board
      // pipeline locally. This also prevents an early resume_lecture call from racing the drawing.
      boardChainPendingRef.current = true;
      void fallbackDrawingRef.current(studentTurn.text).finally(() => {
        boardChainPendingRef.current = false;
        completeTurn();
      });
      return;
    }

    completeTurn();
  }, [flushStudentTranscript, flushTutorTranscript]);

  const scheduleSettle = useCallback(() => {
    if (
      boardChainPendingRef.current ||
      responseInFlightRef.current ||
      playingSourcesRef.current.size > 0 ||
      !turnCompleteRef.current ||
      studentSpeakingRef.current
    ) {
      return;
    }
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      finishTutorTurn();
    }, SETTLE_MS);
  }, [finishTutorTurn]);

  /** A reply the caller did not ask for, while asking is required (see `holdUnpromptedReplies`). */
  const isHeldReply = useCallback(
    () => Boolean(optionsRef.current.holdUnpromptedReplies?.()) && !promptedTurnRef.current,
    [],
  );

  const markTutorActive = useCallback(() => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = null;
    turnCompletedRef.current = false;
    responseInFlightRef.current = true;
    turnCompleteRef.current = false;
    if (suppressCurrentTurnRef.current || contextOnlyTurnRef.current || muteRepliesUntilStudentRef.current || isHeldReply()) return;
    setSpeaking(true);
    /*
     * "Speaking" was set here with nothing to stop it staying set: a reply that never made a sound
     * left "Aria speaking…" up for good. A board still being drawn is not a silent reply.
     */
    if (playingSourcesRef.current.size > 0 || noAudioTimerRef.current) return;
    const arm = () => {
      noAudioTimerRef.current = setTimeout(() => {
        noAudioTimerRef.current = null;
        if (endedRef.current || playingSourcesRef.current.size > 0) return;
        // A reply the cloned voice is still making is not a silent one.
        if (boardChainPendingRef.current || cloneBusy()) return arm();
        responseInFlightRef.current = false;
        turnCompleteRef.current = false;
        turnCompletedRef.current = true;
        setSpeaking(false);
        gateRef.current?.log.log("conn", "silent-reply", performance.now(), `no audio after ${NO_AUDIO_MS} ms`, "bad");
        const unanswered = unansweredTurnRef.current;
        if (!unanswered || replaysRef.current >= 1 || !sessionRef.current || activityOpenRef.current) {
          optionsRef.current.onSilentReply?.();
          return;
        }
        replaysRef.current += 1;
        openActivityRef.current();
        turnAudioRef.current = null;
        for (const pcm of unanswered) sendFrameRef.current?.(pcm);
        closeActivityRef.current();
        unansweredTurnRef.current = unanswered;
        window.setTimeout(() => {
          if (!endedRef.current && playingSourcesRef.current.size === 0 && unansweredTurnRef.current === unanswered) optionsRef.current.onSilentReply?.();
        }, NO_AUDIO_MS);
      }, NO_AUDIO_MS);
    };
    arm();
  }, [isHeldReply]);

  const playAudioChunk = useCallback(
    (audio: string | Float32Array<ArrayBuffer>) => {
      if (suppressCurrentTurnRef.current || contextOnlyTurnRef.current || muteRepliesUntilStudentRef.current || isHeldReply()) return;
      // Dropped rather than buffered: a queue flushed on unmute would replay a turn the
      // conversation has already moved past.
      if (outputMutedRef.current) return;
      const AudioContextCtor = getAudioContextConstructor();
      if (!AudioContextCtor) throw new Error("This browser does not support Web Audio.");
      const context = audioContextRef.current ?? new AudioContextCtor();
      if (audioContextRef.current !== context) registerAudioContext(context);
      audioContextRef.current = context;
      /*
       * Suspended or (Safari) interrupted: the chunks below would queue against a frozen clock —
       * "Aria is speaking", nothing audible, and the lecture held for her. Ask for a tap instead of
       * failing silently; the tap resumes this context (lib/voice/audioOutput).
       */
      if (context.state !== "running") {
        void ensureRunning(context, 1_500).then((running) => {
          if (!running) optionsRef.current.onOutputBlocked?.();
        });
      }

      let playbackToken = playbackTokenRef.current;
      if (!playbackToken) {
        playbackToken = playbackControllerRef.current!.begin(`gemini-${performance.now().toFixed(3)}`);
        playbackTokenRef.current = playbackToken;
        speechScriptPendingRef.current = true;
        gateRef.current?.responseStarted?.(performance.now());
        machineRef.current?.dispatch({ type: "TUTOR_AUDIO_START", at: performance.now(), generation: playbackToken.generation });
      }
      const samples = typeof audio === "string" ? base64ToFloat32(audio) : audio;
      playbackControllerRef.current!.noteAccepted(playbackToken, samples.length);
      const buffer = context.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
      buffer.copyToChannel(samples, 0);
      // Build the mouth bus once per context, then route every chunk through it.
      if (!mouthBusRef.current || mouthBusRef.current.context !== context) {
        const bus = context.createGain();
        // A duck can be asked for while the tutor is between chunks, when there is no bus to apply
        // it to. Honouring it on the bus we are about to build keeps the reply quiet as intended
        // instead of letting it come back at full volume mid-episode.
        bus.gain.value = duckedRef.current ? DUCKED_GAIN : 1;
        bus.connect(context.destination);
        mouthBusRef.current = bus;
        mouthTokenRef.current = attachMouthAnalyser(context, bus);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      /*
       * A ~1.5 ms fade on each end of every chunk. This is the beep.
       *
       * Gemini sends the reply as a stream of short PCM buffers that are scheduled back to back.
       * A buffer starts and ends at whatever sample value the encoder happened to land on, which is
       * almost never zero — so each seam is a step discontinuity in the waveform, and a step is a
       * click. Because the chunks arrive at a steady cadence, the clicks do too, and a periodic
       * click train is heard as a tone: the "beep" is the chunk rate itself.
       *
       * Ramping each chunk up from and back down to silence forces every seam to zero, so the
       * clicks have nothing to click about. 1.5 ms is below the ear's pitch-perception threshold,
       * so it removes the transient without softening consonants or sounding like a fade.
       */
      const chunkGain = context.createGain();
      chunkGain.connect(mouthBusRef.current);
      source.connect(chunkGain);
      source.onended = () => {
        playingSourcesRef.current.delete(source);
        if (playingSourcesRef.current.size === 0) setAudible(false);
        const currentGeneration = playbackControllerRef.current?.accept(playbackToken) === true;
        if (currentGeneration) playbackControllerRef.current?.notePlayed(playbackToken, samples.length);
        // Each chunk owns a gain node; leaving them attached would grow the graph for the whole
        // reply and keep every one of them summing into the bus.
        try {
          chunkGain.disconnect();
        } catch {
          // Already detached by a teardown that ran first.
        }
        if (currentGeneration && playingSourcesRef.current.size === 0 && !responseInFlightRef.current) {
          setSpeaking(false);
          // The reply is over — close the mouth rather than leaving it parked on the last chunk.
          endSpeechScript();
          detachMouthAnalyser(mouthTokenRef.current);
          mouthTokenRef.current = undefined;
          mouthBusRef.current = null;
          playbackTokenRef.current = null;
          machineRef.current?.dispatch({ type: "TUTOR_AUDIO_END", at: performance.now(), generation: playbackToken.generation });
          scheduleSettle();
        }
      };
      const startAt = Math.max(context.currentTime, nextPlayTimeRef.current);
      // The first chunk of a reply opens the lip-sync script at its start time (lib/adhd/mouth.ts).
      if (speechScriptPendingRef.current) {
        speechScriptPendingRef.current = false;
        beginSpeechScript(startAt);
      }
      /*
       * The fade must be short relative to the chunk, or a very short buffer would be faded to
       * nothing. Half the chunk at most, so the envelope always has room to open and close.
       */
      const fade = Math.min(CHUNK_FADE_S, buffer.duration / 2);
      chunkGain.gain.setValueAtTime(0, startAt);
      chunkGain.gain.linearRampToValueAtTime(1, startAt + fade);
      chunkGain.gain.setValueAtTime(1, startAt + buffer.duration - fade);
      chunkGain.gain.linearRampToValueAtTime(0, startAt + buffer.duration);
      source.start(startAt);
      playingSourcesRef.current.add(source);
      if (noAudioTimerRef.current) clearTimeout(noAudioTimerRef.current);
      noAudioTimerRef.current = null;
      if (context.state === "running") setAudible(true);
      nextPlayTimeRef.current = startAt + buffer.duration;
      extendSpeechAudio(nextPlayTimeRef.current);
      // The mouth for this chunk, worked out now and keyed to when it will be heard.
      scheduleMouthFrames(samples, OUTPUT_SAMPLE_RATE, startAt);
      setSpeaking(true);
      /*
       * The gate learns that the tutor is audible from `playingSourcesRef` on every mic frame —
       * a live boolean, true exactly while a chunk is playing. The previous design told the gate a
       * cooldown END time computed from the scheduled buffer, and because chunks are scheduled back
       * to back ahead of real time that end kept moving into the future: during a streaming reply
       * the gate sat in permanent self-echo cooldown and a genuine barge-in was impossible.
       */
    },
    [isHeldReply, scheduleSettle],
  );

  /**
   * The cloned voice's speaker: the queued sentences in order, each played chunk by chunk as it streams in
   * (the next ones are already being made). A failure turns the clone off for the session; if nothing of this
   * reply was heard yet, Live's own audio of it is played instead, so the student never meets silence.
   */
  const pumpClone = useCallback(async () => {
    if (clonePumpingRef.current) return;
    clonePumpingRef.current = true;
    const generation = cloneGenRef.current;
    const current = () => generation === cloneGenRef.current && !endedRef.current;
    try {
      while (current() && cloneQueueRef.current.length > 0) {
        const line = cloneQueueRef.current[0];
        let played = 0;
        for (;;) {
          if (!current()) return;
          if (played < line.chunks.length) {
            playAudioChunk(pcmBytesToFloat32(line.chunks[played]));
            played += 1;
            cloneSpokeThisTurnRef.current = true;
            continue;
          }
          if (line.done) break;
          await new Promise<void>((resolve) => { line.wake = resolve; });
          line.wake = null;
        }
        if (!current()) return;
        if (line.failed) {
          cloneOnRef.current = false;
          gateRef.current?.log.log("conn", "cloned-voice", performance.now(), `failed on "${line.text.slice(0, 60)}"; Live's voice from here`, "bad");
          const fallback = cloneSpokeThisTurnRef.current ? [] : liveTurnAudioRef.current;
          cloneQueueRef.current = [];
          cloneTextRef.current = "";
          liveTurnAudioRef.current = [];
          for (const chunk of fallback) playAudioChunk(chunk);
          break;
        }
        cloneQueueRef.current.shift();
      }
    } finally {
      if (generation === cloneGenRef.current) {
        clonePumpingRef.current = false;
        // Live finished this turn while she was still saying it: the turn ends now, as it would have.
        if (cloneHeldTurnRef.current && !cloneBusy()) {
          cloneHeldTurnRef.current = false;
          cloneSpokeThisTurnRef.current = false;
          liveTurnAudioRef.current = [];
          responseInFlightRef.current = false;
          if (playingSourcesRef.current.size === 0) setSpeaking(false);
          scheduleSettle();
        }
      }
    }
  }, [playAudioChunk, scheduleSettle]);

  /**
   * The cloned voice's calls, at most CLONE_IN_FLIGHT at a time and in order, so the piece she says next is never
   * slowed by the ones after it (on a slow connection four at once all stalled: live check, 2026-11-27). A piece
   * whose first audio has not come within CLONE_FIRST_AUDIO_MS is a failure, so pumpClone falls back to Live's
   * voice rather than leaving the student in silence.
   */
  const startCloneFetches = useCallback(function startNext() {
    const queue = cloneQueueRef.current;
    let inFlight = queue.filter((line) => line.started && !line.done).length;
    for (const line of queue) {
      if (inFlight >= CLONE_IN_FLIGHT) break;
      if (line.started) continue;
      line.started = true;
      inFlight += 1;
      const controller = new AbortController();
      cloneAbortRef.current.add(controller);
      let timedOut = false;
      const deadline = window.setTimeout(() => {
        if (line.chunks.length) return;
        timedOut = true;
        controller.abort();
      }, CLONE_FIRST_AUDIO_MS);
      void (async () => {
        try {
          const res = await fetch("/api/voice/say", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-aria-spend-kind": "planning" },
            body: JSON.stringify({ text: line.text, ...voiceField() }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) throw new Error(`voice/say ${res.status}`);
          const reader = res.body.getReader();
          let carry: Uint8Array | null = null;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            let bytes = value;
            if (carry) {
              const joined = new Uint8Array(carry.length + bytes.length);
              joined.set(carry);
              joined.set(bytes, carry.length);
              bytes = joined;
              carry = null;
            }
            if (bytes.length % 2) {
              carry = bytes.slice(-1);
              bytes = bytes.slice(0, -1);
            }
            if (bytes.length) {
              line.chunks.push(bytes);
              line.wake?.();
            }
          }
        } catch (error) {
          // Aborted on purpose (a barge-in, a stop) is not a failure; aborted by the deadline is.
          if (timedOut || !controller.signal.aborted) {
            line.failed = true;
            console.warn("[voice] cloned voice failed:", timedOut ? `no audio in ${CLONE_FIRST_AUDIO_MS} ms` : error instanceof Error ? error.message : error);
          }
        } finally {
          window.clearTimeout(deadline);
          line.done = true;
          cloneAbortRef.current.delete(controller);
          line.wake?.();
          startNext();
        }
      })();
    }
  }, []);

  /** Sentences of her transcript, handed to the cloned voice as each one completes (`final`: the turn is over). */
  const feedClone = useCallback((text: string, final: boolean) => {
    if (!cloneOnRef.current) return;
    cloneTextRef.current += text;
    const { sentences, rest } = takeSentences(cloneTextRef.current);
    cloneTextRef.current = final ? "" : rest;
    if (final && rest.trim()) sentences.push(rest.trim());
    for (const sentence of sentences) {
      cloneQueueRef.current.push({ text: sentence, chunks: [], started: false, done: false, failed: false, wake: null });
    }
    if (sentences.length) {
      startCloneFetches();
      void pumpClone();
    }
  }, [pumpClone, startCloneFetches]);

  const beginStudentSpeech = useCallback(() => {
    if (studentSpeakingRef.current) return;
    studentSpeakingRef.current = true;
    // Real words addressed to her — not a cough or a click, which only duck — begin a new student
    // turn, so whatever she says next was not asked for by say() (see holdUnpromptedReplies).
    promptedTurnRef.current = false;
    pendingLectureResumeRef.current = false;
    muteRepliesUntilStudentRef.current = false;
    turnWordsSettledRef.current = false;
    unansweredTurnRef.current = null;
    suppressCurrentTurnRef.current = true;
    contextOnlyTurnRef.current = false;
    responseInFlightRef.current = false;
    turnCompletedRef.current = true;
    boardHandledThisTurnRef.current = false;
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = null;

    /**
     * Cutting the audio happens IMMEDIATELY and unconditionally — before any judgement about what
     * the student is saying. Two people talking at once is the worst possible outcome, and no
     * classification is worth the latency of waiting for a transcript to decide.
     *
     * What is deferred is the lecture PAUSE, not the silence. See `onStudentSpeechStarted` below:
     * a cough, a "mm-hm", or someone talking in the room stops the audio for a moment but should
     * not tear down the lecture position. Only speech that looks like it is addressed to the
     * teacher does that.
     */
    stopPlayback();
    optionsRef.current.onStudentSpeechStarted?.();
  }, [stopPlayback]);

  const endStudentSpeech = useCallback(() => {
    if (!studentSpeakingRef.current) return;
    studentSpeakingRef.current = false;
    // Close the turn we opened on commit, so the model stops listening and answers.
    closeActivityRef.current();
    optionsRef.current.onStudentSpeechStopped?.();
    window.setTimeout(() => {
      if (!studentSpeakingRef.current) suppressCurrentTurnRef.current = false;
    }, 120);
  }, []);
  endStudentSpeechRef.current = endStudentSpeech;

  const teardown = useCallback(
    (reason: SessionEndReason) => {
      if (endedRef.current) return;
      endedRef.current = true;
      const recovering = reason === "error" && machineRef.current?.value.state === "RECONNECTING" && reconnectTimerRef.current !== null;
      if (process.env.NODE_ENV !== "production") console.log(`[voice] session teardown: ${reason}${recovering ? " (reconnecting)" : ""}`);
      clearTimers(recovering);
      toolAbortControllersRef.current.forEach((controller) => controller.abort());
      toolAbortControllersRef.current.clear();
      micProcessorRef.current?.disconnect();
      localTranscriberRef.current?.stop();
      micSourceRef.current?.disconnect();
      silentGainRef.current?.disconnect();
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      stopPlayback();
      try {
        sessionRef.current?.close();
      } catch {
        // The socket may already be closed.
      }
      void audioContextRef.current?.close().catch(() => undefined);
      sessionRef.current = null;
      audioContextRef.current = null;
      // The next session gets a new context whose clock starts at 0. Left at this one's time, her
      // reply after a reconnect was queued that far ahead: "Aria speaking…" with nothing to hear.
      nextPlayTimeRef.current = 0;
      micStreamRef.current = null;
      micSourceRef.current = null;
      micProcessorRef.current = null;
      localTranscriberRef.current = null;
      silentGainRef.current = null;
      /*
       * A session that drops and reconnects keeps the student's choice. Resetting to `startMuted`
       * here re-muted the mic on every automatic reconnect while the button still read "Listening"
       * — and from then on "Aria…" reached nothing. Only a deliberate end restores the default.
       */
      const keptIntent = reason === "user" ? optionsRef.current.startMuted !== true : micIntentRef.current?.get() ?? optionsRef.current.startMuted !== true;
      micIntentRef.current = new MicrophoneIntent(!keptIntent);
      responseInFlightRef.current = false;
      turnCompleteRef.current = false;
      boardChainPendingRef.current = false;
      pendingLectureResumeRef.current = false;
      studentSpeakingRef.current = false;
      suppressCurrentTurnRef.current = false;
      contextOnlyTurnRef.current = false;
      connectingRef.current = false;
      // Drop the episode but keep the gate itself: the learned noise floor describes the room, which
      // outlives this session and is the expensive thing to re-learn after a reconnect.
      activityOpenRef.current = false;
      gateRef.current?.reset();
      // Any connect still awaiting its mic or token is now stale.
      connectAttemptRef.current += 1;
      flushStudentTranscript();
      flushTutorTranscript();
      setSpeaking(false);
      setMuted(false);
      setMicAvailable(true);
      setStatus(recovering ? "connecting" : reason === "error" ? "error" : "idle");
      if (reason === "error") {
        if (machineRef.current?.value.state !== "RECONNECTING") {
          machineRef.current?.dispatch({ type: "FAIL", at: performance.now(), reason: "voice session failed" });
        }
      } else {
        machineRef.current?.dispatch({ type: "STOP", at: performance.now(), reason });
      }
      if (!recovering) optionsRef.current.onSessionEnded?.(reason);
    },
    [clearTimers, flushStudentTranscript, flushTutorTranscript, stopPlayback],
  );

  const stop = useCallback(() => {
    // An explicit stop must also abandon the recovery budget, so a later legitimate start()
    // begins with a full one rather than inheriting this session's failures.
    reconnectCountRef.current = 0;
    setReconnecting(false);
    teardown("user");
  }, [teardown]);

  const resetIdleTimer = useCallback(() => {
    if (optionsRef.current.alwaysOn) return;
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      if (!endedRef.current) teardown("idle");
    }, optionsRef.current.idleTimeoutMs ?? IDLE_TIMEOUT_MS);
  }, [teardown]);

  const executeToolCall = useCallback(async (call: GeminiFunctionCall) => {
    const name = call.name ?? "";
    const id = call.id ?? `${name}-${Date.now()}`;
    if (name === "pause_lecture") {
      machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: "Gemini pause_lecture tool" });
      optionsRef.current.onPauseLecture?.();
      return { id, name, response: { output: "The lecture is paused. Wait for the student." } };
    }
    if (name === "resume_lecture") {
      machineRef.current?.dispatch({ type: "RESUME", at: performance.now(), reason: "Gemini resume_lecture tool" });
      pendingLectureResumeRef.current = true;
      return {
        id,
        name,
        response: { output: "Resume is scheduled after your current audio drains. Do not speak after this response." },
      };
    }
    if (name !== "show_board") {
      // Anything not built in goes to the caller's handler, which is how the voice-first mode
      // implements navigation and lecture control without this file knowing about either.
      const custom = optionsRef.current.onCustomToolCall;
      if (custom) {
        try {
          const output = await custom(name, (call.args ?? {}) as Record<string, unknown>);
          return { id, name, response: { output } };
        } catch (err) {
          // The error text is handed back verbatim so Gemini can tell the student what went wrong
          // rather than silently doing nothing.
          return { id, name, response: { error: err instanceof Error ? err.message : "That action failed." } };
        }
      }
      return { id, name, response: { error: `Unknown tool: ${name}` } };
    }

    boardHandledThisTurnRef.current = true;
    optionsRef.current.onPauseLecture?.();
    const concept = typeof call.args?.concept === "string" ? call.args.concept.trim() : "";
    const visualMode = typeof call.args?.visual_mode === "string" ? call.args.visual_mode : "annotated_board";
    const reuseContext = call.args?.reuse_context === true;
    const controller = new AbortController();
    toolAbortControllersRef.current.set(id, controller);
    setStatus("drawing");

    try {
      if (!concept) throw new Error("A concept is required to extend the board.");
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          topic: optionsRef.current.topic,
          beatContext: optionsRef.current.getBeatContext(),
          /*
           * The lesson and the student's document, as the typed chat already sends. Without them a
           * voice-requested board was drawn from the concept name alone — "explain the remove
           * function" got a generic picture instead of the student's own code.
           */
          lessonContext: optionsRef.current.getLessonContext?.() ?? "",
          documentContext: optionsRef.current.getDocumentContext?.() ?? "",
          // So a board drawn by voice can LOOK at the pages and the selected area, as typed ones do.
          documentId: optionsRef.current.documentId ?? "",
          lessonQuestion: optionsRef.current.lessonQuestion ?? "",
          question: concept,
          textOnly: optionsRef.current.boardTextOnly === true,
          visualMode,
          reuseContext,
          previousBoard: optionsRef.current.getPreviousBoard?.() ?? "",
          ...(() => { const canvas = optionsRef.current.getCanvasBoard?.(); return canvas ? { boardEngine: "canvas", ...(canvas.sessionId ? { lectureSessionId: canvas.sessionId } : {}) } : {}; })(),
        }),
      });
      const data = await response.json().catch(() => ({}));
      recordJsonCost("questions", data);
      if (!response.ok || !data.script) throw new Error(data.error ?? "Could not extend the board.");

      /**
       * Show the board even if the tool call was cancelled mid-flight.
       *
       * A drawing takes ~20s to generate. Gemini cancels its own outstanding tool calls whenever
       * the student speaks (see toolCallCancellation below), so anything the student said during
       * that wait — including "is it done yet?" — used to discard a finished board. The symptom
       * was the sidebar sitting on "DRAWING…" while the board never changed, with a successful
       * 200 from /api/explain in the server log and no error anywhere.
       *
       * Cancellation should stop Aria NARRATING a slide that is no longer relevant; it should not
       * throw away a picture the student explicitly asked for and already paid for. So the board
       * is always handed over, and only the spoken follow-up is suppressed below.
       */
      optionsRef.current.onBoardRequest({ script: data.script, draw: data.draw, concept, reuseContext, interrupted: controller.signal.aborted });

      if (controller.signal.aborted) {
        // Deliver silently: the student has the floor, so Aria must not start talking about it.
        return { id, name, response: { output: "The board section is visible. Do not describe it unless asked." } };
      }
      /*
       * THE EXPLANATION TRAVELS WITH THE DRAWING. She used to be told to "briefly explain what is now
       * visible" — and often said nothing, or talked while the board drew at its own pace. The board
       * arrives with its own script, which the lesson reads aloud sentence by sentence as each part
       * is drawn; her audio for the rest of this turn is muted so the two never overlap.
       */
      muteRepliesUntilStudentRef.current = true;
      stopPlayback();
      return {
        id,
        name,
        response: {
          output: `${reuseContext ? "The current board was extended" : "A new board slide was opened"} for "${concept}", and its explanation is being read aloud to the student now, in step with the drawing. Say nothing; wait silently for the student.`,
        },
      };
    } catch (error) {
      return {
        id,
        name,
        response: {
          error: controller.signal.aborted
            ? "The slide request was canceled by an interruption."
            : error instanceof Error
              ? error.message
              : "Could not create the slide.",
        },
      };
    } finally {
      toolAbortControllersRef.current.delete(id);
      if (!endedRef.current) setStatus("live");
    }
  }, []);

  useEffect(() => {
    fallbackDrawingRef.current = async (concept: string) => {
      await executeToolCall({
        id: `local-drawing-${Date.now()}`,
        name: "show_board",
        args: { concept, visual_mode: "annotated_board", reuse_context: true },
      });
    };
  }, [executeToolCall]);

  const handleToolCalls = useCallback(
    async (calls: GeminiFunctionCall[]) => {
      if (calls.length === 0 || !sessionRef.current) return;
      markTutorActive();
      boardChainPendingRef.current = true;
      const responses = await Promise.all(calls.map(executeToolCall));
      if (endedRef.current || !sessionRef.current) return;
      boardChainPendingRef.current = false;
      responseInFlightRef.current = true;
      turnCompleteRef.current = false;
      sessionRef.current.sendToolResponse({ functionResponses: responses });
    },
    [executeToolCall, markTutorActive],
  );

  const handleServerMessage = useCallback(
    (message: GeminiServerMessage) => {
      if (message.usageMetadata) {
        const usd = geminiLiveCostFor(message.usageMetadata);
        addCost("liveTutor", usd);
        // The live voice talks to Google directly, so the server never sees this spend: report it.
        reportClientSpend(LIVE_MODEL_FOR_SPEND, Number(usd));
      }
      /*
       * The server's VAD no longer interrupts anything.
       *
       * With `automaticActivityDetection.disabled: true` these messages should not arrive at all,
       * but they are still handled defensively because a server that resumed its own detection
       * would otherwise silently restore the exact bug this change removes. They are now treated as
       * evidence that someone is making noise — enough to keep the session from idling out, not
       * enough to stop the tutor. Only the gate stops the tutor.
       */
      const activity = message.voiceActivity?.voiceActivityType;
      if (activity === "ACTIVITY_START" || activity === "ACTIVITY_END") {
        resetIdleTimer();
      }

      if (message.toolCallCancellation?.ids) {
        for (const id of message.toolCallCancellation.ids) {
          toolAbortControllersRef.current.get(id)?.abort();
          toolAbortControllersRef.current.delete(id);
        }
      }

      const content = message.serverContent;
      // The previous turn closing after a say() went out over it is not the new reply's end (sayAwaitingAudioRef).
      if (content?.modelTurn?.parts?.some((p) => p.inlineData?.data)) endSayWait();
      const oldTurnInterrupted = sayAwaitingAudioRef.current !== null && Boolean(content?.interrupted);
      if (oldTurnInterrupted) oldTurnCompleteDueRef.current = true;
      const oldTurnComplete = Boolean(content?.turnComplete) && oldTurnCompleteDueRef.current;
      if (oldTurnComplete) oldTurnCompleteDueRef.current = false;
      if (content?.interrupted && !oldTurnInterrupted) {
        suppressCurrentTurnRef.current = true;
        responseInFlightRef.current = false;
        turnCompletedRef.current = true;
        boardChainPendingRef.current = false;
        stopPlayback();
        machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: "unexpected Gemini interruption event" });
      }

      /*
       * An interim transcript no longer cuts the audio.
       *
       * It used to call `beginStudentSpeech()` directly, which meant ANY speech the server managed
       * to transcribe stopped the lecture — including the neighbour's conversation, which
       * transcribes just as cleanly as the student's. Words are still the only way to tell those
       * apart, so they are now routed to the gate's third stage, which is allowed to weigh them,
       * rather than acting as a trigger in their own right.
       */
      const interimInput = content?.interimInputTranscription?.text;
      if (interimInput) {
        optionsRef.current.onTranscript?.("student", interimInput, false);
        // Interim text reaches the gate for POSITIVE verdicts only — her name arriving mid-sentence
        // should stop her at once. Negative verdicts wait for the utterance to end.
        gateRef.current?.provideTranscript(appendTranscript(studentTranscriptRef.current, interimInput), false, performance.now());
        machineRef.current?.dispatch({ type: "TRANSCRIPT", at: performance.now(), text: appendTranscript(studentTranscriptRef.current, interimInput) });
        resetIdleTimer();
      }
      const inputText = content?.inputTranscription?.text;
      // A turn let in on the server's transcription already has its words; the model's own
      // transcript of the same audio arriving later showed the student's sentence twice.
      if (inputText && !turnWordsSettledRef.current) {
        studentTranscriptRef.current = appendTranscript(studentTranscriptRef.current, inputText);
        optionsRef.current.onTranscript?.("student", inputText, false);
        machineRef.current?.dispatch({ type: "TRANSCRIPT", at: performance.now(), text: studentTranscriptRef.current });
        /*
         * Stage 3. This is the only place that can distinguish "someone is speaking" from "the
         * student is speaking TO US", and it is why the gate ducks instead of stopping: a transcript
         * arriving here resolves an episode that is currently only a dip in volume.
         *
         * `isAddressedToTeacher` already existed and was already correct — it was simply running
         * after the audio had been cut, where its answer could no longer prevent anything.
         */
        /*
         * Every delta is handed over as interim, never as final. The Live API streams the input
         * transcript in fragments — "did you" then "remember to" — and a fragment judged as final
         * would discard a turn on half a sentence. The gate settles NEGATIVE verdicts itself when
         * the voice stops, on the whole utterance; positive ones it acts on immediately.
         */
        gateRef.current?.provideTranscript(studentTranscriptRef.current, false, performance.now());
      }
      /*
       * gemini-3.8-live emits control tokens in its output transcript — literally "<no speech>" and
       * "{pause}" — where the flash-live models did not. Seen verbatim in the acceptance run. They
       * are not words she said, so they must not reach the student's transcript, the topic words,
       * or the "did she just ask a question" test.
       */
      const outputText = content?.outputTranscription?.text?.replace(/<no speech>|\{pause\}/g, "");
      if (outputText) {
        // A held reply is not collected either, so its final transcript is empty and never shown.
        // Nor is a muted one (a narrated board, a "continue" handled locally): words she never said
        // aloud must not appear in the chat as hers.
        if (!isHeldReply() && !muteRepliesUntilStudentRef.current) {
          tutorTranscriptRef.current = appendTranscript(tutorTranscriptRef.current, outputText);
          // The words reach the lips before the audio does: the face knows which shape is due.
          appendSpeechText(outputText);
        }
        // What Aria is saying is the best evidence of what a reply would be about.
        gateRef.current?.setTopicWords(
          topicWordsFrom(optionsRef.current.topic, optionsRef.current.getBeatContext(), tutorTranscriptRef.current.slice(-400)),
        );
        if (!contextOnlyTurnRef.current && !suppressCurrentTurnRef.current && !isHeldReply() && !muteRepliesUntilStudentRef.current) {
          optionsRef.current.onTranscript?.("tutor", outputText, false);
          // The words she will say, in her cloned voice (`clonedVoice`): the same words the chat shows.
          if (!outputMutedRef.current) feedClone(outputText, false);
        }
      }

      for (const part of content?.modelTurn?.parts ?? []) {
        if (!part.inlineData?.data) continue;
        markTutorActive();
        // In the cloned voice, Live's own audio is kept only as the fallback, never played (pumpClone).
        if (cloneOnRef.current) {
          liveTurnAudioRef.current.push(part.inlineData.data);
          continue;
        }
        try {
          playAudioChunk(part.inlineData.data);
        } catch (error) {
          setErrorMessage(error instanceof Error ? error.message : "Could not play Gemini audio.");
          teardown("error");
          return;
        }
      }

      const calls = message.toolCall?.functionCalls ?? [];
      if (calls.length > 0 || content?.modelTurn || content?.turnComplete) unansweredTurnRef.current = null;
      if (calls.length > 0) {
        // A reply that is only an action (pause_lecture has no audio) is still the reply: the gate
        // stopped waiting for one only when audio played, and ignored the student for 8 s after it.
        gateRef.current?.responseStarted?.(performance.now());
        contextOnlyTurnRef.current = false;
        suppressCurrentTurnRef.current = false;
        void handleToolCalls(calls);
      }

      // Her last words have no full stop after them yet: the turn's end makes them a sentence.
      if (content?.turnComplete && !oldTurnComplete && cloneOnRef.current) feedClone("", true);
      // While the cloned voice is still saying this reply, the reply is not over (pumpClone ends it).
      const cloneSpeaking = cloneBusy();
      if (cloneSpeaking && (content?.generationComplete || (content?.turnComplete && !oldTurnComplete))) cloneHeldTurnRef.current = true;
      if (content?.generationComplete) {
        responseInFlightRef.current = cloneSpeaking;
        if (playingSourcesRef.current.size === 0 && !cloneSpeaking) setSpeaking(false);
        scheduleSettle();
      }
      if (content?.turnComplete && !oldTurnComplete) {
        responseInFlightRef.current = cloneSpeaking;
        turnCompleteRef.current = true;
        // A turn that finished without audio (suppressed, muted, empty) is over too.
        gateRef.current?.responseStarted?.(performance.now());
        const muteNext = discardAfterReplyRef.current;
        discardAfterReplyRef.current = false;
        if (contextOnlyTurnRef.current) {
          contextOnlyTurnRef.current = false;
          tutorTranscriptRef.current = "";
          turnCompletedRef.current = true;
          turnCompleteRef.current = false;
          setSpeaking(false);
        } else {
          // Did she just ask something? Then a plain answer in the student's voice is a turn.
          gateRef.current?.setExpectingAnswer(/\?\s*$/.test(tutorTranscriptRef.current.trim().slice(-160)));
          scheduleSettle();
        }
        // The reply that was playing is done; the discarded turn's reply, if any, comes next muted.
        if (muteNext) contextOnlyTurnRef.current = true;
      }
    },
    [endSayWait, feedClone, handleToolCalls, isHeldReply, markTutorActive, playAudioChunk, resetIdleTimer, scheduleSettle, stopPlayback, teardown],
  );

  /**
   * Open a turn on the server.
   *
   * With automatic VAD disabled the server is deaf to turn boundaries until we mark them, so this
   * is what actually hands the student's words to the model. It is called only once the gate has
   * committed — which is the entire point of the change: the server now hears a turn start when a
   * PERSON addressed the tutor, rather than whenever the room got loud.
   */
  const openActivity = useCallback(() => {
    if (activityOpenRef.current) return;
    const session = sessionRef.current;
    if (!session) return;
    activityOpenRef.current = true;
    turnAudioRef.current = [];
    try {
      session.sendRealtimeInput({ activityStart: {} });
    } catch {
      // A socket that closed between the gate's decision and this call.
    }
  }, []);

  const closeActivity = useCallback(() => {
    if (!activityOpenRef.current) return;
    const session = sessionRef.current;
    activityOpenRef.current = false;
    if (turnAudioRef.current?.length) {
      unansweredTurnRef.current = turnAudioRef.current;
      replaysRef.current = 0;
    }
    turnAudioRef.current = null;
    if (!session) return;
    try {
      session.sendRealtimeInput({ activityEnd: {} });
    } catch {
      // As above — nothing to close if the transport is gone.
    }
  }, []);

  // Assigned in an effect rather than during render: writing a ref while rendering is a React
  // correctness rule, and nothing reads this until a mic frame or a turn ends.
  useEffect(() => {
    closeActivityRef.current = closeActivity;
    openActivityRef.current = openActivity;
  }, [closeActivity, openActivity]);

  /**
   * Build the gate on first use and bind it to this hook's audio.
   *
   * Lazy because the callbacks close over `stopPlayback` and the duck helpers. Memoised on the ref
   * rather than rebuilt per session so the learned noise floor survives a reconnect — the room does
   * not change just because the socket dropped.
   */
  const ensureGate = useCallback(() => {
    if (gateRef.current) return gateRef.current;
    const verifier = optionsRef.current.speakerVerification === false
      ? new NoSpeakerVerifier()
      : (verifierRef.current ??= new HeuristicVoiceprint());
    const sendFrame = (pcm: Float32Array) => {
      const turn = turnAudioRef.current;
      if (turn && turn.length < 500) turn.push(pcm);
      const session = sessionRef.current;
      if (!session) return;
      try {
        session.sendRealtimeInput({
          audio: { data: float32ToPcm16Base64(pcm), mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` },
        });
      } catch {
        // A socket that closed between the gate's decision and this call.
      }
    };
    sendFrameRef.current = sendFrame;
    const gate = new VoiceGate({
      profile: optionsRef.current.gateProfile ?? profileForSurface(optionsRef.current.voiceSurface ?? "shared"),
      verifier,
      semanticPrefilter: browserSemanticPrefilterAvailable(),
      callByNameAlwaysHeard: optionsRef.current.callByNameAlwaysHeard === true,
      callbacks: {
        /*
         * AUDIO REACHES GEMINI ONLY INSIDE A TURN. The old pipeline streamed every frame and let
         * the activity bracket select what was transcribed; now nothing leaves the browser until
         * the gate has seen a candidate voice, and the pre-roll — the frames from just before that
         * decision — is replayed first so the opening word of a question is not lost.
         */
        onListen: (preroll) => {
          /*
           * A NEW TURN IS NEVER SUPPRESSED BY THE LAST ONE.
           *
           * `contextOnlyTurnRef` mutes the model's reply to a discarded turn and clears itself on
           * that turn's `turnComplete`. When the discarded turn produces no reply at all — the
           * common case, since there was nothing to answer — no turnComplete arrives and the flag
           * stays set, so the student's NEXT genuine question was answered in silence: the socket
           * healthy, the transcript flowing, and no audio. Clearing it as each turn opens makes the
           * suppression last exactly one turn whatever the server does.
           */
          contextOnlyTurnRef.current = false;
          discardAfterReplyRef.current = false;
          /*
           * The same for the "silence this turn" flag. Adding lesson context sets it (so the model
           * does not answer the context itself), and only a barge-in cleared it — a question asked
           * while Aria was silent opened without one, and its answer was dropped: no audio, no words.
           */
          if (!studentSpeakingRef.current) suppressCurrentTurnRef.current = false;
          /*
           * And every other per-turn flag. These were reset only by a barge-in (beginStudentSpeech),
           * so a turn that opened with nothing to interrupt — the usual case once the lecture is
           * paused — inherited the last one's: after a narrated board her replies stayed muted
           * ("she just remained silent"), and a second drawing request was treated as already drawn.
           */
          muteRepliesUntilStudentRef.current = false;
          turnWordsSettledRef.current = false;
          boardHandledThisTurnRef.current = false;
          const tutorAudible = playingSourcesRef.current.size > 0 || Boolean(optionsRef.current.getTutorSpeaking?.());
          if (!tutorAudible) machineRef.current?.dispatch({ type: "USER_TURN_OPEN", at: performance.now(), reason: "voice gate accepted turn" });
          openActivity();
          for (const pcm of preroll) sendFrame(pcm);
        },
        onFrame: sendFrame,
        onDuck: (gain) => {
          machineRef.current?.dispatch({ type: "SPEECH_CANDIDATE", at: performance.now(), confidence: gate.getDiagnostics().speechConfidence, vadProbability: gate.getDiagnostics().vadProbability, reason: "sustained candidate speech" });
          duckTutorVolume(gain);
        },
        onRestore: () => {
          machineRef.current?.dispatch({ type: "INTERRUPTION_REJECTED", at: performance.now(), reason: "candidate was not a directed interruption" });
          restoreTutorVolume();
          machineRef.current?.dispatch({ type: "RESTORE_TUTOR", at: performance.now(), reason: "false interruption restored" });
        },
        // The student is talking to her. Only now does anything STOP.
        onBargeIn: (reason) => {
          machineRef.current?.dispatch({ type: "INTERRUPTION_CONFIRMED", at: performance.now(), confidence: 1, reason });
          restoreTutorVolume();
          beginStudentSpeech();
          machineRef.current?.dispatch({ type: "USER_TURN_OPEN", at: performance.now(), reason: "confirmed barge-in" });
        },
        onTurnEnd: () => {
          gate.setExpectingAnswer(false);
          /*
           * FLUSH THE STUDENT TRANSCRIPT AT THE END OF EVERY TURN.
           *
           * It was cleared only by `finishTutorTurn`, i.e. only when the tutor actually replied.
           * A gated turn frequently ends without a reply — an answer she acknowledges silently, a
           * turn the gate discards, a command handled locally — and each of those left the text in
           * place, so the NEXT utterance was appended to it. Three separate things the student said
           * arrived as one run-on sentence, and the addressing classifier then judged that
           * concatenation rather than the sentence actually just spoken.
           */
          flushStudentTranscriptRef.current();
          // A committed turn MUST leave through endStudentSpeech — it is the only thing that clears
          // the playback mute set by beginStudentSpeech. A turn that never stopped the tutor has no
          // mute to clear and just closes.
          if (studentSpeakingRef.current) endStudentSpeechRef.current();
          else closeActivityRef.current();
          machineRef.current?.dispatch({ type: "USER_TURN_END", at: performance.now(), reason: "adaptive endpoint" });
        },
        /*
         * NOT FOR US. Closing the bracket makes the model answer whatever it heard — the
         * neighbour's sentence — so that answer is marked context-only before the close: its audio
         * and transcript are dropped, and the flag clears itself on turnComplete.
         */
        ...(optionsRef.current.callByNameAlwaysHeard === true ? {
          onNameCheck: (audio: Float32Array[]) => {
            void fetch("/api/voice-transcribe", {
              method: "POST",
              headers: { "Content-Type": "audio/wav" },
              body: pcmToWav(audio, INPUT_SAMPLE_RATE),
              signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(4_500) : undefined,
            })
              .then((res) => (res.ok ? res.json() : { text: "" }))
              .catch(() => ({ text: "" }))
              .then((data: { text?: string }) => {
                if (gateRef.current === gate) gate.provideNameCheck(data?.text ?? "", performance.now());
              });
          },
        } : {}),
        onSecondOpinion: (audio) => {
          /*
           * The local recogniser heard nothing where the gate heard a voice. Ask the server what was
           * said (lib/voice/runtime/arbiter.ts provideSecondOpinion). The text also becomes this
           * turn's words, so "pause" / "continue" is recognised the moment the turn ends rather than
           * after the model's own transcription arrives.
           */
          const at = performance.now();
          void fetch("/api/voice-transcribe", {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: pcmToWav(audio, INPUT_SAMPLE_RATE),
            signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(4_500) : undefined,
          })
            .then((res) => (res.ok ? res.json() : { text: "" }))
            .catch(() => ({ text: "" }))
            .then((data: { text?: string }) => {
              if (gateRef.current !== gate) return;
              const text = (data?.text ?? "").trim();
              if (process.env.NODE_ENV !== "production") console.log(`[voice] second opinion (${Math.round(performance.now() - at)} ms): "${text}"`);
              if (text && !studentTranscriptRef.current.trim()) studentTranscriptRef.current = text;
              gate.provideSecondOpinion(text, performance.now());
              // Not addressed: its words must not be prepended to the next real turn.
              const stage: string = gate.getStage();
              if (stage !== "listening" && stage !== "committed" && stage !== "processing") studentTranscriptRef.current = "";
              else turnWordsSettledRef.current = true;
            });
        },
        onDiscard: () => {
          /*
           * The reply to the DISCARDED turn is muted — not the reply already playing. Muting at once
           * cut Aria off mid-answer to the student's real question when a noise was discarded under
           * it. While a reply is in flight, the mute waits for that reply to finish.
           */
          if (responseInFlightRef.current || playingSourcesRef.current.size > 0) discardAfterReplyRef.current = true;
          else contextOnlyTurnRef.current = true;
          // Same reason as onTurnEnd: a discarded turn's words must not be prepended to the next
          // real one. Dropped rather than flushed — nobody should see the neighbour's sentence.
          studentTranscriptRef.current = "";
          closeActivityRef.current();
          machineRef.current?.dispatch({ type: "INTERRUPTION_REJECTED", at: performance.now(), reason: "not addressed to Arya" });
          machineRef.current?.dispatch({ type: "RESTORE_TUTOR", at: performance.now(), reason: "discarded background turn" });
        },
        onDecision: (decision) => {
          // Dev-only: every gate decision reaches the server log, so "she didn't hear me" can be
          // answered from the log — which layer dropped the turn, and why.
          if (process.env.NODE_ENV !== "production") console.log(`[voice] ${decision.reason} (${decision.stage}): ${decision.detail}`);
          // Roughly the last minute at fifty frames a second — what someone reporting "it stopped
          // for no reason" can still remember the cause of.
          const log = gateLogRef.current;
          log.push(decision);
          if (log.length > 3000) log.splice(0, log.length - 3000);
          optionsRef.current.onInterruptionDecision?.(decision);
        },
        onEvent: (event) => {
          const events = gateEventsRef.current;
          events.push(event);
          if (events.length > 500) events.splice(0, events.length - 500);
        },
      },
    });
    gateRef.current = gate;
    return gate;
  }, [beginStudentSpeech, duckTutorVolume, openActivity, restoreTutorVolume]);

  const startMicrophone = useCallback(
    async (stream: MediaStream, session: GeminiSession) => {
      const AudioContextCtor = getAudioContextConstructor();
      if (!AudioContextCtor) throw new Error("This browser does not support Web Audio.");
      const context = audioContextRef.current ?? new AudioContextCtor();
      if (audioContextRef.current !== context) registerAudioContext(context);
      audioContextRef.current = context;
      /*
       * Bounded. The microphone capture runs on this same context, and a bare `await resume()` on a
       * context the browser refuses never settles — the session "started" but never listened, with
       * no error. It carries on; the next tap resumes the context and the capture with it.
       */
      if (context.state !== "running" && !(await ensureRunning(context, 2_000))) optionsRef.current.onOutputBlocked?.();

      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error("The selected microphone did not provide an audio track.");
      track.addEventListener("ended", () => {
        if (micStreamRef.current !== stream) return;
        if (process.env.NODE_ENV !== "production") console.log(`[voice] microphone track ended (${track.label || "unnamed device"}); reopening`);
        setMicAvailable(false);
        machineRef.current?.dispatch({ type: "MIC_ACTIVE", at: performance.now(), active: false });
        machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: "microphone disconnected" });
        /*
         * A microphone that goes away (headphones unplugged, Bluetooth switching) used to leave the
         * session deaf for good: only a flag was set, and nothing asked for a microphone again.
         * Recover the way a dropped connection does — reconnecting opens the current default device,
         * and the student's listening choice is kept (see teardown).
         */
        if (!endedRef.current) {
          scheduleReconnect();
          teardown("error");
        }
      }, { once: true });
      micIntentRef.current?.apply(track);
      setMuted(!track.enabled);
      machineRef.current?.dispatch({ type: "MUTE", at: performance.now(), muted: !track.enabled });
      const source = context.createMediaStreamSource(stream);
      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      micSourceRef.current = source;
      silentGainRef.current = silentGain;

      const gate = ensureGate();
      void SileroVad.load().then((vad) => {
        if (sessionRef.current !== session) return;
        sileroRef.current = vad;
        vad?.reset();
      });
      const localTranscriber = createBrowserLocalTranscriber(
        ({ text, final }) => {
          gate.provideTranscript(text, final, performance.now());
        },
        undefined,
        (alive) => gate.setTranscriberAlive(alive, performance.now()),
      );
      localTranscriberRef.current = localTranscriber;
      // SpeechRecognition owns its own capture path, so the MediaStreamTrack's enabled flag does
      // not mute it. Mirror the app's mic intent explicitly; startMuted must remain a privacy
      // guarantee for both capture paths.
      if (track.enabled) localTranscriber.start();
      const handleFrame = (pcm: Float32Array) => {
        if (sessionRef.current !== session || !track.enabled) return;
        const now = performance.now();
        // Keep neural inference ordered: Silero carries recurrent state across windows. At its
        // measured ~1 ms/frame this stays far ahead of the 20 ms capture cadence.
        vadQueueRef.current = vadQueueRef.current.then(async () => {
          if (sessionRef.current !== session || !track.enabled) return;
          const tutorSpeaking = playingSourcesRef.current.size > 0 || Boolean(optionsRef.current.getTutorSpeaking?.());
          const machine = machineRef.current;
          if (machine && tutorSpeaking && !machine.value.tutorAudible && ["LISTENING", "PROCESSING"].includes(machine.value.state)) {
            machine.dispatch({ type: "TUTOR_AUDIO_START", at: now, generation: playbackControllerRef.current!.metrics.generation });
          } else if (machine && !tutorSpeaking && machine.value.tutorAudible && ["TUTOR_SPEAKING", "POSSIBLE_INTERRUPTION", "FALSE_INTERRUPTION"].includes(machine.value.state)) {
            machine.dispatch({ type: "TUTOR_AUDIO_END", at: now, generation: machine.value.playbackGeneration });
          }
          gate.setTutorSpeaking(tutorSpeaking, now, Boolean(optionsRef.current.getInConversation?.()));
          const result = sileroRef.current ? await sileroRef.current.push(pcm) : null;
          gate.push(pcm, now, result?.ready ? result.speech : null);
        }).catch(() => gate.push(pcm, now, null));
      };

      /*
       * AN AUDIO WORKLET, 20 ms FRAMES, OFF THE MAIN THREAD.
       *
       * The ScriptProcessor this replaces delivered 4096 samples at a time — 85 ms at 48 kHz — on
       * the main thread, so the gate learned of a sound up to 85 ms late and a heavy render delayed
       * it further; and its 4096→1365 downsample left 341 samples per callback unanalysed. The
       * worklet resamples on the audio thread and posts exactly one 20 ms frame per message
       * (public/voice/capture-worklet.js). The ScriptProcessor remains as the fallback for a
       * context that cannot load worklets, sliced into the same 20 ms frames so the gate sees no
       * difference.
       */
      let node: AudioNode;
      try {
        await context.audioWorklet.addModule("/voice/capture-worklet.js");
        const worklet = new AudioWorkletNode(context, "aria-capture", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        worklet.port.onmessage = (event: MessageEvent<{ type?: string; pcm?: Float32Array }>) => {
          if (event.data?.type === "frame" && event.data.pcm) handleFrame(event.data.pcm);
        };
        node = worklet;
      } catch {
        const processor = context.createScriptProcessor(2048, 1, 1);
        let carry = new Float32Array(0);
        processor.onaudioprocess = (event) => {
          const pcm = downsample(event.inputBuffer.getChannelData(0), context.sampleRate);
          const joined = new Float32Array(carry.length + pcm.length);
          joined.set(carry);
          joined.set(pcm, carry.length);
          let offset = 0;
          for (; offset + FRAME_SAMPLES <= joined.length; offset += FRAME_SAMPLES) {
            handleFrame(joined.slice(offset, offset + FRAME_SAMPLES));
          }
          carry = joined.slice(offset);
        };
        node = processor;
      }
      micProcessorRef.current = node;
      source.connect(node);
      node.connect(silentGain);
      silentGain.connect(context.destination);
      context.onstatechange = () => {
        if (audioContextRef.current !== context) return;
        if (context.state === "suspended" || context.state === "interrupted") {
          machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: `audio context ${context.state}` });
          // Try to take it back at once; if the browser refuses, the student is asked for a tap.
          void ensureRunning(context, 1_500).then((running) => {
            if (!running && audioContextRef.current === context) optionsRef.current.onOutputBlocked?.();
          });
        } else if (context.state === "running" && track.enabled && machineRef.current?.value.state === "PAUSED") {
          machineRef.current.dispatch({ type: "RESUME", at: performance.now(), reason: "audio context resumed" });
        }
      };
      machineRef.current?.dispatch({ type: "MIC_ACTIVE", at: performance.now(), active: true });
      if (micWatchdogRef.current) clearInterval(micWatchdogRef.current);
      micWatchdogRef.current = setInterval(() => gate.tick(performance.now()), 500);
    },
    [ensureGate],
  );

  const start = useCallback(async () => {
    if (sessionRef.current || connectingRef.current) return;
    connectingRef.current = true;
    endedRef.current = false;
    if (machineRef.current?.value.state !== "RECONNECTING") {
      machineRef.current?.dispatch({ type: "START", at: performance.now() });
      // A FRESH planning session reads `startMuted` as it is NOW: the hook mounts before a PDF is uploaded, so the
      // mic intent made at mount was always "on" (re-test, 2026-11-25: it heard Aria's own voice). A reconnect
      // keeps the student's own choice, as before; the lecture's surfaces are unchanged.
      if (optionsRef.current.voiceSurface === "planning") micIntentRef.current = new MicrophoneIntent(optionsRef.current.startMuted === true);
    }
    /*
     * Which connect attempt this is.
     *
     * `start()` awaits a microphone and a token before it dials, and a `stop()` during those awaits
     * used to be invisible to it: teardown cleared the refs, the in-flight attempt carried on, and
     * a socket opened that nothing owned. The ADHD check-in does exactly that pair — stop, then
     * start one tick later to change persona — so on a slow network it reconnected into a session
     * the app had already abandoned. Gemini looked disconnected and resume never took.
     *
     * Locally the awaits resolve in a few milliseconds and the window never opens, which is why
     * this only ever appeared once deployed.
     */
    const attempt = ++connectAttemptRef.current;
    const superseded = () => attempt !== connectAttemptRef.current || endedRef.current;
    setErrorMessage(null);
    setStatus("connecting");

    const tokenPromise = fetch("/api/gemini-live-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: optionsRef.current.topic,
        beatContext: optionsRef.current.getBeatContext(),
        lessonContext: optionsRef.current.getLessonContext?.() ?? "",
        documentContext: optionsRef.current.getDocumentContext?.() ?? "",
        lessonQuestion: optionsRef.current.lessonQuestion ?? "",
        mood: optionsRef.current.mood ?? "",
        adhdMode: optionsRef.current.adhdMode === true,
        checkinMode: optionsRef.current.checkinMode === true,
        designMode: optionsRef.current.designMode === true,
        blindMode: optionsRef.current.blindMode === true,
        sourceKind: optionsRef.current.sourceKind ?? "topic",
        studentName: optionsRef.current.studentName ?? "",
        examMode: optionsRef.current.examMode === true,
        examQuestions: optionsRef.current.examMode ? optionsRef.current.examQuestions ?? [] : undefined,
      }),
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.token) throw new Error(data.error ?? "Could not start Gemini Live.");
      return data as { token: string; model: string; instructions: string };
    });

    // Microphone permission is OPTIONAL for connection. Token minting and the Live handshake must
    // not wait behind a permission dialog: a denied or unavailable mic still gets a fully live text
    // conversation, and the student can retry voice later without replacing the session.
    const micPromise: Promise<MediaStream | null> = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        }).catch(() => null)
      : Promise.resolve(null);

    // The cloned voice, when asked for and set up on the server: decided before the first reply can arrive.
    const clonePromise = optionsRef.current.clonedVoice ? clonedVoiceOn() : Promise.resolve(false);

    let sessionData: { token: string; model: string; instructions: string };
    try {
      [sessionData, cloneOnRef.current] = await Promise.all([tokenPromise, clonePromise]);
    } catch (error) {
      void micPromise.then((stream) => stream?.getTracks().forEach((track) => track.stop()));
      setErrorMessage(error instanceof Error ? error.message : "Could not start Gemini Live.");
      setStatus("error");
      machineRef.current?.dispatch({ type: "FAIL", at: performance.now(), reason: error instanceof Error ? error.message : "Could not start Gemini Live" });
      connectingRef.current = false;
      return;
    }
    try {
      // The VAD sensitivity and activity-handling enums are gone with the server-side detection they
      // configured; the client decides now. See `realtimeInputConfig` below.
      const { ActivityHandling, GoogleGenAI, Modality, ThinkingLevel } = await import("@google/genai");
      const client = new GoogleGenAI({
        apiKey: sessionData.token,
        httpOptions: { apiVersion: "v1alpha" },
      });
      const builtInDeclarations = optionsRef.current.examMode
        ? []
        // A check-in gets exactly one tool: the way back. No show_board, because the session has no
        // lesson content to draw and offering the board invites her to start teaching; no
        // pause_lecture, because the lecture is already paused and that is the whole premise.
        : optionsRef.current.checkinMode
          ? [RESUME_LECTURE_TOOL]
          : optionsRef.current.lectureControlTools
            ? [SHOW_BOARD_TOOL, PAUSE_LECTURE_TOOL, RESUME_LECTURE_TOOL]
            : [SHOW_BOARD_TOOL];
      // Custom tools are deliberately withheld from a check-in. A caller that makes Gemini the
      // orchestrator of the app (the voice-first mode) hands over navigation and lecture-control
      // tools; handing those to the check-in persona would give her ways out of the conversation
      // that bypass the learner agreeing to come back, which is the one thing it exists to require.
      const functionDeclarations = optionsRef.current.checkinMode
        ? builtInDeclarations
        : [...builtInDeclarations, ...(optionsRef.current.customTools ?? [])];

      // A teardown during the mic/token awaits means this attempt is stale: dialling now would open
      // a socket nothing is holding.
      if (superseded()) {
        void micPromise.then((stream) => stream?.getTracks().forEach((track) => track.stop()));
        connectingRef.current = false;
        return;
      }

      const session = (await client.live.connect({
        model: sessionData.model,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          // gemini-3.8-live closes the socket (1007 "Thinking level is not supported") if this is
          // sent; the flash-live models accept it. Measured with scripts/probe-live-model.mjs.
          ...(supportsThinkingLevel(sessionData.model) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } : {}),
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: optionsRef.current.voiceName ?? DEFAULT_LIVE_VOICE } },
          },
          systemInstruction: {
            parts: [{ text: optionsRef.current.systemInstruction ?? sessionData.instructions }],
          },
          /*
           * MANUAL ACTIVITY DETECTION. The client owns the turn boundaries.
           *
           * The server's VAD is a speech detector, and a good one — which is precisely the problem.
           * Every noise complaint here was speech: the neighbour's conversation, the TV, someone
           * asking a third party a question. No sensitivity setting rejects those, because they are
           * genuinely voices; only the WORDS distinguish them, and the server does not gate on
           * words. Its most eager setting (`START_SENSITIVITY_HIGH` with
           * `START_OF_ACTIVITY_INTERRUPTS`) additionally fired on fans and keyboards.
           *
           * So detection moves to the client, where `lib/interruptionGate.ts` can combine spectral
           * shape, duration and transcript before committing. `activityStart`/`activityEnd` are
           * sent from the gate's decisions instead. `audioStreamEnd` is not used in this mode.
           */
          realtimeInputConfig: {
            automaticActivityDetection: { disabled: true },
            // On Chromium the local semantic prefilter means activityStart is already an accepted
            // turn and should barge in normally. Other browsers use Gemini transcription as a
            // compatibility fallback; their candidate activity must never interrupt by itself.
            activityHandling: browserSemanticPrefilterAvailable()
              ? ActivityHandling.START_OF_ACTIVITY_INTERRUPTS
              : ActivityHandling.NO_INTERRUPTION,
          },
          tools: functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
        },
        callbacks: {
          // Do not publish "live" here. The callback can run before connect() resolves, and an
          // effect responding to it can send the proactive opening while sessionRef is still null.
          onopen: () => undefined,
          onmessage: (message: GeminiServerMessage) => handleServerMessage(message),
          onerror: (event: { message?: string }) => {
            if (endedRef.current) return;
            if (process.env.NODE_ENV !== "production") console.log(`[voice] live socket error: ${event?.message ?? "unknown"}`);
            // Same recovery path as a close: a transport error on a long-running session is the
            // thing most worth surviving, since the student is mid-conversation when it lands.
            const recovering = scheduleReconnect();
            setErrorMessage(recovering ? null : event.message ?? "Gemini Live connection error.");
            teardown("error");
          },
          /**
           * REPORT THE SERVER'S REASON, not just the fact of a close.
           *
           * This said "Gemini Live disconnected." for every close, which is the one thing the user
           * can already see. The actual cause arrives right here in `reason` — a policy close
           * (code 1008) carries text like "Your project has been denied access", which is
           * diagnosable in one read; "disconnected" sends you looking through the client for a bug
           * that is not there. Codes 1000/1005 are ordinary end-of-session closes and have nothing
           * worth reporting.
           */
          onclose: (event?: { code?: number; reason?: string }) => {
            if (process.env.NODE_ENV !== "production") console.log(`[voice] live socket closed: code ${event?.code ?? "?"} ${event?.reason ?? ""}`);
            if (endedRef.current) return;
            const reason = event?.reason?.trim();
            const clean = event?.code === 1000 || event?.code === 1005;

            /*
             * Try to come back before reporting a failure.
             *
             * A dropped socket used to end the session outright, which is why a lesson build —
             * four to six minutes, longer than a Live session reliably lasts — kept leaving the
             * student with a dead microphone. The teardown still happens either way; what is new
             * is that an `alwaysOn` session dials again afterwards instead of staying dead.
             *
             * The message is chosen by whether recovery is actually coming: promising a
             * reconnection that will not happen is worse than the blunt error it replaced.
             */
            gateRef.current?.log.log("conn", "closed", performance.now(), `${event?.code ?? "?"} ${event?.reason ?? ""}`, "warn");
            const recovering = scheduleReconnect(event?.code, event?.reason);
            setErrorMessage(
              recovering
                ? null
                : reason && !clean
                  ? `Gemini Live disconnected: ${reason}`
                  : "Gemini Live disconnected.",
            );
            teardown("error");
          },
        },
      })) as GeminiSession;

      /*
       * And again after the handshake. `client.live.connect` resolves over the network too, so a
       * teardown can land between the check above and this line — attaching here would resurrect a
       * session the app has already torn down, and the next stop() would not know about it.
       */
      if (superseded()) {
        try {
          session.close();
        } catch {
          // Already closing.
        }
        void micPromise.then((stream) => stream?.getTracks().forEach((track) => track.stop()));
        connectingRef.current = false;
        return;
      }

      sessionRef.current = session;
      sessionOpenedAtRef.current = performance.now();
      connectingRef.current = false;
      setStatus("live");
      if (machineRef.current?.value.state === "RECONNECTING") {
        machineRef.current.dispatch({ type: "RECONNECTED", at: performance.now() });
        // Replay the question the dropped session never answered (see unansweredTurnRef). Once.
        const unanswered = unansweredTurnRef.current;
        if (unanswered && replaysRef.current < 1) {
          replaysRef.current += 1;
          window.setTimeout(() => {
            if (sessionRef.current !== session || unansweredTurnRef.current !== unanswered) return;
            if (process.env.NODE_ENV !== "production") console.log(`[voice] replaying the unanswered turn (${unanswered.length} frames) into the new session`);
            openActivityRef.current();
            turnAudioRef.current = null; // the replay is not recorded again
            for (const pcm of unanswered) sendFrameRef.current?.(pcm);
            closeActivityRef.current();
            unansweredTurnRef.current = unanswered;
          }, 600);
        }
      } else {
        machineRef.current?.dispatch({ type: "CONNECTED", at: performance.now() });
      }
      // Attach voice when permission resolves, independently of the already-live text session.
      void micPromise.then(async (stream) => {
        if (!stream) {
          if (sessionRef.current === session && !endedRef.current) {
            micIntentRef.current?.set(false);
            setMuted(true);
            setMicAvailable(false);
            machineRef.current?.dispatch({ type: "MIC_ACTIVE", at: performance.now(), active: false });
            machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: "microphone permission denied or unavailable" });
          }
          return;
        }
        if (sessionRef.current !== session || endedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        micStreamRef.current = stream;
        try {
          await startMicrophone(stream, session);
          setMicAvailable(true);
        } catch {
          stream.getTracks().forEach((track) => track.stop());
          micStreamRef.current = null;
          micIntentRef.current?.set(false);
          setMuted(true);
          setMicAvailable(false);
          machineRef.current?.dispatch({ type: "MIC_ACTIVE", at: performance.now(), active: false });
          machineRef.current?.dispatch({ type: "PAUSE", at: performance.now(), reason: "microphone capture failed" });
        }
      });
      /*
       * A working connection clears the recovery budget.
       *
       * Without this the counter only ever climbs, so a session that dropped four times over an
       * hour — recovering fully each time — would refuse the fifth. The budget is meant to stop a
       * hopeless retry loop against a refusing server, not to ration a long healthy session.
       */
      reconnectCountRef.current = 0;
      setReconnecting(false);

      if (optionsRef.current.alwaysOn) {
        const silence = float32ToPcm16Base64(new Float32Array(FRAME_SAMPLES));
        if (keepAliveRef.current) clearInterval(keepAliveRef.current);
        keepAliveRef.current = setInterval(() => {
          if (sessionRef.current !== session || activityOpenRef.current || responseInFlightRef.current) return;
          try {
            session.sendRealtimeInput({ audio: { data: silence, mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` } });
          } catch {
            // A socket that closed between ticks; its own close handler brings it back.
          }
        }, KEEP_ALIVE_MS);
      }

      if (!optionsRef.current.alwaysOn) {
        resetIdleTimer();
        const cap = optionsRef.current.maxSessionMs ?? (optionsRef.current.examMode ? EXAM_MAX_SESSION_MS : MAX_SESSION_MS);
        maxTimerRef.current = setTimeout(() => teardown("timeout"), cap);
      }
      /*
       * A check-in must OPEN the conversation, never wait to be spoken to.
       *
       * The learner arrived here by disengaging; a silent overlay waiting for them to talk first is
       * the same dead air they were already skipping through, and they will simply sit in it. Aria
       * speaks the moment the socket is up, exactly as she does for an oral exam.
       */
      if (optionsRef.current.checkinMode) {
        markTutorActive();
        session.sendRealtimeInput({
          text: "The lecture is paused and you are with the student now. Greet them warmly and ask how they're doing — one or two sentences, nothing about the lesson.",
        });
      }
      if (optionsRef.current.examMode) {
        markTutorActive();
        session.sendRealtimeInput({
          text: optionsRef.current.examOpening ?? "Start the oral exam now. Briefly greet the student, then ask question 1 exactly once.",
        });
      }
    } catch (error) {
      void micPromise.then((stream) => stream?.getTracks().forEach((track) => track.stop()));
      setErrorMessage(error instanceof Error ? error.message : "Gemini Live connection failed.");
      teardown("error");
    }
  }, [handleServerMessage, markTutorActive, resetIdleTimer, scheduleReconnect, startMicrophone, teardown]);

  const setMicEnabled = useCallback((enabled: boolean) => {
    // Record intent first. During connection there is intentionally no track yet; returning before
    // this assignment is the race that intermittently left Gemini deaf after the learner clicked.
    micIntentRef.current?.set(enabled);
    setMuted(!enabled);
    machineRef.current?.dispatch({ type: "MUTE", at: performance.now(), muted: !enabled });
    if (machineRef.current && !["IDLE", "ERROR", "RECONNECTING"].includes(machineRef.current.value.state)) {
      machineRef.current.dispatch(enabled
        ? { type: "RESUME", at: performance.now(), reason: "microphone enabled" }
        : { type: "PAUSE", at: performance.now(), reason: "microphone muted" });
    }
    if (enabled) localTranscriberRef.current?.start();
    else localTranscriberRef.current?.stop();
    const track = micStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    if (track.enabled === enabled) {
      if (enabled && audioContextRef.current?.state === "suspended") {
        void audioContextRef.current.resume().catch(() => setStatus("blocked"));
      }
      return;
    }
    track.enabled = enabled;
    if (!enabled) {
      /*
       * `audioStreamEnd` is not sent here any more: it is the automatic-VAD way to flush cached
       * audio, and this session runs with automatic detection disabled. `endStudentSpeech` already
       * closes the turn with `activityEnd`, which is the manual-mode equivalent.
       */
      gateRef.current?.reset();
      endStudentSpeech();
    } else if (audioContextRef.current?.state === "suspended") {
      void audioContextRef.current.resume().catch(() => setStatus("blocked"));
    }
  }, [endStudentSpeech]);

  /** Retry microphone capture for an already-live text session. */
  const requestMicrophone = useCallback(async (): Promise<boolean> => {
    const session = sessionRef.current;
    if (!session || !navigator.mediaDevices?.getUserMedia) {
      setMicAvailable(false);
      return false;
    }
    const existing = micStreamRef.current?.getAudioTracks()[0];
    if (existing) {
      setMicEnabled(true);
      setMicAvailable(true);
      return true;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (sessionRef.current !== session || endedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      micIntentRef.current?.set(true);
      micStreamRef.current = stream;
      await startMicrophone(stream, session);
      setMicAvailable(true);
      if (machineRef.current?.value.state === "PAUSED") machineRef.current.dispatch({ type: "RESUME", at: performance.now(), reason: "microphone restored" });
      return true;
    } catch {
      micIntentRef.current?.set(false);
      setMuted(true);
      setMicAvailable(false);
      return false;
    }
  }, [setMicEnabled, startMicrophone]);

  /**
   * Silence (or restore) the tutor's voice without touching the session or the microphone.
   *
   * Muting also stops whatever is playing right now — a mute that waits for the current sentence to
   * finish is not a mute.
   */
  const setOutputMutedPublic = useCallback((next: boolean) => {
    outputMutedRef.current = next;
    setOutputMuted(next);
    if (next) {
      suppressCurrentTurnRef.current = true;
      stopPlayback();
    }
  }, [stopPlayback]);

  const toggleMute = useCallback(() => {
    const track = micStreamRef.current?.getAudioTracks()[0];
    // While connecting, toggle the queued intent rather than doing nothing because the physical
    // track has not arrived yet. This keeps the mute button honest in every connection phase.
    const currentlyEnabled = track?.enabled ?? micIntentRef.current?.get() ?? false;
    setMicEnabled(!currentlyEnabled);
  }, [setMicEnabled]);

  /*
   * Published for the close handler, which is constructed before `start` exists.
   *
   * In an effect rather than during render: writing a ref while rendering is what React forbids,
   * and nothing here needs it sooner. Every reconnect goes through a timer of at least a second,
   * so the ref is always populated long before it is read.
   */
  useEffect(() => {
    startRef.current = start;
  }, [start]);

  const say = useCallback(
    (prompt: string) => {
      if (!sessionRef.current || !prompt.trim()) return;
      endSayWait();
      sayAwaitingAudioRef.current = setTimeout(endSayWait, OLD_TURN_CLOSE_MS);
      promptedTurnRef.current = true;
      muteRepliesUntilStudentRef.current = false;
      suppressCurrentTurnRef.current = false;
      contextOnlyTurnRef.current = false;
      markTutorActive();
      sessionRef.current.sendRealtimeInput({ text: prompt.trim() });
    },
    [endSayWait, markTutorActive],
  );

  /**
   * Send a typed message as a genuine student turn.
   *
   * Not `addContext`, which records a background note that Gemini does not answer — routing typed
   * chat through it produced silence and looked like the box was broken. This is
   * the same conversation as the voice: one session, one history, so a question typed while Aria is
   * speaking lands in context exactly as if it had been spoken.
   */
  const sendText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!sessionRef.current || !trimmed) return;
      // A typed turn interrupts, like speaking would: whatever is playing is abandoned.
      stopPlayback();
      /*
       * Abandon any spoken turn still in progress before sending text.
       *
       * If the student starts talking and then types instead, the gate may be holding an activity
       * bracket open. Sending the typed turn inside that bracket leaves a spoken turn that is never
       * closed, and the server rejects the mismatch — a live probe returns `1007 Precondition check
       * failed` and drops the socket.
       */
      gateRef.current?.reset();
      closeActivityRef.current();
      promptedTurnRef.current = true;
      muteRepliesUntilStudentRef.current = false;
      suppressCurrentTurnRef.current = false;
      contextOnlyTurnRef.current = false;
      markTutorActive();
      optionsRef.current.onTranscript?.("student", trimmed, true);
      sessionRef.current.sendRealtimeInput({ text: trimmed });
    },
    [markTutorActive, stopPlayback],
  );

  const addContext = useCallback((text: string) => {
    if (!sessionRef.current || !text.trim()) return;
    /*
     * CONTEXT, NOT A TURN — and never through the realtime channel. This was `sendRealtimeInput
     * ({ text })`: realtime input outside an activity bracket, on a session whose automatic
     * activity detection is off. Measured, the server closed EVERY lecture session about a second
     * after it (1011 "Internal error encountered"), and again on each part change: a reconnect, a
     * mic re-opened, and whatever the student said in that window lost — a large share of "she
     * didn't hear me". Sent as client content with `turnComplete: false`, like the page images,
     * it is context the model keeps and does not answer, so nothing needs muting either.
     *
     * And in HER voice, not the student's. Sent as a partial USER turn, lecture-like text (the
     * board's title, points and script — even 135 characters of it) made gemini-3.8-live close the
     * socket with 1011 at the student's next spoken turn, or answer it with silence; neutral one-line
     * notes did not. Measured against the live API with the real instructions and tools: the same
     * 2,800 characters sent as the tutor's own note were followed by a correct pause, answer and
     * resume every time. The lecture IS her speaking, so the model turn is also the truthful place.
     */
    try {
      sessionRef.current.sendClientContent({
        // Neutral, NOT "do not reply": that instruction carried over to the student's next question
        // (silence on gemini-3.1-flash-live, a 1011 close on gemini-3.8-live).
        turns: [{ role: "model", parts: [{ text: `(Note to self — ${text.trim()})` }] }],
        turnComplete: false,
      });
    } catch {
      // A socket that closed between the check and the send; the next session gets fresh context.
    }
  }, []);

  /*
   * SHOW ARIA THE PAGES.
   *
   * Every voice session was grounded in extracted TEXT only. A scanned PDF has none — measured:
   * "tree del.pdf", 0 characters, 15 images — so she planned, chatted through the build, and taught
   * a document she had never seen. The pages parse-pdf rendered are sent as images instead, one per
   * message, with `turnComplete: false` so they are context rather than a turn she answers.
   *
   * Keyed on the SESSION object as well as the id, so a reconnect (a new socket, empty context)
   * shares them again; and on the id, so a planning session that connected before the parse
   * finished receives them the moment they exist.
   */
  const documentId = options.documentId ?? "";
  const sharedPagesRef = useRef<{ session: GeminiSession; documentId: string } | null>(null);
  useEffect(() => {
    const session = sessionRef.current;
    if (!documentId || !session || (status !== "live" && status !== "drawing")) return;
    if (sharedPagesRef.current?.session === session && sharedPagesRef.current.documentId === documentId) return;
    sharedPagesRef.current = { session, documentId };
    void (async () => {
      const res = await fetch(`/api/document-images/${encodeURIComponent(documentId)}`).catch(() => null);
      const data = res?.ok ? await res.json().catch(() => null) : null;
      const pages: Array<{ pageNumber: number; dataUrl: string }> = Array.isArray(data?.pages) ? data.pages : [];
      const regions: Array<{ pageNumber: number; dataUrl: string }> = Array.isArray(data?.regions) ? data.regions : [];
      if (pages.length === 0 || sessionRef.current !== session || endedRef.current) return;
      const unit = data?.unit === "slide" ? "slide" : "page";
      try {
        session.sendClientContent({
          turns: [{
            role: "user",
            parts: [{
              text:
                // Background, not "do not reply" — see addContext: that wording silenced the next answer.
                `(Background for the tutor — the student's uploaded document follows: ${pages.length} ${unit}${pages.length === 1 ? "" : "s"}, ` +
                `exactly as they see them. Read them carefully — text, code, diagrams. Everything you say about the material must come from these ${unit}s, not from general knowledge.)`,
            }],
          }],
          turnComplete: false,
        });
        for (const page of pages.slice(0, 20)) {
          const match = /^data:([^;]+);base64,(.+)$/.exec(page.dataUrl);
          if (!match) continue;
          session.sendClientContent({
            turns: [{ role: "user", parts: [{ text: `${unit} ${page.pageNumber}:` }, { inlineData: { mimeType: match[1], data: match[2] } }] }],
            turnComplete: false,
          });
          // The area the student dragged on this page, when the lesson was built from it.
          for (const region of regions.filter((r) => r.pageNumber === page.pageNumber)) {
            const crop = /^data:([^;]+);base64,(.+)$/.exec(region.dataUrl);
            if (!crop) continue;
            session.sendClientContent({
              turns: [{
                role: "user",
                parts: [
                  { text: `The student's SELECTION on ${unit} ${page.pageNumber} — the area this lesson is about:` },
                  { inlineData: { mimeType: crop[1], data: crop[2] } },
                ],
              }],
              turnComplete: false,
            });
          }
        }
        console.log(`[gemini-live] shared ${pages.length} ${unit} image(s) of the uploaded document`);
      } catch (error) {
        console.warn("[gemini-live] could not share the document pages:", error);
      }
    })();
  }, [documentId, status]);

  const silence = useCallback(() => {
    suppressCurrentTurnRef.current = true;
    responseInFlightRef.current = false;
    turnCompletedRef.current = true;
    stopPlayback();
  }, [stopPlayback]);

  /** The lecture is saying this sentence now — so the gate can tell her echo from the student. */
  /*
   * WHAT THE LECTURE IS ABOUT, FOR THE GATE.
   *
   * A question without her name counts during the lecture only when it is about the lecture (its
   * topic words). Those words were refreshed only when the LIVE tutor spoke — never from the
   * narration, which is what plays during a lecture — so the set was empty and "What is binary
   * search algorithm?", transcribed perfectly, was ignored as "question + tutor speaking".
   */
  const recentNarrationRef = useRef<string[]>([]);
  const noteNarration = useCallback((sentence: string) => {
    gateRef.current?.setEchoText(sentence, performance.now());
    recentNarrationRef.current = [...recentNarrationRef.current, sentence].slice(-6);
    gateRef.current?.setTopicWords(
      topicWordsFrom(optionsRef.current.topic, optionsRef.current.getBeatContext(), recentNarrationRef.current.join(" "), tutorTranscriptRef.current.slice(-400)),
    );
  }, []);

  const getVoiceDiagnostics = useCallback(() => ({
    session: machineRef.current!.value,
    gate: gateRef.current?.getDiagnostics() ?? null,
    playback: playbackControllerRef.current!.metrics,
    transitions: machineRef.current!.history,
    events: [...gateEventsRef.current],
  }), []);

  // One console call explains a voice failure on the live site: window.__ariaVoice(). Local only.
  useEffect(() => {
    if (!optionsRef.current.alwaysOn) return;
    const w = window as Window & { __ariaVoice?: typeof getVoiceDiagnostics };
    w.__ariaVoice = getVoiceDiagnostics;
    return () => {
      if (w.__ariaVoice === getVoiceDiagnostics) delete w.__ariaVoice;
    };
  }, [getVoiceDiagnostics]);

  const forceReconnect = useCallback(() => {
    teardown("user");
    machineRef.current?.dispatch({ type: "RESET", at: performance.now() });
    window.setTimeout(() => void startRef.current?.(), 0);
  }, [teardown]);

  const resetVoiceSession = useCallback(() => {
    teardown("user");
    gateRef.current?.reset(performance.now());
    gateLogRef.current = [];
    gateEventsRef.current = [];
    playbackControllerRef.current?.invalidate();
    machineRef.current?.dispatch({ type: "RESET", at: performance.now() });
  }, [teardown]);

  const simulateInterruption = useCallback(() => {
    const at = performance.now();
    machineRef.current?.dispatch({ type: "SPEECH_CANDIDATE", at, confidence: 1, vadProbability: 1, reason: "debug simulation" });
    if (machineRef.current?.value.state === "POSSIBLE_INTERRUPTION") {
      machineRef.current.dispatch({ type: "INTERRUPTION_CONFIRMED", at: at + 1, confidence: 1, reason: "debug simulation" });
      beginStudentSpeech();
      machineRef.current.dispatch({ type: "USER_TURN_OPEN", at: at + 2, reason: "debug simulation" });
    }
  }, [beginStudentSpeech]);

  const isSpeaking = useCallback(
    () =>
      !suppressCurrentTurnRef.current &&
      (responseInFlightRef.current || boardChainPendingRef.current || playingSourcesRef.current.size > 0),
    [],
  );

  useEffect(() => {
    return () => {
      if (!endedRef.current && (sessionRef.current || micStreamRef.current)) teardown("error");
    };
  }, [teardown]);

  return {
    status,
    speaking,
    audible,
    muted,
    micAvailable,
    errorMessage,
    start,
    stop,
    toggleMute,
    setMicEnabled,
    requestMicrophone,
    outputMuted,
    setOutputMuted: setOutputMutedPublic,
    /** True while a dropped session is waiting to dial again — distinct from a hard error. */
    reconnecting,
    voiceSession,
    getVoiceDiagnostics,
    forceReconnect,
    resetVoiceSession,
    simulateInterruption,
    sendText,
    say,
    addContext,
    silence,
    isSpeaking,
    noteNarration,
  };
}
