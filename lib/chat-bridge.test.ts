import { test } from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { bridgeServer, callResultText, toAnthropicTool } from "./chat-bridge.ts";

function stubServer(): McpServer {
  const server = new McpServer({ name: "stub", version: "0.0.1" });
  server.registerTool(
    "get_thing",
    {
      description: "Reads a thing.",
      inputSchema: {
        id: z.string().uuid().describe("The thing's id"),
        limit: z.number().int().min(1).max(10).optional(),
        kind: z.enum(["a", "b"]).default("a"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => ({ content: [{ type: "text" as const, text: JSON.stringify({ got: args.id, kind: args.kind }) }] }),
  );
  server.registerTool("no_args", { description: "Takes nothing.", inputSchema: {} }, async () => ({
    content: [
      { type: "text" as const, text: "first" },
      { type: "text" as const, text: "second" },
    ],
  }));
  server.registerTool("breaks", { inputSchema: {} }, async () => ({ isError: true, content: [{ type: "text" as const, text: "nope" }] }));
  return server;
}

test("toAnthropicTool: name, description and the JSON Schema pass through, $schema dropped", () => {
  const tool = toAnthropicTool({
    name: "x",
    description: "does x",
    inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { a: { type: "string" } }, required: ["a"] },
  });
  assert.deepEqual(tool, { name: "x", description: "does x", input_schema: { type: "object", properties: { a: { type: "string" } }, required: ["a"] } });
});

test("toAnthropicTool: a missing description becomes an empty string", () => {
  assert.equal(toAnthropicTool({ name: "y", inputSchema: { type: "object" } }).description, "");
});

test("bridge: lists every registered tool with converted schemas", async () => {
  const bridge = await bridgeServer(stubServer());
  try {
    assert.deepEqual(
      bridge.tools.map((t) => t.name),
      ["get_thing", "no_args", "breaks"],
    );
    const getThing = bridge.tools[0];
    assert.equal(getThing.description, "Reads a thing.");
    assert.equal(getThing.input_schema.type, "object");
    const props = getThing.input_schema.properties as Record<string, Record<string, unknown>>;
    assert.equal(props.id.type, "string");
    assert.equal(props.id.description, "The thing's id");
    assert.equal(props.limit.type, "integer");
    assert.deepEqual(props.kind.enum, ["a", "b"]);
    assert.deepEqual(getThing.input_schema.required, ["id"]);
    assert.equal("$schema" in getThing.input_schema, false);
    assert.equal(bridge.tools[1].input_schema.type, "object");
  } finally {
    await bridge.close();
  }
});

test("bridge: call routes to tools/call and returns the text", async () => {
  const bridge = await bridgeServer(stubServer());
  try {
    const id = "6f1c1b7e-8a35-4c51-9d55-0d0f2a1b2c3d";
    const out = await bridge.call("get_thing", { id });
    assert.equal(out.isError, false);
    assert.deepEqual(JSON.parse(out.text), { got: id, kind: "a" });
    assert.deepEqual(await bridge.call("no_args", {}), { text: "first\n\nsecond", isError: false });
    assert.deepEqual(await bridge.call("breaks", {}), { text: "nope", isError: true });
  } finally {
    await bridge.close();
  }
});

test("bridge: invalid arguments and unknown tools come back as errors, not throws", async () => {
  const bridge = await bridgeServer(stubServer());
  try {
    const bad = await bridge.call("get_thing", { id: "not-a-uuid" });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /id|uuid|Invalid/i);
    assert.deepEqual(await bridge.call("missing", {}), { text: "Unknown tool: missing", isError: true });
    const nonObject = await bridge.call("no_args", "oops");
    assert.equal(nonObject.isError, false);
  } finally {
    await bridge.close();
  }
});

test("callResultText: non-text items are named; empty content falls back to toolResult", () => {
  assert.deepEqual(callResultText({ content: [{ type: "image" }, { type: "text", text: "t" }] }), { text: "[image content]\n\nt", isError: false });
  assert.deepEqual(callResultText({ toolResult: { a: 1 } }), { text: '{"a":1}', isError: false });
});
