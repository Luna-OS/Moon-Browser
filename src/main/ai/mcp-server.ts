/**
 * Luma's MCP server, the server half: an HTTP server on this computer's own
 * address (127.0.0.1), on only while Settings → Luma AI → "Let Claude use
 * Luma" is on. Every request needs the token Settings shows; the tools run
 * in the normal window the person used last — never in a private one — and
 * the person is asked before anything acts, as for "Claude (API key)".
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import { dialog } from "electron";
import { approvalSummary, needsApproval } from "@shared/ai-tools";
import type { McpServerStatus } from "@shared/ai";
import type { Browser } from "../browser";
import { profilePath } from "../paths";
import type { MoonWindow } from "../window";
import {
  McpSession,
  mcpSetup,
  PARSE_ERROR,
  requestAllowed,
  rpcError,
  type McpCall,
  type McpToolResult,
} from "./mcp";
import { PageTools } from "./page-tools";

/** The port it asks for first, so the address people copied keeps working. */
export const MCP_PORT = 47821;
const PORT_TRIES = 10;
const MAX_BODY = 1024 * 1024;
const SCREENSHOT_WIDTH = 1280;

export class McpServer {
  private server: Server | null = null;
  private port = 0;
  private starting: Promise<void> | null = null;
  private error: string | null = null;
  private readonly session: McpSession;
  /** The person chose "Allow until Luma closes". */
  private allowed = false;
  private readonly tokenFile = profilePath("mcp-token");
  private token = "";

  constructor(private readonly browser: Browser) {
    this.session = new McpSession({ call: (call, client) => this.run(call, client) });
  }

  status(): McpServerStatus {
    const running = this.server !== null && this.port > 0;
    return {
      enabled: this.browser.settings.aiMcpServer,
      running,
      error: this.error,
      ...(running
        ? mcpSetup(this.port, this.readToken())
        : { url: "", claudeCode: "", claudeDesktop: "" }),
    };
  }

  /** Follows the setting: starts or stops the server. */
  apply(): Promise<void> {
    if (this.browser.settings.aiMcpServer) return this.start();
    this.stop();
    return Promise.resolve();
  }

  /** A new token: every app set up with the old one is shut out. */
  newToken(): void {
    this.token = randomBytes(24).toString("base64url");
    this.saveToken();
    this.allowed = false;
  }

  stop(): void {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.port = 0;
    this.allowed = false;
    this.error = null;
  }

  private readToken(): string {
    if (this.token) return this.token;
    try {
      if (existsSync(this.tokenFile)) this.token = readFileSync(this.tokenFile, "utf8").trim();
    } catch {
      this.token = "";
    }
    if (!/^[\w-]{32,}$/.test(this.token)) this.newToken();
    return this.token;
  }

  private saveToken(): void {
    try {
      mkdirSync(dirname(this.tokenFile), { recursive: true });
      writeFileSync(this.tokenFile, this.token, { mode: 0o600 });
    } catch (err) {
      // It then lasts until Luma closes, and the apps need setting up again.
      console.warn("[moon] the MCP token can't be stored:", err);
    }
  }

  private start(): Promise<void> {
    if (this.server) return Promise.resolve();
    this.starting ??= this.listen().finally(() => {
      this.starting = null;
      this.browser.notifyInternal("settings");
    });
    return this.starting;
  }

