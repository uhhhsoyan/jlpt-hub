import { bridgeServer, type ToolBridge } from "@/lib/chat-bridge";
import { buildServer } from "@/lib/mcp-server";

export type { ToolBridge, ToolCallOutcome } from "@/lib/chat-bridge";

/**
 * The tutor's tools: the same McpServer the /mcp connector serves (all of its tools, identical
 * behaviour), reached in-process with no HTTP hop and no token. One bridge per request; close
 * it when the request ends. The tools act on the real ledger.
 */
export function createToolBridge(baseUrl: string | null): Promise<ToolBridge> {
  return bridgeServer(buildServer(baseUrl));
}
