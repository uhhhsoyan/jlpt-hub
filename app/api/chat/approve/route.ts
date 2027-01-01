import { requireRouteSession } from "@/lib/auth";
import { getThread } from "@/lib/chat";
import { parseApproveBody } from "@/lib/chat-core";
import { findPending, respondToApproval } from "@/lib/chat-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/chat/approve: the learner's answer to an approval card. Body: { threadId,
 * toolUseId, approve }. Runs the pending call (or records it as skipped) and continues the
 * conversation with the same NDJSON stream as POST /api/chat. 409 when the call is not
 * pending any more. Signed in only.
 */
export async function POST(request: Request): Promise<Response> {
  const unauthorized = await requireRouteSession();
  if (unauthorized) return unauthorized;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError("Expected a JSON body.", 400);
  }
  const body = parseApproveBody(raw);
  if (typeof body === "string") return jsonError(body, 400);

  const thread = await getThread(body.threadId);
  if (!thread) return jsonError("No such thread.", 404);
  if (!(await findPending(thread.id, body.toolUseId))) return jsonError("That call is no longer waiting for approval.", 409);
  return respondToApproval(request, thread, { toolUseId: body.toolUseId, approve: body.approve });
}

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}
