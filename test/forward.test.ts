import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  PhuketguideClient,
  callTool,
  createClient,
  DEFAULT_ENDPOINT_URL,
  isKnownTool,
  parseRpcBody,
  PROTOCOL_VERSION,
  TOOL_DEFS,
  TOOL_NAMES,
  VERSION,
} from "../src/forward.js";
import { createServer, handleCallTool } from "../src/mcp.js";
import type {
  FetchFn,
  FetchResponseLike,
  ToolDef,
  ToolResult,
} from "../src/types.js";

/**
 * Every test runs against a stubbed JSON-RPC upstream that
 * implements the streamable-HTTP session flow
 * (initialize -> notifications/initialized -> tools/call):
 * no live network, and the real Kvartiry-Phuket endpoint
 * is never contacted.
 */

const FIXTURE_URL = new URL(
  "../../../harness/fixtures/kvartiry-phuket-tools-original.json",
  import.meta.url,
);
const FIXTURE_AVAILABLE = existsSync(FIXTURE_URL);
const fixture = (
  FIXTURE_AVAILABLE
    ? JSON.parse(readFileSync(FIXTURE_URL, "utf-8"))
    : { tools: [] }
) as {
  tools: ToolDef[];
};
/**
 * Publish-survival guard (Wave 29 P1 preflight, proven Wave 24 pattern):
 * the parity fixture lives in the build harness, outside the published
 * repo tree, so fixture-dependent tests skip cleanly when it is absent;
 * with the fixture present they run in full, with no skips.
 */
function skipWithoutFixture(t: {
  skip: (message: string) => void;
}): boolean {
  if (FIXTURE_AVAILABLE) return false;
  t.skip("parity fixture lives in the build harness, not the repo tree");
  return true;
}


const SEARCH_GUIDES = "search_guides";
const GET_GUIDE = "get_guide";
const LIST_DISTRICTS = "list_districts";
const GET_DISTRICT = "get_district";
const ASKING = "get_asking_prices";
const CONDO = "get_condo_assessment";
const WEATHER_NOW = "get_weather_now";
const CLIMATE = "get_climate";
const SEARCH_FAQ = "search_faq";
const SEARCH_BEACHES = "search_beaches";
const LIST_WEBCAMS = "list_webcams";
const SEA_TODAY = "get_sea_today";
const CALM = "get_calm_beaches";
const OBSERVED = "get_observed_weather";
const ALL_TOOLS = [
  SEARCH_GUIDES,
  GET_GUIDE,
  LIST_DISTRICTS,
  GET_DISTRICT,
  ASKING,
  CONDO,
  WEATHER_NOW,
  CLIMATE,
  SEARCH_FAQ,
  SEARCH_BEACHES,
  LIST_WEBCAMS,
  SEA_TODAY,
  CALM,
  OBSERVED,
];

const SAMPLE_RESULT = {
  content: [{ type: "text", text: "{\"guides\":[{\"slug\":\"alpha\"}]}" }],
  structuredContent: { guides: [{ slug: "alpha" }] },
};

const SAMPLE_ARGS = { query: "freehold" };

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

interface FakeOptions {
  callResult?: Record<string, unknown>;
  callBodyText?: string;
  callError?: Record<string, unknown>;
  callStatus?: number;
  initError?: Record<string, unknown>;
  throwOn?: "initialize" | "tools/call";
  sessionId?: string | null;
  hangOnCall?: boolean;
  sse?: boolean;
}

function makeResponse(
  status: number,
  bodyText: string,
  headers: Record<string, string> = {},
): FetchResponseLike {
  const lowered = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => lowered.get(name.toLowerCase()) ?? null },
    text: async () => bodyText,
  };
}

function jsonResponse(
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
) {
  return makeResponse(status, JSON.stringify(payload), headers);
}

