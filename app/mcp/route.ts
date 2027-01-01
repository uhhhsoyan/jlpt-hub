import { timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "@/lib/mcp-server";

/**
 * The study ledger's MCP endpoint (Streamable HTTP, stateless). One long random bearer
 * token in MCP_TOKEN gates every surface: the claude.ai custom connector, Claude Code's
 * .mcp.json, anything else. No token configured means nothing gets in.
 *
 * Stateless on purpose: Vercel functions can't hold an MCP session between requests,
 * and every tool here is a single request/response, so a fresh server per request is
 * both correct and cheap. JSON responses (not SSE) keep it simple for every client.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The token is accepted two ways: `Authorization: Bearer <token>` (Claude Code's .mcp.json,
 * curl) or `x-api-key: <token>`. claude.ai's custom-connector form reserves the
 * Authorization header for its own OAuth flow, so that surface sends x-api-key.
 */
function presentedToken(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (bearer) return bearer[1];
  const apiKey = req.headers.get("x-api-key")?.trim();
  return apiKey ? apiKey : null;
}

function authorized(req: Request): boolean {
  const expected = process.env.MCP_TOKEN;
  if (!expected) return false;
  const token = presentedToken(req);
  if (!token) return false;
  const given = Buffer.from(token);
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

async function handle(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return new Response("Unauthorized", {
      status: 401,
    });
  }
  const server = buildServer(new URL(req.url).origin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export { handle as GET, handle as POST, handle as DELETE };
