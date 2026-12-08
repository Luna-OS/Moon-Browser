/**
 * Luma's MCP server, the protocol half: plain JSON-RPC in and out, no
 * Electron. It hands Luma AI's tools (read a page, click, type, open and
 * sort tabs) to an AI app on this computer — Claude Code or the Claude
 * desktop app, signed in with the person's own Claude account — so that app
 * can use Luma. The server half (mcp-server.ts) receives the requests and
 * runs the tools in a window.
 *
 * The transport is MCP's "Streamable HTTP" in its simplest form: every
 * request is one POST with one JSON-RPC message, answered with one JSON
 * response. The server never starts a stream of its own.
 */
import { AI_TOOLS, validateToolInput, type AiToolCall } from "@shared/ai-tools";

export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const MCP_SERVER_NAME = "luma";

/** Luma's own extra tool for MCP clients: they can look at a page, not only read it. */
export const SCREENSHOT_TOOL = {
  name: "screenshot",
  description:
    "Take a picture of what a tab shows right now (the visible part of its page), to see the " +
    "layout, pictures or anything read_page's text doesn't tell.",
  inputSchema: {
    type: "object",
    properties: {
      tab_id: {
        type: "integer",
        description:
          "The tab to use, from list_tabs. Leave out for the tab the user is looking at.",
      },
    },
    required: [],
    additionalProperties: false,
  },
} as const;

export const MCP_INSTRUCTIONS =
  "These tools use the Luma browser on this computer: the tabs of the Luma window the user " +
  "used last. Call list_tabs to see them and read_page before click or type: the element " +
  "references come from it. The user may be asked in Luma before an action runs; a refused " +
  "action says so. Luma never lets you read its own pages (settings, history) or the user's " +
  "passwords.";

export type McpCall = AiToolCall | { name: "screenshot"; tabId?: number };

export interface McpContent {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpToolResult {
  content: McpContent[];
  isError: boolean;
}

export interface McpHandlers {
  /** Runs a checked call; the client's name is for the question the person may be asked. */
  call(call: McpCall, client: string): Promise<McpToolResult>;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

/** The tools as MCP lists them: Luma AI's, then the screenshot. */
export function mcpTools() {
  return [
    ...AI_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.input_schema,
    })),
    SCREENSHOT_TOOL,
  ];
}

/** Checks a tool call from a client, as Luma AI checks its own. */
export function checkMcpCall(
  name: unknown,
  args: unknown,
): { ok: true; call: McpCall } | { ok: false; error: string } {
  if (typeof name !== "string") return { ok: false, error: "The tool has no name." };
  const input = args ?? {};
  if (name === SCREENSHOT_TOOL.name) {
    if (typeof input !== "object" || Array.isArray(input))
      return { ok: false, error: "The input must be a JSON object." };
    const raw = input as Record<string, unknown>;
    for (const key of Object.keys(raw))
      if (key !== "tab_id") return { ok: false, error: `Unknown field "${key}".` };
    const id = raw.tab_id;
    if (id === undefined || id === null) return { ok: true, call: { name: "screenshot" } };
    if (typeof id !== "number" || !Number.isInteger(id) || id < 0)
      return { ok: false, error: '"tab_id" must be a tab ID from list_tabs.' };
    return { ok: true, call: { name: "screenshot", tabId: id } };
  }
  return validateToolInput(name, input);
}

/** A client's name for the person, from what it says it is ("claude-code" → "Claude Code"). */
export function clientLabel(info: unknown): string {
  const name =
    info && typeof info === "object" && typeof (info as { name?: unknown }).name === "string"
      ? (info as { name: string }).name
      : "";
  const known: Record<string, string> = {
    "claude-code": "Claude Code",
    "claude-ai": "Claude",
    "claude desktop": "Claude",
    "mcp-remote": "Claude",
  };
  const clean = name
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .trim()
    .slice(0, 40);
  return known[clean.toLowerCase()] ?? (clean || "An AI app");
}

const isRequest = (m: unknown): m is JsonRpcRequest =>
  !!m &&
  typeof m === "object" &&
  !Array.isArray(m) &&
  (m as JsonRpcRequest).jsonrpc === "2.0" &&
  typeof (m as JsonRpcRequest).method === "string";

/**
 * One connection's state: what the client said it is. A new "initialize"
 * starts over.
 */
export class McpSession {
  client = "An AI app";

  constructor(private readonly handlers: McpHandlers) {}

  /** Answers one message; null for a notification (nothing to answer). */
  async handle(message: unknown): Promise<JsonRpcResponse | null> {
    if (!isRequest(message)) return rpcError(null, INVALID_REQUEST, "Not a JSON-RPC 2.0 request.");
    const id = message.id ?? null;
    const notification = message.id === undefined;
    const params = message.params ?? {};
    const reply = (result: unknown): JsonRpcResponse | null =>
      notification ? null : { jsonrpc: "2.0", id, result };

    switch (message.method) {
      case "initialize": {
        const asked = params.protocolVersion;
        this.client = clientLabel(params.clientInfo);
        return reply({
          protocolVersion:
            typeof asked === "string" && MCP_PROTOCOL_VERSIONS.includes(asked)
              ? asked
              : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_SERVER_NAME, title: "Luma", version: "1" },
          instructions: MCP_INSTRUCTIONS,
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: mcpTools() });
      case "tools/call": {
        const checked = checkMcpCall(params.name, params.arguments);
        if (!checked.ok) {
          // A bad call is the model's mistake: it gets told, as a tool error.
          return reply({ content: [{ type: "text", text: checked.error }], isError: true });
        }
        return reply(await this.handlers.call(checked.call, this.client));
      }
      default:
        if (notification) return null; // notifications/initialized, cancelled, …
        return rpcError(id, METHOD_NOT_FOUND, `Luma doesn't know "${message.method}".`);
    }
  }
}

export function rpcError(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/**
 * Whether a request may reach the server at all: from this computer's own
 * address (not a web page that renamed itself — DNS rebinding), with no
 * Origin (web pages always send one; AI apps don't), with the token.
 */
export function requestAllowed(
  headers: Record<string, string | string[] | undefined>,
  port: number,
  token: string,
): boolean {
  const host = headers.host;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
  if (headers.origin !== undefined) return false;
  const auth = headers.authorization;
  if (typeof auth !== "string" || !auth.startsWith("Bearer ")) return false;
  return sameText(auth.slice(7).trim(), token);
}

/** Compares in the same time whatever the text, so the token can't be guessed a letter at a time. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length || !b) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The commands and settings the person copies into their AI app. */
export function mcpSetup(port: number, token: string) {
  const url = `http://127.0.0.1:${port}/mcp`;
  return {
    url,
    claudeCode: `claude mcp add --scope user --transport http luma ${url} --header "Authorization: Bearer ${token}"`,
    claudeDesktop: JSON.stringify(
      {
        mcpServers: {
          luma: {
            command: "npx",
            // The header through the environment: Windows splits arguments at spaces.
            args: [
              "-y",
              "mcp-remote",
              url,
              "--allow-http",
              "--header",
              "Authorization:${LUMA_AUTH}",
            ],
            env: { LUMA_AUTH: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    ),
  };
}