function makeUpstream(options: FakeOptions = {}): {
  fetchFn: FetchFn;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    calls.push({ url, headers: init?.headers ?? {}, body });
    const method = body.method as string;
    if (options.throwOn === method) throw new Error("socket hang up");
    if (method === "initialize") {
      if (options.initError !== undefined) {
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          error: options.initError,
        });
      }
      const headers: Record<string, string> = {};
      const sessionId =
        options.sessionId === undefined ? "sess-xyz" : options.sessionId;
      if (sessionId !== null) headers["mcp-session-id"] = sessionId;
      return jsonResponse(
        200,
        {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            serverInfo: { name: "kvartiry-phuket", version: "1.1.0" },
          },
        },
        headers,
      );
    }
    if (method === "notifications/initialized") {
      return makeResponse(202, "");
    }
    if (method === "tools/call") {
      if (options.hangOnCall) {
        return new Promise<FetchResponseLike>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            if (signal.aborted) {
              reject(new Error("aborted"));
              return;
            }
            signal.addEventListener("abort", () => reject(new Error("aborted")));
          }
        });
      }
      if (options.callBodyText !== undefined) {
        return makeResponse(options.callStatus ?? 200, options.callBodyText);
      }
      if (options.callError !== undefined) {
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          error: options.callError,
        });
      }
      const result = options.callResult ?? SAMPLE_RESULT;
      const payload = { jsonrpc: "2.0", id: body.id, result };
      if (options.sse) {
        return makeResponse(
          200,
          `event: message\ndata: ${JSON.stringify(payload)}\n\n`,
        );
      }
      return jsonResponse(options.callStatus ?? 200, payload);
    }
    return jsonResponse(200, {});
  };
  return { fetchFn, calls };
}

function stubClient(options: FakeOptions = {}, extra: Record<string, unknown> = {}) {
  const upstream = makeUpstream(options);
  const c = new PhuketguideClient({
    fetchFn: upstream.fetchFn,
    env: {},
    ...extra,
  });
  return { client: c, calls: upstream.calls };
}

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text: string }>;
  return content[0].text;
}

function methods(calls: Captured[]): string[] {
  return calls.map((c) => c.body.method as string);
}

function schemaOf(tool: ToolDef): Record<string, any> {
  return tool.inputSchema as Record<string, any>;
}

function defOf(name: string): ToolDef {
  const def = TOOL_DEFS.find((t) => t.name === name);
  assert.ok(def !== undefined, `missing tool def ${name}`);
  return def;
}

const CLI_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI_PATH = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", CLI_PATH, ...args], {
    cwd: CLI_ROOT,
    encoding: "utf8",
    timeout: 30000,
  });
}

async function withMcpClient<T>(
  upstream: { fetchFn: FetchFn },
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const server = createServer({ fetchFn: upstream.fetchFn, env: {} });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: "phuketguide-test", version: "0.0.0" },
    { capabilities: {} },
  );
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

/* ------------------------------------------------------------------ */

