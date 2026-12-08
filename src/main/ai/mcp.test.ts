import { describe, expect, it, vi } from "vitest";
import {
  checkMcpCall,
  clientLabel,
  mcpSetup,
  McpSession,
  mcpTools,
  METHOD_NOT_FOUND,
  requestAllowed,
  type McpCall,
} from "./mcp";

const session = () => {
  const call = vi.fn((c: McpCall, client: string) =>
    Promise.resolve({
      content: [{ type: "text" as const, text: `${client}: ${c.name}` }],
      isError: false,
    }),
  );
  return { s: new McpSession({ call }), call };
};
const rpc = (method: string, params?: object) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  ...(params ? { params } : {}),
});

describe("Luma's MCP server", () => {
  it("introduces itself in the client's protocol version", async () => {
    const { s } = session();
    const reply = await s.handle(
      rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } }),
    );
    expect(reply?.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "luma" },
    });
    expect(s.client).toBe("Claude Code");
    const odd = await s.handle(rpc("initialize", { protocolVersion: "1999-01-01" }));
    expect((odd?.result as { protocolVersion: string }).protocolVersion).toBe("2025-11-25");
  });

  it("lists Luma AI's tools and the screenshot", async () => {
    const { s } = session();
    const reply = await s.handle(rpc("tools/list"));
    const names = (reply?.result as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toContain("read_page");
    expect(names).toContain("click");
    expect(names).toContain("screenshot");
    expect(mcpTools().every((t) => t.inputSchema.type === "object")).toBe(true);
  });

  it("runs checked calls and turns bad ones into tool errors", async () => {
    const { s, call } = session();
    const ok = await s.handle(
      rpc("tools/call", { name: "navigate", arguments: { url: "https://example.com/" } }),
    );
    expect(ok?.result).toMatchObject({ isError: false });
    expect(call).toHaveBeenCalledWith(
      { name: "navigate", url: "https://example.com/" },
      "An AI app",
    );

    const bad = await s.handle(
      rpc("tools/call", { name: "navigate", arguments: { url: "file:///etc/passwd" } }),
    );
    expect(bad?.result).toMatchObject({ isError: true });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("answers no notification and refuses unknown methods", async () => {
    const { s } = session();
    expect(await s.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect((await s.handle(rpc("resources/list")))?.error?.code).toBe(METHOD_NOT_FOUND);
    expect((await s.handle({ hello: 1 }))?.error).toBeTruthy();
  });

  it("checks the screenshot's input", () => {
    expect(checkMcpCall("screenshot", {})).toEqual({ ok: true, call: { name: "screenshot" } });
    expect(checkMcpCall("screenshot", { tab_id: 3 })).toEqual({
      ok: true,
      call: { name: "screenshot", tabId: 3 },
    });
    expect(checkMcpCall("screenshot", { tab_id: -1 }).ok).toBe(false);
    expect(checkMcpCall("screenshot", { path: "/" }).ok).toBe(false);
    expect(checkMcpCall("shell", {}).ok).toBe(false);
  });

  it("names clients for the person", () => {
    expect(clientLabel({ name: "claude-code" })).toBe("Claude Code");
    expect(clientLabel({ name: "<b>Evil</b>" })).toBe("bEvilb");
    expect(clientLabel(null)).toBe("An AI app");
  });

  it("lets in only this computer's apps with the token", () => {
    const token = "t".repeat(32);
    const ok = { host: "127.0.0.1:47821", authorization: `Bearer ${token}` };
    expect(requestAllowed(ok, 47821, token)).toBe(true);
    expect(requestAllowed({ ...ok, host: "localhost:47821" }, 47821, token)).toBe(true);
    // A web page that renamed itself to 127.0.0.1 (DNS rebinding) or calls from a page.
    expect(requestAllowed({ ...ok, host: "evil.example:47821" }, 47821, token)).toBe(false);
    expect(requestAllowed({ ...ok, origin: "https://evil.example" }, 47821, token)).toBe(false);
    expect(requestAllowed({ ...ok, authorization: "Bearer nope" }, 47821, token)).toBe(false);
    expect(requestAllowed({ host: ok.host }, 47821, token)).toBe(false);
    expect(requestAllowed(ok, 47821, "")).toBe(false);
  });

  it("gives the commands to set up Claude Code and the Claude app", () => {
    const setup = mcpSetup(47821, "abc");
    expect(setup.claudeCode).toBe(
      'claude mcp add --scope user --transport http luma http://127.0.0.1:47821/mcp --header "Authorization: Bearer abc"',
    );
    const desktop = JSON.parse(setup.claudeDesktop) as {
      mcpServers: { luma: { command: string; args: string[]; env: Record<string, string> } };
    };
    expect(desktop.mcpServers.luma.args).toContain("http://127.0.0.1:47821/mcp");
    expect(desktop.mcpServers.luma.env.LUMA_AUTH).toBe("Bearer abc");
  });
});
