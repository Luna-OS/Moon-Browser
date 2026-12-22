/**
 * Chrome extensions: what their manifests say, in words people understand.
 * Used for the "Add extension?" question and the extensions page.
 */

import type { ExtensionError } from "./types";

/** The name the toolbar's extension buttons use for the browsing session. */
export const EXTENSIONS_PARTITION = "moon-browsing";

/** Chrome Web Store IDs: 32 letters a–p. */
export const EXTENSION_ID = /^[a-p]{32}$/;

export const WEB_STORE_URL = "https://chromewebstore.google.com/category/extensions";

export function webStoreDetailUrl(id: string): string {
  return `https://chromewebstore.google.com/detail/${id}`;
}

/** The parts of manifest.json that matter here. */
export interface ManifestLike {
  name?: unknown;
  version?: unknown;
  description?: unknown;
  default_locale?: unknown;
  permissions?: unknown;
  optional_permissions?: unknown;
  host_permissions?: unknown;
  optional_host_permissions?: unknown;
  content_scripts?: unknown;
  icons?: unknown;
  options_page?: unknown;
  options_ui?: unknown;
  homepage_url?: unknown;
  side_panel?: unknown;
  commands?: unknown;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Compares dotted version numbers ("1.10.2" > "1.9"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Replaces `__MSG_name__` with the extension's translated text. */
export function localize(text: string, messages: Record<string, { message?: unknown }>): string {
  return text.replace(/__MSG_(\w+)__/g, (whole, key: string) => {
    const entry = messages[key] ?? messages[key.toLowerCase()];
    if (entry && typeof entry.message === "string") return entry.message;
    const found = Object.keys(messages).find((k) => k.toLowerCase() === key.toLowerCase());
    const message = found ? messages[found]?.message : undefined;
    return typeof message === "string" ? message : whole;
  });
}

const ALL_SITES = new Set(["<all_urls>", "*://*/*", "http://*/*", "https://*/*", "*://*/"]);

/** The sites an extension can read and change: all of them, or a list of hosts. */
export function siteAccess(manifest: ManifestLike): "all" | string[] {
  const patterns = [
    ...strings(manifest.host_permissions),
    // Manifest V2 put host patterns among the permissions.
    ...strings(manifest.permissions).filter((p) => p.includes("://") || p === "<all_urls>"),
    ...(Array.isArray(manifest.content_scripts)
      ? manifest.content_scripts.flatMap((cs: unknown) =>
          cs && typeof cs === "object" ? strings((cs as { matches?: unknown }).matches) : [],
        )
      : []),
  ];
  const hosts = new Set<string>();
  for (const p of patterns) {
    if (ALL_SITES.has(p)) return "all";
    const m = /^[a-z*]+:\/\/([^/]+)\//i.exec(p);
    if (!m) continue;
    const host = m[1].replace(/^\*\./, "");
    if (host === "*") return "all";
    hosts.add(host);
  }
  return [...hosts].sort();
}

const PERMISSION_WARNINGS: Record<string, string> = {
  bookmarks: "Read and change your bookmarks",
  clipboardRead: "Read what you copy and paste",
  clipboardWrite: "Change what you copy and paste",
  contentSettings: "Change settings that control websites' access to features",
  debugger: "Access the page debugger",
  declarativeNetRequest: "Block content on any page",
  desktopCapture: "Capture the contents of your screen",
  downloads: "Manage your downloads",
  geolocation: "Detect your physical location",
  history: "Read and change your browsing history",
  management: "Manage your apps, extensions and themes",
  nativeMessaging: "Talk to other apps on your computer",
  notifications: "Display notifications",
  pageCapture: "Read and change all your data on all websites",
  privacy: "Change your privacy-related settings",
  proxy: "Route your traffic through a proxy",
  tabs: "Read your browsing history",
  topSites: "Read a list of your most frequently visited websites",
  webNavigation: "Read your browsing history",
};

/** What an extension may do, like Chrome's "It can:" list. */
export function describePermissions(manifest: ManifestLike): string[] {
  const out: string[] = [];
  const sites = siteAccess(manifest);
  if (sites === "all") out.push("Read and change all your data on all websites");
  else if (sites.length === 1) out.push(`Read and change your data on ${sites[0]}`);
  else if (sites.length > 1 && sites.length <= 3)
    out.push(`Read and change your data on ${sites.join(", ")}`);
  else if (sites.length > 3) out.push(`Read and change your data on ${sites.length} websites`);
  for (const p of strings(manifest.permissions)) {
    const text = PERMISSION_WARNINGS[p];
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

/** Things an extension asks for that Luma can't give it. */
export function unsupportedFeatures(manifest: ManifestLike): string[] {
  const permissions = new Set([
    ...strings(manifest.permissions),
    ...strings(manifest.optional_permissions),
  ]);
  const out: string[] = [];
  // Chrome's chrome.userScripts needs its own developer switch, which Luma
  // doesn't have.
  if (permissions.has("userScripts"))
    out.push("User scripts (chrome.userScripts) don't run in Luma.");
  return out;
}

/** The page an extension offers for its settings, relative to its root. */
export function optionsPage(manifest: ManifestLike): string | null {
  const ui = manifest.options_ui;
  if (ui && typeof ui === "object" && typeof (ui as { page?: unknown }).page === "string")
    return (ui as { page: string }).page;
  return typeof manifest.options_page === "string" ? manifest.options_page : null;
}

/** The icon closest to `size` pixels (but not smaller if there is a bigger one). */
export function pickIcon(manifest: ManifestLike, size: number): string | null {
  const icons = manifest.icons;
  if (!icons || typeof icons !== "object") return null;
  const entries = Object.entries(icons as Record<string, unknown>)
    .map(([k, v]) => [parseInt(k, 10), v] as const)
    .filter(
      (e): e is readonly [number, string] => Number.isFinite(e[0]) && typeof e[1] === "string",
    )
    .sort((a, b) => a[0] - b[0]);
  if (!entries.length) return null;
  return (entries.find(([s]) => s >= size) ?? entries[entries.length - 1])[1];
}

/** The page an extension shows in the side panel, relative to its root. */
export function sidePanelPage(manifest: ManifestLike): string | null {
  const panel = manifest.side_panel;
  if (!panel || typeof panel !== "object") return null;
  const path = (panel as { default_path?: unknown }).default_path;
  return typeof path === "string" && path ? path : null;
}

/**
 * The address of a page inside an extension, or null for anything that
 * would leave it (another origin, `..`, a full URL).
 */
export function extensionPageUrl(id: string, path: string): string | null {
  if (!EXTENSION_ID.test(id) || typeof path !== "string" || path.length > 2048) return null;
  try {
    const base = `chrome-extension://${id}/`;
    const url = new URL(path.replace(/^\/+/, ""), base);
    // (URL.origin is "null" for chrome-extension: URLs.)
    return url.protocol === "chrome-extension:" && url.host === id ? url.href : null;
  } catch {
    return null;
  }
}

const WEB_SCHEMES = new Set(["http:", "https:", "ws:", "wss:", "file:"]);

/**
 * Messages that went unanswered — sent while none of the extension's pages
 * was open, or to a tab without its content script. Extensions send them
 * all the time (NordPass tells its closed pop-up about every vault change,
 * and every tab when the browser starts); they are harmless.
 */
const MESSAGING_NOISE = [
  "Could not establish connection. Receiving end does not exist.",
  "The message port closed before a response was received.",
  "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
];

/** Whether an extension's console error is only messaging noise (see MESSAGING_NOISE). */
export function isMessagingNoise(message: string): boolean {
  return MESSAGING_NOISE.some((noise) => message.includes(noise));
}

/**
 * What an extension's old content scripts say after it was updated or
 * reloaded: they lost their connection to it. Luma updates Web
 * Store extensions on its own, so this isn't something to fix.
 */
const RELOAD_NOISE = ["Extension context invalidated."];

/**
 * Network errors that say nothing about the extension: Luma Shield blocked
 * the request (an ad or a tracker), or the computer was offline, changed
 * networks or went to sleep.
 */
const NETWORK_NOISE = [
  "net::ERR_BLOCKED_BY_CLIENT",
  "net::ERR_INTERNET_DISCONNECTED",
  "net::ERR_NETWORK_CHANGED",
  "net::ERR_NETWORK_IO_SUSPENDED",
];

/**
 * Whether an extension's error goes on the extensions page, as Chrome's
 * "Errors" would list it.
 *
 * - Messaging noise (see MESSAGING_NOISE) and old content scripts that lost
 *   their extension only do for one's own (unpacked) extensions in developer
 *   mode, where they can help: nobody can do anything about a Web Store
 *   extension's.
 * - Requests Luma Shield blocked, or that failed because the computer was
 *   offline, never do.
 * - Neither does a resource a web page couldn't load (`onWebPage`): the
 *   page asked for something of the extension (sites look for extensions
 *   that way), which isn't the extension's error. Errors of its content
 *   scripts there still are.
 * - Nor do Electron's own (`source` in node:electron/…): in an offscreen
 *   document it tries the browser's preloads, which can't run there.
 */
export function listsError(
  message: string,
  extension: { developerMode: boolean; unpacked: boolean; onWebPage?: boolean; source?: string },
): boolean {
  if (extension.source?.startsWith("node:electron/")) return false;
  const failedLoad = message.startsWith("Failed to load resource");
  if (failedLoad && (extension.onWebPage || NETWORK_NOISE.some((n) => message.includes(n))))
    return false;
  const developing = extension.developerMode && extension.unpacked;
  if (RELOAD_NOISE.some((n) => message.includes(n))) return developing;
  return !isMessagingNoise(message) || developing;
}

/**
 * Adds an error to an extension's list (newest last): one that is already
 * there counts once more and moves to the end. Keeps at most `max`.
 */
export function addError(
  list: readonly ExtensionError[],
  error: { message: string; source?: string },
  time: number,
  max: number,
): ExtensionError[] {
  const same = list.find((e) => e.message === error.message && e.source === error.source);
  const entry: ExtensionError = same
    ? { ...same, count: same.count + 1, last: time }
    : { ...error, count: 1, last: time };
  if (!entry.source) delete entry.source;
  return [...list.filter((e) => e !== same), entry].slice(-max);
}

/** Whether a Chrome match pattern (`*://*.example.com/*`, `<all_urls>`, …) covers a URL. */
export function matchesPattern(pattern: string, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (pattern === "<all_urls>") return WEB_SCHEMES.has(u.protocol);
  const m = /^(\*|https?|wss?|file|ftp):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!m) return false;
  const [, scheme, host, path] = m;
  const protocol = u.protocol.slice(0, -1);
  if (scheme === "*" ? protocol !== "http" && protocol !== "https" : scheme !== protocol)
    return false;
  if (scheme !== "file") {
    const hostname = u.hostname.toLowerCase();
    const want = host.replace(/:\d+$/, "").toLowerCase();
    if (want !== "*") {
      if (want.startsWith("*.")) {
        const base = want.slice(2);
        if (hostname !== base && !hostname.endsWith(`.${base}`)) return false;
      } else if (hostname !== want) {
        return false;
      }
    }
  }
  const glob = new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return glob.test(u.pathname + u.search);
}

/** Whether an extension may read and change the page at `url` (Chrome's "Full access"). */
export function hasSiteAccess(manifest: ManifestLike, url: string): boolean {
  const patterns = [
    ...strings(manifest.host_permissions),
    ...strings(manifest.permissions).filter((p) => p.includes("://") || p === "<all_urls>"),
    ...(Array.isArray(manifest.content_scripts)
      ? manifest.content_scripts.flatMap((cs: unknown) =>
          cs && typeof cs === "object" ? strings((cs as { matches?: unknown }).matches) : [],
        )
      : []),
  ];
  return patterns.some((p) => matchesPattern(p, url));
}

/** API permissions and sites, as chrome.permissions names them. */
export interface PermissionSet {
  permissions: string[];
  origins: string[];
}

const isHostPattern = (p: string) => p.includes("://") || p === "<all_urls>";

/** What a chrome.permissions call names: lists of strings, or an error, as in Chrome. */
export function parsePermissionSet(raw: unknown): PermissionSet {
  if (!raw || typeof raw !== "object") throw new Error("Invalid permissions.");
  const list = (v: unknown): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || x.length > 512))
      throw new Error("Invalid permissions.");
    return [...new Set(v as string[])].slice(0, 200);
  };
  const { permissions, origins } = raw as { permissions?: unknown; origins?: unknown };
  return { permissions: list(permissions), origins: list(origins) };
}