describe("registration integrity (captured surface)", () => {
  it("serves exactly the fixture's 14 tools, deep-equal, in order", (t) => {
    if (skipWithoutFixture(t)) return;
    assert.equal(fixture.tools.length, 14);
    assert.deepEqual(TOOL_DEFS, fixture.tools);
  });

  it("serves the 14 tool names in fixture order", () => {
    assert.deepEqual(TOOL_NAMES, ALL_TOOLS);
  });

  it("carries exactly the fixture's keys on every tool", () => {
    for (const tool of TOOL_DEFS) {
      assert.deepEqual(Object.keys(tool).sort(), [
        "description",
        "inputSchema",
        "name",
        "title",
      ]);
    }
  });

  it("carries the fixture's descriptions verbatim", (t) => {
    if (skipWithoutFixture(t)) return;
    for (let i = 0; i < TOOL_DEFS.length; i++) {
      assert.equal(TOOL_DEFS[i].description, fixture.tools[i].description);
      assert.equal(TOOL_DEFS[i].title, fixture.tools[i].title);
    }
  });

  it("carries the required key exactly as captured on each tool", () => {
    assert.deepEqual(schemaOf(defOf(SEARCH_GUIDES)).required, ["query"]);
    assert.deepEqual(schemaOf(defOf(GET_GUIDE)).required, ["slug"]);
    assert.equal("required" in schemaOf(defOf(LIST_DISTRICTS)), false);
    assert.deepEqual(schemaOf(defOf(GET_DISTRICT)).required, ["slug"]);
    assert.equal("required" in schemaOf(defOf(ASKING)), false);
    assert.equal("required" in schemaOf(defOf(CONDO)), false);
    assert.equal("required" in schemaOf(defOf(WEATHER_NOW)), false);
    assert.equal("required" in schemaOf(defOf(CLIMATE)), false);
    assert.deepEqual(schemaOf(defOf(SEARCH_FAQ)).required, ["query"]);
    assert.deepEqual(schemaOf(defOf(SEARCH_BEACHES)).required, ["query"]);
    assert.equal("required" in schemaOf(defOf(LIST_WEBCAMS)), false);
    assert.equal("required" in schemaOf(defOf(SEA_TODAY)), false);
    assert.deepEqual(schemaOf(defOf(CALM)).required, ["month"]);
    assert.deepEqual(schemaOf(defOf(OBSERVED)).required, ["month"]);
  });

  it("carries object type and additionalProperties false on every inputSchema", () => {
    for (const tool of TOOL_DEFS) {
      assert.equal(schemaOf(tool).type, "object");
      assert.equal(schemaOf(tool).additionalProperties, false);
    }
  });

  it("carries every fixture property, in order, for every tool", (t) => {
    if (skipWithoutFixture(t)) return;
    for (let i = 0; i < TOOL_DEFS.length; i++) {
      const served = Object.keys(schemaOf(TOOL_DEFS[i]).properties);
      const expected = Object.keys(schemaOf(fixture.tools[i]).properties);
      assert.deepEqual(served, expected);
    }
    assert.deepEqual(Object.keys(schemaOf(defOf(SEARCH_GUIDES)).properties), ["query", "limit"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(GET_GUIDE)).properties), ["slug", "section"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(LIST_DISTRICTS)).properties), []);
    assert.deepEqual(Object.keys(schemaOf(defOf(GET_DISTRICT)).properties), ["slug"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(ASKING)).properties), ["district"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(CONDO)).properties), ["query", "district"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(WEATHER_NOW)).properties), ["lat", "lon"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(CLIMATE)).properties), ["month"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(SEARCH_FAQ)).properties), ["query", "limit"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(SEARCH_BEACHES)).properties), ["query", "limit"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(LIST_WEBCAMS)).properties), []);
    assert.deepEqual(Object.keys(schemaOf(defOf(SEA_TODAY)).properties), ["beach"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(CALM)).properties), ["month", "limit"]);
    assert.deepEqual(Object.keys(schemaOf(defOf(OBSERVED)).properties), ["month"]);
  });

  it("search_guides query is a 1..200 string and limit an integer 1..10 defaulting to 5", () => {
    const query = schemaOf(defOf(SEARCH_GUIDES)).properties.query;
    assert.equal(query.type, "string");
    assert.equal(query.minLength, 1);
    assert.equal(query.maxLength, 200);
    const limit = schemaOf(defOf(SEARCH_GUIDES)).properties.limit;
    assert.equal(limit.type, "integer");
    assert.equal(limit.minimum, 1);
    assert.equal(limit.maximum, 10);
    assert.equal(limit.default, 5);
  });

  it("get_guide slug carries its captured pattern and section is an integer 1..60", () => {
    const slug = schemaOf(defOf(GET_GUIDE)).properties.slug;
    assert.equal(slug.type, "string");
    assert.equal(slug.pattern, "^[a-z0-9][a-z0-9-]{0,119}$");
    assert.equal(slug.maxLength, 120);
    const section = schemaOf(defOf(GET_GUIDE)).properties.section;
    assert.equal(section.type, "integer");
    assert.equal(section.minimum, 1);
    assert.equal(section.maximum, 60);
  });

  it("get_district slug carries its captured pattern with maxLength 60", () => {
    const slug = schemaOf(defOf(GET_DISTRICT)).properties.slug;
    assert.equal(slug.type, "string");
    assert.equal(slug.pattern, "^[a-z0-9][a-z0-9-]{0,119}$");
    assert.equal(slug.maxLength, 60);
  });

  it("get_weather_now lat and lon carry their captured numeric ranges", () => {
    const lat = schemaOf(defOf(WEATHER_NOW)).properties.lat;
    assert.equal(lat.type, "number");
    assert.equal(lat.minimum, 7.5);
    assert.equal(lat.maximum, 8.4);
    const lon = schemaOf(defOf(WEATHER_NOW)).properties.lon;
    assert.equal(lon.type, "number");
    assert.equal(lon.minimum, 98.1);
    assert.equal(lon.maximum, 98.6);
  });

  it("month properties on get_climate, get_calm_beaches and get_observed_weather are integers 1..12", () => {
    for (const name of [CLIMATE, CALM, OBSERVED]) {
      const month = schemaOf(defOf(name)).properties.month;
      assert.equal(month.type, "integer");
      assert.equal(month.minimum, 1);
      assert.equal(month.maximum, 12);
    }
  });

  it("get_calm_beaches limit is an integer 1..25 defaulting to 10", () => {
    const limit = schemaOf(defOf(CALM)).properties.limit;
    assert.equal(limit.type, "integer");
    assert.equal(limit.minimum, 1);
    assert.equal(limit.maximum, 25);
    assert.equal(limit.default, 10);
  });

  it("search_faq and search_beaches limits are integers 1..10 defaulting to 5", () => {
    for (const name of [SEARCH_FAQ, SEARCH_BEACHES]) {
      const limit = schemaOf(defOf(name)).properties.limit;
      assert.equal(limit.type, "integer");
      assert.equal(limit.minimum, 1);
      assert.equal(limit.maximum, 10);
      assert.equal(limit.default, 5);
    }
    assert.equal(schemaOf(defOf(SEARCH_BEACHES)).properties.query.maxLength, 100);
    assert.equal(schemaOf(defOf(SEARCH_FAQ)).properties.query.maxLength, 200);
  });

  it("list_districts and list_webcams take no properties at all", () => {
    assert.deepEqual(schemaOf(defOf(LIST_DISTRICTS)).properties, {});
    assert.deepEqual(schemaOf(defOf(LIST_WEBCAMS)).properties, {});
  });

  it("get_sea_today beach is a 2..60 string", () => {
    const beach = schemaOf(defOf(SEA_TODAY)).properties.beach;
    assert.equal(beach.type, "string");
    assert.equal(beach.minLength, 2);
    assert.equal(beach.maxLength, 60);
  });

  it("isKnownTool recognises the built tools and rejects others", () => {
    for (const name of ALL_TOOLS) assert.equal(isKnownTool(name), true);
    assert.equal(isKnownTool("guides"), false);
    assert.equal(isKnownTool("search"), false);
    assert.equal(isKnownTool(""), false);
  });

  it("the MCP tools/list response carries exactly the fixture's 14 tools", async (t) => {
    if (skipWithoutFixture(t)) return;
    const upstream = makeUpstream();
    const listed = await withMcpClient(upstream, async (client) => {
      const res = await client.listTools();
      return res.tools;
    });
    assert.deepEqual(
      listed.map((t) => t.name),
      ALL_TOOLS,
    );
    assert.deepEqual(listed, fixture.tools);
    assert.equal(upstream.calls.length, 0);
  });
});

