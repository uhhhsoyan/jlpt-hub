import { requireRouteSession } from "@/lib/auth";
import { createThread, getThread } from "@/lib/chat";
import { parseChatBody, titleFromMessage } from "@/lib/chat-core";
import { respondToMessage } from "@/lib/chat-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/chat: one learner message to the tutor, answered as an NDJSON stream of
 * ChatStreamEvent lines (lib/types.ts). Body: { threadId?, message, context?: {kind:
 * "journal_entry", id}, selection?: {quote, start, end}, about?: string } (about: the hidden line naming
 * the margin note the tutor was opened from). Without threadId a thread is
 * created (titled from the message) and announced first with a `thread` event. An existing
 * thread keeps the context it was created with. Signed in only.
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
  const body = parseChatBody(raw);
  if (typeof body === "string") return jsonError(body, 400);

  let thread = body.threadId ? await getThread(body.threadId) : null;
  if (body.threadId && !thread) return jsonError("No such thread.", 404);
  const created = !thread;
  thread ??= await createThread({
    title: titleFromMessage(body.message),
    contextKind: body.context?.kind ?? null,
    contextId: body.context?.id ?? null,
  });
  return respondToMessage(request, thread, { message: body.message, selection: body.selection, about: body.about, created });
}

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}
