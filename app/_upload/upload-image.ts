"use client";

import { upload } from "@vercel/blob/client";

/**
 * The browser half of photo uploads (docs/plans/10-journal.md, "Upload path"): shrink the
 * photo, then send it to storage directly, so a server action only ever receives URLs.
 * Practice and the journal both use it; app/api/upload/route.ts is the server half.
 */

export interface DownscaleOptions {
  /** Longest edge in pixels after scaling. Smaller images are re-encoded, not enlarged. */
  maxEdge: number;
  /** JPEG quality, 0 to 1. */
  quality: number;
}

export const DEFAULT_DOWNSCALE: DownscaleOptions = { maxEdge: 2000, quality: 0.85 };

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

/** createImageBitmap where it can decode the file; an <img> otherwise (Safari decodes HEIC there). */
async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This browser couldn't open that photo. Use a JPEG, PNG or WebP image.");
  }
}

/**
 * Scales a photo so its longest edge is at most `maxEdge` and re-encodes it as JPEG (always
 * JPEG, so stored pathnames end `.jpg` and HEIC never leaves a browser that can decode it).
 */
export async function downscaleImage(file: Blob, options: DownscaleOptions = DEFAULT_DOWNSCALE): Promise<Blob> {
  const img = await decode(file);
  try {
    const scale = Math.min(1, options.maxEdge / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser couldn't prepare the photo for upload.");
    // JPEG has no alpha: paint white under transparent PNGs instead of black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", options.quality));
    if (!blob) throw new Error("This browser couldn't prepare the photo for upload.");
    return blob;
  } finally {
    img.close();
  }
}

export interface UploadImageOptions {
  /** blobEnabled() from the server, passed down as a prop. */
  blobEnabled: boolean;
  /** 0 to 1 while the bytes go up (Blob uploads only report it). */
  onProgress?: (fraction: number) => void;
}

/**
 * Stores one (downscaled) image at `pathname` and returns what to persist: the Blob URL, or
 * the local `/`-prefixed path in development. Throws with a message to show on failure.
 */
export async function uploadImage(blob: Blob, pathname: string, { blobEnabled, onProgress }: UploadImageOptions): Promise<string> {
  const contentType = blob.type || "image/jpeg";
  if (blobEnabled) {
    const result = await upload(pathname, blob, {
      access: "public",
      handleUploadUrl: "/api/upload",
      contentType,
      onUploadProgress: onProgress ? ({ percentage }) => onProgress(percentage / 100) : undefined,
    });
    return result.url;
  }
  const res = await fetch(`/api/upload?pathname=${encodeURIComponent(pathname)}`, {
    method: "POST",
    headers: { "content-type": contentType },
    body: blob,
  });
  const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !data?.url) {
    throw new Error(data?.error ?? (res.status === 401 ? "Not signed in. Reload the page and sign in again." : `Upload failed (${res.status}).`));
  }
  onProgress?.(1);
  return data.url;
}

/** Downscale and upload each file in order as `page-1.jpg`, `page-2.jpg`, … under `dir`. */
export async function uploadPages(
  files: File[],
  dir: string,
  { blobEnabled, onFile }: { blobEnabled: boolean; onFile?: (index: number, total: number) => void },
  uploaded: string[] = [],
): Promise<string[]> {
  for (let i = 0; i < files.length; i++) {
    onFile?.(i, files.length);
    const small = await downscaleImage(files[i]);
    uploaded.push(await uploadImage(small, `${dir}/page-${i + 1}.jpg`, { blobEnabled }));
  }
  return uploaded;
}