/* ------------------------------------------------------------------ */

describe("session establishment and reuse", () => {
  it("runs initialize, notifications/initialized, then tools/call in order", async () => {
    const { client: c, calls } = stubClient();
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.deepEqual(methods(calls), [
      "initialize",
      "notifications/initialized",
      "tools/call",
    ]);
    assert.ok(calls.every((call) => call.url === DEFAULT_ENDPOINT_URL));
    assert.equal(DEFAULT_ENDPOINT_URL, "https://kvartiry-phuket.com/mcp");
    for (const call of calls) {
      assert.equal(call.headers["Content-Type"], "application/json");
      assert.equal(call.headers["Accept"], "application/json, text/event-stream");
    }
    assert.equal(calls[0].headers["Mcp-Session-Id"], undefined);
    assert.equal(calls[1].headers["Mcp-Session-Id"], "sess-xyz");
    assert.equal(calls[2].headers["Mcp-Session-Id"], "sess-xyz");
  });

  it("sends clientInfo name phuketguide and the pinned protocol version on initialize", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    const initParams = calls[0].body.params as Record<string, unknown>;
    assert.equal(initParams.protocolVersion, PROTOCOL_VERSION);
    assert.equal(PROTOCOL_VERSION, "2025-03-26");
    assert.deepEqual(initParams.capabilities, {});
    assert.deepEqual(initParams.clientInfo, { name: "phuketguide", version: VERSION });
  });

  it("establishes the session lazily once and reuses it on later calls", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    await c.callTool(LIST_WEBCAMS, {});
    assert.deepEqual(methods(calls), [
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
    ]);
    assert.equal(calls[3].headers["Mcp-Session-Id"], "sess-xyz");
    assert.notEqual(calls[2].body.id, calls[3].body.id);
  });

  it("sends no session header when the upstream issues none", async () => {
    const { client: c, calls } = stubClient({ sessionId: null });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.ok(calls.every((call) => call.headers["Mcp-Session-Id"] === undefined));
  });

  it("honours the KVARTIRY_PHUKET_MCP_URL env override", async () => {
    const upstream = makeUpstream();
    const c = new PhuketguideClient({
      fetchFn: upstream.fetchFn,
      env: { KVARTIRY_PHUKET_MCP_URL: "https://staging.example.com/mcp" },
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.url === "https://staging.example.com/mcp"),
    );
  });

  it("honours an explicit url override over the default endpoint", async () => {
    const upstream = makeUpstream();
    const c = createClient({
      fetchFn: upstream.fetchFn,
      env: {},
      url: "https://alt.example.com/mcp",
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.url === "https://alt.example.com/mcp"));
  });

  it("prefers an explicit url override over the env override", async () => {
    const upstream = makeUpstream();
    const c = createClient({
      fetchFn: upstream.fetchFn,
      env: { KVARTIRY_PHUKET_MCP_URL: "https://env.example.com/mcp" },
      url: "https://explicit.example.com/mcp",
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.url === "https://explicit.example.com/mcp"),
    );
  });

  it("falls back to the pinned endpoint when the env override is blank", async () => {
    const upstream = makeUpstream();
    const c = new PhuketguideClient({
      fetchFn: upstream.fetchFn,
      env: { KVARTIRY_PHUKET_MCP_URL: "   " },
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.url === DEFAULT_ENDPOINT_URL));
  });
});

