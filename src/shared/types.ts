/**
 * Data shapes shared by the main process, the browser UI and the internal
 * pages. Everything here crosses an IPC boundary, so it is plain data only.
 */

import type { AiModelId, CustomAssistant } from "./ai";
import type { CustomDnsServer, DnsSetting } from "./dns";
import type { SiteAccessEntry } from "./extensions";
import type { PasswordPrompt } from "./passwords";
import type { GroupColor, TabGroupInfo } from "./tab-groups";
import type { Language, LanguageSetting } from "./i18n";
import type { TikTokTheme } from "./tiktok";

export type ThemeChoice = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";
export type StartupMode = "newtab" | "restore";
export type SearchEngineId =
  | "perplexity"
  | "duckduckgo"
  | "startpage"
  | "brave"
  | "kagi"
  | "ecosia"
  | "qwant"
  | "google"
  | "bing"
  | "custom";

export interface Settings {
  theme: ThemeChoice;
  /** The interface's language: one Luma speaks, or "auto" for the system's. */
  language: LanguageSetting;
  searchEngine: SearchEngineId;
  /** Search URL with `%s` for the query, used when `searchEngine` is "custom". */
  customSearchUrl: string;
  /** `!w moon` searches Wikipedia, `!gh` opens GitHub, … */
  bangs: boolean;
  /**
   * Search suggestions from DuckDuckGo while typing in the address bar. Off by
   * default: what is typed then leaves the machine before it is sent.
   */
  onlineSuggestions: boolean;
  startup: StartupMode;
  /** Empty for the new tab page. */
  homePage: string;
  showHomeButton: boolean;
  showBookmarksBar: boolean;
  /** The tabs in a bar on the left side instead of the strip at the top. */
  verticalTabs: boolean;
  /** That bar shows only the tabs' icons. */
  sidebarCollapsed: boolean;
  /** That bar is on the right side of the window. */
  sidebarRight: boolean;
  /** Load sites over HTTPS first and fall back to HTTP only when that fails. */
  httpsFirst: boolean;
  adblock: boolean;
  /** Also hide cookie banners and other annoyances. */
  adblockAnnoyances: boolean;
  /** Sites (registrable domains) where all protection is switched off. */
  protectionAllowlist: string[];
  blockThirdPartyCookies: boolean;
  /** Send the Global Privacy Control signal (`Sec-GPC: 1`). */
  globalPrivacyControl: boolean;
  /** Keep WebRTC from revealing local IP addresses. */
  webrtcProtection: boolean;
  /** Remove click IDs and campaign tags (utm_…, fbclid, …) from addresses. */
  stripTrackingParams: boolean;
  /** Which DNS: a built-in choice, or `custom:<id>` for one of `customDns`. */
  secureDns: DnsSetting;
  /** DNS servers the user added and named. */
  customDns: CustomDnsServer[];
  /** Delete cookies and site data when Luma closes. */
  clearOnExit: boolean;
  /** Put tabs to sleep after they were unused for a while. */
  sleepTabs: boolean;
  sleepAfterMinutes: number;
  openTabsNextToActive: boolean;
  askDownloadLocation: boolean;
  /** Empty for the system's downloads folder. */
  downloadDir: string;
  spellcheck: boolean;
  /** Show the frequently visited sites on the new tab page. */
  newTabShortcuts: boolean;
  /** Look for a new version of Luma every few hours. */
  autoUpdate: boolean;
  /**
   * Sites may play protected (DRM) content — Netflix, Disney+, Spotify — with
   * the Widevine module. Takes effect after a restart.
   */
  protectedContent: boolean;
  /** Use the graphics card to draw pages and video. Takes effect after a restart. */
  hardwareAcceleration: boolean;
  /**
   * WebGPU for pages also where Chromium doesn't allow it yet: graphics cards
   * on its list and systems it hasn't shipped it for (Linux). Takes effect
   * after a restart.
   */
  webgpuEverywhere: boolean;
  /** Perplexity in Moon's night-sky look, with Axo the axolotl on its search box. */
  perplexityLook: boolean;
  /** YouTube and YouTube Music in Moon's night-sky look, with a moon on the progress bar. */
  youtubeLook: boolean;
  /** Light websites are shown dark (see src/main/force-dark.ts). */
  forceDark: boolean;
  /** Sync with Luma for Android in the same Wi-Fi (src/main/sync.ts). */
  syncEnabled: boolean;
  /** Translating a page was explained once and need not be asked again. */
  translateConfirmed: boolean;
  /** Sites (eTLD+1) left as they are with forceDark on. */
  forceDarkExceptions: string[];
  /** MoonTok: TikTok with Luma's mod (the theme and the choices below). */
  tiktokMod: boolean;
  /** MoonTok's theme; "original" keeps TikTok's own, with the performance fixes. */
  tiktokTheme: TikTokTheme;
  /** MoonTok: no transitions, animations or blur. */
  tiktokCalm: boolean;
  tiktokHideApp: boolean;
  tiktokHideBanners: boolean;
  tiktokHideCoins: boolean;
  tiktokHideSuggestions: boolean;
  /** MoonTok: a larger video in the middle, comments beside it. */
  tiktokWide: boolean;
  /** MoonTok: ↑/↓, L, M and C on TikTok. */
  tiktokShortcuts: boolean;
  /** The Luma AI button in the toolbar. */
  showAiButton: boolean;
  /** The assistant the button opens: a built-in one's ID or one of `aiAssistants`. */
  aiAssistant: string;
  /** Assistants the user added: a name and an address. */
  aiAssistants: CustomAssistant[];
  /** The model of "Claude (API key)". */
  aiModel: AiModelId;
  /** The API assistant asks before it clicks, types or opens pages. */
  aiAskBeforeActing: boolean;
  /** Claude Code and the Claude app may use Luma's tabs, through Luma's MCP server. */
  aiMcpServer: boolean;
  /** Offer to save passwords, and fill saved ones into sign-in forms. */
  savePasswords: boolean;
  /** Showing, copying or exporting a saved password asks "Is it you?" first. */
  protectPasswords: boolean;
}

