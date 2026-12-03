"use client";

/**
 * PHOTOS IN THE BROWSER: shrinking a chosen photo before it is sent, turning it, and the computer's call that
 * crops and sharpens one (/api/photos/prepare). The phone capture shrinks the same way (≤2200 px: half that still
 * read as well, measured 2026-11-25); the browser applies the camera's orientation when it decodes, so the JPEG sent
 * is upright and has no orientation tag left to disagree with the crop's corners.
 */
import type { Corners, PhotoVerdict } from "./crop";

export const MAX_SIDE = 2200;

async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // Decoded: the pixels stay with the element.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not encode the photo"))), "image/jpeg", 0.88));
}

/** The photo as a ≤2200 px JPEG. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await decode(file);
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return encode(canvas);
}

/** The photo turned a quarter clockwise, `turns` times. */
export async function rotatePhoto(blob: Blob, turns: number): Promise<Blob> {
  const t = ((turns % 4) + 4) % 4;
  if (!t) return blob;
  const img = await decode(blob);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = t % 2 ? h : w;
  canvas.height = t % 2 ? w : h;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((t * Math.PI) / 2);
  ctx.drawImage(img, -w / 2, -h / 2);
  return encode(canvas);
}

export type PreparedPhoto = {
  image: string;
  corners: Corners | null;
  cropGiven: boolean;
  focus: number;
  blurPx: number;
  problem: PhotoVerdict;
  held: boolean;
  width: number;
  height: number;
};

export type PrepareFn = (photo: Blob, corners?: Corners | null) => Promise<PreparedPhoto>;

/** Crop and sharpen one photo on the server (free: OpenCV, no AI). */
export const preparePhoto: PrepareFn = async (photo, corners) => {
  const form = new FormData();
  form.append("photo", photo, "photo.jpg");
  if (corners) form.append("corners", corners.join(","));
  let res: Response;
  try {
    res = await fetch("/api/photos/prepare", { method: "POST", body: form });
  } catch {
    throw new Error("No connection. Check your internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "That photo could not be checked.");
  return data as PreparedPhoto;
};

/** A data URL as a File (the cleaned page, sent on to the lesson). */
export async function dataUrlFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: blob.type || "image/jpeg" });
}