/* ------------------------------------------------------------------ */

describe("no auth header is ever sent (record declares NO headers)", () => {
  it("sends no Authorization header when the environment is empty", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => call.headers["Authorization"] === undefined));
  });

  it("sends no Authorization header even when a KVARTIRY_PHUKET_API_KEY-style env var is present", async () => {
    const upstream = makeUpstream();
    const c = new PhuketguideClient({
      fetchFn: upstream.fetchFn,
      env: { KVARTIRY_PHUKET_API_KEY: "some-key-42" },
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.headers["Authorization"] === undefined),
    );
  });

  it("sends no Authorization header even when AUTHORIZATION / API_KEY env vars are present", async () => {
    const upstream = makeUpstream();
    const c = new PhuketguideClient({
      fetchFn: upstream.fetchFn,
      env: {
        AUTHORIZATION: "Bearer x",
        API_KEY: "y",
        KVARTIRY_PHUKET_TOKEN: "z",
      },
    });
    await c.callTool(GET_GUIDE, { slug: "alpha" });
    assert.ok(
      upstream.calls.every((call) => call.headers["Authorization"] === undefined),
    );
  });

  it("never sends an X-API-Key header either", async () => {
    const upstream = makeUpstream();
    const c = new PhuketguideClient({
      fetchFn: upstream.fetchFn,
      env: { KVARTIRY_PHUKET_API_KEY: "some-key-42" },
    });
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.headers["X-API-Key"] === undefined));
  });

  it("sends only Content-Type, Accept and (when issued) Mcp-Session-Id headers", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.deepEqual(Object.keys(calls[0].headers).sort(), [
      "Accept",
      "Content-Type",
    ]);
    assert.deepEqual(Object.keys(calls[2].headers).sort(), [
      "Accept",
      "Content-Type",
      "Mcp-Session-Id",
    ]);
  });
});

