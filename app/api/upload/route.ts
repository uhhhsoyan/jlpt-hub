import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireRouteSession } from "@/lib/auth";
import { blobEnabled, storeFile } from "@/lib/storage";
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_CONTENT_TYPES,
  baseContentType,
  isAllowedUploadPathname,
  isAllowedUploadType,
} from "@/lib/upload-paths";

export const dynamic = "force-dynamic";

/**
 * POST /api/upload: photos go from the browser to storage without passing through a server
 * action (Next caps an action body at 1 MB, Vercel a function request at 4.5 MB). Signed in
 * only. See app/_upload/upload-image.ts for the client side.
 *
 * - With BLOB_READ_WRITE_TOKEN: `handleUpload` issues a short-lived client token for one
 *   allowed pathname, and the browser uploads straight to Vercel Blob. No completion callback
 *   is registered: Blob would call this route without a session cookie, and the form already
 *   gets the URL back from `upload()`.
 * - Without it (local `npm run dev`): the browser POSTs the image bytes here with
 *   `?pathname=`, and they are written under public/ by storeFile.
 */
export async function POST(request: Request): Promise<Response> {
  const unauthorized = await requireRouteSession();
  if (unauthorized) return unauthorized;
  return blobEnabled() ? issueToken(request) : storeLocally(request);
}

async function issueToken(request: Request): Promise<Response> {
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return jsonError("Expected a Blob upload request.", 400);
  }
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!isAllowedUploadPathname(pathname)) throw new Error("That upload path is not allowed.");
        return {
          allowedContentTypes: [...UPLOAD_CONTENT_TYPES],
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          addRandomSuffix: false,
          // A retried upload of the same page (same random id) replaces the first try.
          allowOverwrite: true,
        };
      },
    });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Upload refused.", 400);
  }
}

async function storeLocally(request: Request): Promise<Response> {
  const pathname = new URL(request.url).searchParams.get("pathname") ?? "";
  if (!isAllowedUploadPathname(pathname)) return jsonError("That upload path is not allowed.", 400);
  const type = request.headers.get("content-type");
  if (!isAllowedUploadType(type)) return jsonError("Use a JPEG, PNG or WebP image.", 415);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_BYTES) return jsonError("That image is too large.", 413);
  const data = Buffer.from(await request.arrayBuffer());
  if (data.length === 0) return jsonError("The upload was empty.", 400);
  if (data.length > MAX_UPLOAD_BYTES) return jsonError("That image is too large.", 413);
  try {
    const url = await storeFile(pathname, data, baseContentType(type));
    return Response.json({ url }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Couldn't store the image.", 500);
  }
}

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}
