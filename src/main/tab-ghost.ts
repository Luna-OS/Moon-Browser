/**
 * What a tab dragged out of the tabs shows on its way: a small window of
 * its own that follows the pointer across the screen (and over other
 * windows) — a card with the tab's picture when it would open in a new
 * window or move into another one, or a highlighted half of the pages when
 * it would open there in a split view.
 *
 * It is a frameless, transparent window that never takes the focus or a
 * click: the drag stays with the tab strip that started it.
 */
import { BrowserWindow, screen, type Session } from "electron";
import type { Rect } from "@shared/types";

export interface GhostLook {
  /** "card": the tab, following the pointer. "zone": where it will open. */
  mode: "card" | "zone";
  title: string;
  favicon: string | null;
  /** A picture of the page (a data: URL), once taken. */
  image: string | null;
  label: string;
  theme: "dark" | "light";
}

export const CARD_WIDTH = 280;
export const CARD_HEIGHT = 214;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  :root { color-scheme: dark; --accent: #c4b5fd; --bg: rgba(24, 20, 52, .94); --text: #f4efe6;
    --muted: rgba(244, 239, 230, .62); --line: rgba(196, 181, 253, .28); }
  :root[data-theme="light"] { color-scheme: light; --accent: #5b4bc4; --bg: rgba(250, 248, 255, .96);
    --text: #1c1733; --muted: rgba(28, 23, 51, .6); --line: rgba(91, 75, 196, .28); }
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent;
    font: 12px system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text);
    user-select: none; cursor: default; }
  .card, .zone { position: absolute; inset: 6px; box-sizing: border-box; border-radius: 12px;
    opacity: 0; transform: scale(.96); transition: opacity .14s ease, transform .16s ease; }
  body[data-mode="card"] .card, body[data-mode="zone"] .zone { opacity: 1; transform: none; }
  .card { background: var(--bg); border: 1px solid var(--line);
    box-shadow: 0 2px 6px rgba(0,0,0,.25); display: flex; flex-direction: column; overflow: hidden;
    transform: rotate(-1.5deg) scale(.96); }
  body[data-mode="card"] .card { transform: rotate(-1.5deg); }
  .head { display: flex; align-items: center; gap: 7px; padding: 8px 10px; min-height: 18px; }
  .head img { width: 16px; height: 16px; flex: none; border-radius: 3px; }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-weight: 600; }
  .shot { flex: 1; margin: 0 8px; border-radius: 7px; background: var(--line) center top / cover no-repeat;
    border: 1px solid var(--line); }
  .label, .zone .label { display: flex; align-items: center; justify-content: center; gap: 6px;
    padding: 7px 10px 8px; color: var(--accent); font-weight: 600; }
  .zone { background: color-mix(in srgb, var(--accent) 24%, transparent);
    border: 2px solid var(--accent); box-shadow: inset 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent); display: flex; align-items: center; justify-content: center; }
  .pill { display: flex; align-items: center; gap: 8px; max-width: 80%; padding: 9px 14px;
    border-radius: 999px; background: var(--bg); border: 1px solid var(--line);
    box-shadow: 0 6px 20px rgba(0,0,0,.25); font-size: 13px; }
  .pill img { width: 16px; height: 16px; border-radius: 3px; }
  .pill .title { font-weight: 500; }
  .pill .label { padding: 0; }
  .arrow { font-size: 14px; }
</style></head><body>
  <div class="card"><div class="head"><img hidden><span class="title"></span></div>
    <div class="shot"></div><div class="label"><span class="arrow">⤴</span><span class="text"></span></div></div>
  <div class="zone"><div class="pill"><img hidden><span class="title"></span>
    <span class="label"><span class="arrow">◧</span><span class="text"></span></span></div></div>
<script>
  window.update = (s) => {
    document.documentElement.dataset.theme = s.theme;
    document.body.dataset.mode = s.mode;
    for (const img of document.querySelectorAll("img")) {
      img.hidden = !s.favicon;
      if (s.favicon && img.getAttribute("src") !== s.favicon) img.src = s.favicon;
    }
    for (const t of document.querySelectorAll(".title")) t.textContent = s.title;
    for (const t of document.querySelectorAll(".text")) t.textContent = s.label;
    document.querySelector(".shot").style.backgroundImage = s.image ? 'url("' + s.image + '")' : "none";
  };
</script></body></html>`;

/** Keeps a favicon only if it is an inline picture or a web address. */
const safeIcon = (icon: string | null) =>
  icon && /^(data:image\/|https?:)/.test(icon) && icon.length < 200_000 ? icon : null;

export class TabGhost {
  private win: BrowserWindow | null = null;
  private ready = false;
  private look: GhostLook | null = null;
  private shown = false;

  constructor(private readonly session: () => Session) {}

  private window(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    this.ready = false;
    const win = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: false,
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      webPreferences: {
        session: this.session(),
        sandbox: true,
        contextIsolation: true,
        javascript: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    // Above the browser windows. Not "on all workspaces": on macOS that
    // briefly turns Luma into a background app, and a window made just then
    // may not come on screen.
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.setIgnoreMouseEvents(true);
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.once("did-finish-load", () => {
      this.ready = true;
      this.apply();
    });
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
    this.win = win;
    return win;
  }

  private apply(): void {
    const win = this.win;
    if (!win || win.isDestroyed() || !this.ready || !this.look) return;
    const look = { ...this.look, favicon: safeIcon(this.look.favicon) };
    void win.webContents
      .executeJavaScript(`window.update(${JSON.stringify(look)})`)
      .catch(() => undefined);
    if (this.shown && !win.isVisible()) win.showInactive();
  }

  /** Shows the ghost with this look, in these bounds (screen coordinates). */
  show(look: GhostLook, bounds: Rect): void {
    const win = this.window();
    this.look = look;
    this.shown = true;
    const b = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(40, Math.round(bounds.width)),
      height: Math.max(40, Math.round(bounds.height)),
    };
    const now = win.getBounds();
    if (now.x !== b.x || now.y !== b.y || now.width !== b.width || now.height !== b.height)
      win.setBounds(b);
    this.apply();
  }

  /** The card's bounds for the pointer at (x, y): just below and right of it, on screen. */
  static cardAt(x: number, y: number): Rect {
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    const width = CARD_WIDTH;
    const height = CARD_HEIGHT;
    return {
      x: Math.min(Math.max(x - 36, area.x), area.x + area.width - width),
      y: Math.min(Math.max(y + 14, area.y), area.y + area.height - height),
      width,
      height,
    };
  }

  /**
   * Gone with the drag: not kept hidden, as a hidden window left over would
   * keep Luma running once its last browser window is closed.
   */
  hide(): void {
    this.shown = false;
    this.look = null;
    this.destroy();
  }

  destroy(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}
