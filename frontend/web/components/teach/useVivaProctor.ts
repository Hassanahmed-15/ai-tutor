"use client";

/**
 * THE VIVA'S CAMERA CHECK (owner brief 2026-12-12: "analyse the face — no mobile, fully focused; looking here and there
 * → a respectful warning; after 2–3 chances the viva is cancelled"). Runs on the student's own device with MediaPipe
 * (no frame leaves it): the face landmarker gives faces, head turn and eye direction; the object detector looks for a
 * phone once a second; leaving the page counts at once. Thresholds and timings: lib/teach/vivaRules.ts PROCTOR.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { lookingAway, PROCTOR, type ProctorKind } from "@/lib/teach/vivaRules";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const OBJECT_MODEL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";

export type ProctorView = { ready: boolean; error: string | null; face: boolean; away: boolean; faces: number; phone: boolean };

export function useVivaProctor({ video, active, onViolation }: { video: HTMLVideoElement | null; active: boolean; onViolation: (kind: ProctorKind) => void }) {
  const [view, setView] = useState<ProctorView>({ ready: false, error: null, face: false, away: false, faces: 0, phone: false });
  const cb = useRef(onViolation);
  useEffect(() => { cb.current = onViolation; }, [onViolation]);
  const startedAt = useRef(0);
  const lastWarn = useRef(0);
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
    if (active) startedAt.current = performance.now();
  }, [active]);

  const fire = useCallback((kind: ProctorKind) => {
    const now = performance.now();
    if (!activeRef.current || now - startedAt.current < PROCTOR.graceMs || now - lastWarn.current < PROCTOR.cooldownMs) return false;
    lastWarn.current = now;
    cb.current(kind);
    return true;
  }, []);

  // The models: loaded once the camera is showing.
  useEffect(() => {
    if (!video) return;
    let cancelled = false;
    let timer = 0;
    let face: import("@mediapipe/tasks-vision").FaceLandmarker | null = null;
    let objects: import("@mediapipe/tasks-vision").ObjectDetector | null = null;
    // MediaPipe logs its start-up through console.error; the dev overlay would treat that as a crash.
    const original = console.error;
    console.error = (...args: unknown[]) => { if (typeof args[0] === "string" && /^(INFO|W0000|I0000)|TensorFlow Lite|XNNPACK|gl_context|OpenGL/.test(args[0])) return; original(...args); };
    (async () => {
      try {
        const { FaceLandmarker, FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(WASM);
        face = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" }, runningMode: "VIDEO", numFaces: 2, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
        objects = await ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: OBJECT_MODEL, delegate: "GPU" }, runningMode: "VIDEO", scoreThreshold: PROCTOR.phoneScore, categoryAllowlist: ["cell phone"], maxResults: 2 }).catch(() => null);
        if (cancelled) { face.close(); objects?.close(); return; }
        setView((v) => ({ ...v, ready: true, error: null }));
        let awaySince: number | null = null, noFaceSince: number | null = null, facesSince: number | null = null, lastObject = 0;
        const phoneHits: boolean[] = [];
        let phoneNow = false;
        const tick = () => {
          if (cancelled || !face) return;
          const now = performance.now();
          if (video.readyState >= 2 && video.videoWidth > 0) {
            const r = face.detectForVideo(video, now);
            const count = r.faceLandmarks?.length ?? 0;
            let away = false;
            if (count > 0) {
              const m = r.facialTransformationMatrixes?.[0]?.data;
              const bs = r.faceBlendshapes?.[0]?.categories ?? [];
              const s = (n: string) => bs.find((c) => c.categoryName === n)?.score ?? 0;
              const yawDeg = m && m.length >= 16 ? (Math.atan2(m[2], m[10]) * 180) / Math.PI : 0;
              const pitchDeg = m && m.length >= 16 ? (Math.atan2(-m[6], m[10]) * 180) / Math.PI : 0;
              const gazeSide = Math.max((s("eyeLookOutLeft") + s("eyeLookInRight")) / 2, (s("eyeLookInLeft") + s("eyeLookOutRight")) / 2);
              const gazeDown = (s("eyeLookDownLeft") + s("eyeLookDownRight")) / 2;
              away = lookingAway({ yawDeg, pitchDeg, gazeSide, gazeDown });
            }
            // Sustained, not a glance.
            noFaceSince = count === 0 ? (noFaceSince ?? now) : null;
            facesSince = count >= 2 ? (facesSince ?? now) : null;
            awaySince = count === 1 && away ? (awaySince ?? now) : null;
            if (objects && now - lastObject > 1000) {
              lastObject = now;
              const o = objects.detectForVideo(video, now);
              phoneHits.push((o.detections ?? []).some((d) => d.categories.some((c) => c.categoryName === "cell phone")));
              if (phoneHits.length > PROCTOR.phoneWindow) phoneHits.shift();
              phoneNow = phoneHits.filter(Boolean).length >= PROCTOR.phoneHits;
            }
            let fired = false;
            if (phoneNow) fired = fire("phone");
            else if (facesSince && now - facesSince > PROCTOR.facesMs) fired = fire("faces");
            else if (noFaceSince && now - noFaceSince > PROCTOR.noFaceMs) fired = fire("no-face");
            else if (awaySince && now - awaySince > PROCTOR.awayMs) fired = fire("away");
            if (fired) { awaySince = noFaceSince = facesSince = null; phoneHits.length = 0; phoneNow = false; }
            setView((v) => (v.face === (count > 0) && v.away === Boolean(awaySince) && v.faces === count && v.phone === phoneNow ? v : { ...v, face: count > 0, away: Boolean(awaySince), faces: count, phone: phoneNow }));
          }
          timer = window.setTimeout(tick, 200);
        };
        tick();
      } catch {
        if (!cancelled) setView((v) => ({ ...v, ready: false, error: "The camera check could not start on this device." }));
      }
    })();
    return () => { cancelled = true; window.clearTimeout(timer); face?.close(); objects?.close(); console.error = original; };
  }, [video, fire]);

  // Leaving the page: counted at once (once per cooldown).
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") fire("tab"); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [fire]);

  /** A still of the camera now (the proof kept with a warning). */
  const snapshot = useCallback((): string | null => {
    if (!video || !video.videoWidth) return null;
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = Math.round((320 * video.videoHeight) / video.videoWidth);
    c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.72);
  }, [video]);

  return { view, snapshot };
}