export interface TabInfo {
  id: number;
  url: string;
  title: string;
  favicon: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  audible: boolean;
  muted: boolean;
  pinned: boolean;
  sleeping: boolean;
  crashed: boolean;
  /** Ads and trackers blocked on the current page. */
  blocked: number;
  security: SecurityState;
  /** Zoom in percent (100 = normal). */
  zoom: number;
  /** Set when the page failed to load; the UI shows it instead of the page. */
  error: TabError | null;
  /** The tab group it is in (see WindowState.groups). */
  groupId: number | null;
  /** The page looks like an article: the reader view can show it. */
  readerable: boolean;
  /** The tab shows the reader view (moon://reader). */
  reader: boolean;
  /** Luma shows the page dark (Settings → Appearance → Dark websites). */
  forcedDark: boolean;
  /** The language the page says it is in (<html lang>), lower case; "" where it doesn't. */
  lang: string;
}

export interface TabError {
  /**
   * "network": the page could not be loaded;
   * "https": the site has no working HTTPS — offer to continue over HTTP;
   * "blocked": Luma Shield stopped a page on a list of dangerous or tracking sites.
   */
  kind: "network" | "https" | "blocked";
  /** Chromium net error code, e.g. -105 for "name not resolved". */
  code: number;
  description: string;
  url: string;
  /** For "blocked": the filter rule that matched. */
  rule?: string;
  /** The name of the user's DNS server when it didn't answer the lookup. */
  dnsServer?: string;
}

export type SecurityState = "secure" | "insecure" | "internal" | "extension" | "local" | "error";

export interface SplitState {
  leftId: number;
  rightId: number;
  /** Share of the left pane, 0.2 … 0.8. */
  ratio: number;
}

export type PermissionKind =
  | "camera"
  | "microphone"
  | "camera-microphone"
  | "geolocation"
  | "notifications"
  | "clipboard-read"
  | "local-network"
  | "open-external"
  | "popup";

