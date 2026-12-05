"use client";

import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { mouthShape, visemeWeights } from "@/lib/adhd/mouth";
import type { AvatarState } from "@/lib/avatar/face";
import { onTutorCue } from "@/lib/avatar/tutorCue";
import { CUE_GESTURE, GESTURES, MOUTH_REST, blinkAmount, easeMouth, gestureGap, talkingGesture, tutorMouth, tutorUrl, type Gesture, type TutorKey, type TutorMouth } from "@/lib/avatar/tutorFace";

/**
 * THE 3D TUTOR (owner, 2026-12-06): Hassan, Zara or Sana, full body, drawn with three.js on a
 * see-through canvas. Pure numbers (which tutor, which gesture, the mouth) are in
 * lib/avatar/tutorFace.ts; where she stands is BoardAvatar's job (she walks onto the board and stands
 * beside what it names, like Dot's flights). This component makes her look alive at whatever spot:
 *
 *  - WALKING (motion.walking): the files have no walk clip and the legs are one piece, so it is a
 *    cartoon walk — turned toward where she goes, a bob in step, a little sway and swinging arms.
 *  - SHOWING (motion.atBoard): she turns to the side of what she shows (motion.face) and presents it;
 *    every gesture is made with her right hand, so for something on the other side she turns round
 *    (a quick turn through profile, the model mirrored at the half-way point).
 *  - TALKING: a hand gesture every few seconds (tutorFace talkingGesture), lips from her voice.
 *  - THINKING: the Think gesture, again while it lasts. Cues (lib/avatar/tutorCue.ts): Wave to
 *    greet, ThumbsUp for a right answer, Scratch for a wrong one, Clap at the end.
 *  - Blinks every few seconds; breathes.
 *
 * The clips also move the mouth (an expression); while she talks her lips win (set after the mixer),
 * as the files' notes ask. Reduced motion: no walk bob, no talking gestures, lips still move.
 */
export type TutorMotion = {
  /** Moving between spots on the screen. */
  walking: boolean;
  /** Which way she moves on the screen: -1 left, 1 right. */
  dir: number;
  /** The side of what she shows: -1 left of her, 1 right, 0 nothing (she faces the student). */
  face: number;
  /** Standing beside something on the board (gestures at it) rather than in her corner. */
  atBoard: boolean;
};

const loaded = new Map<string, Promise<GLTF>>();
function loadTutor(url: string): Promise<GLTF> {
  let p = loaded.get(url);
  if (!p) {
    p = new GLTFLoader().loadAsync(url);
    loaded.set(url, p);
    p.catch(() => loaded.delete(url));
  }
  return p;
}

/** Starts the download early (the lesson page calls it when the tutor will be shown). */
export function preloadTutor(key: TutorKey): void {
  void loadTutor(tutorUrl(key)).catch(() => undefined);
}

const BLINK_SHUT = 2.5;
const TURN_S = 0.28;

