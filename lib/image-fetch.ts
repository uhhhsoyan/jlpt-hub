import { readFile } from "node:fs/promises";
import path from "node:path";
import { MAX_UPLOAD_BYTES, baseContentType, contentTypeForPathname, isAllowedUploadType, parseStoredUpload } from "@/lib/upload-paths";

/** An image ready for a Claude vision block: media type plus raw base64 (no data: prefix). */
export interface LoadedImage {
  mediaType: string;
  base64: string;
}

/**
 * Reads an uploaded photo back for a model call, whichever way it was stored: a local
 * `/practice/<id>/page-1.jpg` path from public/ (development), or a public Blob URL. Only
 * paths that parseStoredUpload accepts are read, so a forged path can't reach another host
 * or another file. Practice extraction and journal transcription both come through here.
 */
export async function loadImageAsBase64(storedPath: string): Promise<LoadedImage> {
  const parsed = parseStoredUpload(storedPath);
  if (!parsed) throw new Error("That photo's address isn't one this app stored.");

  if (parsed.location === "local") {
    const data = await readFile(path.join(process.cwd(), "public", parsed.pathname)).catch(() => null);
    if (!data) throw new Error("A photo is missing from storage. Upload it again.");
    return { mediaType: contentTypeForPathname(parsed.pathname), base64: data.toString("base64") };
  }

  const res = await fetch(storedPath, { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't read a photo back from storage (${res.status}). Upload it again.`);
  const type = baseContentType(res.headers.get("content-type"));
  if (type && type !== "application/octet-stream" && !isAllowedUploadType(type)) {
    throw new Error(`A stored photo has an unsupported type (${type}). Use JPEG, PNG or WebP.`);
  }
  const mediaType = isAllowedUploadType(type) ? type : contentTypeForPathname(parsed.pathname);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length === 0) throw new Error("A stored photo is empty. Upload it again.");
  if (data.length > MAX_UPLOAD_BYTES) throw new Error("A stored photo is too large to read.");
  return { mediaType, base64: data.toString("base64") };
}