/* ------------------------------------------------------------------ */

describe("tools/call forwarding", () => {
  it("forwards a search_guides call verbatim with its query and limit", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(SEARCH_GUIDES, { query: "freehold", limit: 10 });
    const params = calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, SEARCH_GUIDES);
    assert.deepEqual(params.arguments, { query: "freehold", limit: 10 });
  });

  it("forwards a get_guide call under its own name with slug and section", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(GET_GUIDE, { slug: "freehold-vs-leasehold-thailand", section: 2 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, GET_GUIDE);
    assert.deepEqual(params.arguments, { slug: "freehold-vs-leasehold-thailand", section: 2 });
  });

  it("forwards a list_districts call under its own name with empty arguments", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(LIST_DISTRICTS, {});
    const params = calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, LIST_DISTRICTS);
    assert.deepEqual(params.arguments, {});
  });

  it("forwards a get_district call under its own name with its slug", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(GET_DISTRICT, { slug: "rawai" });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, GET_DISTRICT);
    assert.deepEqual(params.arguments, { slug: "rawai" });
  });

  it("forwards a get_asking_prices call under its own name with its district", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(ASKING, { district: "Rawai" });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, ASKING);
    assert.deepEqual(params.arguments, { district: "Rawai" });
  });

  it("forwards a get_condo_assessment call under its own name with query and district", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(CONDO, { query: "123", district: "kathu" });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, CONDO);
    assert.deepEqual(params.arguments, { query: "123", district: "kathu" });
  });

  it("forwards a get_weather_now call under its own name with lat and lon", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(WEATHER_NOW, { lat: 7.9, lon: 98.3 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, WEATHER_NOW);
    assert.deepEqual(params.arguments, { lat: 7.9, lon: 98.3 });
  });

  it("forwards a get_climate call under its own name with its month", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(CLIMATE, { month: 10 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, CLIMATE);
    assert.deepEqual(params.arguments, { month: 10 });
  });

  it("forwards a search_faq call under its own name with query and limit", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(SEARCH_FAQ, { query: "visa", limit: 3 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, SEARCH_FAQ);
    assert.deepEqual(params.arguments, { query: "visa", limit: 3 });
  });

  it("forwards a search_beaches call under its own name with query and limit", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(SEARCH_BEACHES, { query: "Nai Harn", limit: 5 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, SEARCH_BEACHES);
    assert.deepEqual(params.arguments, { query: "Nai Harn", limit: 5 });
  });

  it("forwards a list_webcams call under its own name with empty arguments", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(LIST_WEBCAMS, {});
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, LIST_WEBCAMS);
    assert.deepEqual(params.arguments, {});
  });

  it("forwards a get_sea_today call under its own name with its beach", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(SEA_TODAY, { beach: "panwa" });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, SEA_TODAY);
    assert.deepEqual(params.arguments, { beach: "panwa" });
  });

  it("forwards a get_calm_beaches call under its own name with month and limit", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(CALM, { month: 8, limit: 10 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, CALM);
    assert.deepEqual(params.arguments, { month: 8, limit: 10 });
  });

  it("forwards a get_observed_weather call under its own name with its month", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(OBSERVED, { month: 9 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, OBSERVED);
    assert.deepEqual(params.arguments, { month: 9 });
  });

  it("passes the upstream result through verbatim, including extra fields", async () => {
    const { client: c } = stubClient();
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.deepEqual(out, SAMPLE_RESULT);
  });

  it("passes an upstream isError result through untouched", async () => {
    const upstreamResult = {
      content: [{ type: "text", text: "guide not found upstream" }],
      isError: true,
    };
    const { client: c } = stubClient({ callResult: upstreamResult });
    const out = await c.callTool(GET_GUIDE, { slug: "no-such-guide" });
    assert.deepEqual(out, upstreamResult);
  });

  it("reads an SSE-framed tools/call response", async () => {
    const { client: c } = stubClient({ sse: true });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.deepEqual(out, SAMPLE_RESULT);
  });

  it("the one-shot callTool helper forwards under the right tool name", async () => {
    const upstream = makeUpstream();
    const out = await callTool(
      CALM,
      { month: 8 },
      { fetchFn: upstream.fetchFn, env: {} },
    );
    assert.equal(out.isError, undefined);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, CALM);
    assert.deepEqual(params.arguments, { month: 8 });
  });
});

