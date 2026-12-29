/**
 * The browser as a whole: the profile, the sessions, all windows and tabs,
 * and the features that span them (settings, session restore, closed tabs,
 * tab sleeping).
 */
import { resolveLanguage, setLanguage, type Language } from "@shared/i18n";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  webContents,
  type Input,
  type Session,
} from "electron";
import { messageBoxOptions, type DialogSpec } from "@shared/dialogs";
import { compareVersions } from "@shared/extensions";
import { chosenCustomDns, hostResolverConfig } from "@shared/dns";
import { resolveEngine, type SearchEngine } from "@shared/engines";
import { isInternalUrl, NEWTAB_URL } from "@shared/internal";
import {
  INTERNAL_EVENT_CHANNEL,
  PAGE_GESTURE_CHANNEL,
  TIKTOK_THEME_CHANNEL,
  type InternalEvent,
  type MediaAction,
} from "@shared/ipc";
import { memoryBudgetKB, tabsToSleepForMemory } from "@shared/memory-saver";
import { mergeSettings } from "@shared/settings";
import { shortcutFor, type ShortcutCommand } from "@shared/shortcuts";
import { protectionSiteOf } from "@shared/sites";
import { isTranslated, translateUrl } from "@shared/translate";
import { isTikTok, isTikTokTheme, tiktokPrefs } from "@shared/tiktok";
import type {
  ClearDataOptions,
  MediaInfo,
  ReaderArticle,
  RecentlyClosed,
  ResolvedTheme,
  Settings,
} from "@shared/types";
import { acceptLanguages, cleanUserAgent } from "@shared/useragent";
import { Adblocker } from "./adblock";
import { AiKeyStore } from "./ai/key";
import { McpServer } from "./ai/mcp-server";
import { DefaultBrowser } from "./default-browser";
import { DnsBridge } from "./dns-bridge";
import type { EngineSettings } from "./engine-settings";
import { Downloads } from "./downloads";
import { Extensions } from "./extensions";
import { HiddenElements } from "./hide-element";
import { pdfName, savePagePdf } from "./page-pdf";
import { Permissions } from "./permissions";
import { profileCipher } from "./profile-cipher";
import { readerUrl } from "./reader";
import { SyncService } from "./sync";
import { takeScreenshot, type ScreenshotMode } from "./screenshot";
import { Profile } from "./profile";
import {
  allTabsOf,
  CLOSED_TOGETHER,
  closedWorthListing,
  hasWorkspaces,
  withATab,
  worthKeeping,
  type SavedTab,
  type SavedWindow,
} from "./saved-session";
import { Importer } from "./importer";
import { installPageDialogs } from "./page-dialogs";
import { installPageWebAuthn } from "./page-webauthn";
import { installOtpFill } from "./otp-fill";
import { PasswordManager } from "./passwords";
import { Authenticator } from "./authenticator";
import { LumaPasskeys } from "./passkeys";
import { TabGhost } from "./tab-ghost";
import { handleInternalProtocol } from "./protocol";
import { applySpellcheck, configureBrowsingSession } from "./sessions";
import type { Tab } from "./tab";
import { relaunch } from "./launch-args";
import { Updater } from "./updater";
import { MoonWindow, type WindowOptions } from "./window";

/** A closed tab, or a closed window with all its tabs. */
type Closed = {
  /** For WindowState.recentlyClosed and reopening one by it. */
  id: number;
  at: number;
} & ({ tab: SavedTab; windowId: number; index: number } | { window: SavedWindow });

const MAX_CLOSED_TABS = 25;

