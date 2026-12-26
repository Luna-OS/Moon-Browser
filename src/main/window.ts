/**
 * A browser window: the browser UI (moon://ui) fills the window, and the
 * pages of the visible tab — or the two tabs of a split view — are
 * WebContentsViews laid over the UI's page area.
 */
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  type MenuItemConstructorOptions,
  type Result,
  screen,
  type Session,
  type WebContents,
  WebContentsView,
  type WebPreferences,
} from "electron";
import {
  DIALOG_SCRIM,
  FRAME_COLORS,
  mixColors,
  PAGE_BACKGROUND,
  TAB_STRIP_HEIGHT,
} from "@shared/chrome-colors";
import {
  internalUrl,
  isInternalUrl,
  isNewTabUrl,
  NEWTAB_URL,
  type InternalPage,
} from "@shared/internal";
import {
  INTERNAL_EVENT_CHANNEL,
  UI_CHANNELS,
  type Disposition,
  type GroupAction,
  type OverlaySnapshot,
  type UiCommand,
  type UiEvent,
} from "@shared/ipc";
import {
  clampPanelWidth,
  clampRatio,
  contentArea,
  SIDE_PANEL_WIDTH,
  sidePanelRects,
  splitRects,
  type Insets,
} from "@shared/layout";
import {
  AI_PAGE_URL,
  assistantList,
  defaultAssistant,
  findAssistant,
  MAX_SELECTION,
  pagePrompt,
  type Assistant,
} from "@shared/ai";
import { descendantsOf, folderChoices } from "@shared/bookmarks";
import { type DialogAnswer, DialogQueue, type DialogSpec } from "@shared/dialogs";
import { t } from "@shared/i18n";
import { resolveInput } from "@shared/omnibox";
import { stripTrackingParams } from "@shared/security";
import { withTimeout } from "@shared/timeout";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import QRCode from "qrcode";
import { OPENABLE_FILES } from "@shared/files";
import { TabGhost } from "./tab-ghost";
import {
  cleanGroupTitle,
  GROUP_COLORS,
  groupAfterMove,
  nextGroupColor,
  groupDropIndex,
  groupMoveIndex,
  type GroupColor,
  type TabGroupInfo,
} from "@shared/tab-groups";
import { originOf, protectionSiteOf } from "@shared/sites";
import { asIs } from "./i18n";
import { asksPermissions } from "./permissions";
import type {
  BookmarkFolderChoice,
  FindState,
  Rect,
  Settings,
  SplitState,
  WindowState,
} from "@shared/types";
import { AiChat } from "./ai/chat";
import { askPage } from "./ai/page-tools";
import type { Browser } from "./browser";
import { internalPreload, uiPreload, windowIcon } from "./paths";
import { onScreen, type SavedTabs, type SavedWindow } from "./saved-session";
import { Tab, type TabInit } from "./tab";

/** How long a new window waits for its first frame before it is shown anyway. */
const REVEAL_TIMEOUT = 3000;

/** Whether a window with these bounds covers its whole display (give or take rounding). */
function coversDisplay(bounds: Rect): boolean {
  const display = screen.getDisplayMatching(bounds).bounds;
  const slack = 8;
  return (
    bounds.x <= display.x + slack &&
    bounds.y <= display.y + slack &&
    bounds.x + bounds.width >= display.x + display.width - slack &&
    bounds.y + bounds.height >= display.y + display.height - slack
  );
}

export interface WindowOptions {
  private?: boolean;
  urls?: string[];
  saved?: SavedWindow;
  /** A tab dragged out of another window: it moves in, page and all. */
  adopt?: Tab;
  /** A whole tab group of another window moves in. */
  adoptGroup?: { from: MoonWindow; id: number };
  /** Where the window goes (screen coordinates, DIP). */
  bounds?: Rect;
}

const MAC = process.platform === "darwin";

/** How long a page may take to give its snapshot before a menu opens without it. */
const SNAPSHOT_TIMEOUT = 250;
/** Where the traffic lights go: vertically centred on the tabs (src/renderer/ui/ui.css). */
const TRAFFIC_LIGHTS = { x: 14, y: 23 };
/** Round corners of the pages with the tabs on the side (--mb-card-radius in ui.css). */
const CARD_RADIUS = 10;

/** Addresses the UI may open directly (bookmarks, suggestions). */
export function isOpenableUrl(url: string): boolean {
  return /^(https?|file|moon|view-source):/i.test(url) || url === "about:blank";
}

/** What the side panel holds: one extension's page, or one assistant. */
interface SidePanel {
  view: WebContentsView;
  url: string;
  extensionId: string | null;
  assistant: Assistant | null;
  /** The assistant's site icon, once its page offered one. */
  icon: string | null;
  /** When the person last clicked or typed in it (pop-ups without that are refused). */
  lastGesture: number;
}

/** The isolated world Luma looks for an assistant's message box in. */
const ASSISTANT_WORLD = 1079;

/**
 * Finds the message box of an assistant's page — the last visible text
 * area, editable element or text input — and puts the cursor at its end.
 */
const FOCUS_COMPOSER = `(() => {
  const boxes = [...document.querySelectorAll(
    'textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], ' +
    'input[type="text"], input[type="search"], input:not([type])'
  )].filter((el) => {
    if (el.disabled || el.readOnly || el.getClientRects().length === 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  });
  const box = boxes.at(-1);
  if (!box) return false;
  box.focus();
  if ("value" in box) {
    try { box.setSelectionRange(box.value.length, box.value.length); } catch {}
  } else {
    const range = document.createRange();
    range.selectNodeContents(box);
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  return true;
})()`;

/** How long after a click or key a page may open a window, as for tabs. */
const PANEL_GESTURE_WINDOW = 5_000;

/** Where a tab dragged out of the tabs would go (see dropTargetAt). */
type DropTarget =
  | { kind: "none" }
  | { kind: "new" }
  | { kind: "move"; window: MoonWindow }
  | { kind: "split"; window: MoonWindow; left: boolean };

export class MoonWindow {
  readonly win: BrowserWindow;
  readonly isPrivate: boolean;
  readonly session: Session;
  tabs: Tab[] = [];
  activeId = -1;
  split: SplitState | null = null;
  find: FindState | null = null;
  private findText = "";
  private insets: Insets = { top: TAB_STRIP_HEIGHT + 44, right: 0, bottom: 0, left: 0 };
  /** Views in the window; the ones not needed right now are hidden. */
  private readonly attached = new Set<WebContentsView>();
  private readonly shown = new Set<WebContentsView>();
  private overlayOpen = false;
  private htmlFullscreen: Tab | null = null;
  /** Tab groups; IDs are unique across windows (extensions see them). */
  groups: TabGroupInfo[] = [];
  /**
   * The window's workspaces (none until a second one is made). Only the
   * active one has live tabs; the others are kept as saved tabs, asleep and
   * costing no memory, until they are switched to.
   */
  workspaces: { id: string; name: string; color: GroupColor }[] = [];
  activeWorkspace = "";
  private readonly asideTabs = new Map<string, SavedTabs>();
  private static nextGroupId = 1;
  /** The side panel next to the tabs: an extension's page or an AI assistant. */
  private sidePanel: SidePanel | null = null;
  /** The chat with "Claude (API key)", once it was opened; none in private windows. */
  private aiChat: AiChat | null = null;
  private sidePanelWidth = SIDE_PANEL_WIDTH;
  private fullscreenByPage = false;
  /**
   * A page's fullscreen ended while the window was still on its way into
   * full screen (Linux and macOS finish that later): it leaves again once
   * there, instead of staying without tabs and toolbar.
   */
  private leaveOnEnter = false;
  /**
   * When the window last went into full screen. Electron puts the window
   * into full screen for a page itself, just before Luma hears of the page's
   * fullscreen: that full screen is the page's too, and ends with it.
   */
  private enteredFullscreenAt = 0;
  /** Maximized before it went fullscreen (Windows): maximized again after. */
  private maximizedBeforeFullscreen = false;
  private fullscreenCheck: NodeJS.Timeout | null = null;
  /**
   * macOS: the window is on its way into or out of full screen (an
   * animation into its own Space), and the state asked for meanwhile. A
   * second request during the animation made the window flicker, or stick
   * half way; it waits for the animation to end instead.
   */
  private fullscreenMoving: NodeJS.Timeout | null = null;
  private fullscreenWanted: boolean | null = null;
  private updateScheduled = false;
  private softTimer: NodeJS.Timeout | null = null;
  /** Questions asked in Luma's own dialogs, one at a time. */
  private readonly dialogs = new DialogQueue(() => this.dialogChanged());
  closed = false;
  /** Shown (once); a window is never meant to stay hidden. */
  private revealed = false;