/* ------------------------------------------------------------------ */

describe("upstream failures surface as phuketguide error text", () => {
  it("maps a JSON-RPC error to `phuketguide error: <message>`", async () => {
    const { client: c } = stubClient({
      callError: { code: -32000, message: "search failed upstream" },
    });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: search failed upstream");
  });

  it("maps an initialize JSON-RPC error to phuketguide error text", async () => {
    const { client: c } = stubClient({
      initError: { code: -32600, message: "bad initialize" },
    });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: bad initialize");
  });

  it("maps an unparseable upstream response to a malformed-response error", async () => {
    const { client: c } = stubClient({ callBodyText: "<html>oops</html>" });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: malformed response");
  });

  it("maps a response with no result object to a malformed-response error", async () => {
    const { client: c } = stubClient({
      callBodyText: '{"jsonrpc":"2.0","id":3,"result":null}',
    });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: malformed response");
  });

  it("maps a non-2xx upstream status to phuketguide error text", async () => {
    const { client: c } = stubClient({ callBodyText: "internal error", callStatus: 500 });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: HTTP 500");
  });

  it("maps a throwing fetch to phuketguide error text", async () => {
    const { client: c } = stubClient({ throwOn: "tools/call" });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.match(textOf(out), /^phuketguide error: /);
  });

  it("maps a throwing initialize fetch to phuketguide error text", async () => {
    const { client: c } = stubClient({ throwOn: "initialize" });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "phuketguide error: socket hang up");
  });

  it("maps a timed-out call to phuketguide error text", async () => {
    const { client: c } = stubClient({ hangOnCall: true }, { timeoutMs: 20 });
    const out = await c.callTool(SEARCH_GUIDES, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.match(textOf(out), /^phuketguide error: /);
  });
});

/* ------------------------------------------------------------------ */