/** What a Moon dialog shows as its picture, when it has no image of its own. */
export type DialogGlyph =
  "extension" | "permission" | "download" | "leave" | "remove" | "page" | "folder";

export interface DialogButton {
  label: string;
  /** "primary" is the suggested answer, "danger" one that can't be taken back. */
  style: "primary" | "secondary" | "danger";
}

/**
 * A question Luma asks inside the window, in its own look, where
 * other browsers show the system's message box.
 */
export interface DialogInfo {
  id: number;
  /** "warning" for a risk the person should weigh (a program download). */
  tone: "calm" | "warning";
  glyph: DialogGlyph;
  /** An image instead of the glyph (a data: URL), e.g. the extension's icon. */
  image?: string;
  /** The small line above the title, e.g. "Extension". */
  eyebrow?: string;
  title: string;
  message?: string;
  /** A labelled list, e.g. what an extension could do. */
  list?: { label: string; items: string[] };
  notes?: string[];
  /** A text field (a page's window.prompt), with the value it starts with. */
  input?: { value: string; secret?: boolean };
  /** A checkbox under the text, e.g. "Don't let this page show more dialogs". */
  checkbox?: string;
  /** In the order shown; the answer is the chosen one's index. */
  buttons: DialogButton[];
  /** Focused first (Enter). */
  defaultId: number;
  /** The answer when the dialog is dismissed (Escape, the window closing). */
  cancelId: number;
}

/** A permission of a site, as the site panel shows it: allowed, blocked, or asked for. */
export type SiteDecision = "allow" | "deny" | "ask";

export interface SitePermission {
  kind: PermissionKind;
  decision: SiteDecision;
}

export interface PermissionPrompt {
  id: number;
  tabId: number;
  origin: string;
  kind: PermissionKind;
  /** For "open-external": the app link; for "popup": the blocked address. */
  detail?: string;
}

export interface FindState {
  tabId: number;
  matches: number;
  active: number;
}

export type DownloadStateName = "progressing" | "completed" | "cancelled" | "interrupted";

export interface DownloadInfo {
  id: string;
  filename: string;
  path: string;
  url: string;
  state: DownloadStateName;
  received: number;
  total: number;
  paused: boolean;
  startTime: number;
}

export interface Bookmark {
  id: string;
  /** Empty for a folder. */
  url: string;
  title: string;
  favicon: string | null;
  created: number;
  /** The folder it's in; null on the bookmarks bar itself. */
  parent: string | null;
  /** A folder: holds the bookmarks (and folders) whose parent it is. */
  isFolder: boolean;
}

/** A folder to choose, with its path ("Anime / New"); null is the bookmarks bar. */
export interface BookmarkFolderChoice {
  id: string | null;
  path: string;
}

export interface HistoryEntry {
  url: string;
  title: string;
  favicon: string | null;
  visits: number;
  typed: number;
  lastVisit: number;
}

