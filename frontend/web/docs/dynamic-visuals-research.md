# Dynamic picture boards: research (2026-12-09, branch feature/dynamic-visuals-lab)

## Where we are today
- Typed lectures: `lib/canvas/pictureAgent.ts` picks ≤4 boards; `lib/illustratedBoard.ts` draws ONE gpt-image-2
  picture per board (no text in it), luna locates its parts, `lib/anim/illustratedLayout.ts` lays out notes
  (revealed per sentence), 0–3 callouts, a pointing ring, and a zoom when a later board reuses the picture.
- `CanvasPanel.tsx` `PictureCard` puts the picture up at once and it then sits still. That is the "static" feel:
  the picture never changes while the voice moves on.

## Main finding
Most of the "dynamic" feel costs almost nothing. One cheap grounding call gives a box for every named part, and
the browser can then move the camera, spotlight and labels sentence by sentence. Extra *images* cost money, and
video costs more still, so a code-enforced budget should decide when those are allowed.

Paper2Video (arXiv 2510.05096) does exactly this for its cursor: one "visual focus" per sentence, located by a
grounding model and timed by word timestamps; the cursor holds still within a sentence and moves between them.

## Prices (OpenRouter list checked live 2026-12-09; Google/OpenAI pricing pages)
| Model | $/image ~1K | Editing (reference images) | Transparent | Notes |
|---|---|---|---|---|
| gpt-image-2 (today) | low 0.006 / med 0.053 / high 0.211 | yes (16) | no | |
| google/gemini-nano-banana-3 | 0.0336 (batch 0.0168) | yes (14), multi-turn | no | AA Elo 1212, highest of these |
| google/gemini-3.1-flash-lite-image | 0.0336 | yes | no | not tuned for multi-turn edits |
| microsoft/mai-image-2.7-flash | ~0.010 | yes (5) | **yes** | cheapest strong model |
| black-forest-labs/flux-3-1-image | ~0.0075–0.03 | yes (10) | no | |
| bytedance-seed/seedream-5-0-flash | ~0.018 | yes | **yes** | |
| recraft/recraft-v4.1-vector | 0.08 | — | SVG | real vector output |
| fal qwen-image-layered | 0.05 | image → RGBA layers | layers | splits a picture into parts |
| Video, 5 s image-to-video | 0.025 (PixVerse V6) – 0.75 (Veo 3.1 Fast) | | | morphing; slow |

Grounding (boxes for named parts): Gemini returns `box_2d` 0–1000 boxes/masks; on a Flash-Lite-class model this
costs ~$0.0002–0.002 per picture. Luna already locates *points* today.

OpenRouter API: `POST /api/v1/images` (model, prompt, aspect_ratio, size, background, output_format incl. svg,
`input_references` for edits) → `data[].b64_json|url` + `usage.cost` in USD. The response carries the real cost, so
the ledger can use it.

## Template candidates (ranked by how dynamic they feel per dollar)
1. **Narrated camera tour**: Ken Burns from one grounded region to the next, one move per sentence. +~$0.001.
2. **Spotlight + pop-in callouts**: dim all but the part being said; label it with our own SVG text. +$0.
3. **Storyboard / split comparison**: 2–4 cheap independent panels, one revealed per sentence. +1–3 images.
4. **Progressive sequence / before→after wipe**: 2–3 frames from consistent multi-turn edits (Nano Banana),
   crossfaded or wiped ("empty harbour → ships arrive → battle"). +1–2 images. Drift risk: same camera wording
   every step, at most one per lecture.
5. **Image timeline** (history): the camera travels along pictures on an axis. N images.
6. **Layered parallax**: transparent cut-outs or Depth-Anything-V2-Small depth in the browser. Subtle, a finish on
   top of 1, not its own template; weak on low-RAM devices. (The Depth Anything *Base* model is non-commercial.)
7. **Hero motion clip**: 4–5 s image-to-video loop. $0.03–0.35. Opt-in only.

## How other systems choose templates
- PPTAgent: each template has a functional description and typed slots; random choice dropped coherence 4.48 → 3.36.
- PresentAgent / AutoPresent: content block → template type → fill via edit ops / a slide library.
- Beautiful.ai: the rules live in the templates; the AI only fills slots. Gamma's users complain its decks repeat.
- Lessons:
  - give each template a "use when / avoid when" line and a typed slot schema;
  - enforce variety and budget **in code** (no template twice in a row, ≤1 sequence, a $ cap per lecture);
  - always fall back to template 1 on a single picture.

## Sync rule (from Paper2Video)
The LLM emits one keyframe per sentence: `{sentence, target, zoom?, label?, spotlight?}`. Code then:
- resolves the target to its grounded box;
- pads the box to the board's aspect;
- eases to it over the first ~600 ms of the sentence, then holds with a slow drift.

A target that can't be found → gentle drift, no label.

## Sources
arXiv 2510.05096 (Paper2Video), 2501.03936 (PPTAgent), 2507.04036 (PresentAgent), 2501.00912 (AutoPresent),
1909.05483 (3D Ken Burns); aistudio.google.com/docs/pricing, /image-generation, /image-understanding;
developers.openai.com image-generation & pricing; openrouter.ai/api/v1/images/models; artificialanalysis.ai image
leaderboard; fal.ai/pricing; HF onnx-community/depth-anything-v2-small.
