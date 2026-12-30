/**
 * Which photo uploads the app accepts (docs/plans/10-journal.md, "Upload path"). Photos go from
 * the browser straight to storage under `<kind>/<uuid>/page-N.<ext>`; the token route
 * (app/api/upload/route.ts) and the server actions that receive the stored paths both check
 * them here. Pure: no Next.js imports and no path aliases, so it unit-tests under plain
 * `node --test`.
 */

export const UPLOAD_KINDS = ["journal", "practice"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

/** `journal/<uuid>/page-3.jpg`: lowercase uuid (crypto.randomUUID), pages 1 to 8. */
export const UPLOAD_PATHNAME = /^(journal|practice)\/[0-9a-f-]{36}\/page-[1-8]\.(jpg|png|webp)$/;

export const UPLOAD_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];

/** Per file. A downscaled page is well under 1 MB; this only stops something absurd. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Most photos per entry or session. */
export const MAX_UPLOAD_PAGES: Record<UploadKind, number> = { journal: 4, practice: 8 };

/** The id segment must also be a well-formed uuid: it becomes the entry or session id. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Public Blob stores serve from `<store>.public.blob.vercel-storage.com`. */
const BLOB_HOST = /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/;

/** True for a pathname the upload route may write, optionally only under one kind. */
export function isAllowedUploadPathname(pathname: string, kind?: UploadKind): boolean {
  const m = UPLOAD_PATHNAME.exec(pathname);
  if (!m || !UUID.test(pathname.split("/")[1])) return false;
  return kind === undefined || m[1] === kind;
}

/** The media type without parameters, lowercased: `image/JPEG; q=1` → `image/jpeg`. */
export function baseContentType(raw: string | null | undefined): string {
  return (raw ?? "").split(";")[0].trim().toLowerCase();
}

export function isAllowedUploadType(raw: string | null | undefined): raw is string {
  return (UPLOAD_CONTENT_TYPES as readonly string[]).includes(baseContentType(raw));
}

/** `journal/<id>/page-<page>.jpg`. Pages count from 1. */
export function uploadPathname(kind: UploadKind, id: string, page: number, ext: "jpg" | "png" | "webp" = "jpg"): string {
  return `${kind}/${id}/page-${page}.${ext}`;
}

export interface StoredUpload {
  kind: UploadKind;
  id: string;
  page: number;
  /** The storage pathname, e.g. `practice/<id>/page-1.jpg`. */
  pathname: string;
  /** `https:` Blob URL, or `local`: a `/`-prefixed path under public/. */
  location: "blob" | "local";
}

/**
 * Reads a stored path back into its parts: a public Blob URL (https, Blob host, no query or
 * credentials) or a local `/journal/…` path. Anything else, including traversal and other
 * hosts, is null, so a forged path never reaches a fetch or the filesystem.
 */
export function parseStoredUpload(stored: string): StoredUpload | null {
  let pathname: string;
  let location: StoredUpload["location"];
  if (stored.startsWith("/")) {
    pathname = stored.slice(1);
    location = "local";
  } else {
    let url: URL;
    try {
      url = new URL(stored);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || !BLOB_HOST.test(url.hostname) || url.port || url.username || url.password) return null;
    // No query, fragment or anything URL parsing would normalise away (`..`, `%2e`).
    if (stored !== `${url.origin}${url.pathname}`) return null;
    pathname = url.pathname.slice(1);
    location = "blob";
  }
  const m = UPLOAD_PATHNAME.exec(pathname);
  if (!m || !isAllowedUploadPathname(pathname)) return null;
  const page = Number(/page-([1-8])\./.exec(pathname)?.[1]);
  return { kind: m[1] as UploadKind, id: pathname.split("/")[1], page, pathname, location };
}

/**
 * Checks the stored paths a form sends with its action: at least one, at most the kind's
 * limit, all under one id of that kind, pages 1..n each exactly once, in order. Returns the
 * shared id, or the message to show.
 */
export function validateUploadSet(paths: unknown, kind: UploadKind): { ok: true; id: string; paths: string[] } | { ok: false; error: string } {
  if (!Array.isArray(paths) || paths.length === 0) return { ok: false, error: "Add at least one photo." };
  const max = MAX_UPLOAD_PAGES[kind];
  if (paths.length > max) return { ok: false, error: `Add at most ${max} photos.` };
  let id: string | null = null;
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const parsed = typeof p === "string" ? parseStoredUpload(p) : null;
    if (!parsed || parsed.kind !== kind) return { ok: false, error: "A photo upload went wrong. Pick the photos again." };
    if (id === null) id = parsed.id;
    if (parsed.id !== id || parsed.page !== i + 1) return { ok: false, error: "A photo upload went wrong. Pick the photos again." };
  }
  return { ok: true, id: id as string, paths: paths as string[] };
}

/** `image/jpeg` for `page-1.jpg`, by extension (the pathname rule allows only three). */
export function contentTypeForPathname(pathname: string): UploadContentType {
  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}
