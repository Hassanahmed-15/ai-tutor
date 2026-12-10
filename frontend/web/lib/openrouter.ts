import { currentSpendScope } from "./spend/scope";
import { parseGrounding, type GroundedPart } from "./anim/visualTemplates";

/**
 * OPENROUTER: pictures and part-finding for the lesson canvas (owner, 2026-12-09: typed lectures' pictures move
 * from gpt-image-2 to Gemini Nano Banana 2 Lite, and picture boards play a template — lib/anim/visualTemplates.ts).
 *
 * These calls do not go through lib/openaiClient.ts, so each logs its own cost to the spend log here, from the
 * `usage.cost` OpenRouter returns (USD). Measured 2026-12-09: a MAI Flash picture $0.009; boxing six parts with
 * Gemini Flash-Lite $0.0009.
 */

const BASE = "https://openrouter.ai/api/v1";
export const GROUNDING_MODEL = process.env.PICTURE_GROUNDING_MODEL ?? "google/gemini-3.5-flash-lite";

export function openrouterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

function headers(): Record<string, string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "aria-tutor" };
}

/** An OpenRouter model id has a provider prefix ("google/…"); OpenAI's own ids do not. */
export function isOpenRouterModel(model: string): boolean {
  return model.includes("/");
}

function logSpend(model: string, endpoint: string, usd: number | null, kind: "pictures" | "other" = "pictures") {
  const scope = currentSpendScope();
  // Loaded when a call is made (the spend log is server-only; the picture code that imports this module is also loaded
  // by the board generator's tests, like lib/illustratedBoard.ts's lazy blob storage).
  void import("./spend/record").then((m) => m.recordSpend({ tag: scope?.tag ?? null, userId: scope?.userId ?? null, kind, model, endpoint, usd })).catch(() => undefined);
}

export type OpenRouterImage = { bytes: Buffer; mediaType: string; costUsd: number | null; ms: number };

/** One picture from an OpenRouter image model. `params`: extra fields the model accepts (quality, resolution…). */
export async function openrouterImage(model: string, prompt: string, params: Record<string, string> = {}, timeoutMs = 180_000): Promise<OpenRouterImage> {
  const started = Date.now();
  const res = await fetch(`${BASE}/images`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ model, prompt, aspect_ratio: "3:2", response_format: "b64_json", ...params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  // A failed generation is not billed (OpenRouter returns 502 for it).
  if (!res.ok) throw new Error(`image model ${res.status}: ${text.slice(0, 300)}`);
  const json = JSON.parse(text) as { data?: Array<{ b64_json?: string; url?: string; media_type?: string }>; usage?: { cost?: number } };
  const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : null;
  logSpend(model, "image", costUsd);
  const first = json.data?.[0];
  let bytes: Buffer | null = null;
  if (first?.b64_json) bytes = Buffer.from(first.b64_json.replace(/^data:[^,]+,/, ""), "base64");
  else if (first?.url) bytes = Buffer.from(await (await fetch(first.url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer());
  if (!bytes?.length) throw new Error("the image model returned no picture");
  return { bytes, mediaType: first?.media_type ?? sniffImageType(bytes), costUsd, ms: Date.now() - started };
}

export function sniffImageType(bytes: Buffer): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return "image/png";
}

/**
 * A box round each named part of a picture (Gemini's box_2d, 0–1000), as fractions. A part it cannot see clearly
 * is left out ("never guess"); boxes that are specks or cover nearly everything are dropped (boxFromGemini).
 */
export async function groundParts(bytes: Buffer, mediaType: string, parts: string[], timeoutMs = 60_000): Promise<{ parts: GroundedPart[]; missing: string[]; costUsd: number | null }> {
  if (!parts.length) return { parts: [], missing: [], costUsd: 0 };
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      model: GROUNDING_MODEL,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${mediaType};base64,${bytes.toString("base64")}` } },
          { type: "text", text: `Find each of these in the image: ${parts.map((p) => `"${p}"`).join(", ")}. Reply JSON {"parts":[{"name": the name as given, "found": boolean, "box_2d": [ymin, xmin, ymax, xmax]}]} with box_2d on a 0-1000 scale, tight around the thing. "found": false when it is not clearly in the picture — never guess.` },
        ],
      }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`grounding ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }>; usage?: { cost?: number } };
  const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : null;
  logSpend(GROUNDING_MODEL, "chat", costUsd);
  const content = json.choices?.[0]?.message?.content ?? "";
  const parsed = parseGrounding(content, parts);
  if (!parsed.parts.length && process.env.NODE_ENV !== "production") console.warn(`[grounding] nothing read from: ${content.slice(0, 400)}`);
  return { ...parsed, costUsd };
}