/**
 * What an extension holds from the start: the manifest's permissions and
 * sites — the sites its content scripts run on among them, as in Chrome
 * (chrome.permissions.contains says yes for those).
 */
export function requiredPermissions(manifest: ManifestLike): PermissionSet {
  const permissions = strings(manifest.permissions);
  const scripted = Array.isArray(manifest.content_scripts)
    ? manifest.content_scripts.flatMap((cs: unknown) =>
        cs && typeof cs === "object" ? strings((cs as { matches?: unknown }).matches) : [],
      )
    : [];
  return {
    permissions: permissions.filter((p) => !isHostPattern(p)),
    // Manifest V2 put host patterns among the permissions.
    origins: [
      ...new Set([
        ...strings(manifest.host_permissions),
        ...permissions.filter(isHostPattern),
        ...scripted.filter(isHostPattern),
      ]),
    ],
  };
}

/** What an extension may ask for later (chrome.permissions.request). */
export function optionalPermissions(manifest: ManifestLike): PermissionSet {
  const permissions = strings(manifest.optional_permissions);
  return {
    permissions: permissions.filter((p) => !isHostPattern(p)),
    origins: [...strings(manifest.optional_host_permissions), ...permissions.filter(isHostPattern)],
  };
}

const PATTERN = /^(\*|https?|wss?|file|ftp):\/\/([^/]*)(\/.*)$/;

