/**
 * One tab: a page in a WebContentsView, or — while asleep — just its
 * address, title and back/forward history, ready to wake up.
 */
import { isAppLink } from "@shared/app-links";
import { nativeImage, WebContentsView, type NavigationEntry, type WebContents } from "electron";
import { PAGE_BACKGROUND } from "@shared/chrome-colors";
import { shouldFallBackToHttp } from "@shared/https";
import { isInternalUrl, isNewTabUrl, NEWTAB_URL } from "@shared/internal";
import { displayUrl } from "@shared/display";
import { hiddenCss } from "@shared/hidden-elements";
import { t } from "@shared/i18n";
import { isEmbedAdPopup, originOf, protectionSiteOf } from "@shared/sites";
import { isTikTok, tiktokPrefs } from "@shared/tiktok";
import type { ReaderArticle, SecurityState, TabError, TabInfo } from "@shared/types";
import { showPageMenu } from "./context-menu";
import { axoScript } from "./perplexity/axo";
import { isPerplexity, PERPLEXITY_CSS } from "./perplexity/theme";
import { FIELD_CONTRAST_SCRIPT, FIELD_CONTRAST_WORLD } from "./field-contrast";
import { SELECT_CONTRAST_SCRIPT } from "./select-contrast";
import { FORCE_DARK_CSS, FORCE_DARK_WORLD, LIGHT_PAGE_SCRIPT } from "./force-dark";
import { PICKER_WORLD, pickerScript } from "./hide-element";
import { controlMedia, lookAtMedia, type MediaFound } from "./media";
import { MAX_FAVICON_LENGTH } from "./profile";
import type { SavedTab } from "./saved-session";
import { extractScript, parseArticle, READER_WORLD, readerableScript } from "./reader";
import { tiktokScript } from "./tiktok/page";
import { TIKTOK_CSS } from "./tiktok/theme";
import type { MoonWindow } from "./window";
import { youtubeLook } from "./youtube/theme";

const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
const GESTURE_WINDOW = 5_000;
/** Keeps what pages show readable; macOS shows lists in its own menu. */
const READABLE_SCRIPT =
  process.platform === "darwin"
    ? FIELD_CONTRAST_SCRIPT
    : `${FIELD_CONTRAST_SCRIPT};\n${SELECT_CONTRAST_SCRIPT}`;

