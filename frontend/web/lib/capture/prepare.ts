import "server-only";
import { names, readSlot, writeSlot } from "./session";
import { putFile } from "./store";
import { straightenPhoto } from "./photo";
import { readPhoto } from "./read";
import { holdsPhoto, photoProblem, type CaptureSession } from "./rules";
import { withSpendScope } from "@/lib/spend/scope";

/**
 * ONE PHOTO, PREPARED (shared by the phone's upload and the computer's re-crop, 2026-12-03): the photo as taken is
 * kept (`original`, what any later crop starts from), the page found by the AI or the student's own crop, flattened,
 * sharpened and cleaned (lib/capture/photo.ts), judged (rules.ts photoProblem), its copies stored and — unless it is
 * held as too blurry, too dark or no page — read. Never throws: a failure is the slot's state.
 */
export async function preparePhoto(session: CaptureSession, n: number, version: number, bytes: Buffer, kind: "jpeg" | "png", corners: number[] | null): Promise<void> {
  const id = session.id;
  const current = async () => {
    const slot = await readSlot(id, n);
    return slot && slot.version === version && slot.state !== "deleted" ? slot : null;
  };
  const keptOriginal = putFile(names.original(id, n, version), bytes, kind === "png" ? "image/png" : "image/jpeg", { immutable: true }).catch(() => undefined);
  let straight;
  try {
    straight = await withSpendScope({ tag: session.spendTag, kind: "document", userId: session.userId }, () => straightenPhoto(bytes, kind, { corners }));
  } catch (error) {
    console.warn(`[capture] ${id.slice(0, 8)} photo ${n} could not be straightened: ${(error as Error).message.slice(0, 160)}`);
    const slot = await current();
    if (slot) await writeSlot(id, { ...slot, state: "failed", error: "That photo could not be opened. Please take it again." });
    return;
  }
  // putFile keeps an immutable file in memory before it stores it, so the read finds the page at once.
  const stored = Promise.all([
    putFile(names.page(id, n, version), straight.page, "image/jpeg", { immutable: true }),
    putFile(names.vision(id, n, version), straight.vision, "image/jpeg", { immutable: true }),
    putFile(names.thumb(id, n, version), straight.thumb, "image/jpeg", { immutable: true }),
  ]);
  const cropGiven = Boolean(corners);
  const problem = photoProblem({ ...straight, cropGiven });
  // Too dark, far too blurry, or no page in it: held, unread (nothing spent) until a retake, a crop or "use anyway".
  const held = holdsPhoto(problem);
  const reading = held ? null : readPhoto(session, n, version);
  await Promise.all([stored, keptOriginal]);
  const slot = await current();
  // Its read marks it ready only while the slot holds this version; "reading" is written here only if it has not.
  if (slot && slot.state === "reading") {
    await writeSlot(id, { ...slot, state: held ? "held" : "reading", problem, width: straight.width, height: straight.height, corners: straight.corners, cropGiven, focus: straight.focus, blurPx: straight.blurPx, dirMin: straight.dirMin, dirMax: straight.dirMax, method: straight.method, clarity: straight.clarity });
  }
  console.log(`[capture] ${id.slice(0, 8)} photo ${n} v${version}: ${straight.width}x${straight.height}, crop ${straight.method ?? "none"}, focus ${straight.focus} (weakest way ${straight.dirMin}/${straight.dirMax})${straight.blurPx ? `, sharpened ${straight.blurPx}px` : ""}${straight.clarity ? `, AI: ${straight.clarity}` : ""}, brightness ${straight.brightness}${problem ? `, ${problem}` : ""}${straight.costUsd ? `, $${straight.costUsd.toFixed(4)}` : ""}`);
  await reading;
}
