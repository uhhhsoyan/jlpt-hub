/**
 * An MCP server as Messages API tools, in-process: an MCP Client over the SDK's linked
 * InMemoryTransport pair, `tools/list` converted to tool definitions, `tool_use` routed to
 * `tools/call`. Takes the server, so tests pass a stub; lib/chat-tools.ts passes the real one.
 * No DB and no path aliases here, so it unit-tests under plain `node --test`.
 */
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface ToolCallOutcome {
  /** The result's text content items, joined by a blank line. */
  text: string;
  isError: boolean;
}

export interface ToolBridge {
  tools: BetaTool[];
  call(name: string, input: unknown): Promise<ToolCallOutcome>;
  close(): Promise<void>;
}

/** The subset of an MCP `tools/list` entry the conversion reads. */
export interface McpToolListing {
  name: string;
  description?: string;
  inputSchema: { type: "object"; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };
}

/**
 * One MCP tool → one Messages API tool. The JSON Schema passes through as-is apart from
 * `$schema`, which the MCP SDK adds and the Messages API does not need.
 */
export function toAnthropicTool(tool: McpToolListing): BetaTool {
  const { $schema: _ignored, ...schema } = tool.inputSchema;
  void _ignored;
  return {
    name: tool.name,
    description: tool.description ?? "",
    input_schema: { ...schema, type: "object" } as BetaTool["input_schema"],
  };
}

interface CallResultLike {
  content?: unknown;
  isError?: unknown;
  toolResult?: unknown;
}

/** A tools/call result → text + error flag (non-text items are named, not dropped silently). */
export function callResultText(result: CallResultLike): ToolCallOutcome {
  const items = Array.isArray(result.content) ? (result.content as { type?: string; text?: string }[]) : [];
  const text = items
    .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : `[${c.type ?? "unknown"} content]`))
    .join("\n\n");
  const fallback = items.length === 0 && result.toolResult !== undefined ? JSON.stringify(result.toolResult) : "";
  return { text: text || fallback, isError: result.isError === true };
}

export async function bridgeServer(server: McpServer, clientName = "jlpt-hub-tutor"): Promise<ToolBridge> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const listed = await client.listTools();
  const tools = listed.tools.map((t) => toAnthropicTool(t as McpToolListing));
  const known = new Set(tools.map((t) => t.name));

  return {
    tools,
    async call(name, input) {
      if (!known.has(name)) return { text: `Unknown tool: ${name}`, isError: true };
      const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
      try {
        return callResultText(await client.callTool({ name, arguments: args }));
      } catch (e) {
        return { text: e instanceof Error ? e.message : String(e), isError: true };
      }
    },
    async close() {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    },
  };
}