  constructor(
    readonly browser: Browser,
    options: WindowOptions = {},
  ) {
    this.isPrivate = options.private ?? false;
    this.session = this.isPrivate ? browser.privateSession() : browser.normalSession;
    const theme = browser.resolvedTheme();
    const colors = FRAME_COLORS[theme];
    const saved = options.saved?.bounds;
    const bounds =
      options.bounds ??
      (saved &&
        onScreen(
          saved,
          [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((d) => d.workArea),
        ));

    this.win = new BrowserWindow({
      width: bounds?.width ?? 1280,
      height: bounds?.height ?? 820,
      x: bounds?.x,
      y: bounds?.y,
      minWidth: 480,
      minHeight: 320,
      show: false,
      title: "Luma",
      backgroundColor: this.isPrivate ? colors.privateFrame : colors.frame,
      titleBarStyle: "hidden",
      // The window buttons sit in the tab strip: drawn by the system on the
      // right (Windows, Linux), or as the traffic lights on the left
      // (macOS), lined up with the tabs. The tab strip leaves room for them.
      ...(MAC
        ? { trafficLightPosition: TRAFFIC_LIGHTS }
        : {
            titleBarOverlay: {
              color: this.isPrivate ? colors.privateFrame : colors.frame,
              symbolColor: colors.symbols,
              height: TAB_STRIP_HEIGHT,
            },
          }),
      icon: process.platform === "linux" ? windowIcon : undefined,
      autoHideMenuBar: true,
      webPreferences: {
        session: browser.uiSession,
        preload: uiPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        webviewTag: false,
      },
    });
    this.win.setMenu(null);

    const ui = this.win.webContents;
    ui.on("will-navigate", (event) => event.preventDefault());
    ui.setWindowOpenHandler(() => ({ action: "deny" }));
    ui.on("before-input-event", (event, input) => {
      const command = this.browser.shortcut(input, this);
      if (command) {
        event.preventDefault();
        this.command(command);
      }
    });
    // The UI comes back after a crash, but one that keeps crashing (a broken
    // GPU driver, say) must not keep the browser busy: each reload waits
    // longer, and after a few in a row it stays down.
    let crashes = 0;
    let lastCrash = 0;
    ui.on("render-process-gone", () => {
      if (this.closed) return;
      if (Date.now() - lastCrash > 60_000) crashes = 0;
      lastCrash = Date.now();
      if (++crashes > 5) {
        console.error("[moon] the browser UI keeps crashing; not reloading it again");
        return;
      }
      const delay = 250 * 2 ** (crashes - 1);
      setTimeout(() => {
        if (!this.closed && !ui.isDestroyed()) ui.reload();
      }, delay);
    });

    this.win.on("resize", () => {
      this.layout();
      this.checkFullscreenSoon();
    });
    this.win.on("move", () => this.checkFullscreenSoon());
    this.win.on("maximize", () => {
      this.layout();
      this.checkFullscreenSoon();
    });
    this.win.on("unmaximize", () => this.layout());
    this.win.on("enter-full-screen", () => {
      this.enteredFullscreenAt = Date.now();
      if (this.fullscreenSettled()) return;
      if (this.leaveOnEnter && !this.htmlFullscreen) {
        this.leaveOnEnter = false;
        this.setFullScreen(false);
        return;
      }
      this.leaveOnEnter = false;
      this.layout();
      this.update();
    });
    this.win.on("leave-full-screen", () => {
      if (this.fullscreenSettled()) return;
      this.fullscreenByPage = false;
      this.leaveOnEnter = false;
      if (this.maximizedBeforeFullscreen) {
        this.maximizedBeforeFullscreen = false;
        this.win.maximize();
      }
      if (this.htmlFullscreen?.wc)
        this.htmlFullscreen.wc
          .executeJavaScript("document.exitFullscreen?.()", true)
          .catch(() => undefined);
      this.htmlFullscreen = null;
      this.layout();
      this.update();
    });
    this.win.on("focus", () => browser.windowFocused(this));
    this.win.on("app-command", (_event, cmd) => {
      if (cmd === "browser-backward") this.activeTab?.back();
      if (cmd === "browser-forward") this.activeTab?.forward();
    });
    // macOS: swiping between pages with three fingers (if the trackpad is set so).
    this.win.on("swipe", (_event, direction) => {
      if (direction === "right") this.activeTab?.back();
      if (direction === "left") this.activeTab?.forward();
    });
    this.win.on("close", () => browser.windowClosing(this));
    // Windows shuts down or signs out: Luma is ended without quitting.
    if (process.platform === "win32") {
      this.win.on("query-session-end", () => browser.saveNow());
      this.win.on("session-end", () => browser.saveNow());
    }
    this.win.on("closed", () => {
      this.closed = true;
      if (this.fullscreenCheck) clearTimeout(this.fullscreenCheck);
      if (this.fullscreenMoving) clearTimeout(this.fullscreenMoving);
      this.dialogs.dismissAll();
      for (const tab of [...this.tabs]) {
        browser.permissions.cancelTab(tab.id);
        const wc = tab.wc;
        if (wc) {
          browser.unregisterTab(wc.id);
          wc.close();
        }
      }
      this.tabs = [];
      const panel = this.sidePanel;
      this.sidePanel = null;
      if (panel) {
        browser.unregisterPanel(panel.view.webContents.id);
        if (!panel.view.webContents.isDestroyed()) panel.view.webContents.close();
      }
      this.aiChat?.stop();
      browser.windowClosed(this);
    });

    // Shown once its first frame is drawn, so it doesn't flash empty. That
    // frame may never come (the GPU busy with a game, the GPU process
    // restarting, the UI crashing before it drew): then it is shown
    // anyway, a moment later. A window left hidden kept its GPU surface,
    // which Windows' compositor later drew on the desktop as an empty box
    // that let clicks through.
    const reveal = () => {
      clearTimeout(revealTimer);
      if (this.revealed || this.closed || this.win.isDestroyed()) return;
      this.revealed = true;
      if (options.saved?.maximized) this.win.maximize();
      this.win.show();
    };
    const revealTimer = setTimeout(reveal, REVEAL_TIMEOUT);
    this.win.once("ready-to-show", reveal);
    ui.once("render-process-gone", reveal);
    ui.once("did-fail-load", reveal);

    // Tabs: a saved window, some addresses, or one new tab.
    if (options.saved) {
      this.loadTabs(options.saved);
      if (!this.isPrivate && options.saved.workspaces?.length) {
        for (const w of options.saved.workspaces) {
          this.workspaces.push({ id: w.id, name: w.name, color: w.color });
          if (w.id !== options.saved.activeWorkspace) this.asideTabs.set(w.id, w);
        }
        this.activeWorkspace = options.saved.activeWorkspace ?? this.workspaces[0].id;
      }
    } else if (options.adopt?.moveTo(this)) {
      this.tabs.push(options.adopt);
    } else if (options.adoptGroup) {
      const { from, id } = options.adoptGroup;
      const front = from.activeTab?.groupId === id ? from.activeTab : undefined;
      this.receiveGroup(from, id);
      if (front && this.tabs.includes(front)) this.activeId = front.id;
      if (!this.tabs.length) this.tabs.push(new Tab(this, { url: NEWTAB_URL }));
    } else {
      for (const url of options.urls?.length ? options.urls : [NEWTAB_URL]) {
        this.tabs.push(new Tab(this, { url }));
      }
    }
    if (this.activeId < 0) this.activeId = this.tabs[0].id;
    this.dropEmptyGroups();
    // The active tab is never hidden in a collapsed group.
    const activeGroup = this.activeTab?.groupId;
    const g = this.groups.find((x) => x.id === activeGroup);
    if (g) g.collapsed = false;
    this.activeTab?.wake();

    void this.win.loadURL("moon://ui/");
    ui.once("did-finish-load", () => {
      this.update();
      this.layout();
      if (isNewTabUrl(this.activeTab?.url ?? "")) this.focusAddressBar();
    });
  }

  get id(): number {
    return this.win.id;
  }

  get activeTab(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId);
  }

  /** Saved tabs and groups become the window's tabs, asleep (session, workspaces). */
  private loadTabs(saved: SavedTabs): void {
    const groupIds = (saved.groups ?? []).map((g) => {
      const id = MoonWindow.nextGroupId++;
      this.groups.push({ id, title: g.title, color: g.color, collapsed: g.collapsed });
      return id;
    });
    for (const [i, entry] of saved.tabs.entries()) {
      const tab = new Tab(this, {
        groupId:
          entry.group !== undefined && !entry.pinned ? (groupIds[entry.group] ?? null) : null,
        url: entry.url,
        title: entry.title,
        pinned: entry.pinned,
        sleeping: true,
        history: entry.entries?.length
          ? { entries: entry.entries, index: entry.index ?? entry.entries.length - 1 }
          : null,
      });
      this.tabs.push(tab);
      if (i === saved.active) this.activeId = tab.id;
    }
  }

  /** The window's tabs and groups as they would be saved. */
  private savedTabs(): SavedTabs {
    const groups = this.groups.filter((g) => this.tabs.some((t) => t.groupId === g.id));
    return {
      tabs: this.tabs.map((t) => {
        const saved = t.saved();
        const group = groups.findIndex((g) => g.id === t.groupId);
        return group >= 0 ? { ...saved, group } : saved;
      }),
      groups: groups.map((g) => ({ title: g.title, color: g.color, collapsed: g.collapsed })),
      active: Math.max(
        0,
        this.tabs.findIndex((t) => t.id === this.activeId),
      ),
    };
  }

  // ---- Workspaces ----

  /** Shows another workspace: this one's tabs are put aside (saved, asleep). */
  switchWorkspace(id: string): void {
    if (this.isPrivate || id === this.activeWorkspace) return;
    if (!this.workspaces.some((w) => w.id === id)) return;
    this.asideTabs.set(this.activeWorkspace, this.savedTabs());
    this.putTabsAside();
    this.activeWorkspace = id;
    const next = this.asideTabs.get(id);
    this.asideTabs.delete(id);
    if (next?.tabs.length) this.loadTabs(next);
    else this.tabs.push(new Tab(this, { url: NEWTAB_URL }));
    if (!this.tab(this.activeId)) this.activeId = this.tabs[0].id;
    this.dropEmptyGroups();
    this.activate(this.activeId);
    this.browser.saveSessionSoon();
  }

  /** Takes every live tab out of the window, without a trace (switchWorkspace). */
  private putTabsAside(): void {
    const old = this.tabs;
    this.tabs = [];
    this.groups = [];
    this.split = null;
    this.find = null;
    if (this.htmlFullscreen) this.endHtmlFullscreen();
    for (const tab of old) tab.discard();
  }