export interface Suggestion {
  kind: "go" | "search" | "history" | "bookmark" | "tab" | "first-result" | "online";
  title: string;
  url: string;
  /** For "tab": the tab to switch to. */
  tabId?: number;
  /** A short hint shown at the end of the row ("Search with DuckDuckGo"). */
  detail?: string;
  favicon?: string | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A tab that plays something, for the media button. */
export interface MediaInfo {
  tabId: number;
  title: string;
  /** The site's name ("youtube.com"). */
  site: string;
  favicon: string | null;
  playing: boolean;
  /** Luma can pause it and go on with it (not where a page mixes its own sound). */
  controllable: boolean;
  muted: boolean;
}

/** Everything the browser UI of one window renders. */
export interface WindowState {
  windowId: number;
  private: boolean;
  platform: string;
  tabs: TabInfo[];
  activeId: number;
  split: SplitState | null;
  prompts: PermissionPrompt[];
  /** Sign-ins of this window's tabs, offered for saving. */
  passwordPrompts: PasswordPrompt[];
  find: FindState | null;
  downloads: DownloadInfo[];
  bookmarked: boolean;
  /** The active page's bookmark, for the star's editor. */
  currentBookmark: Bookmark | null;
  /** What the bookmarks bar shows: its bookmarks and folders. */
  bookmarksBar: Bookmark[];
  /** `hidden`: how many parts of this site the person hid. */
  protection: { adblock: boolean; siteAllowed: boolean; site: string; hidden: number };
  /** What plays in the tabs (of every window like this one), or was just paused. */
  media: MediaInfo[];
  /**
   * The active page's site and its permissions, for the panel behind the
   * address bar's site icon; `blocked`: what it asked for this time and Luma
   * refused because of an earlier answer. Null for pages that can't ask.
   */
  site: { origin: string; permissions: SitePermission[]; blocked: PermissionKind[] } | null;
  theme: ResolvedTheme;
  /** The interface's language, resolved. */
  language: Language;
  showHomeButton: boolean;
  showBookmarksBar: boolean;
  /** The tabs are in a bar on the left (see Settings.verticalTabs). */
  verticalTabs: boolean;
  sidebarCollapsed: boolean;
  sidebarRight: boolean;
  searchEngineName: string;
  /** Tabs and toolbar are hidden (full screen, or a page's own full screen on macOS). */
  fullscreen: boolean;
  /** macOS: the window buttons are on the left of the tab strip, which leaves room for them. */
  trafficLights: boolean;
  /** A downloaded update waiting for a restart: its version. */
  updateReady: string | null;
  /** The update is downloaded by hand (see UpdateStatus.manual). */
  updateManual: boolean;
  /** An update downloading in the background: how far, 0 … 100. */
  updateDownload: number | null;
  /** Luma was updated to this version since it last ran, until "What's new" is opened. */
  updatedTo: string | null;
  /** False when another browser opens links (true while unknown). */
  isDefaultBrowser: boolean;
  /**
   * The page whose extension buttons the toolbar shows (its webContents id),
   * or null when no extensions run in this window.
   */
  extensionTab: number | null;
  /** The extensions running in this window (none in private windows). */
  extensions: ExtensionEntry[];
  /** The extension whose toolbar pop-up is open, if any. */
  extensionPopup: string | null;
  /** An extension's page or an AI assistant next to the tabs; one at a time. */
  sidePanel: SidePanelState | null;
  /** Luma AI: the toolbar button and the assistants to choose from. */
  ai: AiToolbarState;
  /** The window's tab groups; their tabs sit next to each other in `tabs`. */
  groups: TabGroupInfo[];
  /** The question the window asks right now, over everything else. */
  dialog: DialogInfo | null;
  /** Dark websites on (Settings → Appearance), and not off for the active page's site. */
  forceDark: { on: boolean; here: boolean };
  /** Tabs open on paired devices (sync), for the palette. */
  remoteTabs: { device: string; tabs: { url: string; title: string }[] }[];
  /** The window's workspaces with how many tabs each has (empty: none made yet). */
  workspaces: { id: string; name: string; color: GroupColor; tabs: number }[];
  activeWorkspace: string;
  /** Tabs closed lately, newest first (none in private windows). */
  recentlyClosed: RecentlyClosed[];
}

/** A page saved for later (moon://reading). */
export interface ReadingItem {
  id: string;
  url: string;
  title: string;
  /** A sentence or two of the article, when Luma could find it. */
  excerpt: string;
  addedAt: number;
  /** When it was marked read; 0: not yet. */
  readAt: number;
}

/** What the reader view shows: the article Readability found in a page. */
export interface ReaderArticle {
  url: string;
  title: string;
  byline: string;
  siteName: string;
  /** The article's HTML as Readability left it: sanitized again before it is shown. */
  content: string;
  /** Characters of text, for the reading time. */
  length: number;
  lang: string;
  dir: string;
  excerpt: string;
}

export interface RecentlyClosed {
  id: number;
  url: string;
  title: string;
  /** A closed window: how many tabs come back with it; 0 for a tab. */
  tabs: number;
}

/** An extension as the toolbar and the extensions menu show it. */
export interface ExtensionEntry {
  id: string;
  name: string;
  /** A data: URL. */
  icon: string | null;
  /** Shown as a button in the toolbar (otherwise only in the extensions menu). */
  pinned: boolean;
  /** "full": it can read and change the current page; "none": it doesn't need to. */
  access: "full" | "none";
  hasOptions: boolean;
  /** Clicking its button opens its side panel instead of a pop-up. */
  opensSidePanel: boolean;
}

export interface SidePanelState {
  /** The extension whose page it shows (chrome.sidePanel), or null. */
  extensionId: string | null;
  /** The AI assistant it shows, or null. */
  assistant: { id: string; kind: "web" | "api" } | null;
  name: string;
  /** The extension's icon (a data: URL) or the assistant's site icon. */
  icon: string | null;
  /** Width of the panel in pixels. */
  width: number;
}

export interface AiToolbarState {
  showButton: boolean;
  /** The assistant the button opens. */
  defaultId: string;
  assistants: { id: string; name: string; kind: "web" | "api" }[];
}

export interface SiteSettingsEntry {
  origin: string;
  kind: PermissionKind;
  decision: "allow" | "deny";
}

export interface AdblockStatus {
  enabled: boolean;
  ready: boolean;
  updating: boolean;
  updatedAt: number | null;
  error: string | null;
  lists: string[];
  totalBlocked: number;
}

export interface AboutInfo {
  version: string;
  electron: string;
  chromium: string;
  node: string;
  v8: string;
  platform: string;
  arch: string;
  userData: string;
}

export interface UpdateStatus {
  /**
   * "unsupported": this copy can't update itself (a development build or an
   * unpacked folder); "idle": up to date, or not checked yet.
   */
  state: "unsupported" | "idle" | "checking" | "downloading" | "ready" | "error";
  current: string;
  /** The new version, while it downloads and once it is ready. */
  version: string | null;
  /** Download progress, 0 … 100. */
  percent: number;
  checkedAt: number | null;
  error: string | null;
  /** Installing asks for the administrator password (.deb and .rpm installs). */
  needsAdmin: boolean;
  /**
   * The update is downloaded and installed by hand (macOS builds without an
   * Apple Developer ID signature): "ready" means a new version is out, and
   * installing opens its download page.
   */
  manual: boolean;
}

/** An error of an extension, for its "issues" on the extensions page. */
export interface ExtensionError {
  message: string;
  /** Where it happened: "js/background.js:12". */
  source?: string;
  /** How often it happened (the same message from the same place counts once more). */
  count: number;
  /** When it last happened (ms since the epoch). */
  last: number;
}

export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  /** A data: URL. */
  icon: string | null;
  hasOptions: boolean;
  /** "Read and change all your data on all websites", … */
  permissions: string[];
  /** Features Luma can't offer this extension. */
  unsupported: string[];
  /** Recent errors from the extension's pages and service worker, newest last. */
  errors: ExtensionError[];
  /** Loaded from a folder in developer mode. */
  unpacked: boolean;
  /** An unpacked extension's folder. */
  path: string | null;
  /** Its files turned out damaged; installing it again repairs it. */
  damaged: boolean;
  /** The sites it can work on, and those it may ask for. */
  siteAccess: SiteAccessEntry[];
  /** Its commands with a keyboard shortcut, or room for one. */
  shortcuts: ExtensionShortcut[];
}

/** A command of an extension (chrome.commands) and the keys that run it. */
export interface ExtensionShortcut {
  name: string;
  /** Empty for the toolbar button, which needs no words of the extension's. */
  description: string;
  /** As people read it: "Ctrl+Shift+Y", "⇧⌘Y", or "" for none. */
  keys: string;
}

export interface ImportableProfile {
  /** The profile folder, e.g. …/Comet/User Data/Default. */
  path: string;
  browser: string;
  profile: string;
  label: string;
}

export interface ImportResult {
  bookmarks: number;
  history: number;
  passwords: number;
  errors: string[];
}

export interface ClearDataOptions {
  /** Hours to clear, 0 for everything. */
  hours: number;
  history: boolean;
  cookies: boolean;
  cache: boolean;
  downloads: boolean;
}
