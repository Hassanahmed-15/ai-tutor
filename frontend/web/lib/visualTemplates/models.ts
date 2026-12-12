/**
 * The image models the visual-templates lab compares, all through OpenRouter's images endpoint
 * (POST https://openrouter.ai/api/v1/images). The real cost of each picture comes back in the response's
 * `usage.cost`; `estUsd` is only for the "this run will cost about…" line before anything is spent.
 * Estimates: OpenRouter / Google / OpenAI pricing pages and the AA leaderboard, 2026-12-09
 * (docs/dynamic-visuals-research.md). MAI-Image-2.7 Flash measured: $0.0087 for a 1152×768 picture.
 */
export type LabImageModel = {
  /** Unique key in the lab (one OpenRouter model can appear twice at two qualities). */
  key: string;
  model: string;
  label: string;
  estUsd: number;
  /** Extra request fields this model accepts (from GET /api/v1/images/models). */
  params?: Record<string, string>;
  /** Ticked when the lab opens. */
  onByDefault: boolean;
  note?: string;
};

export const LAB_IMAGE_MODELS: readonly LabImageModel[] = [
  { key: "gpt-image-2-medium", model: "openai/gpt-image-2", label: "GPT Image 2 · medium (today)", estUsd: 0.053, params: { quality: "medium" }, onByDefault: true, note: "what lectures use now" },
  { key: "gpt-image-2-low", model: "openai/gpt-image-2", label: "GPT Image 2 · low", estUsd: 0.006, params: { quality: "low" }, onByDefault: true },
  { key: "nano-banana-3", model: "google/gemini-nano-banana-3", label: "Gemini Nano Banana 3", estUsd: 0.034, params: { resolution: "1K" }, onByDefault: true, note: "highest rated" },
  { key: "nano-banana-2.1", model: "google/gemini-nano-banana-2.1", label: "Gemini Nano Banana 2.1", estUsd: 0.034, onByDefault: true },
  { key: "nano-banana-2-lite", model: "google/gemini-3.1-flash-lite-image", label: "Gemini Nano Banana 2 Lite", estUsd: 0.034, params: { resolution: "1K" }, onByDefault: true },
  { key: "mai-2.7-flash", model: "microsoft/mai-image-2.7-flash", label: "MAI-Image-2.7 Flash", estUsd: 0.009, onByDefault: true, note: "cheapest strong" },
  { key: "mai-2.7", model: "microsoft/mai-image-2.7", label: "MAI-Image-2.7", estUsd: 0.035, onByDefault: true },
  { key: "flux-3.1", model: "black-forest-labs/flux-3-1-image", label: "FLUX 3.1", estUsd: 0.03, params: { resolution: "1K" }, onByDefault: true },
  { key: "seedream-5-flash", model: "bytedance-seed/seedream-5-0-flash", label: "Seedream 5.0 Flash", estUsd: 0.018, params: { resolution: "1K" }, onByDefault: true },
  { key: "muse", model: "meta/muse-image", label: "Meta Muse Image", estUsd: 0.01, onByDefault: true },
  { key: "qwen-image-3", model: "qwen/qwen-image-3", label: "Qwen Image 3", estUsd: 0.03, params: { resolution: "1K" }, onByDefault: true },
  { key: "recraft-4.1", model: "recraft/recraft-v4.1", label: "Recraft V4.1", estUsd: 0.04, onByDefault: true, note: "price unconfirmed" },
  { key: "nano-banana-2", model: "google/gemini-3.1-flash-image", label: "Gemini Nano Banana 2", estUsd: 0.067, onByDefault: false },
  { key: "nano-banana-pro", model: "google/gemini-3-pro-image", label: "Gemini Nano Banana Pro", estUsd: 0.134, onByDefault: false, note: "pricey" },
  { key: "gpt-image-2.6-flare", model: "openai/gpt-image-2.6-flare", label: "GPT Image 2.6 Flare", estUsd: 0.21, onByDefault: false, note: "pricey" },
];

export function labModel(key: string): LabImageModel | undefined {
  return LAB_IMAGE_MODELS.find((m) => m.key === key);
}

/** The grounding (part-finding) model, and what one call costs (measured: $0.0009 for six parts). */
export const GROUNDING_MODEL = "google/gemini-3.5-flash-lite";
export const GROUNDING_EST_USD = 0.001;
/** The planning agent (one call per board, as the picture agent). */
export const PLAN_EST_USD = 0.002;
/** A typed lecture has at most this many pictures (lib/canvas/pictureAgent.ts) and this budget for them (owner, 2026-12-09). */
export const PICTURES_PER_LECTURE = 4;
export const LECTURE_PICTURE_BUDGET_USD = 0.2;