  /** A new workspace, shown at once; the first one also names the tabs there were. */
  async newWorkspace(): Promise<void> {
    if (this.isPrivate) return;
    const answer = await this.askFull({
      tone: "calm",
      glyph: "folder",
      title: "New workspace",
      message:
        "A set of tabs of its own: school, work, games. Switch between them at the top left.",
      input: { value: "" },
      buttons: [
        { label: "Cancel", style: "secondary" },
        { label: "Create", style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    if (answer.response !== 1) return;
    if (!this.workspaces.length) {
      this.workspaces.push({ id: randomUUID(), name: t("Main"), color: "blue" });
      this.activeWorkspace = this.workspaces[0].id;
    }
    const used = new Set(this.workspaces.map((w) => w.color));
    const color = GROUP_COLORS.find((c) => c !== "grey" && !used.has(c)) ?? "grey";
    const workspace = {
      id: randomUUID(),
      name: cleanWorkspaceName(answer.text) || t("Workspace {0}", this.workspaces.length + 1),
      color,
    };
    this.workspaces.push(workspace);
    this.switchWorkspace(workspace.id);
  }

  async renameWorkspace(id: string): Promise<void> {
    const workspace = this.workspaces.find((w) => w.id === id);
    if (!workspace) return;
    const answer = await this.askFull({
      tone: "calm",
      glyph: "folder",
      title: "Rename workspace",
      input: { value: workspace.name },
      buttons: [
        { label: "Cancel", style: "secondary" },
        { label: "Rename", style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    const name = cleanWorkspaceName(answer.text);
    if (answer.response !== 1 || !name) return;
    workspace.name = name;
    this.update();
    this.browser.saveSessionSoon();
  }

  /** Removes a workspace and its tabs, after asking where there are tabs to lose. */
  async deleteWorkspace(id: string): Promise<void> {
    const workspace = this.workspaces.find((w) => w.id === id);
    if (!workspace || this.workspaces.length < 2) return;
    const count =
      id === this.activeWorkspace ? this.tabs.length : (this.asideTabs.get(id)?.tabs.length ?? 0);
    if (count > 0) {
      const response = await this.ask({
        tone: "warning",
        glyph: "remove",
        eyebrow: workspace.name,
        title: "Delete this workspace?",
        message: `Its ${count} tabs are closed.`,
        buttons: [
          { label: "Cancel", style: "secondary" },
          { label: "Delete", style: "danger" },
        ],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
    }
    if (id === this.activeWorkspace) {
      const other = this.workspaces.find((w) => w.id !== id);
      if (other) this.switchWorkspace(other.id);
    }
    this.asideTabs.delete(id);
    this.workspaces = this.workspaces.filter((w) => w.id !== id);
    // One left: no workspaces to choose from any more.
    if (this.workspaces.length === 1) {
      this.workspaces = [];
      this.activeWorkspace = "";
    }
    this.update();
    this.browser.saveSessionSoon();
  }

  /** Moves a tab into another workspace (kept there asleep). */
  moveTabToWorkspace(tabId: number, id: string): void {
    const tab = this.tab(tabId);
    if (!tab || id === this.activeWorkspace || !this.workspaces.some((w) => w.id === id)) return;
    const aside = this.asideTabs.get(id) ?? { tabs: [], groups: [], active: 0 };
    const { group: _group, ...saved } = tab.saved();
    void _group;
    aside.tabs.push({ ...saved, pinned: false });
    this.asideTabs.set(id, aside);
    if (this.tabs.length === 1) this.openTab();
    this.removeTab(tab);
    tab.discard();
    this.browser.saveSessionSoon();
  }

  tab(id: number): Tab | undefined {
    return this.tabs.find((t) => t.id === id);
  }

  tabPreferences(): WebPreferences {
    return {
      session: this.session,
      preload: internalPreload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Not Node (the pages are sandboxed): the preloads run in embedded
      // frames too, so a click in one — a payment provider's Apple Pay or
      // Google Pay button — counts for the pop-up it opens (web.ts).
      nodeIntegrationInSubFrames: true,
      webviewTag: false,
      safeDialogs: true,
      safeDialogsMessage: "Don't let this page show more dialogs",
      spellcheck: this.browser.settings.spellcheck,
      plugins: true,
      autoplayPolicy: "document-user-activation-required",
      enableWebSQL: false,
      // A page's fullscreen goes through setHtmlFullscreen (on Windows, the
      // window leaves the maximized state first), not Electron's own resize.
      // On macOS, so that only Luma moves the window into full screen: two
      // requests at once (Electron's and Luma's) made it flicker.
      disableHtmlFullscreenWindowResize: process.platform === "win32" || MAC,
    };
  }

  // ---- Tabs ----

  openTab(options: TabInit & { background?: boolean; index?: number } = {}): Tab {
    const tab = new Tab(this, { url: options.url ?? NEWTAB_URL, ...options });
    this.insertTab(tab, options.index);
    if (options.background) this.update();
    else this.activate(tab.id);
    this.browser.saveSessionSoon();
    return tab;
  }

  /** A page the opener created itself (window.open, links with a target). */
  adoptTab(webContents: WebContents, options: { openerId: number | null; url: string }): Tab {
    const tab = new Tab(this, { webContents, openerId: options.openerId, url: options.url });
    this.insertTab(tab);
    this.activate(tab.id, { focusPage: false });
    return tab;
  }

  private insertTab(tab: Tab, index?: number): void {
    const firstUnpinned = this.tabs.findIndex((t) => !t.pinned);
    const minIndex = firstUnpinned < 0 ? this.tabs.length : firstUnpinned;
    // A tab opened from a grouped tab joins its group, like in Chrome.
    const opener = tab.openerId !== null ? this.tab(tab.openerId) : undefined;
    if (tab.groupId === null && opener?.groupId != null && index === undefined)
      tab.groupId = opener.groupId;
    let at = index;
    if (at === undefined && tab.groupId !== null) {
      const last = this.tabs.findLastIndex((t) => t.groupId === tab.groupId);
      if (last >= 0 && !opener) at = last + 1;
    }
    if (at === undefined) {
      const activeIndex = this.tabs.findIndex((t) => t.id === this.activeId);
      if (tab.openerId !== null) {
        // After the opener and the tabs it already opened, like Chrome.
        at = this.tabs.findIndex((t) => t.id === tab.openerId) + 1;
        while (at > 0 && at < this.tabs.length && this.tabs[at].openerId === tab.openerId) at++;
      } else if (this.browser.settings.openTabsNextToActive && activeIndex >= 0) {
        at = activeIndex + 1;
      } else {
        at = this.tabs.length;
      }
    }
    const place = Math.max(minIndex, Math.min(this.tabs.length, at));
    this.tabs.splice(place, 0, tab);
    // Landing inside another group (or leaving its own) follows the group rules.
    tab.groupId = groupAfterMove(
      this.tabs.map((t) => t.groupId),
      place,
    );
    this.dropEmptyGroups();
  }

  activate(id: number, options: { focusPage?: boolean } = {}): void {
    const tab = this.tab(id);
    if (!tab) return;
    const previous = this.activeTab;
    if (previous) previous.lastActive = Date.now();
    // Showing a tab of a collapsed group opens the group.
    const group = this.groups.find((g) => g.id === tab.groupId);
    if (group?.collapsed) group.collapsed = false;
    this.activeId = tab.id;
    tab.lastActive = Date.now();
    // Another tab comes to the front (a link's new tab, Ctrl+T, the
    // assistant) while a page is in full screen: that ends, or the page
    // would stay over everything, tabs and toolbar included.
    if (this.htmlFullscreen && this.htmlFullscreen !== tab) this.endHtmlFullscreen();
    for (const t of this.visibleTabs()) {
      t.wake();
      t.pageInfoForShowing();
    }
    if (tab.wc) this.browser.extensions.selectTab(tab.wc);
    this.refreshSidePanel();
    if (this.find && this.find.tabId !== tab.id) this.stopFind();
    this.layout();
    this.update();
    if (isNewTabUrl(tab.url)) this.focusAddressBar();
    else if (options.focusPage !== false) tab.focus();
  }

  /** Called by a tab once it is gone. */
  removeTab(tab: Tab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    this.dropEmptyGroups();
    this.browser.permissions.cancelTab(tab.id);
    let next: Tab | undefined;
    if (this.split && (this.split.leftId === tab.id || this.split.rightId === tab.id)) {
      const other = this.split.leftId === tab.id ? this.split.rightId : this.split.leftId;
      this.split = null;
      if (this.activeId === tab.id) next = this.tab(other);
    }
    if (this.find?.tabId === tab.id) this.find = null;
    if (this.htmlFullscreen === tab) this.setHtmlFullscreen(tab, false);
    if (this.closed) return;
    if (this.tabs.length === 0) {
      this.win.close();
      return;
    }
    if (this.activeId === tab.id) {
      const opener = tab.openerId !== null ? this.tab(tab.openerId) : undefined;
      next ??= opener ?? this.tabs[Math.min(index, this.tabs.length - 1)];
      this.activate(next.id);
    } else {
      this.layout();
      this.update();
    }
    this.browser.saveSessionSoon();
  }

  moveTab(id: number, index: number): void {
    const from = this.tabs.findIndex((t) => t.id === id);
    if (from < 0) return;
    const [tab] = this.tabs.splice(from, 1);
    const pinnedCount = this.tabs.filter((t) => t.pinned).length;
    const to = tab.pinned
      ? Math.max(0, Math.min(pinnedCount, index))
      : Math.max(pinnedCount, Math.min(this.tabs.length, index));
    this.tabs.splice(to, 0, tab);
    const before = tab.groupId;
    tab.groupId = tab.pinned
      ? null
      : groupAfterMove(
          this.tabs.map((t) => t.groupId),
          to,
        );
    if (tab.groupId !== before) this.groupsChanged(before, tab.groupId);
    this.dropEmptyGroups();
    this.update();
    this.browser.saveSessionSoon();
  }

  private togglePin(tab: Tab): void {
    tab.pinned = !tab.pinned;
    // Pinned tabs sit at the start, outside any group.
    if (tab.pinned && tab.groupId !== null) {
      const was = tab.groupId;
      tab.groupId = null;
      this.groupsChanged(was, null);
    }
    const others = this.tabs.filter((t) => t !== tab);
    const pinnedCount = others.filter((t) => t.pinned).length;
    others.splice(pinnedCount, 0, tab);
    this.tabs = others;
    this.update();
    this.browser.saveSessionSoon();
  }

  visibleTabs(): Tab[] {
    const active = this.activeTab;
    if (!active) return [];
    const split = this.split;
    if (split && (split.leftId === active.id || split.rightId === active.id)) {
      const left = this.tab(split.leftId);
      const right = this.tab(split.rightId);
      if (left && right) return [left, right];
    }
    return [active];
  }

  isVisible(tab: Tab): boolean {
    return (
      !this.closed &&
      this.win.isVisible() &&
      !this.win.isMinimized() &&
      this.visibleTabs().includes(tab)
    );
  }

  // ---- Layout ----

  /** Tabs and toolbar are hidden: full screen (on macOS only a page's own). */
  private chromeHidden(): boolean {
    return this.win.isFullScreen() && (!MAC || this.htmlFullscreen !== null);
  }

  /** Where the pages were laid out last (window coordinates). */
  private pages: Rect = { x: 0, y: 0, width: 0, height: 0 };

  /** Where the pages are on screen. */
  pagesOnScreen(): Rect {
    const content = this.win.getContentBounds();
    return { ...this.pages, x: content.x + this.pages.x, y: content.y + this.pages.y };
  }

  /** The corners each page's view was last given. */
  private readonly radii = new WeakMap<WebContentsView, number>();

  layout(): void {
    if (this.closed || this.win.isDestroyed()) return;
    const [width, height] = this.win.getContentSize();
    const wanted = new Map<WebContentsView, Rect>();
    if (!this.overlayOpen) {
      const full = this.htmlFullscreen;
      // Over everything only while the window really is in full screen and
      // the page is the one in front: never over the tabs of a normal window.
      if (full?.view && !full.crashed && this.win.isFullScreen() && full === this.activeTab) {
        wanted.set(full.view, { x: 0, y: 0, width, height });
      } else {
        let area = contentArea(width, height, this.insets);
        if (this.sidePanel) {
          const rects = sidePanelRects(area, this.sidePanelWidth);
          wanted.set(this.sidePanel.view, rects.view);
          area = rects.pages;
        }
        this.pages = area;
        const visible = this.visibleTabs();
        const rects =
          visible.length === 2 && this.split ? splitRects(area, this.split.ratio) : [area];
        visible.forEach((tab, i) => {
          if (tab.view && !tab.crashed && !tab.error) wanted.set(tab.view, rects[i]);
        });
      }
    }
    // Hidden rather than taken out of the window: a page taken out and put
    // back (switching tabs, closing a menu) stays blank on some systems.
    for (const view of this.attached) {
      if (!wanted.has(view) && this.shown.delete(view)) view.setVisible(false);
    }
    // With the tabs on the side, pages are cards with round corners.
    const radius = this.browser.settings.verticalTabs && !this.chromeHidden() ? CARD_RADIUS : 0;
    for (const [view, rect] of wanted) {
      if (!this.attached.has(view)) {
        this.win.contentView.addChildView(view);
        this.attached.add(view);
      }
      view.setBounds(rect);
      if ((this.radii.get(view) ?? 0) !== radius) {
        view.setBorderRadius(radius);
        this.radii.set(view, radius);
      }
      if (!this.shown.has(view)) {
        view.setVisible(true);
        this.shown.add(view);
      }
    }
  }

  // ---- Tab groups ----

  group(id: number | null): TabGroupInfo | undefined {
    return id === null ? undefined : this.groups.find((g) => g.id === id);
  }

  /**
   * Puts tabs into a group — an existing one, or a new one — and moves them
   * next to its other tabs. Returns the group's ID.
   */
  groupTabs(tabs: Tab[], groupId?: number, title = ""): number {
    let group = groupId !== undefined ? this.group(groupId) : undefined;
    const created = !group;
    if (!group) {
      group = {
        id: MoonWindow.nextGroupId++,
        title: cleanGroupTitle(title),
        color: nextGroupColor(this.groups.map((g) => g.color)),
        collapsed: false,
      };
      this.groups.push(group);
    }
    const moving = this.tabs.filter((t) => tabs.includes(t));
    const olds = new Set(moving.map((t) => t.groupId));
    for (const t of moving) {
      t.pinned = false;
      t.groupId = group.id;
    }
    // Keep the group in one piece: gather its tabs where it starts (or
    // where the first of the new tabs is), in their current order.
    const members = this.tabs.filter((t) => t.groupId === group.id);
    const firstAt = this.tabs.findIndex((t) => t.groupId === group.id);
    const rest = this.tabs.filter((t) => t.groupId !== group.id);
    const insertAt = rest.filter((t) => this.tabs.indexOf(t) < firstAt).length;
    rest.splice(insertAt, 0, ...members);
    // Pinned tabs stay first (grouped tabs are never pinned).
    this.tabs = [...rest.filter((t) => t.pinned), ...rest.filter((t) => !t.pinned)];
    group.collapsed = false;
    for (const old of olds) if (old !== null && old !== group.id) this.groupsChanged(old, null);
    this.dropEmptyGroups();
    this.browser.extensions.groupChanged(created ? "onCreated" : "onUpdated", this, group);
    this.update();
    this.browser.saveSessionSoon();
    return group.id;
  }

  /** Takes tabs out of their groups; they stay right after the group. */
  ungroupTabs(tabs: Tab[]): void {
    for (const tab of tabs) {
      const was = tab.groupId;
      if (was === null) continue;
      const lastOfGroup = this.tabs.findLastIndex((t) => t.groupId === was);
      tab.groupId = null;
      const from = this.tabs.indexOf(tab);
      if (from >= 0 && from < lastOfGroup) {
        this.tabs.splice(from, 1);
        this.tabs.splice(lastOfGroup, 0, tab);
      }
      this.groupsChanged(was, null);
    }
    this.dropEmptyGroups();
    this.update();
    this.browser.saveSessionSoon();
  }

  /**
   * Moves a whole group so that its first tab ends up at `index` among the
   * other tabs (-1: the end). Dragged in the tab strip (`snap`), a place
   * among the pinned tabs or inside another group moves on to the nearest
   * allowed one; for chrome.tabGroups.move it is an error, as in Chrome.
   */
  moveGroup(id: number, index: number, snap: boolean): TabGroupInfo {
    const group = this.group(id);
    const members = this.tabs.filter((t) => t.groupId === id);
    if (!group || !members.length) throw new Error(`No group with id: ${id}.`);
    const rest = this.tabs.filter((t) => t.groupId !== id);
    const groups = rest.map((t) => t.groupId);
    const pinned = rest.filter((t) => t.pinned).length;
    const at = snap ? groupDropIndex(groups, pinned, index) : groupMoveIndex(groups, pinned, index);
    if (at === null)
      throw new Error(
        "Cannot move the group to an index among pinned tabs or inside another group.",
      );
    rest.splice(at, 0, ...members);
    const moved = rest.some((t, i) => t !== this.tabs[i]);
    this.tabs = rest;
    if (moved) {
      this.browser.extensions.groupChanged("onMoved", this, group);
      this.update();
      this.browser.saveSessionSoon();
    }
    return group;
  }

  /**
   * A group of another window moves into this one: its tabs, pages and all,
   * with its name and colour. `index` is as for moveGroup. A tab whose page
   * is asking something stays behind. Null if nothing can move.
   */
  receiveGroup(from: MoonWindow, id: number, index = -1): TabGroupInfo | null {
    const group = from.group(id);
    if (!group || from === this || from.isPrivate !== this.isPrivate) return null;
    const groups = this.tabs.map((t) => t.groupId);
    const at = groupMoveIndex(groups, this.tabs.filter((t) => t.pinned).length, index);
    if (at === null)
      throw new Error(
        "Cannot move the group to an index among pinned tabs or inside another group.",
      );
    const members = from.tabs.filter((t) => t.groupId === id);
    if (!members.some((t) => t.movable)) return null;
    const moving = { ...group };
    // The tab in front goes last: the others would each come to the front
    // (and wake up) for a moment as the one before them leaves.
    const front = from.activeTab;
    const gone = new Set<Tab>();
    for (const tab of [
      ...members.filter((t) => t !== front),
      ...members.filter((t) => t === front),
    ])
      if (tab.moveTo(this)) gone.add(tab);
    if (from.group(id)) moving.id = MoonWindow.nextGroupId++; // some stayed behind
    this.groups.push(moving);
    const arrived = members.filter((t) => gone.has(t));
    for (const tab of arrived) tab.groupId = moving.id;
    this.tabs.splice(at, 0, ...arrived);
    this.browser.extensions.groupChanged("onCreated", this, moving);
    if (this.activeId >= 0) {
      this.layout();
      this.update();
    }
    this.browser.saveSessionSoon();
    return moving;
  }

  updateGroup(
    id: number,
    patch: { title?: string; color?: GroupColor; collapsed?: boolean },
  ): TabGroupInfo | undefined {
    const group = this.group(id);
    if (!group) return undefined;
    if (patch.title !== undefined) group.title = cleanGroupTitle(patch.title);
    if (patch.color !== undefined) group.color = patch.color;
    if (patch.collapsed !== undefined && patch.collapsed !== group.collapsed) {
      group.collapsed = patch.collapsed;
      // A collapsed group hides its tabs: show a tab outside it instead.
      if (group.collapsed && this.activeTab?.groupId === id) {
        const index = this.tabs.findIndex((t) => t.id === this.activeId);
        const outside =
          this.tabs.slice(index).find((t) => t.groupId !== id) ??
          [...this.tabs.slice(0, index)].reverse().find((t) => t.groupId !== id);
        if (outside) this.activate(outside.id);
        else this.openTab();
      }
    }
    this.browser.extensions.groupChanged("onUpdated", this, group);
    this.update();
    this.browser.saveSessionSoon();
    return group;
  }

  private groupAction(id: number, action: GroupAction): void {
    const members = this.tabs.filter((t) => t.groupId === id);
    if (!members.length) return;
    if (action === "newTab") {
      const last = this.tabs.lastIndexOf(members[members.length - 1]);
      this.openTab({ index: last + 1, groupId: id });
    } else if (action === "ungroup") {
      this.ungroupTabs(members);
    } else if (action === "newWindow") {
      if (members.length === this.tabs.length || !members.some((t) => t.movable)) return;
      const { x, y, width, height } = this.win.getBounds();
      this.browser.createWindow({
        private: this.isPrivate,
        adoptGroup: { from: this, id },
        bounds: { x: x + 40, y: y + 40, width, height },
      });
    } else {
      members.forEach((t) => t.close());
    }
  }

  /** Called when a tab joins or leaves a group through a move. */
  private groupsChanged(from: number | null, to: number | null): void {
    for (const id of [from, to]) {
      const group = this.group(id);
      if (group) this.browser.extensions.groupChanged("onUpdated", this, group);
    }
  }

  /** Groups without tabs are gone. */
  private dropEmptyGroups(): void {
    const empty = this.groups.filter((g) => !this.tabs.some((t) => t.groupId === g.id));
    if (!empty.length) return;
    this.groups = this.groups.filter((g) => !empty.includes(g));
    for (const g of empty) this.browser.extensions.groupChanged("onRemoved", this, g);
  }

  // ---- Side panel ----

  /** Shows an extension's side panel (chrome.sidePanel); false if it has none. */
  openSidePanel(extensionId: string): boolean {
    if (this.isPrivate || this.closed) return false;
    const url = this.browser.extensions.panelUrl(extensionId, this.activeTab?.wc?.id);
    if (!url) return false;
    if (this.sidePanel?.extensionId === extensionId) return true;
    // One panel at a time: an assistant on show gives way.
    this.closeSidePanel();
    const view = new WebContentsView({
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        safeDialogs: true,
      },
    });
    view.setBackgroundColor("#ffffff");
    const wc = view.webContents;
    // The panel shows the extension's pages; links to the web open as tabs.
    wc.setWindowOpenHandler(({ url: target }) => {
      if (/^(https?|chrome-extension):/i.test(target)) this.openTab({ url: target });
      return { action: "deny" };
    });
    wc.on("will-frame-navigate", (details) => {
      if (!details.isMainFrame || details.url.startsWith(`chrome-extension://${extensionId}/`))
        return;
      details.preventDefault();
      if (/^https?:/i.test(details.url)) this.openTab({ url: details.url });
    });
    wc.on("render-process-gone", () => this.closeSidePanel(extensionId));
    this.sidePanel = { extensionId, url, view, assistant: null, icon: null, lastGesture: 0 };
    wc.loadURL(url).catch(() => undefined);
    this.browser.extensions.panelOpened(this, extensionId, url);
    this.layout();
    this.update();
    return true;
  }

  closeSidePanel(extensionId?: string): void {
    const panel = this.sidePanel;
    if (!panel || (extensionId && panel.extensionId !== extensionId)) return;
    this.sidePanel = null;
    this.detach(panel.view);
    this.browser.unregisterPanel(panel.view.webContents.id);
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.close();
    if (panel.extensionId) this.browser.extensions.panelClosed(this, panel.extensionId, panel.url);
    if (this.closed) return;
    this.layout();
    this.update();
    // The keyboard goes back to the page it was taken from.
    if (panel.assistant) this.activeTab?.focus();
  }

  toggleSidePanel(extensionId: string): void {
    if (this.sidePanel?.extensionId === extensionId) this.closeSidePanel();
    else this.openSidePanel(extensionId);
  }

  /** Follows chrome.sidePanel.setOptions: another page for this tab, or none. */
  refreshSidePanel(): void {
    const panel = this.sidePanel;
    if (!panel?.extensionId) return;
    const url = this.browser.extensions.panelUrl(panel.extensionId, this.activeTab?.wc?.id);
    if (!url) this.closeSidePanel();
    else if (url !== panel.url) {
      panel.url = url;
      panel.view.webContents.loadURL(url).catch(() => undefined);
    }
  }

  // ---- Luma AI: an assistant in the side panel ----

  /**
   * Shows an assistant in the side panel: the given one, or the one chosen
   * in Settings. A web assistant is its own website, loaded in this
   * window's session like a tab — a sign-in there is the same one the tabs
   * have. "Claude (API key)" is Luma's chat page.
   */
  openAssistant(id?: string): boolean {
    if (this.closed) return false;
    const settings = this.browser.settings;
    const assistant =
      (id ? findAssistant(id, settings.aiAssistants, this.isPrivate) : null) ??
      defaultAssistant(settings.aiAssistant, settings.aiAssistants, this.isPrivate);
    if (this.sidePanel?.assistant?.id === assistant.id) {
      this.sidePanel.view.webContents.focus();
      return true;
    }
    this.closeSidePanel();

    const api = assistant.kind === "api";
    const view = new WebContentsView({
      webPreferences: {
        ...this.tabPreferences(),
        // Only Luma's own chat page gets the internal page API.
        preload: api ? internalPreload : undefined,
      },
    });
    view.setBackgroundColor(api ? PAGE_BACKGROUND[this.browser.resolvedTheme()] : "#ffffff");
    const wc = view.webContents;
    const panel: SidePanel = {
      view,
      url: assistant.url,
      extensionId: null,
      assistant,
      icon: null,
      lastGesture: 0,
    };

    // Browser shortcuts work with the keyboard in the panel too.
    wc.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" || input.type === "rawKeyDown") panel.lastGesture = Date.now();
      const command = this.browser.shortcut(input, this);
      if (command) {
        event.preventDefault();
        this.command(command);
      }
    });
    wc.on("input-event", (_event, input) => {
      if (input.type === "mouseDown" || input.type === "touchStart" || input.type === "gestureTap")
        panel.lastGesture = Date.now();
    });
    wc.on("render-process-gone", () => {
      if (this.sidePanel === panel) this.closeSidePanel();
    });

    if (api) {
      // The chat page stays the chat page; its links open as tabs.
      wc.on("will-navigate", (event) => event.preventDefault());
      wc.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url)) this.openTab({ url });
        return { action: "deny" };
      });
    } else {
      this.wireWebAssistant(panel);
    }

    this.sidePanel = panel;
    this.browser.registerPanel(wc.id, this);
    wc.loadURL(assistant.url).catch(() => undefined);
    this.layout();
    this.update();
    wc.focus();
    return true;
  }

  /**
   * A web assistant behaves like a page in a tab: it may go wherever its
   * sign-in sends it (redirects to the identity provider and back stay in
   * the panel), and the windows it opens — "Continue with Google", a link
   * to a source — become tabs. Opened by the page's script, such a tab keeps
   * its tie to the panel (window.opener), which sign-in pop-ups need to
   * report back.
   */
  private wireWebAssistant(panel: SidePanel): void {
    const wc = panel.view.webContents;
    // Never to Luma's own pages, as for tabs.
    wc.on("will-frame-navigate", (details) => {
      if (isInternalUrl(details.url)) details.preventDefault();
    });
    wc.on("will-redirect", (details) => {
      if (isInternalUrl(details.url)) details.preventDefault();
    });
    wc.setWindowOpenHandler((details) => {
      const { url, disposition } = details;
      if (!/^(https?|about|blob):/i.test(url)) return { action: "deny" };
      // A link opened in a new tab (target=_blank, a middle click): a tab of its own.
      if (disposition === "background-tab" || disposition === "foreground-tab") {
        if (/^https?:/i.test(url))
          this.openTab({ url, background: disposition === "background-tab" });
        return { action: "deny" };
      }
      // A window the page opens by itself, without a click or key: refused.
      if (Date.now() - panel.lastGesture > PANEL_GESTURE_WINDOW) return { action: "deny" };
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: (options) => {
          const child = (options as { webContents?: WebContents }).webContents;
          const tab = child ? this.adoptTab(child, { openerId: null, url }) : this.openTab({ url });
          return tab.wc!;
        },
      };
    });
    wc.on("page-favicon-updated", (_event, icons) => {
      const icon = icons.find((i) => /^https?:/i.test(i) && i.length <= 2048) ?? null;
      if (icon === panel.icon) return;
      panel.icon = icon;
      this.update();
    });
    // The essentials of a right-click: editing, and links as tabs.
    wc.on("context-menu", (_event, params) => {
      const items: MenuItemConstructorOptions[] = [];
      if (/^https?:/i.test(params.linkURL)) {
        items.push(
          { label: "Open link in new tab", click: () => this.openTab({ url: params.linkURL }) },
          { label: "Copy link address", click: () => void clipboard.writeText(params.linkURL) },
          { type: "separator" },
        );
      }
      if (params.isEditable) {
        items.push(
          { role: "cut", enabled: params.editFlags.canCut },
          { role: "copy", enabled: params.editFlags.canCopy },
          { role: "paste", enabled: params.editFlags.canPaste },
          { role: "selectAll" },
        );
      } else if (params.selectionText.trim()) {
        items.push({ role: "copy" });
      }
      while (items.at(-1)?.type === "separator") items.pop();
      if (items.length) Menu.buildFromTemplate(items).popup({ window: this.win });
    });
  }

  /** The toolbar button and its shortcut: the assistant panel, on and off. */
  toggleAssistant(): void {
    if (this.sidePanel?.assistant) this.closeSidePanel();
    else this.openAssistant();
  }

  /** The assistant a page is the panel of, for the checks of who is calling. */
  assistantPanel(webContentsId: number): Assistant | null {
    const panel = this.sidePanel;
    return panel?.assistant && panel.view.webContents.id === webContentsId ? panel.assistant : null;
  }

  /**
   * Puts the page on show into the assistant's message box: its title and
   * address, and the selected text if there is some. The text is inserted
   * the way typing is, into the last visible text box of the assistant's
   * page; sending it is left to the person.
   */
  async sendPageToAssistant(): Promise<boolean> {
    const tab = this.activeTab;
    if (!tab) return false;
    if (!this.sidePanel?.assistant && !this.openAssistant()) return false;
    const panel = this.sidePanel;
    if (!panel?.assistant) return false;
    // Of Luma's own pages, only what the tab strip shows anyway.
    let selection = "";
    if (/^https?:/i.test(tab.url)) {
      const reply = await askPage(tab, { op: "selection", max: MAX_SELECTION + 1 });
      if (reply.ok) selection = reply.text ?? "";
    }
    const text = pagePrompt({ title: tab.title, url: tab.url, selection });
    const wc = panel.view.webContents;
    // A page still loading (the panel was just opened) gets a moment.
    for (let tries = 0; tries < 40; tries++) {
      if (this.sidePanel !== panel || wc.isDestroyed()) return false;
      const found: unknown = await wc
        .executeJavaScriptInIsolatedWorld(ASSISTANT_WORLD, [{ code: FOCUS_COMPOSER }])
        .catch(() => false);
      if (found === true) {
        wc.focus();
        await wc.insertText(text);
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return false;
  }

  /** The chat with "Claude (API key)" of this window; none in private windows. */
  assistantChat(): AiChat | null {
    if (this.isPrivate || this.closed) return null;
    this.aiChat ??= new AiChat(this, this.browser.aiKey, () => this.notifyAi());
    return this.aiChat;
  }

  /** Tells this window's chat pages that the chat changed. */
  notifyAi(): void {
    if (this.closed) return;
    const panel = this.sidePanel;
    const pages = this.tabs.map((t) => t.wc);
    if (panel?.assistant?.kind === "api") pages.push(panel.view.webContents);
    for (const wc of pages) {
      if (wc && !wc.isDestroyed() && wc.getURL().startsWith(AI_PAGE_URL))
        wc.send(INTERNAL_EVENT_CHANNEL, "ai");
    }
  }

  /** Takes a view out of the window for good (its page closed or went to sleep). */
  detach(view: WebContentsView): void {
    this.shown.delete(view);
    if (!this.attached.delete(view)) return;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
  }

  setHtmlFullscreen(tab: Tab, on: boolean): void {
    if (on) {
      this.htmlFullscreen = tab;
      this.leaveOnEnter = false;
      if (!this.win.isFullScreen()) {
        this.fullscreenByPage = true;
        this.setFullScreen(true);
      } else if (Date.now() - this.enteredFullscreenAt < 1000) {
        this.fullscreenByPage = true;
      }
    } else if (this.htmlFullscreen === tab) {
      this.htmlFullscreen = null;
      if (this.fullscreenByPage) {
        if (this.win.isFullScreen()) this.setFullScreen(false);
        else this.leaveOnEnter = true;
      }
      this.fullscreenByPage = false;
    }
    this.layout();
    this.update();
  }

  /**
   * A window that should be on screen but isn't (neither shown nor
   * minimized, after its moment to be shown): shown. Looked at when the
   * GPU process restarts or the displays change, as a safety net.
   */
  ensureOnScreen(): void {
    if (this.closed || this.win.isDestroyed() || !this.revealed) return;
    if (!this.win.isVisible() && !this.win.isMinimized()) this.win.show();
  }

  /** Ends a page's full screen from the browser's side: the page is told, too. */
  private endHtmlFullscreen(): void {
    const tab = this.htmlFullscreen;
    if (!tab) return;
    tab.wc?.executeJavaScript("document.exitFullscreen?.()", true).catch(() => undefined);
    this.setHtmlFullscreen(tab, false);
  }

  /**
   * Windows: a window counted as in full screen that doesn't cover its
   * display any more (maximized, snapped or moved by the system or by
   * another program) would stay without tabs and toolbar. It leaves full
   * screen properly instead. Looked at a moment after the window changed,
   * once it has settled.
   */
  private checkFullscreenSoon(): void {
    if ((process.platform !== "win32" && !MAC) || this.fullscreenCheck) return;
    this.fullscreenCheck = setTimeout(() => {
      this.fullscreenCheck = null;
      if (this.closed || this.win.isDestroyed() || !this.win.isFullScreen()) return;
      // macOS: not while the window is still on its way into full screen.
      if (MAC && (this.fullscreenMoving || Date.now() - this.enteredFullscreenAt < 2000)) return;
      if (this.win.isMinimized() || coversDisplay(this.win.getBounds())) return;
      this.endHtmlFullscreen();
      if (this.win.isFullScreen()) this.setFullScreen(false);
    }, 700);
  }

  /**
   * Fullscreen over the whole display. On Windows a maximized window stays
   * maximized underneath, and Windows moves maximized windows into the work
   * area whenever that changes, as when a bar at the screen's edge (a custom
   * taskbar) claims its space: the fullscreen window ended up under the bar.
   * So it leaves the maximized state first and gets it back afterwards.
   */
  private setFullScreen(on: boolean): void {
    if (MAC) {
      if (this.fullscreenMoving) {
        this.fullscreenWanted = on;
        return;
      }
      if (this.win.isFullScreen() === on) return;
      this.fullscreenWanted = null;
      // The animation's end is "enter-full-screen" or "leave-full-screen";
      // should neither come (a display gone meanwhile), it counts as over.
      this.fullscreenMoving = setTimeout(() => this.fullscreenSettled(), 2500);
    }
    if (on && process.platform === "win32" && this.win.isMaximized()) {
      this.maximizedBeforeFullscreen = true;
      this.win.unmaximize();
    }
    this.win.setFullScreen(on);
  }

  /**
   * macOS: the animation into or out of full screen is over. A state asked
   * for meanwhile that differs from where the window ended up comes now;
   * true then (the event that ended the animation has nothing more to do).
   */
  private fullscreenSettled(): boolean {
    if (!MAC || !this.fullscreenMoving) return false;
    clearTimeout(this.fullscreenMoving);
    this.fullscreenMoving = null;
    const wanted = this.fullscreenWanted;
    this.fullscreenWanted = null;
    if (wanted === null || this.win.isDestroyed() || wanted === this.win.isFullScreen())
      return false;
    this.setFullScreen(wanted);
    return true;
  }

  async openOverlay(): Promise<OverlaySnapshot[]> {
    // Both halves of a split view at once; a still picture behind a menu
    // needs no more than a medium JPEG quality.
    const shots = await Promise.all(
      [...this.shown].map(async (view): Promise<OverlaySnapshot | null> => {
        try {
          // A page that hasn't painted yet (the blank tab a download link
          // opens) may never answer: then no snapshot, rather than a menu or
          // a question stuck behind the page.
          const image = await withTimeout(view.webContents.capturePage(), SNAPSHOT_TIMEOUT, null);
          if (!image || image.isEmpty()) return null;
          return {
            rect: view.getBounds(),
            dataUrl: `data:image/jpeg;base64,${image.toJPEG(75).toString("base64")}`,
          };
        } catch {
          // No snapshot: the page area just shows the background meanwhile.
          return null;
        }
      }),
    );
    return shots.filter((shot) => shot !== null);
  }

  overlayReady(): void {
    this.overlayOpen = true;
    this.layout();
  }

  closeOverlay(): void {
    this.overlayOpen = false;
    this.layout();
  }

  // ---- State for the UI ----

  update(): void {
    if (this.updateScheduled || this.closed) return;
    this.updateScheduled = true;
    setImmediate(() => {
      this.updateScheduled = false;
      if (this.closed || this.win.isDestroyed()) return;
      // This state covers whatever an updateSoon() was waiting to send.
      if (this.softTimer) clearTimeout(this.softTimer);
      this.softTimer = null;
      this.win.webContents.send(UI_CHANNELS.state, this.state());
      const title = this.activeTab?.info().title;
      this.win.setTitle(title ? `${title} – Luma${this.isPrivate ? " (Private)" : ""}` : "Luma");
    });
  }

  /** For frequent, unimportant changes (blocked-request counters, tabs in the background). */
  updateSoon(): void {
    if (this.softTimer) return;
    this.softTimer = setTimeout(() => {
      this.softTimer = null;
      this.update();
    }, 300);
  }

  /**
   * Asks in a Moon dialog over the window (pages step aside meanwhile); the
   * answer is the chosen button's index.
   */
  ask(spec: DialogSpec): Promise<number> {
    if (this.closed) return Promise.resolve(spec.cancelId);
    return this.dialogs.ask(spec);
  }

  /** Like ask(), with the text field's value and the checkbox. */
  askFull(spec: DialogSpec, signal?: AbortSignal): Promise<DialogAnswer> {
    if (this.closed)
      return Promise.resolve({ response: spec.cancelId, text: null, checked: false });
    return this.dialogs.askFull(spec, signal);
  }

  private dialogChanged(): void {
    if (this.closed) return;
    this.paintTitleBar();
    this.update();
    if (!this.dialogs.current()) return;
    // Menus make way, and the keys (Enter, Escape) go to the dialog.
    this.send({ type: "closePopovers" });
    if (this.win.isMinimized()) this.win.restore();
    this.win.focus();
    this.win.webContents.focus();
  }

  /** A short message in the address bar ("Saved to your reading list."). */
  notify(text: string): void {
    this.send({ type: "notice", text });
  }

  send(event: UiEvent): void {
    if (!this.closed) this.win.webContents.send(UI_CHANNELS.event, event);
  }

  state(): WindowState {
    const settings = this.browser.settings;
    const active = this.activeTab;
    const site = active ? protectionSiteOf(active.url) : null;
    const tabIds = new Set(this.tabs.map((t) => t.id));
    const current = active ? this.browser.profile.bookmarkFor(active.url) : undefined;
    const split =
      this.split && tabIds.has(this.split.leftId) && tabIds.has(this.split.rightId)
        ? this.split
        : null;
    return {
      windowId: this.id,
      private: this.isPrivate,
      platform: process.platform,
      tabs: this.tabs.map((t) => t.info()),
      activeId: this.activeId,
      split,
      prompts: this.browser.permissions.prompts(tabIds),
      passwordPrompts: this.browser.passwords.prompts(tabIds),
      find: this.find,
      downloads: this.browser.downloads.recent(this.isPrivate),
      bookmarked: !!current,
      currentBookmark: current ?? null,
      bookmarksBar: settings.showBookmarksBar
        ? this.browser.profile.bookmarkChildren(null).slice(0, 100)
        : [],
      protection: {
        adblock: settings.adblock,
        siteAllowed: !!site && settings.protectionAllowlist.includes(site),
        site: site ?? "",
        hidden: site ? this.browser.hidden.list(site, this.isPrivate).length : 0,
      },
      media: this.browser.media(this.isPrivate),
      site:
        active && asksPermissions(originOf(active.url))
          ? {
              origin: originOf(active.url),
              permissions: this.browser.permissions.site(originOf(active.url), this.isPrivate),
              blocked: this.browser.permissions.blockedIn(active.id),
            }
          : null,
      theme: this.browser.resolvedTheme(),
      language: this.browser.language(),
      showHomeButton: settings.showHomeButton,
      showBookmarksBar: settings.showBookmarksBar,
      verticalTabs: settings.verticalTabs,
      sidebarCollapsed: settings.sidebarCollapsed,
      sidebarRight: settings.sidebarRight,
      searchEngineName: this.browser.engine().name,
      // On macOS, tabs and toolbar stay in full screen, as in Chrome there;
      // only a page's own full screen (a video) hides them.
      fullscreen: this.chromeHidden(),
      trafficLights: MAC && !this.win.isFullScreen(),
      updateReady: this.browser.updater.readyVersion(),
      updateManual: this.browser.updater.status().manual,
      updateDownload: this.browser.updater.downloadPercent(),
      updatedTo: this.isPrivate ? null : this.browser.updatedTo,
      isDefaultBrowser: this.isPrivate || this.browser.defaultBrowser.isDefault,
      extensionTab:
        !this.isPrivate && this.browser.extensions.count() > 0 ? (active?.wc?.id ?? null) : null,
      extensions: this.isPrivate ? [] : this.browser.extensions.entries(active?.url ?? ""),
      extensionPopup: this.isPrivate ? null : this.browser.extensions.openPopup(),
      sidePanel: this.sidePanelState(),
      ai: {
        showButton: settings.showAiButton,
        defaultId: defaultAssistant(settings.aiAssistant, settings.aiAssistants, this.isPrivate).id,
        assistants: assistantList(settings.aiAssistants, this.isPrivate).map(
          ({ id, name, kind }) => ({ id, name, kind }),
        ),
      },
      groups: this.groups,
      dialog: this.dialogs.current(),
      recentlyClosed: this.isPrivate ? [] : this.browser.recentlyClosed(),
      remoteTabs: this.isPrivate ? [] : this.browser.sync.remoteTabs(),
      workspaces: this.workspaces.map((w) => ({
        ...w,
        tabs:
          w.id === this.activeWorkspace
            ? this.tabs.length
            : (this.asideTabs.get(w.id)?.tabs.length ?? 0),
      })),
      activeWorkspace: this.activeWorkspace,
      forceDark: {
        on: settings.forceDark,
        here: !!site && !settings.forceDarkExceptions.includes(site),
      },
    };
  }

  private sidePanelState(): WindowState["sidePanel"] {
    const panel = this.sidePanel;
    if (!panel) return null;
    if (panel.assistant) {
      const { id, kind, name } = panel.assistant;
      return {
        extensionId: null,
        assistant: { id, kind },
        name,
        icon: panel.icon,
        width: this.sidePanelWidth,
      };
    }
    const entry = panel.extensionId ? this.browser.extensions.entry(panel.extensionId) : undefined;
    return {
      extensionId: panel.extensionId,
      assistant: null,
      name: entry?.name ?? "Extension",
      icon: entry?.icon ?? null,
      width: this.sidePanelWidth,
    };
  }

  applyTheme(): void {
    const colors = FRAME_COLORS[this.browser.resolvedTheme()];
    this.win.setBackgroundColor(this.isPrivate ? colors.privateFrame : colors.frame);
    this.paintTitleBar();
    for (const tab of this.tabs) tab.paintBackground();
    this.update();
  }

  /** Behind the window buttons: the frame, dimmed like the rest while a Moon dialog is open. */
  private paintTitleBar(): void {
    if (process.platform === "darwin" || this.win.isDestroyed()) return;
    const theme = this.browser.resolvedTheme();
    const colors = FRAME_COLORS[theme];
    const frame = this.isPrivate ? colors.privateFrame : colors.frame;
    const scrim = DIALOG_SCRIM[theme];
    this.win.setTitleBarOverlay({
      color: this.dialogs.current() ? mixColors(frame, scrim.color, scrim.alpha) : frame,
      symbolColor: colors.symbols,
      height: TAB_STRIP_HEIGHT,
    });
  }

  saved(): SavedWindow {
    const current = this.savedTabs();
    return {
      ...current,
      bounds: this.win.getNormalBounds(),
      maximized: this.win.isMaximized(),
      ...(this.workspaces.length
        ? {
            workspaces: this.workspaces.map((w) => ({
              ...w,
              ...(w.id === this.activeWorkspace
                ? { tabs: [], groups: [], active: 0 }
                : (this.asideTabs.get(w.id) ?? { tabs: [], groups: [], active: 0 })),
            })),
            activeWorkspace: this.activeWorkspace,
          }
        : {}),
    };
  }

  // ---- Events from tabs ----

  onTabFocused(tab: Tab): void {
    // Clicking into the other half of a split view makes it the active tab.
    if (tab.id !== this.activeId && this.visibleTabs().includes(tab)) {
      this.activeId = tab.id;
      this.update();
    }
  }

  onTabNavigated(tab: Tab): void {
    if (this.find?.tabId === tab.id) {
      this.find = null;
      this.findText = "";
    }
    this.browser.saveSessionSoon();
  }

  onFound(tab: Tab, result: Result): void {
    if (!this.find || this.find.tabId !== tab.id) return;
    this.find = { tabId: tab.id, matches: result.matches, active: result.activeMatchOrdinal };
    this.update();
  }

  // ---- Find in page ----

  private findInPage(text: string, forward: boolean, findNext: boolean): void {
    const tab = this.activeTab;
    const wc = tab?.wc;
    if (!tab || !wc || !text) {
      this.stopFind();
      return;
    }
    const again = findNext && text === this.findText;
    this.findText = text;
    this.find = { tabId: tab.id, matches: this.find?.matches ?? 0, active: this.find?.active ?? 0 };
    wc.findInPage(text, { forward, findNext: !again });
    this.update();
  }

  private stopFind(): void {
    const tab = this.find ? this.tab(this.find.tabId) : undefined;
    tab?.wc?.stopFindInPage("keepSelection");
    this.find = null;
    this.findText = "";
    this.update();
  }

  // ---- Focus ----

  focusAddressBar(): void {
    if (this.closed) return;
    this.win.webContents.focus();
    this.send({ type: "focusAddressBar" });
  }

  // ---- Commands from the UI and from shortcuts ----

  /** Ctrl+O: files from the computer, each in a new tab (PDFs in the built-in viewer). */
  private async openFiles(): Promise<void> {
    const result = await dialog.showOpenDialog(this.win, {
      title: "Open file",
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "PDFs, pages and images",
          extensions: OPENABLE_FILES,
        },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (result.canceled || this.win.isDestroyed()) return;
    for (const path of result.filePaths.slice(0, 20)) {
      this.openUrl(pathToFileURL(path).href, "foreground");
    }
  }

  openUrl(
    url: string,
    disposition: Disposition = "current",
    options: { typed?: boolean } = {},
  ): void {
    switch (disposition) {
      case "foreground":
        this.openTab({ url });
        break;
      case "background":
        this.openTab({ url, background: true });
        break;
      case "window":
        this.browser.createWindow({ urls: [url] });
        break;
      case "private":
        this.browser.createWindow({ private: true, urls: [url] });
        break;
      default: {
        const tab = this.activeTab;
        if (!tab) {
          this.openTab({ url });
          return;
        }
        tab.load(url, options);
        if (!isNewTabUrl(url)) tab.focus();
      }
    }
  }

  openInternal(page: InternalPage, hash = ""): void {
    const url = internalUrl(page, hash);
    const existing = this.tabs.find((t) => t.url.startsWith(`moon://${page}/`));
    if (existing) {
      this.activate(existing.id);
      if (hash) existing.load(url);
      return;
    }
    const active = this.activeTab;
    if (active && isNewTabUrl(active.url)) active.load(url);
    else this.openTab({ url });
  }

  private cycle(step: number): void {
    const i = this.tabs.findIndex((t) => t.id === this.activeId);
    if (i < 0 || this.tabs.length < 2) return;
    this.activate(this.tabs[(i + step + this.tabs.length) % this.tabs.length].id);
  }

  /**
   * The star and Ctrl+D, as in Chrome: the page is bookmarked (if it isn't
   * yet) and its editor opens — name, folder, or remove it again.
   */
  private bookmarkPage(): void {
    const tab = this.activeTab;
    if (!tab || isNewTabUrl(tab.url) || tab.error) return;
    const profile = this.browser.profile;
    if (!profile.bookmarkFor(tab.url)) {
      profile.addBookmark(tab.url, tab.title, tab.favicon);
      this.bookmarksChanged();
    }
    this.send({ type: "showBookmark" });
  }

  /** The page's address as a QR code under the address bar: the phone goes on with it. */
  private async showQrCode(tab: Tab): Promise<void> {
    if (!/^https?:/.test(tab.url)) return;
    const url = stripTrackingParams(tab.url) ?? tab.url;
    try {
      const image = await QRCode.toDataURL(url, {
        errorCorrectionLevel: "L",
        margin: 2,
        width: 480,
      });
      this.send({ type: "qrCode", image, url });
    } catch {
      // More than a QR code can hold.
      this.notify("The address is too long for a QR code.");
    }
  }

  private bookmarksChanged(): void {
    this.browser.notifyInternal("bookmarks");
    this.browser.updateAllWindows();
  }

  /** Opens the bookmarks directly in a folder (asking first for many). */
  private async openBookmarkFolder(
    id: string,
    disposition: "background" | "window" | "private",
  ): Promise<void> {
    const profile = this.browser.profile;
    const folder = profile.bookmarks.get().find((b) => b.id === id && b.isFolder);
    const urls = profile
      .bookmarkChildren(id)
      .filter((b) => !b.isFolder)
      .map((b) => b.url);
    if (!folder || !urls.length) return;
    if (urls.length > 15) {
      const response = await this.ask({
        tone: "calm",
        glyph: "folder",
        eyebrow: folder.title,
        title: `Open ${urls.length} tabs?`,
        message: "Every bookmark in this folder opens in a tab of its own.",
        buttons: [
          { label: "Cancel", style: "secondary" },
          { label: `Open ${urls.length} tabs`, style: "primary" },
        ],
        defaultId: 1,
        cancelId: 0,
      });
      if (response !== 1) return;
    }
    if (disposition === "background")
      for (const url of urls) this.openTab({ url, background: true });
    else this.browser.createWindow({ private: disposition === "private", urls });
  }

  /** "Show bookmarks bar", ticked while it shows, as in Chrome's bar menus. */
  private barVisibilityItem(): MenuItemConstructorOptions {
    return {
      label: "Show bookmarks bar",
      type: "checkbox",
      checked: this.browser.settings.showBookmarksBar,
      click: () =>
        this.browser.updateSettings({ showBookmarksBar: !this.browser.settings.showBookmarksBar }),
    };
  }

  /**
   * A new folder, named in a Moon dialog: next to a bookmark or folder
   * (`after`), or at the end of a folder (`inside`; null is the bookmarks bar).
   */
  private async newBookmarkFolder(
    place: { after: string } | { inside: string | null },
  ): Promise<void> {
    const profile = this.browser.profile;
    const list = profile.bookmarks.get();
    const sibling = "after" in place ? list.find((b) => b.id === place.after) : undefined;
    const parent = "after" in place ? (sibling?.parent ?? null) : place.inside;
    const where = parent ? folderChoices(list).find((f) => f.id === parent)?.path : undefined;
    const answer = await this.askFull({
      tone: "calm",
      glyph: "folder",
      eyebrow: where ? `In “${where}”` : "On the bookmarks bar",
      title: "New folder",
      input: { value: "" },
      buttons: [
        { label: "Cancel", style: "secondary" },
        { label: "Create", style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    if (answer.response !== 1) return;
    const folder = profile.addBookmarkFolder(answer.text ?? "", parent);
    if (sibling) {
      const index = profile.bookmarkChildren(parent).findIndex((b) => b.id === sibling.id) + 1;
      profile.updateBookmark(folder.id, { parent, index });
    }
    this.bookmarksChanged();
  }

  /** A folder at the end of `parent`, made from the star's editor; the choice it adds. */
  addBookmarkFolder(title: string, parent: string | null): BookmarkFolderChoice {
    const profile = this.browser.profile;
    const folder = profile.addBookmarkFolder(title, parent);
    this.bookmarksChanged();
    const choice = folderChoices(profile.bookmarks.get()).find((f) => f.id === folder.id);
    return choice ?? { id: folder.id, path: folder.title };
  }

  private async renameBookmarkFolder(id: string): Promise<void> {
    const profile = this.browser.profile;
    const folder = profile.bookmarks.get().find((b) => b.id === id && b.isFolder);
    if (!folder) return;
    const answer = await this.askFull({
      tone: "calm",
      glyph: "folder",
      eyebrow: "Bookmarks",
      title: "Rename folder",
      input: { value: folder.title },
      buttons: [
        { label: "Cancel", style: "secondary" },
        { label: "Save", style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    if (answer.response !== 1 || !answer.text?.trim()) return;
    profile.updateBookmark(id, { title: answer.text.trim() });
    this.bookmarksChanged();
  }

  /** Deletes a bookmark, or a folder — asking first if it holds anything. */
  private async deleteBookmark(id: string): Promise<void> {
    const profile = this.browser.profile;
    const entry = profile.bookmarks.get().find((b) => b.id === id);
    if (!entry) return;
    const inside = entry.isFolder ? descendantsOf(profile.bookmarks.get(), id).size : 0;
    if (inside) {
      const response = await this.ask({
        tone: "calm",
        glyph: "remove",
        eyebrow: "Bookmarks",
        title: `Delete “${entry.title}”?`,
        message: `The folder and the ${inside === 1 ? "bookmark" : `${inside} bookmarks and folders`} in it are deleted.`,
        buttons: [
          { label: "Cancel", style: "secondary" },
          { label: "Delete", style: "danger" },
        ],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
    }
    profile.removeBookmark(id);
    this.bookmarksChanged();
  }

  private startSplit(otherId?: number): void {
    const active = this.activeTab;
    if (!active) return;
    let other = otherId !== undefined && otherId !== active.id ? this.tab(otherId) : undefined;
    if (!other) {
      other = new Tab(this, { url: NEWTAB_URL, openerId: active.id });
      this.insertTab(other, this.tabs.indexOf(active) + 1);
    }
    this.split = { leftId: active.id, rightId: other.id, ratio: 0.5 };
    this.activate(other.id, { focusPage: false });
    this.browser.saveSessionSoon();
  }

  /**
   * A tab dragged out of the tabs and let go at (x, y) on screen: onto the
   * pages of this window or another, it opens next to the page there in a
   * split view (on the half it was dropped on); onto another window's tabs,
   * it moves there; anywhere else, it gets a window of its own.
   */
  /**
   * What letting go of a tab dragged out of the tabs at (x, y) on screen
   * would do: open it beside the page (here, or in another window), move
   * it into another window, take it into a window of its own — or nothing.
   */
  private dropTargetAt(tab: Tab, x: number, y: number): DropTarget {
    const inside = (r: Rect) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    if (inside(this.win.getBounds())) {
      if (!inside(this.pagesOnScreen()) || !this.splitPartner(tab)) return { kind: "none" };
      return { kind: "split", window: this, left: this.isLeftHalf(x) };
    }
    const target = this.browser.windowAt(x, y, this);
    if (target) {
      if (target.isPrivate !== this.isPrivate) return { kind: "none" };
      return inside(target.pagesOnScreen()) && target.activeTab
        ? { kind: "split", window: target, left: target.isLeftHalf(x) }
        : { kind: "move", window: target };
    }
    return { kind: "new" };
  }

  private isLeftHalf(x: number): boolean {
    const pages = this.pagesOnScreen();
    return x < pages.x + pages.width / 2;
  }

  private dropTab(id: number, x: number, y: number): void {
    const tab = this.tab(id);
    if (!tab) return;
    const target = this.dropTargetAt(tab, x, y);
    if (target.kind === "none") return;
    if (target.kind === "split" && target.window === this) {
      this.splitIn(tab, x);
      return;
    }
    if (target.kind !== "new") {
      target.window.receiveTab(tab, x, y);
      return;
    }
    // Its own window, with the tab under the pointer. The only tab of a
    // window just takes the window along.
    const { width, height } = this.win.getBounds();
    const bounds = { x: Math.round(x - 120), y: Math.round(y - 20), width, height };
    if (this.tabs.length < 2) {
      if (!this.win.isMaximized() && !this.win.isFullScreen()) this.win.setBounds(bounds);
      return;
    }
    this.browser.createWindow({ private: this.isPrivate, adopt: tab, bounds });
  }

  /** A picture of the tab being dragged out, for the card that follows the pointer. */
  private dragImage: { tabId: number; url: string | null } | null = null;

  /** Shows where a tab dragged out of the tabs would go, as the pointer moves. */
  private previewDrop(id: number, x: number, y: number): void {
    const tab = this.tab(id);
    const ghost = this.browser.tabGhost;
    if (!tab) return ghost.hide();
    if (this.dragImage?.tabId !== id) {
      const drag = { tabId: id, url: null as string | null };
      this.dragImage = drag;
      const contents = tab.view?.webContents;
      if (contents && !contents.isDestroyed())
        void withTimeout(contents.capturePage(), 1000, null).then((image) => {
          if (!image || image.isEmpty() || this.dragImage !== drag) return;
          drag.url = image.resize({ width: 528, quality: "good" }).toDataURL();
          if (this.lastPreview) this.previewDrop(id, this.lastPreview.x, this.lastPreview.y);
        });
    }
    this.lastPreview = { x, y };
    const target = this.dropTargetAt(tab, x, y);
    if (target.kind === "none") return ghost.hide();
    const info = tab.info();
    const look = {
      title: info.title || info.url,
      favicon: info.favicon,
      image: this.dragImage.url,
      theme: this.browser.resolvedTheme(),
    };
    if (target.kind === "split") {
      const pages = target.window.pagesOnScreen();
      const half = pages.width / 2;
      ghost.show(
        {
          ...look,
          mode: "zone",
          label: target.window === this ? "Open beside" : "Move here, beside",
        },
        {
          x: pages.x + (target.left ? 0 : half),
          y: pages.y,
          width: half,
          height: pages.height,
        },
      );
      return;
    }
    ghost.show(
      {
        ...look,
        mode: "card",
        label:
          target.kind === "move"
            ? "Move to this window"
            : this.tabs.length < 2
              ? "Move the window here"
              : "Open in a new window",
      },
      TabGhost.cardAt(x, y),
    );
  }

  private lastPreview: { x: number; y: number } | null = null;

  /** A tab from another window, let go at (x, y) on screen over this one. */
  receiveTab(tab: Tab, x: number, y: number): void {
    const pages = this.pagesOnScreen();
    const onPages =
      x >= pages.x && x < pages.x + pages.width && y >= pages.y && y < pages.y + pages.height;
    const from = tab.window;
    if (!tab.moveTo(this)) return;
    this.insertTab(tab, this.tabs.length);
    if (onPages && this.activeTab) this.splitIn(tab, x);
    else this.activate(tab.id);
    this.browser.saveSessionSoon();
    if (this.win.isMinimized()) this.win.restore();
    this.win.focus();
    // Its last tab gone, the other window closes: the focus comes back here
    // rather than going to whatever was behind it.
    if (from.tabs.length === 0 && !from.win.isDestroyed())
      from.win.once("closed", () => {
        if (!this.win.isDestroyed()) this.win.focus();
      });
  }

  /**
   * The tab a dragged tab would open beside: the one in front — or, as the
   * dragged tab came to the front as it was picked up, the one in front before.
   */
  private splitPartner(tab: Tab): Tab | undefined {
    const active = this.activeTab;
    if (!active) return undefined;
    if (active !== tab) return active;
    return this.tabs
      .filter((t) => t !== tab)
      .reduce<Tab | undefined>((a, t) => (!a || t.lastActive > a.lastActive ? t : a), undefined);
  }

  /** Opens the tab next to the page in front, on the half of the pages x is in. */
  private splitIn(tab: Tab, x: number): void {
    const left = this.isLeftHalf(x);
    let keep = this.splitPartner(tab);
    // In a split view already: the tab takes the place of the half it was dropped on.
    const split = this.split;
    if (keep && split && (split.leftId === keep.id || split.rightId === keep.id))
      keep = this.tab(left ? split.rightId : split.leftId);
    if (!keep || keep === tab) return;
    this.split = left
      ? { leftId: tab.id, rightId: keep.id, ratio: split?.ratio ?? 0.5 }
      : { leftId: keep.id, rightId: tab.id, ratio: split?.ratio ?? 0.5 };
    this.activate(tab.id, { focusPage: false });
    this.browser.saveSessionSoon();
  }

  command(cmd: UiCommand): void {
    const tab = this.activeTab;
    switch (cmd.type) {
      case "newTab":
        this.openTab();
        break;
      case "newWindow":
        this.browser.createWindow({});
        break;
      case "newPrivateWindow":
        this.browser.createWindow({ private: true });
        break;
      case "closeTab":
        tab?.close();
        break;
      case "reopenClosedTab":
        this.browser.reopenClosedTab(this);
        break;
      case "reopenClosed":
        this.browser.reopenClosedTab(this, cmd.id);
        break;
      case "palette":
        this.win.webContents.focus();
        this.send({ type: "palette", mode: cmd.mode });
        break;
      case "pictureInPicture":
        void tab?.pictureInPicture();
        break;
      case "reader":
        if (tab) void this.browser.toggleReader(tab);
        break;
      case "readingAdd":
        if (tab) void this.browser.addToReadingList(tab);
        break;
      case "forceDark":
        this.browser.updateSettings({ forceDark: !this.browser.settings.forceDark });
        break;
      case "forceDarkSite":
        if (tab) this.browser.toggleForceDarkSite(tab);
        break;
      case "screenshot":
        if (tab) void this.browser.screenshot(tab, cmd.mode);
        break;
      case "translate":
        if (tab) void this.browser.translate(tab);
        break;
      case "workspaceSwitch":
        this.switchWorkspace(cmd.id);
        break;
      case "workspaceNew":
        void this.newWorkspace();
        break;
      case "workspaceRename":
        void this.renameWorkspace(cmd.id);
        break;
      case "workspaceDelete":
        void this.deleteWorkspace(cmd.id);
        break;
      case "nextTab":
        this.cycle(1);
        break;
      case "previousTab":
        this.cycle(-1);
        break;
      case "selectTab": {
        const target = this.tabs[cmd.index];
        if (target) this.activate(target.id);
        break;
      }
      case "selectLastTab": {
        const last = this.tabs[this.tabs.length - 1];
        if (last) this.activate(last.id);
        break;
      }
      case "focusAddressBar":
        this.focusAddressBar();
        break;
      case "reload":
        tab?.reload();
        break;
      case "hardReload":
        tab?.reload(true);
        break;
      case "back":
        tab?.back();
        break;
      case "forward":
        tab?.forward();
        break;
      case "home":
        this.openUrl(this.browser.settings.homePage || NEWTAB_URL);
        break;
      case "find":
        this.win.webContents.focus();
        this.send({ type: "find" });
        break;
      case "findNext":
      case "findPrevious":
        if (this.findText) this.findInPage(this.findText, cmd.type === "findNext", true);
        else {
          this.win.webContents.focus();
          this.send({ type: "find" });
        }
        break;
      case "bookmark":
        this.bookmarkPage();
        break;
      case "updateBookmark":
        this.browser.profile.updateBookmark(cmd.id, { title: cmd.title, parent: cmd.parent });
        this.bookmarksChanged();
        break;
      case "removeBookmark":
        this.browser.profile.removeBookmark(cmd.id);
        this.bookmarksChanged();
        break;
      case "newBookmarkFolder":
        void this.newBookmarkFolder({ inside: cmd.parent });
        break;
      case "openBookmarkFolder":
        void this.openBookmarkFolder(cmd.id, cmd.disposition);
        break;
      case "openPage":
        this.openInternal(cmd.page);
        break;
      case "clearData":
        this.openInternal("settings", "privacy");
        break;
      case "zoomIn":
        tab?.zoomBy(1);
        break;
      case "zoomOut":
        tab?.zoomBy(-1);
        break;
      case "zoomReset":
        tab?.zoomBy(0);
        break;
      case "print":
        tab?.wc?.print();
        break;
      case "openFile":
        void this.openFiles();
        break;
      case "fullscreen":
        this.setFullScreen(!this.win.isFullScreen());
        break;
      case "devtools":
        if (tab?.wc) {
          if (tab.wc.isDevToolsOpened()) tab.wc.closeDevTools();
          else tab.wc.openDevTools({ mode: "detach" });
        }
        break;
      case "viewSource":
        if (tab && /^https?:/.test(tab.url))
          this.openTab({ url: `view-source:${tab.url}`, openerId: tab.id });
        break;
      case "toggleBookmarksBar":
        this.browser.updateSettings({ showBookmarksBar: !this.browser.settings.showBookmarksBar });
        break;
      case "extensionCommand":
        this.browser.extensions.runCommand(this, cmd.extensionId, cmd.name);
        break;
      case "quit":
        app.quit();
        break;
      case "installUpdate":
        this.browser.updater.install();
        break;
      case "whatsNew":
        this.browser.showWhatsNew();
        break;
      case "makeDefaultBrowser":
        void this.browser.defaultBrowser.make();
        break;
      case "extensionPin":
        this.browser.extensions.setPinned(cmd.extensionId, cmd.pinned);
        break;
      case "extensionMenu":
        this.browser.extensions.showMenu(this, cmd.extensionId, cmd.x, cmd.y);
        break;
      case "sidePanelToggle":
        this.toggleSidePanel(cmd.extensionId);
        break;
      case "sidePanelClose":
        this.closeSidePanel();
        break;
      case "toggleAi":
        this.toggleAssistant();
        break;
      case "aiOpen":
        this.openAssistant(cmd.assistantId);
        break;
      case "aiReload":
        if (this.sidePanel?.assistant) this.sidePanel.view.webContents.reload();
        break;
      case "aiSendPage":
        void this.sendPageToAssistant();
        break;
      case "aiManage":
        this.openInternal("settings", "ai");
        break;
      case "groupTab": {
        const tab = this.tab(cmd.tabId);
        if (tab) this.groupTabs([tab], cmd.groupId);
        break;
      }
      case "ungroupTab": {
        const tab = this.tab(cmd.tabId);
        if (tab) this.ungroupTabs([tab]);
        break;
      }
      case "moveGroup":
        if (this.group(cmd.groupId)) this.moveGroup(cmd.groupId, cmd.index, true);
        break;
      case "groupUpdate":
        this.updateGroup(cmd.groupId, cmd);
        break;
      case "groupAction":
        this.groupAction(cmd.groupId, cmd.action);
        break;
      case "sidePanelWidth": {
        const [width] = this.win.getContentSize();
        this.sidePanelWidth = clampPanelWidth(cmd.width, contentArea(width, 0, this.insets).width);
        this.layout();
        this.update();
        break;
      }
      case "activate":
        this.activate(cmd.tabId);
        break;
      case "close":
        this.tab(cmd.tabId)?.close();
        break;
      case "move":
        this.moveTab(cmd.tabId, cmd.index);
        break;
      case "navigate": {
        const result = resolveInput(cmd.input, {
          engine: this.browser.engine(),
          bangs: this.browser.settings.bangs,
        });
        if (result && result.kind !== "url" && !this.isPrivate)
          this.browser.recordSearch(
            result.query,
            result.kind === "bang" ? result.name : this.browser.engine().name,
            result.url,
          );
        if (result) this.openUrl(result.url, cmd.disposition, { typed: result.kind === "url" });
        break;
      }
      case "openUrl":
        if (isOpenableUrl(cmd.url)) this.openUrl(cmd.url, cmd.disposition);
        break;
      case "stop":
        tab?.stop();
        break;
      case "tabMenu":
        this.showTabMenu(cmd.tabId, cmd.x, cmd.y);
        break;
      case "bookmarkMenu":
        this.showBookmarkMenu(cmd.id, cmd.x, cmd.y);
        break;
      case "bookmarksBarMenu":
        this.popup(
          [
            { label: "New folder…", click: () => void this.newBookmarkFolder({ inside: null }) },
            { label: "Edit bookmarks…", click: () => this.openInternal("bookmarks") },
            { type: "separator" },
            this.barVisibilityItem(),
          ],
          cmd.x,
          cmd.y,
        );
        break;
      case "toggleMute":
        this.tab(cmd.tabId)?.toggleMute();
        break;
      case "respondPrompt":
        this.browser.permissions.respond(cmd.id, cmd.allow, cmd.remember);
        break;
      case "respondPassword":
        this.browser.passwords.respond(cmd.id, cmd.answer);
        break;
      case "answerDialog":
        this.dialogs.answer(cmd.id, cmd.response, cmd.text, cmd.checked);
        break;
      case "findInPage":
        this.findInPage(cmd.text, cmd.forward, cmd.findNext);
        break;
      case "stopFind":
        this.stopFind();
        tab?.focus();
        break;
      case "toggleProtection":
        if (tab) this.browser.toggleProtection(tab);
        break;
      case "hideElement":
        if (tab) void this.browser.hideElement(tab);
        break;
      case "showHidden":
        if (tab) void this.browser.showHidden(tab);
        break;
      case "savePdf":
        if (tab) void this.browser.savePdf(tab);
        break;
      case "copyAddress":
        if (tab && !isNewTabUrl(tab.url)) {
          void clipboard.writeText(stripTrackingParams(tab.url) ?? tab.url);
          this.notify("Address copied.");
        }
        break;
      case "qrCode":
        if (tab) void this.showQrCode(tab);
        break;
      case "media":
        this.browser.mediaAction(this, cmd.tabId, cmd.action);
        break;
      case "sitePermission":
        if (tab) this.browser.permissions.setSite(tab, cmd.kind, cmd.decision);
        break;
      case "split":
        this.startSplit(cmd.tabId);
        break;
      case "dropTab":
        this.browser.tabGhost.hide();
        this.dragImage = null;
        this.dropTab(cmd.tabId, cmd.screenX, cmd.screenY);
        break;
      case "dragTabOut":
        this.previewDrop(cmd.tabId, cmd.screenX, cmd.screenY);
        break;
      case "dragTabEnd":
        this.browser.tabGhost.hide();
        this.dragImage = null;
        break;
      case "unsplit":
        this.split = null;
        this.layout();
        this.update();
        this.browser.saveSessionSoon();
        break;
      case "splitRatio":
        if (this.split) {
          this.split = { ...this.split, ratio: clampRatio(cmd.ratio) };
          this.layout();
          this.update();
        }
        break;
      case "download":
        this.browser.downloads.action(cmd.id, cmd.action);
        break;
      case "proceed":
        this.tab(cmd.tabId)?.proceed();
        break;
      case "focusPage":
        tab?.focus();
        break;
      case "insets": {
        const top = Math.max(0, Math.min(400, Math.round(cmd.top)));
        const bottom = Math.max(0, Math.min(400, Math.round(cmd.bottom)));
        const left = Math.max(0, Math.min(600, Math.round(cmd.left ?? 0)));
        const right = Math.max(0, Math.min(600, Math.round(cmd.right ?? 0)));
        const i = this.insets;
        if (top !== i.top || bottom !== i.bottom || left !== i.left || right !== i.right) {
          this.insets = { top, bottom, left, right };
          this.layout();
        }
        break;
      }
      case "tabLayout": {
        const patch: Partial<Settings> = {};
        if (cmd.vertical !== undefined) patch.verticalTabs = cmd.vertical;
        if (cmd.collapsed !== undefined) patch.sidebarCollapsed = cmd.collapsed;
        if (cmd.right !== undefined) patch.sidebarRight = cmd.right;
        this.browser.updateSettings(patch);
        break;
      }
    }
  }

  // ---- Native menus ----

  private popup(template: MenuItemConstructorOptions[], x: number, y: number): void {
    Menu.buildFromTemplate(template).popup({
      window: this.win,
      x: Math.round(x),
      y: Math.round(y),
    });
  }

  private showTabMenu(id: number, x: number, y: number): void {
    const tab = this.tab(id);
    if (!tab) return;
    const index = this.tabs.indexOf(tab);
    const inSplit = !!this.split && (this.split.leftId === id || this.split.rightId === id);
    const closeMany = (tabs: Tab[]) =>
      tabs.filter((t) => !t.pinned || t === tab).forEach((t) => t.close());
    // On the side, tabs are above and below one another.
    const vertical = this.browser.settings.verticalTabs;
    this.popup(
      [
        {
          label: vertical ? "New tab below" : "New tab to the right",
          click: () => this.openTab({ index: index + 1 }),
        },
        { type: "separator" },
        tab.groupId === null
          ? {
              label: "Add tab to new group",
              click: () => {
                const id = this.groupTabs([tab]);
                this.send({ type: "editGroup", groupId: id });
              },
            }
          : { label: "Remove from group", click: () => this.ungroupTabs([tab]) },
        {
          label: "Add tab to group",
          visible: this.groups.some((g) => g.id !== tab.groupId),
          submenu: this.groups
            .filter((g) => g.id !== tab.groupId)
            .map((g) => {
              const item = {
                label: g.title || `Unnamed ${g.color} group`,
                click: () => this.groupTabs([tab], g.id),
              };
              return g.title ? asIs(item) : item;
            }),
        },
        {
          label: "Move to workspace",
          visible: this.workspaces.length > 1,
          submenu: this.workspaces
            .filter((w) => w.id !== this.activeWorkspace)
            .map((w) =>
              asIs({ label: w.name, click: () => this.moveTabToWorkspace(tab.id, w.id) }),
            ),
        },
        { type: "separator" },
        { label: "Reload", click: () => tab.reload() },
        { label: "Duplicate", click: () => this.openTab({ url: tab.url, index: index + 1 }) },
        { label: tab.pinned ? "Unpin" : "Pin", click: () => this.togglePin(tab) },
        { label: tab.muted ? "Unmute site" : "Mute site", click: () => tab.toggleMute() },
        {
          label: "Copy link",
          enabled: !isNewTabUrl(tab.url),
          click: () => void clipboard.writeText(tab.url),
        },
        inSplit
          ? { label: "Close split view", click: () => this.command({ type: "unsplit" }) }
          : {
              label: "Open in split view",
              enabled: tab.id !== this.activeId,
              click: () => this.startSplit(tab.id),
            },
        {
          label: "Move to new window",
          enabled: this.tabs.length > 1,
          click: () => {
            const { x, y, width, height } = this.win.getBounds();
            this.browser.createWindow({
              private: this.isPrivate,
              adopt: tab,
              bounds: { x: x + 40, y: y + 40, width, height },
            });
          },
        },
        {
          label: "Put to sleep",
          enabled: !tab.sleeping && !this.visibleTabs().includes(tab),
          click: () => tab.sleep(),
        },
        { type: "separator" },
        { label: "Close", accelerator: "CmdOrCtrl+W", click: () => tab.close() },
        {
          label: "Close other tabs",
          enabled: this.tabs.length > 1,
          click: () => closeMany(this.tabs.filter((t) => t !== tab)),
        },
        {
          label: vertical ? "Close tabs above" : "Close tabs to the left",
          enabled: index > 0,
          click: () => closeMany(this.tabs.slice(0, index)),
        },
        {
          label: vertical ? "Close tabs below" : "Close tabs to the right",
          enabled: index < this.tabs.length - 1,
          click: () => closeMany(this.tabs.slice(index + 1)),
        },
        { type: "separator" },
        {
          label: "Reopen closed tab",
          accelerator: "CmdOrCtrl+Shift+T",
          enabled: this.browser.hasClosedTabs(),
          click: () => this.browser.reopenClosedTab(this),
        },
        {
          label: "Tabs",
          submenu: (
            [
              ["At the top", false, false],
              ["On the left", true, false],
              ["On the right", true, true],
            ] as const
          ).map(([label, verticalTabs, sidebarRight]) => ({
            label,
            type: "radio" as const,
            checked:
              vertical === verticalTabs &&
              (!verticalTabs || this.browser.settings.sidebarRight === sidebarRight),
            click: () => this.browser.updateSettings({ verticalTabs, sidebarRight }),
          })),
        },
      ],
      x,
      y,
    );
  }

  private showBookmarkMenu(id: string, x: number, y: number): void {
    const profile = this.browser.profile;
    const list = profile.bookmarks.get();
    const entry = list.find((b) => b.id === id);
    if (!entry) return;
    // Every folder it can go to: not where it is, not into itself.
    const inside = entry.isFolder ? descendantsOf(list, id) : new Set<string>();
    const moveTo: MenuItemConstructorOptions[] = folderChoices(list)
      .filter((f) => f.id !== entry.parent && f.id !== id && !(f.id && inside.has(f.id)))
      .map((f) =>
        asIs({
          label: f.path,
          click: () => {
            profile.updateBookmark(id, { parent: f.id });
            this.bookmarksChanged();
          },
        }),
      );
    const common: MenuItemConstructorOptions[] = [
      { type: "separator" },
      { label: "Move to", enabled: moveTo.length > 0, submenu: moveTo },
      { label: "New folder…", click: () => void this.newBookmarkFolder({ after: id }) },
      ...(entry.isFolder
        ? [
            {
              label: `New folder in “${entry.title || "Folder"}”…`,
              click: () => void this.newBookmarkFolder({ inside: id }),
            },
          ]
        : []),
      { label: "Edit bookmarks…", click: () => this.openInternal("bookmarks") },
      { label: "Delete", click: () => void this.deleteBookmark(id) },
      { type: "separator" },
      this.barVisibilityItem(),
    ];
    if (entry.isFolder) {
      const count = profile.bookmarkChildren(id).filter((b) => !b.isFolder).length;
      this.popup(
        [
          {
            label: `Open all (${count})`,
            enabled: count > 0,
            click: () => void this.openBookmarkFolder(id, "background"),
          },
          {
            label: "Open all in new window",
            enabled: count > 0,
            click: () => void this.openBookmarkFolder(id, "window"),
          },
          {
            label: "Open all in private window",
            enabled: count > 0,
            click: () => void this.openBookmarkFolder(id, "private"),
          },
          { type: "separator" },
          { label: "Rename…", click: () => void this.renameBookmarkFolder(id) },
          ...common,
        ],
        x,
        y,
      );
      return;
    }
    this.popup(
      [
        { label: "Open in new tab", click: () => this.openUrl(entry.url, "background") },
        { label: "Open in new window", click: () => this.openUrl(entry.url, "window") },
        { label: "Open in private window", click: () => this.openUrl(entry.url, "private") },
        { type: "separator" },
        { label: "Copy link", click: () => void clipboard.writeText(entry.url) },
        ...common,
      ],
      x,
      y,
    );
  }
}

/** A workspace's name as typed: one line, not too long. */
function cleanWorkspaceName(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}
