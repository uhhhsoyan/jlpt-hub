"use server";

import { requireActionSession } from "@/lib/auth";
import { deleteStoredFiles } from "@/lib/storage";
import { parseStoredUpload } from "@/lib/upload-paths";

/**
 * Removes photos a form uploaded but never handed to an action (an upload failed halfway, or
 * the form was abandoned after an error). Only paths this app stores are touched.
 */
export async function discardUploads(paths: string[]): Promise<void> {
  await requireActionSession();
  if (!Array.isArray(paths)) return;
  const ours = paths.filter((p): p is string => typeof p === "string" && parseStoredUpload(p) !== null);
  if (ours.length > 0) await deleteStoredFiles(ours.slice(0, 16));
}