describe("parseRpcBody", () => {
  it("parses plain JSON and picks the message with the matching id", () => {
    const body = '{"jsonrpc":"2.0","id":7,"result":{"ok":true}}';
    assert.deepEqual(parseRpcBody(body, 7), {
      jsonrpc: "2.0",
      id: 7,
      result: { ok: true },
    });
  });

  it("parses SSE data lines", () => {
    const body =
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n';
    assert.deepEqual(parseRpcBody(body, 2), {
      jsonrpc: "2.0",
      id: 2,
      result: { ok: true },
    });
  });

  it("picks the matching id among several SSE messages", () => {
    const body =
      'data: {"jsonrpc":"2.0","id":1,"result":{"n":1}}\n\n' +
      'data: {"jsonrpc":"2.0","id":2,"result":{"n":2}}\n\n';
    assert.deepEqual(parseRpcBody(body, 2), {
      jsonrpc: "2.0",
      id: 2,
      result: { n: 2 },
    });
  });

  it("ignores the SSE [DONE] sentinel", () => {
    const body =
      'data: {"jsonrpc":"2.0","id":4,"result":{"ok":true}}\ndata: [DONE]\n';
    assert.deepEqual(parseRpcBody(body, 4), {
      jsonrpc: "2.0",
      id: 4,
      result: { ok: true },
    });
  });

  it("returns null for empty and unparseable bodies", () => {
    assert.equal(parseRpcBody(""), null);
    assert.equal(parseRpcBody("not json at all"), null);
    assert.equal(parseRpcBody("[1,2,3]"), null);
  });
});

/* ------------------------------------------------------------------ */

describe("MCP layer validation", () => {
  it("rejects an unknown tool with MethodNotFound before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, "not_a_tool", {}),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.MethodNotFound,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("rejects array arguments with InvalidParams before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, SEARCH_GUIDES, ["nope"]),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.InvalidParams,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("rejects string arguments with InvalidParams before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, SEARCH_GUIDES, "query=freehold"),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.InvalidParams,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("forwards a valid search_guides call through the MCP layer unchanged", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, SEARCH_GUIDES, SAMPLE_ARGS);
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.deepEqual(params.arguments, SAMPLE_ARGS);
  });

  it("forwards a valid list_webcams call through the MCP layer unchanged", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, LIST_WEBCAMS, {});
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, LIST_WEBCAMS);
    assert.deepEqual(params.arguments, {});
  });

  it("treats omitted arguments as an empty object", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, LIST_DISTRICTS, undefined);
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.deepEqual(params.arguments, {});
  });

  it("an MCP tools/call for an unknown tool is rejected and never reaches the upstream", async () => {
    const upstream = makeUpstream();
    await withMcpClient(upstream, async (client) => {
      await assert.rejects(() =>
        client.callTool({ name: "delete_guide", arguments: {} }),
      );
    });
    assert.equal(upstream.calls.length, 0);
  });
});

/* ------------------------------------------------------------------ */

describe("CLI", () => {
  it("--version prints 0.1.0 and exits 0", () => {
    const res = runCli(["--version"]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "0.1.0");
    assert.equal(res.stdout.trim(), VERSION);
  });

  it("-v prints 0.1.0 and exits 0", () => {
    const res = runCli(["-v"]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "0.1.0");
  });

  it("an unknown command prints usage on stderr and exits 2", () => {
    const res = runCli(["not-a-tool"]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /Usage:/);
    assert.match(
      res.stderr,
      /search_guides, get_guide, list_districts, get_district, get_asking_prices, get_condo_assessment, get_weather_now, get_climate, search_faq, search_beaches, list_webcams, get_sea_today, get_calm_beaches, get_observed_weather/,
    );
  });

  it("no command at all prints usage on stderr and exits 2", () => {
    const res = runCli([]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /Usage:/);
  });

  it("a non-JSON argument exits 2", () => {
    const res = runCli([SEARCH_GUIDES, "not json"]);
    assert.equal(res.status, 2);
  });

  it("a JSON array argument exits 2", () => {
    const res = runCli([SEARCH_GUIDES, "[]"]);
    assert.equal(res.status, 2);
  });

  it("extra arguments after a tool exit 2", () => {
    const res = runCli([SEARCH_GUIDES, "{}", "extra"]);
    assert.equal(res.status, 2);
  });

  it("extra arguments after mcp exit 2", () => {
    const res = runCli(["mcp", "extra"]);
    assert.equal(res.status, 2);
  });
});