export interface TabInit {
  url?: string;
  title?: string;
  pinned?: boolean;
  openerId?: number | null;
  /** Adopt a page the opener created (window.open, target=_blank). */
  webContents?: WebContents;
  /** Start asleep: the page loads when the tab is first shown. */
  sleeping?: boolean;
  history?: { entries: NavigationEntry[]; index: number } | null;
  referrer?: string;
  /** The tab group it starts in. */
  groupId?: number | null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** Chromium lists candidate icons; prefer real image URLs. */
/** Runs in a page's frame: "on", "off" or "none" (no video there). */
const PIP_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return "off";
  }
  const videos = Array.from(document.querySelectorAll("video")).filter(
    (v) => v.readyState > 0 && !v.disablePictureInPicture,
  );
  if (!videos.length) return "none";
  const area = (v) => v.clientWidth * v.clientHeight;
  videos.sort((a, b) => Number(a.paused) - Number(b.paused) || area(b) - area(a));
  await videos[0].requestPictureInPicture();
  return "on";
})().catch(() => "none")`;

function pickFavicon(favicons: string[]): string | null {
  return favicons.find((f) => /^(https?:|data:image\/)/i.test(f)) ?? null;
}

/**
 * The icon as the tab keeps it. It goes into every state message for the
 * window and into the history, so a big data: image is scaled down to 32
 * pixels, and left out if it's still too big (or can't be read).
 */
function fitFavicon(icon: string): string | null {
  if (icon.length <= MAX_FAVICON_LENGTH) return icon;
  if (!/^data:image\//i.test(icon)) return null;
  try {
    const image = nativeImage.createFromDataURL(icon);
    if (image.isEmpty()) return null;
    const small = image.resize({ width: 32, quality: "good" }).toDataURL();
    return small.length <= MAX_FAVICON_LENGTH ? small : null;
  } catch {
    return null;
  }
}

/** Addresses a page may open or navigate to by itself. */
/** The extension ID of a chrome-extension: URL (URL.origin is "null" for those). */
function extensionHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "chrome-extension:" ? u.host : null;
  } catch {
    return null;
  }
}

function isOpenable(url: string, from: string): boolean {
  if (/^(https?|about|blob|data):/i.test(url))
    return !/^data:/i.test(url) || /^data:image\//i.test(url);
  if (isInternalUrl(url)) return isInternalUrl(from);
  // An extension's own pages may open more of its pages.
  if (/^chrome-extension:/i.test(url))
    return extensionHost(url) !== null && extensionHost(url) === extensionHost(from);
  return false;
}

/** The isolated world Axo runs in, apart from the page's own scripts. */
const AXO_WORLD = 1077;
/** The isolated world MoonTok's page script runs in (src/main/tiktok/page.ts). */
const TIKTOK_WORLD = 1078;

export class Tab {
  private static nextId = 1;
  readonly id = Tab.nextId++;
  view: WebContentsView | null = null;
  /** The page of `view`. Kept separately: a view forgets its page once it is destroyed. */
  private contents: WebContents | null = null;
  private contentsId = -1;
  url: string;
  title: string;
  favicon: string | null = null;
  /** The key of the dark style inserted into the page (force-dark.ts), while it is. */
  private darkCss: string | null = null;
  /** The page looks like an article (see reader.ts); checked after each load. */
  readerable = false;
  /** The language the page says it is in (its <html lang>), "" where it doesn't. */
  lang = "";
  pinned: boolean;
  muted = false;
  audible = false;
  /** What plays or was just paused here, for the media button (src/main/media.ts). */
  media: { playing: boolean; controllable: boolean } | null = null;
  private mediaTimer: NodeJS.Timeout | null = null;
  /** The inserted style that hides parts of the page (applyHidden). */
  private hiddenStyle: string | null = null;
  private hiddenRun = 0;
  loading = false;
  crashed = false;
  error: TabError | null = null;
  blocked = 0;
  lastActive = Date.now();
  openerId: number | null;
  /**
   * The page that opened this tab as a pop-up, until the tab shows a page
   * of its own: its redirects are checked against Shield's pop-up rules.
   */
  popupOpener: string | null = null;
  /** Its tab group, if any (see MoonWindow's groups). */
  groupId: number | null;
  private lastGesture = 0;
  private gestureFrame: string | null = null;
  /** For a pop-up: the embedded frame of its opener the click was in. */
  popupFrame: string | null = null;
  private typed = false;
  private closing = false;
  private dialogOpen = false;
  /** The page's own alert(), confirm() or prompt() questions waiting for an answer. */
  pageDialogs = 0;
  /** The page shows something in full screen. */
  private fullscreen = false;
  /** The icon the page offered last, before fitFavicon. */
  private faviconSource: string | null = null;
  /** Set by the request pipeline when it stops a page on purpose. */
  private pendingError: TabError | null = null;
  private history: { entries: NavigationEntry[]; index: number } | null;

  constructor(
    public window: MoonWindow,
    init: TabInit = {},
  ) {
    this.url = init.url ?? NEWTAB_URL;
    this.title = init.title ?? "";
    this.pinned = init.pinned ?? false;
    this.openerId = init.openerId ?? null;
    this.groupId = init.groupId ?? null;
    this.history = init.history ?? null;
    if (init.webContents) {
      this.createView(init.webContents);
    } else if (!init.sleeping) {
      this.createView();
      this.startLoad(init.referrer);
    }
  }

  private get browser() {
    return this.window.browser;
  }

  get wc(): WebContents | null {
    const wc = this.contents;
    return wc && !wc.isDestroyed() ? wc : null;
  }

  get sleeping(): boolean {
    return this.view === null;
  }

  // ---- Life cycle ----

  private createView(existing?: WebContents): void {
    const view = existing
      ? new WebContentsView({ webContents: existing })
      : new WebContentsView({ webPreferences: this.window.tabPreferences() });
    this.view = view;
    this.paintBackground(this.url);
    const wc = view.webContents;
    this.contents = wc;
    this.contentsId = wc.id;
    this.browser.registerTab(wc.id, this);
    this.browser.extensions.addTab(wc, this.window);
    wc.setAudioMuted(this.muted);
    wc.setWebRTCIPHandlingPolicy(
      this.browser.settings.webrtcProtection ? "default_public_interface_only" : "default",
    );
    this.wire(wc);
  }

  /** MoonTok's CSS is in this tab's page (it is, once per document). */
  private tiktokCss = false;

  /**
   * MoonTok on a TikTok page: its CSS once, and the page script with the
   * settings now — or, with MoonTok off, the script told to step back.
   */
  applyTikTok(): void {
    const wc = this.contents;
    if (!wc || wc.isDestroyed() || !isTikTok(wc.getURL())) return;
    const s = this.browser.settings;
    if (!s.tiktokMod && !this.tiktokCss) return;
    if (s.tiktokMod && !this.tiktokCss) {
      this.tiktokCss = true;
      void wc.insertCSS(TIKTOK_CSS, { cssOrigin: "author" }).catch(() => undefined);
    }
    const prefs = s.tiktokMod ? tiktokPrefs(s) : null;
    void wc
      .executeJavaScriptInIsolatedWorld(TIKTOK_WORLD, [{ code: tiktokScript(prefs) }])
      .catch(() => undefined);
  }

  /**
   * What shows before a page paints: white for the web, like other
   * browsers, and the theme's background for Moon's own pages.
   */
  paintBackground(url = this.url): void {
    this.view?.setBackgroundColor(
      isInternalUrl(url) ? PAGE_BACKGROUND[this.browser.resolvedTheme()] : "#ffffff",
    );
  }

  private startLoad(referrer?: string): void {
    const wc = this.wc;
    if (!wc) return;
    const history = this.history;
    this.history = null;
    if (history && history.entries.length) {
      wc.navigationHistory.restore(history).catch(() => undefined);
    } else {
      wc.loadURL(this.url, referrer ? { httpReferrer: referrer } : undefined).catch(
        () => undefined,
      );
    }
  }

  /** Not while it closes, or while its page waits for an answer. */
  get movable(): boolean {
    return !this.closing && this.pageDialogs === 0 && !this.dialogOpen;
  }

  /**
   * Moves the tab, its page and all, into another window of the same kind
   * (private or not: a page can't change its session). Whatever the page
   * holds — a video playing, a form half filled in — goes along.
   */
  moveTo(target: MoonWindow): boolean {
    const from = this.window;
    if (target === from || target.isPrivate !== from.isPrivate || !this.movable) return false;
    const wc = this.wc;
    if (this.view) from.detach(this.view);
    if (wc) this.browser.extensions.removeTab(wc);
    this.window = target;
    if (wc) this.browser.extensions.addTab(wc, target);
    // Groups belong to a window; pinned tabs stay with theirs.
    this.groupId = null;
    this.pinned = false;
    this.openerId = null;
    from.removeTab(this);
    return true;
  }

  /** Wakes a sleeping tab. */
  wake(): void {
    if (this.view || this.closing) return;
    this.createView();
    this.startLoad();
    this.changed();
  }

  /** Frees the page's memory; the tab keeps its address and history. */
  sleep(): void {
    const wc = this.wc;
    if (!wc || this.closing) return;
    const nav = wc.navigationHistory;
    const entries = nav.getAllEntries().filter((e) => !!e.url);
    this.history = entries.length
      ? { entries, index: Math.max(0, Math.min(entries.length - 1, nav.getActiveIndex())) }
      : null;
    this.destroyView();
    this.loading = false;
    this.audible = false;
    this.changed();
  }

  private destroyView(): void {
    const view = this.view;
    const wc = this.contents;
    this.view = null;
    this.contents = null;
    if (view) this.window.detach(view);
    this.browser.unregisterTab(this.contentsId);
    this.showMedia(null);
    if (wc) this.browser.extensions.removeTab(wc);
    if (wc && !wc.isDestroyed()) wc.close();
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.browser.rememberClosed(this);
    const wc = this.wc;
    if (!wc || this.crashed) {
      this.finishClose();
      return;
    }
    wc.close({ waitForBeforeUnload: true });
    // A page stuck in "beforeunload" must not keep its tab open forever.
    setTimeout(() => {
      if (this.closing && !this.dialogOpen) this.finishClose();
    }, 2_500);
  }

  /**
   * Gone without a trace: no "recently closed", no unload questions. For a
   * workspace being put aside, whose tabs are kept as saved ones.
   */
  discard(): void {
    if (this.closing) return;
    this.closing = true;
    this.browser.upgraded.delete(this.id);
    this.browser.permissions.cancelTab(this.id);
    this.destroyView();
  }

  private finishClose(): void {
    this.browser.upgraded.delete(this.id);
    this.window.removeTab(this);
    this.destroyView();
  }

  // ---- Navigation ----

  load(url: string, options: { typed?: boolean } = {}): void {
    this.typed = options.typed ?? false;
    this.error = null;
    if (!this.view) {
      this.url = url;
      this.history = null;
      this.wake();
      return;
    }
    this.wc?.loadURL(url).catch(() => undefined);
  }

  reload(ignoreCache = false): void {
    const wc = this.wc;
    if (!wc) return this.wake();
    if (this.error && !wc.getURL()) {
      this.load(this.error.url);
      return;
    }
    this.crashed = false;
    this.error = null;
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
    this.changed();
  }

  back(): void {
    if (this.wc?.navigationHistory.canGoBack()) this.wc.navigationHistory.goBack();
  }

  forward(): void {
    if (this.wc?.navigationHistory.canGoForward()) this.wc.navigationHistory.goForward();
  }

  stop(): void {
    this.wc?.stop();
  }

  /** The request pipeline stopped the next page load: show why. */
  failNext(error: TabError): void {
    this.pendingError = error;
  }

  /**
   * Continue past a warning after the user chose to: over HTTP for a site
   * without HTTPS, or to a page Luma Shield blocked. Remembered until the
   * browser closes.
   */
  proceed(): void {
    const error = this.error;
    if (!error || error.kind === "network") return;
    const host = hostOf(error.url);
    if (error.kind === "https") this.browser.httpsExceptions.add(host);
    else this.browser.shieldExceptions.add(host);
    this.load(error.url);
  }

  focus(): void {
    this.wc?.focus();
  }

  // ---- Page state ----

  /**
   * The page's video in a window of its own (picture-in-picture), or back
   * when one already is. The video playing, else the largest, in any frame
   * (YouTube embeds play in one). With a user gesture, as browsers ask.
   */
  async pictureInPicture(): Promise<boolean> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return false;
    for (const frame of wc.mainFrame.framesInSubtree) {
      try {
        const result: unknown = await frame.executeJavaScript(PIP_SCRIPT, true);
        if (result === "on" || result === "off") return true;
      } catch {
        // A frame that went away, or one that can't run scripts.
      }
    }
    return false;
  }

  /** Whether the page is shown dark by Luma (Settings → Appearance), and makes it so. */
  get forcedDark(): boolean {
    return this.darkCss !== null;
  }

  /**
   * Shows a light page dark, or takes the dark style away again, as the
   * settings say (on, and the site not an exception).
   */
  async applyForceDark(): Promise<void> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return;
    const s = this.browser.settings;
    const site = protectionSiteOf(this.url);
    const wanted =
      s.forceDark && /^https?:/.test(this.url) && !!site && !s.forceDarkExceptions.includes(site);
    if (!wanted) {
      const key = this.darkCss;
      this.darkCss = null;
      if (key) {
        await wc.removeInsertedCSS(key).catch(() => undefined);
        this.changedQuietly();
      }
      return;
    }
    if (this.darkCss) return;
    const url = this.url;
    const light: unknown = await wc
      .executeJavaScriptInIsolatedWorld(FORCE_DARK_WORLD, [{ code: LIGHT_PAGE_SCRIPT }])
      .catch(() => false);
    if (light !== true || this.darkCss || this.url !== url || wc.isDestroyed()) return;
    this.darkCss = await wc.insertCSS(FORCE_DARK_CSS, { cssOrigin: "user" }).catch(() => null);
    this.changedQuietly();
  }

  /** The page whose article and language were last looked at. */
  private pageInfoFor = "";

  /** A tab comes to the front: its page is looked at if it wasn't yet. */
  pageInfoForShowing(): void {
    if (!this.loading && this.pageInfoFor !== this.url) void this.checkReaderable();
  }

  /** Whether the page is an article the reader view can show, and its language. */
  private async checkReaderable(): Promise<void> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed() || !/^https?:/.test(this.url)) return;
    const url = this.url;
    this.pageInfoFor = url;
    try {
      const result: unknown = await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [
        { code: readerableScript() },
      ]);
      if (this.url !== url) return;
      const r = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
      const readerable = r.readerable === true;
      const lang = typeof r.lang === "string" ? r.lang.toLowerCase() : "";
      if (readerable !== this.readerable || lang !== this.lang) {
        this.readerable = readerable;
        this.lang = lang;
        this.changedQuietly();
      }
    } catch {
      // The page went away meanwhile.
    }
  }

  /** The page's article, as the reader view shows it; null where there is none. */
  async article(): Promise<ReaderArticle | null> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed() || !/^https?:/.test(this.url)) return null;
    try {
      return parseArticle(
        await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: extractScript() }]),
      );
    } catch {
      return null;
    }
  }

  /**
   * Hides what the person hid on this site (`fresh`: in a page that just
   * started, where no style of Luma's is yet).
   */
  async applyHidden(fresh = false): Promise<void> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return;
    const run = ++this.hiddenRun;
    if (fresh) this.hiddenStyle = null;
    const before = this.hiddenStyle;
    const site = protectionSiteOf(wc.getURL());
    const css = site ? hiddenCss(this.browser.hidden.list(site, this.window.isPrivate)) : "";
    if (!css && !before) return;
    const key = css ? await wc.insertCSS(css, { cssOrigin: "user" }).catch(() => null) : null;
    if (wc.isDestroyed()) return;
    // Overtaken by a newer page or a newer change: this one goes again.
    const old = run === this.hiddenRun ? before : key;
    if (run === this.hiddenRun) this.hiddenStyle = key;
    if (old) await wc.removeInsertedCSS(old).catch(() => undefined);
  }

  /** Lets the person choose a part of the page: its selector, "" or null (cancelled). */
  async pickElement(at: { x: number; y: number } | null): Promise<string | null> {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return null;
    const url = wc.getURL();
    wc.focus();
    const zoom = wc.getZoomFactor();
    const answer: unknown = await wc
      .executeJavaScriptInIsolatedWorld(PICKER_WORLD, [
        {
          code: pickerScript(
            {
              hint: t("Choose what to hide"),
              larger: t("Larger"),
              smaller: t("Smaller"),
              hide: t("Hide"),
              cancel: t("Cancel"),
            },
            at && { x: at.x / zoom, y: at.y / zoom },
          ),
        },
      ])
      .catch(() => null);
    if (typeof answer !== "string" || wc.isDestroyed()) return null;
    return protectionSiteOf(wc.getURL()) === protectionSiteOf(url) ? answer : null;
  }

  /** Something started or stopped playing: looks at the page a moment later. */
  private lookAtMediaSoon(): void {
    if (this.mediaTimer) clearTimeout(this.mediaTimer);
    this.mediaTimer = setTimeout(() => {
      this.mediaTimer = null;
      const wc = this.wc;
      if (wc && !wc.isDestroyed() && (this.audible || this.media))
        void lookAtMedia(wc).then((found) => this.setMedia(wc, found));
    }, 150);
  }

  private setMedia(wc: WebContents, found: MediaFound): void {
    if (this.wc !== wc) return;
    const controllable = found.playing || found.held;
    const playing = found.playing || (this.audible && !found.held);
    this.showMedia(playing || found.held ? { playing, controllable } : null);
  }

  private showMedia(media: Tab["media"]): void {
    if (this.media?.playing === media?.playing && this.media?.controllable === media?.controllable)
      return;
    this.media = media;
    // Every window's media button may show this tab.
    this.browser.updateAllWindows();
  }

  /** Pauses what plays in the tab, or goes on with it. */
  async toggleMedia(): Promise<void> {
    const wc = this.wc;
    if (!wc || !this.media?.controllable) return;
    const found = await controlMedia(wc, this.media.playing ? "pause" : "play");
    if (this.wc !== wc) return;
    const { playing, held } = found;
    this.showMedia(playing || held ? { playing, controllable: true } : null);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.wc?.setAudioMuted(this.muted);
    this.changed();
  }

  zoomBy(direction: 1 | -1 | 0): void {
    const wc = this.wc;
    if (!wc) return;
    const current = Math.round(wc.getZoomFactor() * 100);
    let next = 100;
    if (direction === 1)
      next = ZOOM_STEPS.find((z) => z > current) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
    if (direction === -1)
      next = [...ZOOM_STEPS].reverse().find((z) => z < current) ?? ZOOM_STEPS[0];
    wc.setZoomFactor(next / 100);
    const host = hostOf(this.url);
    if (host && !this.window.isPrivate) {
      const zoom = this.browser.profile.zoom.get();
      if (next === 100) delete zoom[host];
      else zoom[host] = next;
      this.browser.profile.zoom.changed();
    }
    // Chromium applies zoom per site, so other tabs of the site changed too.
    this.browser.updateAllWindows();
  }

  private applySavedZoom(): void {
    const wc = this.wc;
    if (!wc) return;
    const saved = this.window.isPrivate
      ? undefined
      : this.browser.profile.zoom.get()[hostOf(this.url)];
    const factor = (saved ?? 100) / 100;
    if (Math.abs(wc.getZoomFactor() - factor) > 0.001) wc.setZoomFactor(factor);
  }

  /** Whether Shield's pop-up rules stop `url` from opening from the page `opener`. */
  /**
   * An ad pop-up: by the lists' $popup rules, or one that an embedded
   * player opens to a third site (isEmbedAdPopup) — unless the user lets
   * the page open pop-ups.
   */
  shieldBlocksPopup(url: string, opener: string, frame: string | null = null): boolean {
    const browser = this.browser;
    if (!browser.settings.adblock || !browser.siteProtected(opener)) return false;
    if (browser.shieldExceptions.has(hostOf(opener))) return false;
    if (browser.adblock.popupRule(url, opener) !== null) return true;
    return (
      isEmbedAdPopup(url, opener, frame) &&
      !browser.permissions.popupsAllowed(this, originOf(opener))
    );
  }

  countBlocked(): void {
    this.blocked++;
    if (!this.window.isPrivate) this.browser.profile.addBlocked(1);
    this.changedSoon();
  }

  /** Something the person asked for is about to happen in the page (the assistant's click). */
  /**
   * `frame`: the origin of the embedded frame the input was in (null for
   * the page itself), for telling a player's ad pop-ups apart.
   */
  markGesture(frame: string | null = null): void {
    this.lastGesture = Date.now();
    this.gestureFrame = frame;
  }

  /** The embedded frame the last input was in, while it is recent. */
  private recentGestureFrame(): string | null {
    return this.hadRecentGesture() ? this.gestureFrame : null;
  }

  hadRecentGesture(): boolean {
    return Date.now() - this.lastGesture < GESTURE_WINDOW;
  }

  /**
   * Whether sleeping now would cost the user something besides a reload: a
   * call with camera or microphone, a video in full screen, a question the
   * page or the browser is asking.
   */
  mustStayAwake(): boolean {
    return (
      this.fullscreen ||
      this.dialogOpen ||
      this.pageDialogs > 0 ||
      this.browser.permissions.inUse(this.id)
    );
  }

  private security(): SecurityState {
    if (this.error) return "error";
    if (isInternalUrl(this.url)) return "internal";
    if (this.url.startsWith("chrome-extension:")) return "extension";
    if (this.url.startsWith("https:")) return "secure";
    if (this.url.startsWith("file:")) return "local";
    if (this.url.startsWith("http:")) {
      const host = hostOf(this.url);
      return host === "localhost" || host === "127.0.0.1" || host === "[::1]"
        ? "local"
        : "insecure";
    }
    return "internal";
  }

  info(): TabInfo {
    const wc = this.wc;
    const nav = wc?.navigationHistory;
    const fallbackTitle = isNewTabUrl(this.url) ? "New tab" : displayUrl(this.url) || "Untitled";
    return {
      id: this.id,
      url: this.url,
      title: this.title || fallbackTitle,
      favicon: this.favicon,
      loading: this.loading,
      canGoBack: nav ? nav.canGoBack() : !!this.history && this.history.index > 0,
      canGoForward: nav ? nav.canGoForward() : false,
      audible: this.audible,
      muted: this.muted,
      pinned: this.pinned,
      sleeping: this.sleeping,
      crashed: this.crashed,
      blocked: this.blocked,
      security: this.security(),
      zoom: wc ? Math.round(wc.getZoomFactor() * 100) : 100,
      error: this.error,
      groupId: this.groupId,
      readerable: this.readerable,
      forcedDark: this.darkCss !== null,
      lang: this.lang,
      reader: this.url.startsWith("moon://reader/"),
    };
  }

  saved(): SavedTab {
    const wc = this.wc;
    let entries: { url: string; title: string }[] | undefined;
    let index: number | undefined;
    if (wc) {
      const all = wc.navigationHistory.getAllEntries();
      entries = all
        .map((e) => ({ url: e.url, title: e.title }))
        .filter((e) => /^(https?|file|moon):/.test(e.url));
      index = Math.min(entries.length - 1, wc.navigationHistory.getActiveIndex());
    } else if (this.history) {
      entries = this.history.entries.map((e) => ({ url: e.url, title: e.title }));
      index = this.history.index;
    }
    if (entries && entries.length > 50) {
      const drop = entries.length - 50;
      entries = entries.slice(drop);
      index = Math.max(0, (index ?? 0) - drop);
    }
    return { url: this.url, title: this.title, pinned: this.pinned, entries, index };
  }

  private changed(): void {
    this.window.update();
  }

  private changedSoon(): void {
    this.window.updateSoon();
  }

  /**
   * For a title, icon, loading or sound change: shown at once on a tab in
   * view, a moment later on one in the background, so a busy page there
   * (a ticking title, an app changing its address) can't flood the UI.
   */
  private changedQuietly(): void {
    if (this.window.visibleTabs().includes(this)) this.changed();
    else this.changedSoon();
  }

  // ---- Events of the page ----

  private wire(wc: WebContents): void {
    const browser = this.browser;

    wc.on("did-start-loading", () => {
      this.loading = true;
      this.changedQuietly();
    });
    wc.on("did-stop-loading", () => {
      this.loading = false;
      this.changedQuietly();
      // Only for a page on screen: a tab in the background is checked once
      // it is shown (pageInfoForShowing), not while it loads unseen.
      if (this.window.isVisible(this)) void this.checkReaderable();
    });
    wc.on("did-start-navigation", (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      this.readerable = false;
      this.lang = "";
      // A new document: the dark style of the old one is gone with it.
      this.darkCss = null;
      this.paintBackground(details.url);
      if (this.error || this.crashed) {
        this.error = null;
        this.crashed = false;
        this.changed();
      }
    });
    wc.on("did-navigate", (_event, url) => {
      if (this.error && url === this.error.url) return;
      if (/^https?:/i.test(url)) this.popupOpener = this.popupFrame = null;
      this.showMedia(null);
      this.url = url;
      this.blocked = 0;
      browser.permissions.cancelTab(this.id);
      browser.upgraded.delete(this.id);
      this.window.onTabNavigated(this);
      this.applySavedZoom();
      this.recordVisit();
      this.changed();
    });
    // Perplexity in Luma's look, with Axo on its search box (Settings → Search).
    wc.on("dom-ready", () => {
      if (!browser.settings.perplexityLook || !isPerplexity(wc.getURL())) return;
      void wc.insertCSS(PERPLEXITY_CSS, { cssOrigin: "author" }).catch(() => undefined);
      void wc
        .executeJavaScriptInIsolatedWorld(AXO_WORLD, [{ code: axoScript() }])
        .catch(() => undefined);
    });
    // YouTube and YouTube Music in Luma's look (Settings → Appearance). Each
    // is a single-page app, so the style stays for every video it then shows.
    wc.on("dom-ready", () => {
      if (!browser.settings.youtubeLook) return;
      const css = youtubeLook(wc.getURL());
      if (!css) return;
      void wc.insertCSS(css, { cssOrigin: "author" }).catch(() => undefined);
    });
    // Typing (field-contrast.ts) and open lists (select-contrast.ts) are always
    // readable: in the page, and in its frames once they are there (sign-in and
    // payment forms live in frames).
    wc.on("dom-ready", () => {
      void wc
        .executeJavaScriptInIsolatedWorld(FIELD_CONTRAST_WORLD, [{ code: READABLE_SCRIPT }])
        .catch(() => undefined);
    });
    wc.on("did-finish-load", () => {
      for (const frame of wc.mainFrame.framesInSubtree) {
        if (frame === wc.mainFrame) continue;
        frame.executeJavaScript(READABLE_SCRIPT).catch(() => undefined);
      }
    });
    // Light pages dark (Settings → Appearance): checked once the page has a
    // body, and again when it finished loading (its own styles are in).
    wc.on("dom-ready", () => void this.applyForceDark());
    wc.on("did-finish-load", () => void this.applyForceDark());
    // MoonTok: TikTok with Luma's themes, lighter videos and shortcuts
    // (Settings → TikTok). The page script switches the CSS by attributes,
    // so a change of the settings applies at once (applyTikTok).
    wc.on("dom-ready", () => {
      this.tiktokCss = false;
      this.applyTikTok();
    });
    wc.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      if (url !== this.url) browser.saveSessionSoon();
      this.url = url;
      this.recordVisit();
      this.changedQuietly();
    });
    wc.on("page-title-updated", (_event, title) => {
      if (title === this.title) return;
      this.title = title;
      if (!this.window.isPrivate) browser.profile.updateHistory(this.url, { title });
      this.changedQuietly();
    });
    wc.on("page-favicon-updated", (_event, favicons) => {
      const source = pickFavicon(favicons);
      if (source === this.faviconSource) return;
      this.faviconSource = source;
      const icon = source && fitFavicon(source);
      if (icon === this.favicon) return;
      this.favicon = icon;
      if (!this.window.isPrivate && icon)
        browser.profile.updateHistory(this.url, { favicon: icon });
      this.changedQuietly();
    });
    wc.on("did-fail-load", (_event, code, description, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      const pending = this.pendingError;
      this.pendingError = null;
      // -3 is "aborted": the user stopped it or a new navigation replaced it.
      if (!pending && code === -3) return;
      const upgraded = browser.upgraded.get(this.id);
      const httpsUnavailable =
        !!upgraded &&
        validatedURL.startsWith("https:") &&
        hostOf(validatedURL) === upgraded.host &&
        shouldFallBackToHttp(code);
      this.error =
        pending ??
        (httpsUnavailable
          ? { kind: "https", code, description, url: validatedURL.replace(/^https:/, "http:") }
          : {
              kind: "network",
              code,
              description,
              url: validatedURL,
              // Not found because the user's own DNS server didn't answer.
              dnsServer:
                (code === -105 || code === -137) && browser.dnsBridge.unreachable
                  ? browser.dnsBridge.unreachable
                  : undefined,
            });
      this.url = this.error.url;
      this.loading = false;
      browser.upgraded.delete(this.id);
      this.window.layout();
      this.changed();
    });
    wc.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return;
      this.crashed = true;
      this.fullscreen = false;
      this.window.setHtmlFullscreen(this, false);
      this.loading = false;
      this.audible = false;
      this.showMedia(null);
      this.window.layout();
      this.changed();
    });
    wc.on("audio-state-changed", (event) => {
      this.audible = event.audible;
      this.lookAtMediaSoon();
      this.changedQuietly();
    });
    // Chromium keeps a tab "audible" for two seconds after the sound: a pause shows at once.
    wc.on("media-paused", () => this.media && this.lookAtMediaSoon());
    wc.on("media-started-playing", () => this.media && this.lookAtMediaSoon());
    wc.on("found-in-page", (_event, result) => this.window.onFound(this, result));
    wc.on("context-menu", (_event, params) => showPageMenu(this, params));
    wc.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" || input.type === "rawKeyDown") this.markGesture();
      const command = this.window.browser.shortcut(input, this.window);
      if (command) {
        event.preventDefault();
        this.window.command(command);
      }
    });
    wc.on("input-event", (_event, input) => {
      if (
        input.type === "mouseDown" ||
        input.type === "touchStart" ||
        input.type === "gestureTap"
      ) {
        // in the page itself; a frame's own report (markGesture with its
        // origin) arrives after this
        this.markGesture();
      }
    });
    wc.on("focus", () => this.window.onTabFocused(this));
    wc.on("enter-html-full-screen", () => {
      this.fullscreen = true;
      this.window.setHtmlFullscreen(this, true);
    });
    wc.on("leave-html-full-screen", () => {
      this.fullscreen = false;
      this.window.setHtmlFullscreen(this, false);
    });
    wc.on("zoom-changed", (_event, direction) => this.zoomBy(direction === "in" ? 1 : -1));
    // The page asks to confirm leaving. The close is held back (no
    // preventDefault) and asked about without blocking the whole browser;
    // "Leave" then closes the page without asking again.
    wc.on("will-prevent-unload", () => {
      if (!this.closing || this.dialogOpen) return;
      this.dialogOpen = true;
      void this.window.browser
        .ask(
          {
            tone: "calm",
            glyph: "leave",
            eyebrow: displayUrl(originOf(this.url)) || undefined,
            title: "Leave site?",
            message: "Changes you made may not be saved.",
            buttons: [
              { label: "Stay", style: "secondary" },
              { label: "Leave", style: "primary" },
            ],
            defaultId: 0,
            cancelId: 0,
          },
          this.window,
        )
        .then((response) => {
          this.dialogOpen = false;
          if (response === 1) this.finishClose();
          else this.closing = false;
        });
    });
    wc.on("destroyed", () => {
      // Closed by the page (window.close()) or by close(): the tab goes too.
      // A tab that went to sleep has already let go of this page.
      if (this.contents !== wc) return;
      const view = this.view;
      this.view = null;
      this.contents = null;
      this.browser.unregisterTab(this.contentsId);
      this.browser.upgraded.delete(this.id);
      if (view) this.window.detach(view);
      this.window.removeTab(this);
      this.showMedia(null);
    });

    // Web pages may not navigate to Luma's own pages.
    wc.on("will-frame-navigate", (details) => {
      if (!isInternalUrl(details.url)) return;
      let initiator = "";
      try {
        initiator = details.initiator?.url ?? "";
      } catch {
        initiator = "";
      }
      if (!isInternalUrl(initiator)) details.preventDefault();
    });
    wc.on("will-redirect", (details) => {
      if (isInternalUrl(details.url)) details.preventDefault();
    });

    wc.setWindowOpenHandler((details) => {
      const { url, disposition } = details;
      // A link to an app ("Open Discord") in a new window: asked about like
      // one in the page itself, only after a click.
      if (isAppLink(url)) {
        if (this.hadRecentGesture()) browser.permissions.openApp(this, url);
        return { action: "deny" };
      }
      if (!isOpenable(url, this.url)) return { action: "deny" };
      // Ad pop-ups and pop-unders, by the lists' $popup rules — also when
      // the click that opened them was a real one (a video's play button).
      const frame = this.recentGestureFrame();
      if (this.shieldBlocksPopup(url, this.url, frame)) {
        this.countBlocked();
        return { action: "deny" };
      }
      if (disposition === "background-tab") {
        this.window.openTab({
          url,
          background: true,
          openerId: this.id,
          referrer: details.referrer.url || undefined,
        });
        return { action: "deny" };
      }
      if (
        disposition !== "foreground-tab" &&
        !this.hadRecentGesture() &&
        !browser.permissions.popupsAllowed(this, originOf(this.url))
      ) {
        browser.permissions.blockedPopup(this, url);
        return { action: "deny" };
      }
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: (options) => {
          const child = (options as { webContents?: WebContents }).webContents;
          const tab = child
            ? this.window.adoptTab(child, { openerId: this.id, url })
            : this.window.openTab({ url, openerId: this.id });
          tab.popupOpener = this.url;
          tab.popupFrame = frame;
          return tab.wc!;
        },
      };
    });
  }

  private recordVisit(): void {
    if (this.window.isPrivate) return;
    this.browser.profile.recordVisit(this.url, this.title, this.typed);
    this.typed = false;
    this.browser.notifyInternal("history");
  }
}