/** Whether the match pattern `outer` covers every address `inner` covers. */
export function coversPattern(outer: string, inner: string): boolean {
  if (outer === "<all_urls>") return inner === "<all_urls>" || PATTERN.test(inner);
  const o = PATTERN.exec(outer);
  const i = PATTERN.exec(inner);
  if (!o || !i) return false;
  const [, oScheme, oHost, oPath] = o;
  const [, iScheme, iHost, iPath] = i;
  if (oScheme === "*" ? !["*", "http", "https"].includes(iScheme) : oScheme !== iScheme)
    return false;
  const outerHost = oHost.toLowerCase();
  const innerHost = iHost.toLowerCase();
  if (outerHost !== "*" && outerHost !== innerHost) {
    if (!outerHost.startsWith("*.")) return false;
    const base = outerHost.slice(2);
    const host = innerHost.replace(/^\*\./, "");
    if (host !== base && !host.endsWith(`.${base}`)) return false;
  }
  const glob = new RegExp(`^${oPath.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return glob.test(iPath);
}

/**
 * A host permission as Chrome holds it: the path doesn't count
 * (`*://*.example.com/` grants the whole site, as `/*` does).
 */
export function siteOfPattern(pattern: string): string {
  const m = PATTERN.exec(pattern);
  return m ? `${m[1]}://${m[2]}/*` : pattern;
}

/** The part of `request` that `held` doesn't include. */
export function missingPermissions(held: PermissionSet, request: PermissionSet): PermissionSet {
  return {
    permissions: request.permissions.filter((p) => !held.permissions.includes(p)),
    origins: request.origins.filter(
      (o) => !held.origins.some((h) => coversPattern(siteOfPattern(h), siteOfPattern(o))),
    ),
  };
}

/** Both sets together. */
export function unitePermissions(a: PermissionSet, b: PermissionSet): PermissionSet {
  return {
    permissions: [...new Set([...a.permissions, ...b.permissions])],
    origins: [...new Set([...a.origins, ...b.origins])],
  };
}

export const isEmptyPermissionSet = (set: PermissionSet) =>
  set.permissions.length === 0 && set.origins.length === 0;

/** One site in an extension's "Site access" list on the extensions page. */
export interface SiteAccessEntry {
  /** The match pattern, as the manifest names it. */
  pattern: string;
  /** "*.roblox.com", "All websites", … */
  label: string;
  /** Asked for later (optional_host_permissions): people switch it on and off. */
  optional: boolean;
  /** Whether the extension holds it now. */
  allowed: boolean;
}

/** How a host pattern reads on the extensions page. */
export function siteLabel(pattern: string): string {
  if (pattern === "<all_urls>") return "All websites";
  const m = PATTERN.exec(pattern);
  if (!m) return pattern;
  const [, scheme, host] = m;
  if (scheme === "file") return "Files on this computer";
  if (host === "*") return "All websites";
  return host;
}

/**
 * The sites an extension can work on: those it got with its manifest
 * (allowed when installed, as in Chrome), then those it may ask for later,
 * each switched on only once people allowed it. One entry per site.
 */
export function siteAccessEntries(
  manifest: ManifestLike,
  granted: PermissionSet,
): SiteAccessEntry[] {
  const out: SiteAccessEntry[] = [];
  const seen = new Set<string>();
  const add = (pattern: string, optional: boolean, allowed: boolean) => {
    const key = pattern === "<all_urls>" ? pattern : siteOfPattern(pattern);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ pattern, label: siteLabel(pattern), optional, allowed });
  };
  const required = requiredPermissions(manifest).origins;
  for (const pattern of required) add(pattern, false, true);
  for (const pattern of optionalPermissions(manifest).origins) {
    // Already held from the manifest: listed there.
    if (
      isEmptyPermissionSet(
        missingPermissions(
          { permissions: [], origins: required },
          { permissions: [], origins: [pattern] },
        ),
      )
    )
      continue;
    const held = isEmptyPermissionSet(
      missingPermissions(granted, { permissions: [], origins: [pattern] }),
    );
    add(pattern, true, held);
  }
  return out;
}