export function TutorAvatar({
  tutor,
  state,
  motion,
  className = "",
  onUnavailable,
}: {
  tutor: TutorKey;
  state: AvatarState;
  motion?: RefObject<TutorMotion | null>;
  className?: string;
  onUnavailable?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const unavailableRef = useRef(onUnavailable);
  useEffect(() => {
    unavailableRef.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let disposed = false;
    let raf = 0;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      unavailableRef.current?.();
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    host.append(canvas);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4560, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(-3, 5, 6);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 100);

    // She stands in `turner` (faces left/right), mirrored in `mirror`, bobbing in `walker`.
    const walker = new THREE.Group();
    const turner = new THREE.Group();
    const mirror = new THREE.Group();
    walker.add(turner);
    turner.add(mirror);
    scene.add(walker);

    let mixer: THREE.AnimationMixer | null = null;
    const clips = new Map<string, THREE.AnimationClip>();
    let current: THREE.AnimationAction | null = null;
    let currentName: Gesture | null = null;
    let currentEnds = 0;
    let lastTalkGesture: Gesture | null = null;
    let nextTalkGesture = 1.5;
    let nextThink = 0;
    const morphMeshes: THREE.Mesh[] = [];
    const nodes: Record<string, THREE.Object3D | undefined> = {};
    const bind: Record<string, THREE.Euler> = {};
    let height = 4.5;

    // Turning round: `side` is the way she is set to face (1 = her gesturing hand toward the screen's
    // left, the way the model was made), the turn passes through profile and flips at the half-way point.
    let side = 1;
    let turning: { to: number; start: number } | null = null;
    let baseYaw = 0; // facing, without the turn
    let wasWalkingArms = false;
    let presentAfterTurn = false;
    let mouth: TutorMouth = { ...MOUTH_REST };
    let blinkAt = -1;
    let nextBlink = 2;
    let clock = 0;
    let walkPhase = 0;
    let wasAtBoard = false;
    let wasThinking = false;
    let wasWalking = false;

    const play = (name: Gesture, fade = 0.25) => {
      const clip = clips.get(name);
      if (!mixer || !clip) return;
      const next = mixer.clipAction(clip);
      next.reset();
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = false;
      next.fadeIn(fade);
      if (current && current !== next) current.fadeOut(fade);
      next.play();
      current = next;
      currentName = name;
      currentEnds = clock + clip.duration;
    };
    const stopGesture = (fade = 0.2) => {
      current?.fadeOut(fade);
      current = null;
      currentName = null;
    };
    const busy = () => current !== null && clock < currentEnds - 0.3;

    const offCue = onTutorCue((cue) => {
      const g = (CUE_GESTURE as Record<string, Gesture>)[cue] ?? ((GESTURES as readonly string[]).includes(cue) ? (cue as Gesture) : null);
      if (g && !motion?.current?.walking) play(g);
    });

    loadTutor(tutorUrl(tutor))
      .then((gltf) => {
        if (disposed) return;
        const model = gltf.scene.clone(true);
        mirror.add(model);
        model.traverse((o) => {
          if (o.name) nodes[o.name] = o;
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && mesh.morphTargetDictionary) morphMeshes.push(mesh);
        });
        for (const n of ["Arm_L", "Arm_R", "Head", "Chest", "Blink_L", "Blink_R", "Legs", "Body"]) if (nodes[n]) bind[n] = nodes[n]!.rotation.clone();
        for (const c of gltf.animations) clips.set(c.name, c);
        mixer = new THREE.AnimationMixer(model);
        // Frame her whole body, feet at the bottom, a little room above her hair for gestures.
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        height = size.y;
        const centre = box.getCenter(new THREE.Vector3());
        model.position.sub(new THREE.Vector3(centre.x, box.min.y, centre.z));
        const fit = (height * 1.12) / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        camera.position.set(0, height * 0.54, fit + size.z);
        camera.lookAt(0, height * 0.54, 0);
        host.dataset.ready = "1";
      })
      .catch(() => {
        if (!disposed) unavailableRef.current?.();
      });

    const resize = () => {
      const w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const setMorph = (name: string, value: number, meshName?: string) => {
      for (const m of morphMeshes) {
        if (meshName && m.name !== meshName && m.parent?.name !== meshName) continue;
        const i = m.morphTargetDictionary![name];
        if (i !== undefined && m.morphTargetInfluences) m.morphTargetInfluences[i] = value;
      }
    };

    let last = performance.now();
    const loop = (nowMs: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (nowMs - last) / 1000);
      last = nowMs;
      clock += dt;
      if (!mixer || document.hidden) return;
      const mo = motion?.current ?? null;
      const walking = Boolean(mo?.walking);
      const atBoard = Boolean(mo?.atBoard) && !walking;
      const s = stateRef.current;
      const talking = s === "speaking";

      // ── what she does ──
      if (walking && !wasWalking) stopGesture(0.15);
      wasWalking = walking;
      // Arrived beside something: show it (facing it — see below).
      if (atBoard && !wasAtBoard && !reduced) {
        play("Present");
        lastTalkGesture = "Present";
        nextTalkGesture = clock + gestureGap("board", Math.random());
      }
      // Beside something, she always faces it: the side is checked every frame (the thing named can
      // still be appearing when she arrives, or the camera moves it to her other side). Turning
      // round mid-gesture, she shows it again once she faces it.
      if (atBoard && !turning && !reduced) {
        const f = mo?.face ?? 0;
        const want = f > 0 ? -1 : f < 0 ? 1 : side;
        if (want !== side) {
          turning = { to: want, start: clock };
          if (current) presentAfterTurn = true;
        }
      }
      if (!turning && presentAfterTurn) {
        presentAfterTurn = false;
        if (atBoard) play("Present");
      }
      // Back in her corner (or done showing): face the student again, the way she was made.
      if (!atBoard && !walking && side !== 1 && !turning) turning = { to: 1, start: clock };
      wasAtBoard = atBoard;
      const thinking = s === "thinking";
      if (thinking && !walking && (!wasThinking || (clock > nextThink && !busy()))) {
        play("Think");
        nextThink = clock + 4.2;
      }
      wasThinking = thinking;
      if (talking && !walking && !reduced && clock > nextTalkGesture && !busy()) {
        const g = talkingGesture(atBoard ? "board" : "home", lastTalkGesture, Math.random());
        play(g);
        lastTalkGesture = g;
        nextTalkGesture = clock + gestureGap(atBoard ? "board" : "home", Math.random());
      }
      if (current && clock > currentEnds) {
        current = null;
        currentName = null;
      }

      mixer.update(dt);

      // ── the turn: a quarter turn to profile, mirrored there, and back ──
      let turnYaw = 0;
      if (turning) {
        const k = Math.min(1, (clock - turning.start) / TURN_S);
        if (k >= 0.5) side = turning.to;
        turnYaw = Math.sin(k * Math.PI) * (Math.PI / 2) * turning.to;
        if (k >= 1) turning = null;
      }
      mirror.scale.x = side;
      // Walking: turned most of the way toward where she goes. Showing: a little toward it.
      const wantYaw = walking ? (mo?.dir ?? 0) * 0.95 : atBoard ? (mo?.face ?? 0) * 0.22 : 0;
      baseYaw += (wantYaw - baseYaw) * (1 - Math.exp(-10 * dt));
      turner.rotation.y = baseYaw + turnYaw;

      // ── the walk: a bob in step, a sway, arms swinging (the legs are one piece) ──
      const arms = !current && !turning;
      if (walking && !reduced) {
        walkPhase += dt * 11;
        walker.position.y = Math.abs(Math.sin(walkPhase)) * height * 0.035;
        walker.rotation.z = Math.sin(walkPhase) * 0.05;
        if (arms) {
          if (nodes.Arm_L && bind.Arm_L) nodes.Arm_L.rotation.x = bind.Arm_L.x + Math.sin(walkPhase) * 0.45;
          if (nodes.Arm_R && bind.Arm_R) nodes.Arm_R.rotation.x = bind.Arm_R.x - Math.sin(walkPhase) * 0.45;
        }
      } else {
        walker.position.y *= Math.exp(-14 * dt);
        walker.rotation.z *= Math.exp(-14 * dt);
        if (arms && wasWalkingArms) {
          for (const n of ["Arm_L", "Arm_R"] as const) if (nodes[n] && bind[n]) nodes[n]!.rotation.x += (bind[n]!.x - nodes[n]!.rotation.x) * (1 - Math.exp(-12 * dt));
        }
      }
      wasWalkingArms = walking || (wasWalkingArms && Math.abs((nodes.Arm_L?.rotation.x ?? 0) - (bind.Arm_L?.x ?? 0)) > 0.002);
      // Breathing.
      if (nodes.Chest && !reduced) nodes.Chest.scale.y = 1 + Math.sin(clock * 1.7) * 0.012;
      // Her head toward what she shows, when no gesture is moving it.
      if (nodes.Head && bind.Head && !current) {
        const want = atBoard ? (mo?.face ?? 0) * -0.3 * side : 0;
        nodes.Head.rotation.y += (bind.Head.y + want - nodes.Head.rotation.y) * (1 - Math.exp(-6 * dt));
      }

      // ── blink ──
      if (clock > nextBlink) {
        blinkAt = clock;
        nextBlink = clock + 2.4 + Math.random() * 3;
      }
      const shut = blinkAmount(clock - blinkAt);
      for (const n of ["Blink_L", "Blink_R"]) if (nodes[n] && bind[n]) nodes[n]!.rotation.x = bind[n]!.x + (BLINK_SHUT - bind[n]!.x) * shut;

      // ── lips, after the mixer (a clip's expression keeps the mouth only while she is quiet) ──
      const target = tutorMouth(mouthShape(), visemeWeights() as Partial<Record<string, number>>, talking);
      mouth = easeMouth(mouth, target, dt);
      if (talking || !current) {
        for (const k of ["Open", "Wide", "Round", "Press", "Tuck", "Tongue", "Smile", "Frown"] as const) setMorph(k, mouth[k], "Mouth");
        setMorph("Open", mouth.FaceOpen, "Face");
        setMorph("Smile", mouth.Smile * 0.6, "Face");
      }

      renderer.render(scene, camera);
      if (process.env.NODE_ENV !== "production") {
        (window as unknown as { __tutor?: unknown }).__tutor = { tutor, gesture: currentName, side, walking, atBoard, open: Number(mouth.Open.toFixed(3)), yaw: Number(turner.rotation.y.toFixed(2)), ready: true };
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      offCue();
      ro.disconnect();
      mixer?.stopAllAction();
      renderer.dispose();
      canvas.remove();
    };
  }, [tutor, motion]);

  return <div ref={hostRef} aria-hidden="true" className={className} />;
}