/** So long after quitting Luma should be gone; still there, the quit was called off. */
const QUIT_TIME = 5_000;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export class Browser {
  readonly profile: Profile;
  readonly adblock: Adblocker;
  readonly permissions: Permissions;
  /** Parts of websites hidden by hand. */
  readonly hidden: HiddenElements;
  readonly downloads: Downloads;
  readonly importer: Importer;
  readonly updater: Updater;
  /** Updated to this version since the last run, until "What's new" is opened. */
  updatedTo: string | null = null;
  readonly extensions: Extensions;
  readonly defaultBrowser = new DefaultBrowser(() => {
    this.updateAllWindows();
    this.notifyInternal("settings");
  });
  /** The API key of "Claude (API key)", encrypted in the profile. */
  readonly aiKey = new AiKeyStore();
  readonly tabGhost = new TabGhost(() => this.uiSession);
  readonly passwords = new PasswordManager(this);
  /** Settings → Two-factor codes (authenticator.ts). */
  readonly authenticator = new Authenticator(() => this.notifyInternal("otp"));
  /** Passkeys where the system has none for Luma (macOS, Linux), in the same vault. */
  readonly passkeys = new LumaPasskeys(this.authenticator);
  /** Settings → Luma AI → "Let Claude use Luma". */
  readonly mcp = new McpServer(this);
  readonly windows = new Set<MoonWindow>();
  /** The way to a plain DNS server of the user's (see dns-bridge.ts). */
  readonly dnsBridge = new DnsBridge();
  private dnsGeneration = 0;
  readonly httpsExceptions = new Set<string>();
  /** Hosts whose Luma Shield warning the user chose to pass, until quit. */
  readonly shieldExceptions = new Set<string>();
  /** Tabs whose current load was upgraded to HTTPS: tab id → host. */
  readonly upgraded = new Map<number, { host: string; time: number }>();
  uiSession!: Session;
  normalSession!: Session;
  private privateSes: Session | null = null;
  private privateGeneration = 0;
  private readonly tabsByContents = new Map<number, Tab>();
  /** The windows' AI assistant panels, by their page (webContents id). */
  private readonly panelsByContents = new Map<number, MoonWindow>();
  private closed: Closed[] = [];
  /** The article each tab's reader view shows (kept only while Luma runs). */
  readonly articles = new Map<number, ReaderArticle>();
  /** Sync with Luma for Android (Settings → Sync). */
  readonly sync = new SyncService(this);
  private nextClosedId = 1;
  private lastFocused: MoonWindow | null = null;
  private sessionTimer: NodeJS.Timeout | null = null;
  /** Kinds of internal events sent in the last second, and whether more came since. */
  private readonly notified = new Map<InternalEvent, { again: boolean }>();
  private userAgent = "";
  quitting = false;
  private quitTimer: NodeJS.Timeout | null = null;
  /** Windows that closed since quit(), in case it is called off. */
  private closedByQuit: SavedWindow[] = [];
  /** Cookies and site data are being deleted before Luma quits. */
  private clearing = false;
  /** Started again while quitting: with these links, once it has quit. */
  private again: string[] | null = null;
  /** The first windows bring the tabs back whatever the setting says (after an update). */
  private restoreAnyway = false;
  /** The session of last time was taken over (restoreOrOpen). */
  private sessionRead = false;
  /** When the oldest change to the tabs not yet saved was made. */
  private sessionSince = 0;

  /** The settings Chromium started with (those that need a restart to change). */
  readonly startedWith: EngineSettings;

  constructor() {
    this.profile = new Profile(process.platform);
    const { protectedContent, hardwareAcceleration, webgpuEverywhere } = this.settings;
    this.startedWith = { protectedContent, hardwareAcceleration, webgpuEverywhere };
    this.permissions = new Permissions(this);
    this.hidden = new HiddenElements(this.profile.hidden);
    this.downloads = new Downloads(this);
    this.importer = new Importer(this.profile, this.passwords.store);
    this.extensions = new Extensions(this);
    this.adblock = new Adblocker({
      annoyances: () => this.settings.adblockAnnoyances,
      totalBlocked: () => this.profile.stats.get().totalBlocked,
      onChange: () => this.notifyInternal("adblock"),
    });
    // "What's new" once Luma runs a newer version than last time.
    const stats = this.profile.stats.get();
    const current = app.getVersion();
    if (stats.lastVersion !== current) {
      // Versions before 0.1.69 kept no version, but they marked the restart
      // into an update (restoreAfterUpdate): that counts as one too.
      const updated = stats.lastVersion
        ? compareVersions(current, stats.lastVersion) > 0
        : stats.restoreAfterUpdate;
      if (updated) this.updatedTo = current;
      stats.lastVersion = current;
      this.profile.stats.changed();
    }
    // The toolbar shows a download as it goes, and the update once it is ready.
    let shown = "";
    this.updater = new Updater({
      autoCheck: () => this.settings.autoUpdate,
      onChange: (status) => {
        this.notifyInternal("update");
        const now =
          status.state === "ready"
            ? `ready ${status.version}`
            : status.state === "downloading"
              ? `down ${status.percent}`
              : "";
        if (now !== shown) {
          shown = now;
          this.updateAllWindows();
        }
      },
      beforeInstall: () => {
        // Come back with the same tabs, like after any browser update.
        this.profile.stats.get().restoreAfterUpdate = true;
        this.profile.stats.changed();
      },
      openPage: (url) => this.openExternalUrls([url]),
    });
  }

  get settings(): Settings {
    return this.profile.settings.get();
  }

  engine(): SearchEngine {
    return resolveEngine(this.settings.searchEngine, this.settings.customSearchUrl);
  }

  /** The user's languages, most preferred first ("de-DE", "en-US"). */
  languages(): string[] {
    return app.getPreferredSystemLanguages();
  }

  /** The interface's language: the chosen one, or the system's if Luma speaks it. */
  language(): Language {
    return resolveLanguage(this.settings.language, app.getPreferredSystemLanguages());
  }

  resolvedTheme(): ResolvedTheme {
    return nativeTheme.shouldUseDarkColors ? "dark" : "light";
  }

  shortcut(input: Input, win: MoonWindow): ShortcutCommand | null {
    return shortcutFor(input, process.platform) ?? this.extensions.shortcut(input, win);
  }

  /** Called once the app is ready. */
  async init(): Promise<void> {
    // Before anything reads the history or the open tabs: they are kept
    // encrypted with the system's keyring, which is there only now.
    this.profile.seal(profileCipher());
    this.sync.apply();
    nativeTheme.themeSource = this.settings.theme;
    setLanguage(this.language());
    nativeTheme.on("updated", () => {
      for (const w of this.windows) w.applyTheme();
      this.notifyInternal("settings");
    });

    this.userAgent = cleanUserAgent(app.userAgentFallback);
    app.userAgentFallback = this.userAgent;

    // Every session looks names up, so each must be able to reach the DNS bridge.
    app.on("session-created", (ses) => this.dnsBridge.watch(ses));
    this.dnsBridge.watch(session.defaultSession);
    await this.applyDns();

    this.uiSession = session.fromPartition("moon-ui");
    // Spell checking would download dictionaries from Google; only the
    // browsing sessions may, and only when switched on in Settings.
    this.uiSession.setSpellCheckerEnabled(false);
    handleInternalProtocol(this.uiSession, { ui: true, theme: () => this.resolvedTheme() });
    this.uiSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    this.uiSession.setPermissionCheckHandler(() => false);
    // The browser UI loads nothing from the web except the sites' icons.
    this.uiSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed =
        details.url.startsWith("moon:") ||
        details.url.startsWith("crx:") ||
        details.url.startsWith("data:") ||
        details.url.startsWith("devtools:") ||
        (details.resourceType === "image" && /^https?:/.test(details.url));
      callback({ cancel: !allowed });
    });
    this.uiSession.webRequest.onBeforeSendHeaders((details, callback) => {
      delete details.requestHeaders.Cookie;
      delete details.requestHeaders.Referer;
      callback({ requestHeaders: details.requestHeaders });
    });

    this.normalSession = session.defaultSession;
    this.setupBrowsingSession(this.normalSession, false);

    installPageDialogs(this);
    installPageWebAuthn(this);
    installOtpFill(this);
    this.passwords.listen();
    this.authenticator.listen();
    this.passkeys.listen();
    ipcMain.on(PAGE_GESTURE_CHANNEL, (event) =>
      this.tabFor(event.sender.id)?.markGesture(event.senderFrame?.origin ?? null),
    );
    // MoonTok's switcher on a TikTok page: the theme for all of TikTok.
    ipcMain.on(TIKTOK_THEME_CHANNEL, (event, theme: unknown) => {
      const tab = this.tabFor(event.sender.id);
      if (!tab || !isTikTok(event.sender.getURL()) || !isTikTokTheme(theme)) return;
      if (this.settings.tiktokMod && this.settings.tiktokTheme !== theme)
        this.updateSettings({ tiktokTheme: theme });
    });
    this.permissions.listen();
    this.adblock.registerCosmeticHandlers(
      (event, url) => {
        const tab = this.tabFor(event.sender.id);
        return !!tab && this.protectionActive(tab.url.startsWith("http") ? tab.url : url);
      },
      (event) => void this.tabFor(event.sender.id)?.applyHidden(true),
    );
    // The blocker's lists and the extensions load side by side. Windows
    // open only after both, so no page loads before the blocker is ready.
    void this.mcp.apply();
    await Promise.all([
      this.adblock.start(),
      // Chrome extensions, in the normal session only. A broken extension
      // must never keep the browser from starting.
      this.extensions
        .init(this.normalSession)
        .catch((err: unknown) => console.error("[moon] extensions failed to start:", err)),
    ]);

    // Tabs nobody looked at for a while go to sleep, and sooner when memory
    // runs short.
    setInterval(() => this.sleepIdleTabs(), 30_000).unref();

    this.updater.start();
    void this.defaultBrowser.refresh();
  }

  private setupBrowsingSession(ses: Session, isPrivate: boolean): void {
    ses.setUserAgent(this.userAgent, acceptLanguages(app.getPreferredSystemLanguages()));
    configureBrowsingSession(this, ses, isPrivate);
  }

  /** Private windows share one in-memory session until the last one closes. */
  privateSession(): Session {
    if (!this.privateSes) {
      this.privateSes = session.fromPartition(`moon-private-${++this.privateGeneration}`, {
        cache: false,
      });
      this.setupBrowsingSession(this.privateSes, true);
    }
    return this.privateSes;
  }

  // ---- Windows ----

  /**
   * Opens a window. With no other one open (the Mac's Dock, a link from
   * another app, only private windows left), the tabs of the last one come
   * back in it first: a new window must never take their place.
   */
  createWindow(options: WindowOptions): MoonWindow {
    if (!options.private && !options.saved && !options.adopt && !options.adoptGroup) {
      const back = this.bringTabsBack();
      if (back) {
        for (const [i, url] of (options.urls ?? []).entries())
          back.openTab({ url, background: i > 0 });
        return back;
      }
    }
    return this.addWindow(options);
  }

  private addWindow(options: WindowOptions): MoonWindow {
    const win = new MoonWindow(this, options);
    this.windows.add(win);
    this.lastFocused = win;
    this.saveSessionSoon();
    return win;
  }

  /** The Luma window at (x, y) on screen other than `except`, the last focused first. */
  windowAt(x: number, y: number, except?: MoonWindow): MoonWindow | null {
    const order = [...this.windows].reverse();
    const last = this.lastFocused;
    if (last && order.includes(last)) order.unshift(...order.splice(order.indexOf(last), 1));
    for (const w of order) {
      if (w === except || w.win.isDestroyed() || !w.win.isVisible() || w.win.isMinimized())
        continue;
      const b = w.win.getBounds();
      if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) return w;
    }
    return null;
  }

  /**
   * Safety net after the GPU process restarted or the displays changed:
   * Windows' compositor may then draw the surface of a hidden window on the
   * desktop (an empty box that lets clicks through). Browser windows that
   * should be on screen are shown; any other hidden window with a surface
   * of its own is closed. Off-screen ones (drawn into memory) have none.
   */
  sweepHiddenWindows(): void {
    const ours = new Set<BrowserWindow>();
    for (const w of this.windows) {
      ours.add(w.win);
      w.ensureOnScreen();
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (ours.has(win) || win.isDestroyed()) continue;
      if (win.isVisible() || win.isMinimized() || win.webContents.isOffscreen()) continue;
      win.destroy();
    }
  }

  focusedWindow(): MoonWindow | undefined {
    const focused = BrowserWindow.getFocusedWindow();
    for (const w of this.windows) if (w.win === focused) return w;
    if (this.lastFocused && this.windows.has(this.lastFocused)) return this.lastFocused;
    return [...this.windows].find((w) => !w.isPrivate) ?? [...this.windows][0];
  }

  /**
   * Asks in a Moon dialog in `win` (or the window in front); the system's
   * message box only stands in when no window is left to ask in.
   */
  async ask(spec: DialogSpec, win?: MoonWindow): Promise<number> {
    const target = win && !win.closed ? win : this.focusedWindow();
    if (target && !target.closed) return target.ask(spec);
    const { response } = await dialog.showMessageBox(messageBoxOptions(spec));
    return response;
  }

  windowFocused(win: MoonWindow): void {
    this.lastFocused = win;
    // The default browser may have been changed in the system settings meanwhile.
    void this.defaultBrowser.refresh();
  }

  /** The window showing a page (a tab or the UI itself). */
  windowForContents(contents: Electron.WebContents | undefined): MoonWindow | undefined {
    if (!contents) return undefined;
    return this.tabFor(contents.id)?.window ?? this.windowForUi(contents);
  }

  windowForUi(sender: Electron.WebContents): MoonWindow | undefined {
    for (const w of this.windows) if (!w.closed && w.win.webContents === sender) return w;
    return undefined;
  }

  /** The windows that aren't private. */
  private normalWindows(): MoonWindow[] {
    return [...this.windows].filter((w) => !w.isPrivate && !w.closed);
  }

  /**
   * A window is about to close. The last one's tabs wait in the session for
   * the next window; those of any other are under "Recently closed".
   */
  windowClosing(win: MoonWindow): void {
    if (win.isPrivate) return;
    if (this.quitting) {
      // All of them are saved already (quit).
      this.closedByQuit.push(...withATab(win.saved()));
      return;
    }
    if (this.normalWindows().some((w) => w !== win)) {
      this.rememberWindow(win.saved());
      return;
    }
    const since = Date.now() - CLOSED_TOGETHER;
    const together = this.closed.filter((c) => "window" in c && c.at >= since);
    this.closed = this.closed.filter((c) => !together.includes(c));
    this.profile.session.set({
      windows: [
        ...together.flatMap((c) => ("window" in c ? [c.window] : [])),
        ...withATab(win.saved()),
      ],
      closed: this.closedWindows(),
    });
    this.profile.session.flush();
  }

  windowClosed(win: MoonWindow): void {
    this.windows.delete(win);
    if (this.lastFocused === win) this.lastFocused = null;
    if (win.isPrivate && ![...this.windows].some((w) => w.isPrivate) && this.privateSes) {
      // The private session ends with its last window: wipe it.
      const ses = this.privateSes;
      this.privateSes = null;
      this.hidden.forgetPrivate();
      void ses.clearStorageData();
      void ses.clearCache();
      void ses.clearAuthCache();
    }
    if (!win.isPrivate && !this.quitting) this.saveSessionSoon();
  }

  updateAllWindows(): void {
    for (const w of this.windows) w.update();
  }

  // ---- Tabs ----

  registerTab(webContentsId: number, tab: Tab): void {
    this.tabsByContents.set(webContentsId, tab);
  }

  unregisterTab(webContentsId: number): void {
    this.tabsByContents.delete(webContentsId);
  }

  registerPanel(webContentsId: number, window: MoonWindow): void {
    this.panelsByContents.set(webContentsId, window);
  }

  unregisterPanel(webContentsId: number): void {
    this.panelsByContents.delete(webContentsId);
  }

  /** The window a page is the AI assistant panel of, if it is one. */
  panelWindow(webContentsId: number): MoonWindow | undefined {
    const win = this.panelsByContents.get(webContentsId);
    return win && !win.closed && win.assistantPanel(webContentsId) ? win : undefined;
  }

  tabFor(webContentsId: number): Tab | undefined {
    return this.tabsByContents.get(webContentsId);
  }

  tabById(id: number): Tab | undefined {
    for (const w of this.windows) {
      const tab = w.tab(id);
      if (tab) return tab;
    }
    return undefined;
  }

  allTabs(): Tab[] {
    return [...this.windows].flatMap((w) => w.tabs);
  }

  rememberClosed(tab: Tab): void {
    if (tab.window.isPrivate || tab.window.closed) return;
    // An empty new tab is nothing to bring back.
    const saved = tab.saved();
    if (saved.url === NEWTAB_URL && (saved.entries?.length ?? 0) <= 1) return;
    this.addClosed({
      tab: saved,
      windowId: tab.window.id,
      index: tab.window.tabs.indexOf(tab),
    });
    // Every window's "Recently closed" lists it.
    for (const w of this.windows) if (w !== tab.window) w.update();
  }

  /** A whole window for "Recently closed", also after the next start. */
  private rememberWindow(saved: SavedWindow): void {
    const [window] = withATab(saved);
    if (!window || !worthKeeping(window)) return;
    this.addClosed({ window });
    this.saveSessionSoon();
    this.updateAllWindows();
  }

  private addClosed(
    what: { tab: SavedTab; windowId: number; index: number } | { window: SavedWindow },
  ): void {
    this.closed.push({ id: this.nextClosedId++, at: Date.now(), ...what });
    // Tabs and windows each have their own limit: a few closed tabs don't
    // push a whole window out.
    const kind = "tab" in what ? "tab" : "window";
    const same = this.closed.filter((c) => kind in c);
    if (kind === "tab") {
      if (same.length > MAX_CLOSED_TABS) this.closed.splice(this.closed.indexOf(same[0]), 1);
      return;
    }
    const listed = new Set(closedWorthListing(this.closedWindows()));
    this.closed = this.closed.filter((c) => "tab" in c || listed.has(c.window));
  }

  /** The closed windows as they are saved. */
  private closedWindows(): SavedWindow[] {
    return this.closed.flatMap((c) => ("window" in c ? [c.window] : []));
  }

  /**
   * The reader view of a tab's page, or back to the page from it. Says
   * where nothing article-like was found.
   */
  async toggleReader(tab: Tab): Promise<void> {
    if (tab.url.startsWith("moon://reader/")) {
      const article = this.articles.get(tab.id);
      const back = tab.wc?.navigationHistory;
      if (back?.canGoBack()) back.goBack();
      else if (article) tab.load(article.url);
      return;
    }
    const article = await tab.article();
    if (!article) {
      tab.window.notify("This page has no article to show in the reader view.");
      return;
    }
    this.articles.set(tab.id, article);
    tab.load(readerUrl(article.url));
  }

  /** Saves the tab's page (or the article of its reader view) to the reading list. */
  async addToReadingList(tab: Tab): Promise<void> {
    if (tab.window.isPrivate) return;
    const shown = this.articles.get(tab.id);
    const inReader = tab.url.startsWith("moon://reader/") && shown;
    if (!inReader && !/^https?:/.test(tab.url)) return;
    const article = inReader ? shown : tab.readerable ? await tab.article() : null;
    this.profile.addReading({
      url: inReader ? shown.url : tab.url,
      title: article?.title || tab.title,
      excerpt: article?.excerpt ?? "",
    });
    this.notifyInternal("reading");
    tab.window.notify("Saved to your reading list.");
  }

  /** The last closed tabs and windows, newest first, for menus and the palette. */
  recentlyClosed(): RecentlyClosed[] {
    const seen = new Set<string>();
    return this.closed
      .toReversed()
      .filter((c) => {
        // A page closed several times is listed once.
        if ("window" in c) return true;
        const known = seen.has(c.tab.url);
        seen.add(c.tab.url);
        return !known;
      })
      .slice(0, 10)
      .map((c) => {
        if ("tab" in c) return { id: c.id, url: c.tab.url, title: c.tab.title, tabs: 0 };
        const tabs = allTabsOf(c.window);
        const front = c.window.tabs[c.window.active] ?? tabs[0];
        return { id: c.id, url: front.url, title: front.title, tabs: tabs.length };
      });
  }

  hasClosedTabs(): boolean {
    return this.closed.length > 0;
  }

  /** The last closed tab or window, or the one with this id (see recentlyClosed). */
  reopenClosedTab(win: MoonWindow, id?: number): void {
    if (win.isPrivate) return;
    const at =
      id === undefined ? this.closed.length - 1 : this.closed.findIndex((c) => c.id === id);
    if (at < 0) return;
    const [closed] = this.closed.splice(at, 1);
    if ("window" in closed) {
      this.addWindow({ saved: closed.window });
      this.updateAllWindows();
      return;
    }
    for (const w of this.windows) if (w !== win) w.update();
    const saved = closed.tab;
    const target = [...this.windows].find((w) => w.id === closed.windowId && !w.closed) ?? win;
    target.openTab({
      url: saved.url,
      title: saved.title,
      pinned: false,
      index: closed.index,
      sleeping: true,
      history: saved.entries?.length ? { entries: saved.entries, index: saved.index ?? 0 } : null,
    });
    target.win.focus();
  }

  private sleepIdleTabs(): void {
    const s = this.settings;
    if (!s.sleepTabs) return;
    const now = Date.now();
    const cutoff = now - s.sleepAfterMinutes * 60_000;
    const candidates: Tab[] = [];
    for (const tab of this.allTabs()) {
      if (tab.sleeping || tab.audible || tab.pinned || tab.loading || tab.mustStayAwake()) continue;
      if (tab.window.isVisible(tab) || tab.window.visibleTabs().includes(tab)) continue;
      if (tab.lastActive <= cutoff) tab.sleep();
      else candidates.push(tab);
    }
    if (candidates.length) this.saveMemory(candidates, now);
  }

  /**
   * Memory saver: when Luma as a whole uses more than its share of the
   * machine's RAM, the background tabs unused the longest go to sleep early.
   */
  private saveMemory(candidates: Tab[], now: number): void {
    const metrics = app.getAppMetrics();
    const byPid = new Map(metrics.map((m) => [m.pid, m.memory.workingSetSize]));
    const used = metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0);
    // MOON_MEMORY_BUDGET_MB stands in for the machine's RAM in tests.
    const forced = Number(process.env.MOON_MEMORY_BUDGET_MB) * 1024;
    const budget = forced > 0 ? forced : memoryBudgetKB(process.getSystemMemoryInfo().total);
    const tabs = new Map(candidates.map((t) => [t.id, t]));
    const ids = tabsToSleepForMemory(
      candidates.map((t) => {
        const wc = t.wc;
        const pid = wc && !wc.isDestroyed() ? wc.getOSProcessId() : 0;
        return { id: t.id, lastActive: t.lastActive, memoryKB: byPid.get(pid) ?? 0 };
      }),
      used,
      budget,
      now,
    );
    for (const id of ids) tabs.get(id)?.sleep();
  }

  // ---- Protection ----

  /** False when the user switched Luma Shield off for the site of `pageUrl`. */
  siteProtected(pageUrl: string): boolean {
    const site = protectionSiteOf(pageUrl);
    return !!site && !this.settings.protectionAllowlist.includes(site);
  }

  /** Blocking and cookie rules apply unless the user switched them off for the site. */
  protectionActive(pageUrl: string): boolean {
    if (!this.settings.adblock && !this.settings.blockThirdPartyCookies) return false;
    const site = protectionSiteOf(pageUrl);
    if (!site) return false;
    return !this.settings.protectionAllowlist.includes(site);
  }

  toggleProtection(tab: Tab): void {
    const site = protectionSiteOf(tab.url);
    if (!site) return;
    const list = this.settings.protectionAllowlist;
    this.updateSettings({
      protectionAllowlist: list.includes(site) ? list.filter((s) => s !== site) : [...list, site],
    });
    tab.reload();
  }

  /** Lets the person choose a part of the tab's page, and hides it on its site from now on. */
  async hideElement(tab: Tab, at: { x: number; y: number } | null = null): Promise<void> {
    const site = protectionSiteOf(tab.url);
    if (!site) return;
    const selector = await tab.pickElement(at);
    if (selector === null) return;
    const isPrivate = tab.window.isPrivate;
    if (!this.hidden.add(site, selector, isPrivate)) {
      tab.window.notify("This part of the page can't be hidden.");
      return;
    }
    await this.hiddenChanged(site);
    tab.window.notify("Hidden on this site. Luma Shield shows it again.");
  }

  /** Shows again what was hidden on the tab's site. */
  async showHidden(tab: Tab): Promise<void> {
    const site = protectionSiteOf(tab.url);
    if (!site) return;
    this.hidden.clear(site, tab.window.isPrivate);
    await this.hiddenChanged(site);
  }

  private async hiddenChanged(site: string): Promise<void> {
    const tabs = this.allTabs().filter((t) => protectionSiteOf(t.url) === site);
    await Promise.all(tabs.map((t) => t.applyHidden()));
    this.updateAllWindows();
  }

  /** The tab's page as a PDF in the downloads folder. */
  async savePdf(tab: Tab): Promise<void> {
    const wc = tab.wc;
    if (!wc || wc.isDestroyed()) return;
    const folder = this.settings.downloadDir || app.getPath("downloads");
    const url = tab.url;
    try {
      const file = await savePagePdf(wc, folder, pdfName(tab.title, hostOf(url)));
      this.downloads.addFile(file.path, url, file.size, tab.window.isPrivate);
      tab.window.notify("Saved as a PDF in your downloads.");
    } catch (err) {
      console.warn("[moon] the page can't be saved as a PDF:", err);
      tab.window.notify("The page could not be saved as a PDF.");
    }
  }

  /** What plays in the tabs a window may know of: all normal ones, or all private ones. */
  media(isPrivate: boolean): MediaInfo[] {
    return this.allTabs()
      .filter((t) => t.media && t.window.isPrivate === isPrivate)
      .map((t) => ({
        tabId: t.id,
        title: t.title || hostOf(t.url),
        site: hostOf(t.url).replace(/^www\./, ""),
        favicon: t.favicon,
        playing: t.media!.playing,
        controllable: t.media!.controllable,
        muted: t.muted,
      }));
  }

  /** The media panel's buttons, for a tab in any window of the same kind. */
  mediaAction(from: MoonWindow, tabId: number, action: MediaAction): void {
    const tab = this.tabById(tabId);
    if (!tab || tab.window.isPrivate !== from.isPrivate) return;
    if (action === "toggle") void tab.toggleMedia();
    else if (action === "mute") tab.toggleMute();
    else {
      tab.window.activate(tab.id);
      if (tab.window !== from) {
        if (tab.window.win.isMinimized()) tab.window.win.restore();
        tab.window.win.focus();
      }
    }
    this.updateAllWindows();
  }

  /** A screenshot of the tab's page: to the clipboard and the downloads folder. */
  async screenshot(tab: Tab, mode: ScreenshotMode): Promise<void> {
    const wc = tab.wc;
    if (!wc || wc.isDestroyed()) return;
    const folder = this.settings.downloadDir || app.getPath("downloads");
    const shot = await takeScreenshot(wc, mode, folder).catch(() => null);
    if (!shot) {
      tab.window.notify("The screenshot could not be taken.");
      return;
    }
    tab.window.notify(
      mode === "page" && !shot.whole
        ? "Only what is in view could be taken: copied and saved to your downloads."
        : "Screenshot copied and saved to your downloads.",
    );
  }

  /**
   * The page in the interface's language, through Google Translate. The
   * first time, Luma says so: Google then sees the page's address.
   */
  async translate(tab: Tab): Promise<void> {
    if (!/^https?:/.test(tab.url) || isTranslated(tab.url)) return;
    if (!this.settings.translateConfirmed) {
      const answer = await tab.window.askFull({
        tone: "calm",
        glyph: "page",
        title: "Translate with Google?",
        message:
          "Luma has no translator of its own: the page opens through Google Translate, so Google sees its address and content. Pages behind a sign-in may not translate.",
        checkbox: "Don't ask again",
        buttons: [
          { label: "Cancel", style: "secondary" },
          { label: "Translate", style: "primary" },
        ],
        defaultId: 1,
        cancelId: 0,
      });
      if (answer.response !== 1) return;
      if (answer.checked) this.updateSettings({ translateConfirmed: true });
    }
    tab.load(translateUrl(tab.url, this.language()));
  }

  /** Dark websites: off for the tab's site, or on again (an exception). */
  toggleForceDarkSite(tab: Tab): void {
    const site = protectionSiteOf(tab.url);
    if (!site) return;
    const list = this.settings.forceDarkExceptions;
    this.updateSettings({
      forceDarkExceptions: list.includes(site) ? list.filter((s) => s !== site) : [...list, site],
    });
  }

  // ---- Settings ----

  /**
   * Makes Chromium look names up as the settings say: a built-in choice or a
   * DNS-over-HTTPS server of the user's directly, a plain one of theirs
   * through the DNS bridge.
   */
  private async applyDns(): Promise<void> {
    const generation = ++this.dnsGeneration;
    const { secureDns, customDns } = this.settings;
    const custom = chosenCustomDns(secureDns, customDns);
    let bridge: string | null = null;
    if (custom?.parsed.kind === "plain") {
      const { host, port } = custom.parsed;
      try {
        bridge = await this.dnsBridge.start({ host, port, name: custom.name });
      } catch (err) {
        console.error("[moon] the DNS bridge didn't start:", err);
      }
    } else {
      this.dnsBridge.stop();
    }
    // A later change of the settings wins.
    if (generation !== this.dnsGeneration) return;
    app.configureHostResolver(hostResolverConfig(secureDns, customDns, bridge));
    this.dnsBridge.clearCaches();
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const before = this.settings;
    const after = mergeSettings(before, patch, process.platform);
    this.profile.settings.set(after);
    if (before.theme !== after.theme) nativeTheme.themeSource = after.theme;
    if (before.language !== after.language) setLanguage(this.language());
    if (before.spellcheck !== after.spellcheck) {
      for (const ses of [this.normalSession, this.privateSes])
        if (ses) applySpellcheck(ses, after.spellcheck);
    }
    if (before.webrtcProtection !== after.webrtcProtection) {
      for (const tab of this.allTabs()) {
        tab.wc?.setWebRTCIPHandlingPolicy(
          after.webrtcProtection ? "default_public_interface_only" : "default",
        );
      }
    }
    if (before.adblockAnnoyances !== after.adblockAnnoyances) this.adblock.listsChanged();
    if (before.aiMcpServer !== after.aiMcpServer) void this.mcp.apply();
    if (before.syncEnabled !== after.syncEnabled) this.sync.apply();
    if (
      before.forceDark !== after.forceDark ||
      JSON.stringify(before.forceDarkExceptions) !== JSON.stringify(after.forceDarkExceptions)
    )
      for (const tab of this.allTabs()) void tab.applyForceDark();
    // MoonTok: every TikTok tab takes the change at once, without a reload.
    if (
      before.tiktokMod !== after.tiktokMod ||
      JSON.stringify(tiktokPrefs(before)) !== JSON.stringify(tiktokPrefs(after))
    ) {
      for (const tab of this.allTabs()) tab.applyTikTok();
    }
    if (
      before.secureDns !== after.secureDns ||
      JSON.stringify(before.customDns) !== JSON.stringify(after.customDns)
    )
      void this.applyDns();
    this.updateAllWindows();
    this.notifyInternal("settings");
    return after;
  }

  /**
   * Tells the open internal pages that something they show has changed: at
   * once, then at most once a second for each kind. A page that changes its
   * address many times a second would otherwise have every New Tab page
   * work out its top sites as often.
   */
  /** A search from the address bar or the New Tab page (normal windows only). */
  recordSearch(query: string, engine: string, url: string): void {
    this.profile.recordSearch(query, engine, url);
    this.notifyInternal("history");
  }

  notifyInternal(event: InternalEvent): void {
    const recent = this.notified.get(event);
    if (recent) {
      recent.again = true;
      return;
    }
    const entry = { again: false };
    this.notified.set(event, entry);
    setTimeout(() => {
      this.notified.delete(event);
      if (entry.again) this.notifyInternal(event);
    }, 1000);
    this.sendInternal(event);
  }

  private sendInternal(event: InternalEvent): void {
    for (const wc of webContents.getAllWebContents()) {
      // Tabs, and the chat page in a side panel (it follows the theme too).
      if (wc.isDestroyed() || !(this.tabFor(wc.id) || this.panelWindow(wc.id))) continue;
      if (isInternalUrl(wc.getURL())) wc.send(INTERNAL_EVENT_CHANNEL, event);
    }
  }

  async clearData(options: ClearDataOptions): Promise<void> {
    const since = options.hours > 0 ? Date.now() - options.hours * 3_600_000 : 0;
    if (options.history) {
      this.profile.clearHistory(since);
      this.closed = [];
      if (since === 0) {
        this.profile.stats.get().hiddenTopSites = [];
        this.profile.stats.changed();
      }
    }
    if (options.downloads) this.downloads.clearFinished();
    if (options.cookies) {
      await this.normalSession.clearStorageData();
      await this.normalSession.clearAuthCache();
    }
    if (options.cache) {
      await this.normalSession.clearCache();
      await this.normalSession.clearCodeCaches({});
      await this.normalSession.clearHostResolverCache();
    }
    this.notifyInternal("history");
  }

  // ---- Session restore ----

  /**
   * Saves the open tabs once things are quiet — or a few seconds later at
   * the latest: a page that keeps changing its address must not put it off
   * until a crash or the computer switching off loses the tabs.
   */
  saveSessionSoon(): void {
    if (this.quitting) return;
    const now = Date.now();
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    else this.sessionSince = now;
    const wait = Math.max(0, Math.min(1500, this.sessionSince + 6000 - now));
    this.sessionTimer = setTimeout(() => this.saveSession(), wait);
  }

  /** The open windows (and the ones a quit closed before it was called off). */
  saveSession(also: SavedWindow[] = []): void {
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = null;
    // Quit before the tabs of last time were even read: they stay as they are.
    if (!this.sessionRead) return;
    const windows = [...also, ...this.normalWindows().flatMap((w) => withATab(w.saved()))];
    this.profile.session.set({
      // None open: the last one's tabs stay in the session (windowClosing).
      windows: windows.length ? windows : this.profile.session.get().windows,
      closed: this.closedWindows(),
    });
  }

  /** Everything into the files at once: the computer is about to switch off. */
  saveNow(): void {
    if (!this.quitting) this.saveSession();
    this.profile.flush();
  }

  /** Luma's first windows: the tabs from last time, or a new one. */
  restoreOrOpen(urls: string[]): void {
    this.sessionRead = true;
    this.closed = this.profile.session
      .get()
      .closed.map((window) => ({ id: this.nextClosedId++, at: 0, window }));
    const stats = this.profile.stats.get();
    // Until 0.1.8 a restart opened a new tab and left the tabs behind;
    // now tabs and groups come back. Profiles from then are switched over
    // once (Settings → Tabs & startup can switch it back).
    if (!stats.restoreByDefault) {
      stats.restoreByDefault = true;
      this.profile.stats.changed();
      if (this.settings.startup !== "restore") this.updateSettings({ startup: "restore" });
    }
    // After an update the tabs always come back, also when the new version
    // was started by hand or by Luma Setup instead of "Restart to update".
    this.restoreAnyway = stats.restoreAfterUpdate || this.updatedTo !== null;
    if (this.restoreAnyway) {
      stats.restoreAfterUpdate = false;
      this.profile.stats.changed();
    }
    const win = this.createWindow({ urls });
    this.restoreAnyway = false;
    if (this.profile.locked) void this.sayLocked(win);
  }

  /**
   * The system's keyring said no (on the Mac: "Deny" in the Keychain's
   * question). Without a word it would look as if everything was gone.
   */
  private async sayLocked(win: MoonWindow): Promise<void> {
    const answer = await win.ask({
      tone: "calm",
      glyph: "permission",
      title: "Your tabs, bookmarks and history are locked",
      message:
        "The system's keychain didn't let Luma open them. Nothing is lost: restart Luma and choose “Always Allow”.",
      buttons: [
        { label: "Not now", style: "secondary" },
        { label: "Restart", style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    if (answer === 1) this.restart();
  }

  /**
   * With no normal window open: the windows waiting in the session, opened
   * again. Returns the one in front, or null when there is nothing to bring
   * back — or the person wants a new tab at the start: then the windows are
   * under "Recently closed" instead. Workspaces are set up to stay: a window
   * with some opens either way, then with a new tab in front.
   */
  private bringTabsBack(): MoonWindow | null {
    if (this.normalWindows().length) return null;
    const waiting = this.profile.session.get().windows;
    if (!waiting.length) return null;
    // Taken: from here on they are open, or under "Recently closed".
    this.profile.session.get().windows = [];
    let front: MoonWindow | null = null;
    const restore = this.settings.startup === "restore" || this.restoreAnyway;
    for (const saved of waiting) {
      if (restore || hasWorkspaces(saved)) {
        try {
          front = this.addWindow({ saved });
        } catch (err) {
          console.error("[moon] a window could not be opened again:", err);
          this.rememberWindow(saved);
        }
      } else this.rememberWindow(saved);
    }
    if (!restore && front && front.activeTab?.url !== NEWTAB_URL) front.openTab();
    return front;
  }

  /** Addresses from the command line or another start of the app. */
  openExternalUrls(urls: string[]): void {
    if (this.quitting) {
      this.startAgain(urls);
      return;
    }
    const win = this.focusedWindow();
    if (!win) {
      this.createWindow({ urls });
      return;
    }
    urls.forEach((url, i) => win.openTab({ url, background: i > 0 }));
    if (win.win.isMinimized()) win.win.restore();
    win.win.focus();
  }

  /** Opens the notes of the version Luma was updated to, and hides the hint. */
  showWhatsNew(): void {
    const version = this.updatedTo ?? app.getVersion();
    this.updatedTo = null;
    this.openExternalUrls([`https://github.com/Luna-OS/Moon-Browser/releases/tag/v${version}`]);
    this.updateAllWindows();
  }

  /** Starts Luma again with the same tabs (after changing a setting that needs it). */
  restart(): void {
    this.profile.stats.get().restoreAfterUpdate = true;
    this.profile.stats.changed();
    this.startAgain([]);
    app.quit();
  }

  /**
   * A new start right after this quit, with these links. Also for a click on
   * Luma's icon while it is still quitting (deleting cookies may take a
   * moment): a window opened now would go with the rest. A downloaded update
   * waits for the next quit: it can't be installed under a running Luma.
   */
  startAgain(urls: string[]): void {
    this.updater.installOnQuit(false);
    this.again = [...(this.again ?? []), ...urls];
  }

  /** Luma is gone in a moment. An update being installed opens it by itself. */
  gone(): void {
    if (this.again && !this.updater.installing) relaunch(this.again);
  }

  quit(): void {
    this.quitting = true;
    this.mcp.stop();
    this.sync.stop();
    this.saveSession(this.closedByQuit);
    this.profile.flush();
    if (this.quitTimer) clearTimeout(this.quitTimer);
    this.quitTimer = setTimeout(() => this.stillHere(), QUIT_TIME);
  }

  /** The quit was called off (something kept a window open): Luma goes on as before. */
  private stillHere(): void {
    this.quitTimer = null;
    if (this.clearing) {
      this.quitTimer = setTimeout(() => this.stillHere(), QUIT_TIME);
      return;
    }
    this.quitting = false;
    void this.mcp.apply();
    this.sync.apply();
    const closed = this.closedByQuit;
    this.closedByQuit = [];
    // With a window left, the others are closed ones; without, all wait in the session.
    if (this.normalWindows().length) for (const saved of closed) this.rememberWindow(saved);
    this.saveSessionSoon();
    const urls = this.again;
    this.again = null;
    if (!urls) return;
    this.updater.installOnQuit(true);
    this.openExternalUrls(urls);
  }

  /** "Delete cookies and site data when Luma closes". */
  async clearSiteDataOnExit(): Promise<void> {
    this.clearing = true;
    try {
      await this.normalSession.clearStorageData();
      await this.normalSession.clearAuthCache();
      await this.normalSession.clearCache();
    } finally {
      this.clearing = false;
    }
  }
}
