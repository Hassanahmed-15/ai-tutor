import "server-only";
import { practiceJson } from "@/lib/practice/llm";
import { cleanAiCorners } from "@/lib/photos/crop";

/**
 * THE AI'S AUTO-CROP (2026-12-03, owner: "auto crop AI khud karega"). The edge-only finder (pdf_pipeline.py
 * `_page_outline`) found NO page in any of 18 realistic student photos (a page filling the frame, a worksheet on a
 * patterned blanket, a thumb on the corner, a curved two-page spread, glare). luna looks at the photo and says where
 * the page's four corners are; scripts/pdf_pipeline.py then snaps each side onto the paper's real edge
 * (`--ai-corners`), so the crop is exact even when the model's points are a little off. The same look says whether a
 * student could read the print (`clarity`): a measured blur score alone was fooled by hand shake (sharp across the
 * shake, unreadable along it) and by small print. ~$0.001 a photo.
 */

const SYSTEM = `You crop a student's phone photo of a study page, like a scanner app. Find the ONE page the student is photographing (a sheet of paper, a worksheet, an exercise-book page or a textbook page) and return its four corners.
Return JSON only: {"found":true,"corners":[[x,y],[x,y],[x,y],[x,y]],"two_pages":false,"clarity":"clear"}
- x and y are fractions of the image width and height (0 = left/top, 1 = right/bottom), with 3 decimals.
- Order: the page's top-left, top-right, bottom-right, bottom-left corner as they appear in the photo.
- Put each corner exactly where the paper's own edges meet: exclude the desk, blanket, fingers, mugs and any other page. A thumb or finger over the edge: follow the paper's edge as if the finger were not there.
- A corner outside the photo (the page runs off the edge): put it on the image border where that page edge leaves the photo.
- An open book with both pages showing: return the page that is more fully in view and holds the questions or most text, and set "two_pages":true. A page curving into the spine: put the corners where the flat page's edges meet.
- clarity — could a student read this page's words and numbers from this photo? "clear"; "slightly blurry" (soft, but every word and number can still be read with care); "too blurry" (some words, numbers or symbols of the questions cannot be read for certain: out of focus, shaken, or too small and soft). Judge the page's smallest important print (question numbers, values, symbols), not its headings.
- {"found":false} only when there is no page at all.`;

type Raw = { found?: unknown; corners?: unknown; two_pages?: unknown; clarity?: unknown };
export type Clarity = "clear" | "slightly blurry" | "too blurry";

/** Where the AI sees the page, or null (no page, or the call failed: the edge finder then decides alone). */
export async function aiPageCorners(jpeg: Buffer, opts: { ms?: number; mime?: string } = {}): Promise<{ corners: number[] | null; twoPages: boolean; clarity: Clarity | null; costUsd: number }> {
  const { json, costUsd } = await practiceJson<Raw>(SYSTEM, [
    { type: "text", text: "Find the page in this photo." },
    { type: "image_url", image_url: { url: `data:${opts.mime ?? "image/jpeg"};base64,${jpeg.toString("base64")}`, detail: "high" } },
  ], { what: "page corners", maxTokens: 1200, ms: opts.ms ?? 25_000 });
  const clarity = json.clarity === "clear" || json.clarity === "slightly blurry" || json.clarity === "too blurry" ? json.clarity : null;
  return { corners: cleanAiCorners(json), twoPages: json.two_pages === true, clarity, costUsd };
}