  private async listen(): Promise<void> {
    this.readToken();
    for (let port = MCP_PORT; port < MCP_PORT + PORT_TRIES; port++) {
      const server = createServer((req, res) => void this.serve(req, res));
      const ok = await new Promise<boolean>((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(port, "127.0.0.1", () => resolve(true));
      });
      if (!ok) continue;
      // Turned off while it was starting.
      if (!this.browser.settings.aiMcpServer) {
        server.close();
        return;
      }
      this.server = server;
      this.port = port;
      this.error = null;
      return;
    }
    this.error = `Ports ${MCP_PORT}–${MCP_PORT + PORT_TRIES - 1} are all in use.`;
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { "Content-Type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!requestAllowed(req.headers, this.port, this.readToken())) return send(401);
    const path = (req.url ?? "").split("?")[0];
    if (path !== "/mcp") return send(404);
    // No stream from the server's side, and no sessions to end.
    if (req.method !== "POST") return send(405);

    let size = 0;
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of req as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > MAX_BODY) return send(413);
        chunks.push(chunk);
      }
    } catch {
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, rpcError(null, PARSE_ERROR, "The request is not JSON."));
    }
    const reply = await this.session.handle(message);
    if (reply) send(200, reply);
    else send(202);
  }

  /** The normal window the person used last: the tools never touch a private one. */
  private window(): MoonWindow | null {
    const focused = this.browser.focusedWindow();
    if (focused && !focused.isPrivate && !focused.closed) return focused;
    const normal = [...this.browser.windows].filter((w) => !w.isPrivate && !w.closed);
    return normal.at(-1) ?? null;
  }

  private async run(call: McpCall, client: string): Promise<McpToolResult> {
    const text = (t: string, isError = false): McpToolResult => ({
      content: [{ type: "text", text: t }],
      isError,
    });
    const win = this.window();
    if (!win) return text("No normal Luma window is open. Ask the user to open one.", true);
    const tools = new PageTools(win);
    if (call.name === "screenshot") return this.screenshot(win, call.tabId);

    const objection = tools.objection(call);
    if (objection) return text(objection, true);
    const target = (await tools.target(call)) ?? undefined;
    const sensitive = target?.sensitive ?? false;
    if (
      needsApproval(call.name, {
        askBeforeActing: this.browser.settings.aiAskBeforeActing,
        allowedForChat: this.allowed,
        sensitive,
      })
    ) {
      const answer = await this.ask(win, client, approvalSummary(call, target), sensitive);
      if (answer === "deny") return text("The user did not allow this action.", true);
      if (answer === "always") this.allowed = true;
    }
    const controller = new AbortController();
    try {
      const outcome = await tools.run(call, controller.signal);
      return text(outcome.text, outcome.isError);
    } catch (err) {
      console.error("[moon] MCP tool failed:", err);
      return text("The tool failed unexpectedly.", true);
    }
  }

  private async ask(
    win: MoonWindow,
    client: string,
    summary: string,
    sensitive: boolean,
  ): Promise<"once" | "always" | "deny"> {
    const buttons = sensitive
      ? ["Allow", "Don't allow"]
      : ["Allow", "Allow until Luma closes", "Don't allow"];
    if (win.win.isMinimized()) win.win.restore();
    win.win.focus();
    const { response } = await dialog.showMessageBox(win.win, {
      type: sensitive ? "warning" : "question",
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
      noLink: true,
      title: "Luma",
      message: `${client} wants to use Luma`,
      detail:
        summary +
        (sensitive
          ? "\n\nThis is a password or payment field: Luma asks every time."
          : "\n\nYou can switch this off in Settings → Luma AI."),
    });
    if (response === buttons.length - 1) return "deny";
    return response === 1 && !sensitive ? "always" : "once";
  }

  private async screenshot(win: MoonWindow, tabId?: number): Promise<McpToolResult> {
    const tab = tabId === undefined ? win.activeTab : win.tab(tabId);
    const fail = (t: string): McpToolResult => ({
      content: [{ type: "text", text: t }],
      isError: true,
    });
    if (!tab) return fail(tabId === undefined ? "No tab is open." : `There is no tab ${tabId}.`);
    if (!/^https?:\/\//i.test(tab.url))
      return fail(`Tab ${tab.id} shows one of the browser's own pages, which you can't see.`);
    if (tab.id !== win.activeId)
      return fail(`Tab ${tab.id} is not shown. Use switch_tab first, then take the screenshot.`);
    const wc = tab.wc;
    if (!wc) return fail("The page is not loaded.");
    let image = await wc.capturePage();
    if (image.isEmpty()) return fail("The page shows nothing yet.");
    if (image.getSize().width > SCREENSHOT_WIDTH) image = image.resize({ width: SCREENSHOT_WIDTH });
    return {
      content: [
        { type: "image", data: image.toJPEG(75).toString("base64"), mimeType: "image/jpeg" },
        { type: "text", text: `${tab.title} — ${tab.url}` },
      ],
      isError: false,
    };
  }
}
