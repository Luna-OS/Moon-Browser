/**
 * Site permissions. Harmless capabilities (fullscreen, writing to the
 * clipboard, …) are granted, device access without a chooser is refused,
 * and everything personal — camera, microphone, location, notifications,
 * reading the clipboard, opening other apps, pop-ups without a click — is
 * asked for in a bar above the page. Decisions can be remembered per site;
 * in private windows only until the window closes. Answers not remembered
 * hold until Luma closes.
 *
 * Protected content (DRM, for Netflix and the like) is allowed as in Chrome,
 * unless switched off in Settings.
 *
 * Pages see what's undecided as undecided: Chrome's "default" for
 * Notification.permission and "prompt" for navigator.permissions, not
 * "denied" (Electron knows only yes and no) — sites that see "denied" say
 * "blocked, change your browser settings" instead of asking.
 */
import {
  ipcMain,
  shell,
  systemPreferences,
  type IpcMainEvent,
  type PermissionCheckHandlerHandlerDetails,
  type PermissionRequest,
  type Session,
  type WebContents,
} from "electron";
import { isAppLink } from "@shared/app-links";
import { PERMISSION_STATE_CHANNEL, type PermissionState } from "@shared/ipc";
import { originOf } from "@shared/sites";
import type { PermissionKind, PermissionPrompt, SiteDecision, SitePermission } from "@shared/types";
import type { Browser } from "./browser";
import type { Tab } from "./tab";
import type { MoonWindow } from "./window";

type Decision = "allow" | "deny";

const ALWAYS_ALLOWED = new Set([
  "clipboard-sanitized-write",
  "fullscreen",
  "pointerLock",
  "keyboardLock",
  "speaker-selection",
  "persistent-storage",
  "background-sync",
  "fileSystem",
  "midi",
]);

/** Web permissions an extension gets by declaring them in its manifest. */
const EXTENSION_PERMISSIONS: Record<string, string> = {
  "clipboard-read": "clipboardRead",
  notifications: "notifications",
  geolocation: "geolocation",
};

/** Permissions pages can look up (navigator.permissions, Notification.permission), by web name. */
const PAGE_PERMISSIONS: Record<string, PermissionKind> = {
  notifications: "notifications",
  push: "notifications",
  camera: "camera",
  microphone: "microphone",
  geolocation: "geolocation",
  "clipboard-read": "clipboard-read",
  // PermissionStatus.name in Chromium, for some of them.
  video_capture: "camera",
  audio_capture: "microphone",
  clipboard_read: "clipboard-read",
  // Apps on this computer and devices at home (Chromium asks under several names).
  "local-network-access": "local-network",
  "local-network": "local-network",
  "loopback-network": "local-network",
  local_network_access: "local-network",
  local_network: "local-network",
  loopback_network: "local-network",
};

/** What a web assistant in the side panel asks for, in the dialog's words. */
const PANEL_REQUESTS: Record<string, string> = {
  microphone: "use your microphone",
  camera: "use your camera",
  "camera+microphone": "use your camera and microphone",
  "clipboard-read": "read your clipboard",
  notifications: "show notifications",
  geolocation: "know your location",
};

/** What the site panel (the address bar's site icon) shows and changes. */
export const SITE_KINDS: readonly PermissionKind[] = [
  "camera",
  "microphone",
  "geolocation",
  "notifications",
  "clipboard-read",
  "local-network",
  "popup",
];

/** Web pages and local files are asked; Luma's own and other pages never get anything. */
export function asksPermissions(origin: string): boolean {
  return /^(https?:\/\/|file:)/.test(origin);
}

/** Where Windows and macOS let apps use the camera and microphone. */
const SYSTEM_SETTINGS: Record<"camera" | "microphone", Partial<Record<NodeJS.Platform, string>>> = {
  camera: {
    win32: "ms-settings:privacy-webcam",
    darwin: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
  },
  microphone: {
    win32: "ms-settings:privacy-microphone",
    darwin: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  },
};

/** The extension a page or worker belongs to, from its origin. */
function extensionIdOf(origin: string): string | null {
  const m = /^chrome-extension:\/\/([a-p]{32})(\/|$)/.exec(origin);
  return m ? m[1] : null;
}

interface Pending {
  prompt: PermissionPrompt;
  resolvers: ((allow: boolean) => void)[];
  private: boolean;
}

export class Permissions {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  /** Remembered decisions of private windows, gone when the app quits. */
  private readonly privateDecisions = new Map<string, Decision>();
  /** Answers not remembered, until the app quits ("n …" normal, "p …" private windows). */
  private readonly sessionDecisions = new Map<string, Decision>();
  /** Tabs given the camera or microphone since their last navigation: maybe in a call. */
  private readonly mediaTabs = new Set<number>();
  /** What a tab's page asked for since its last navigation and was refused by an earlier answer. */
  private readonly blockedTabs = new Map<number, Set<PermissionKind>>();
  /** When the system's camera or microphone notice last showed: not again for a minute. */
  private readonly systemNotices = new Map<string, number>();

  constructor(private readonly browser: Browser) {}

  /** Answers the web preload: is a page's permission still to be asked for? */
  listen(): void {
    ipcMain.on(PERMISSION_STATE_CHANNEL, (event: IpcMainEvent, name: unknown) => {
      let state: PermissionState = "deny";
      try {
        state = this.pageState(event.sender, event.senderFrame?.url ?? "", name);
      } catch {
        // Unknown: as Electron says it (denied).
      }
      try {
        event.returnValue = state;
      } catch {
        // The page is gone.
      }
    });
  }

  /** What a page in a tab may know about a permission of its own. */
  private pageState(wc: WebContents, url: string, name: unknown): PermissionState {
    const kind = typeof name === "string" ? PAGE_PERMISSIONS[name] : undefined;
    const tab = this.browser.tabFor(wc.id);
    const win = tab?.window ?? this.browser.panelWindow(wc.id);
    const origin = originOf(url || tab?.url || wc.getURL());
    if (!kind || !win || !asksPermissions(origin)) return "deny";
    return this.decision(origin, kind, win.isPrivate) ?? "ask";
  }

  install(ses: Session, isPrivate: boolean): void {
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      void this.onRequest(wc, permission, details, isPrivate).then(callback, () => callback(false));
    });
    ses.setPermissionCheckHandler((wc, permission, origin, details) =>
      this.onCheck(wc, permission, origin, details, isPrivate),
    );
    ses.setDevicePermissionHandler(() => false);
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  }

  prompts(tabIds: ReadonlySet<number>): PermissionPrompt[] {
    return [...this.pending.values()].map((p) => p.prompt).filter((p) => tabIds.has(p.tabId));
  }

  respond(id: number, allow: boolean, remember: boolean): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    const { prompt } = entry;
    const kinds: PermissionKind[] =
      prompt.kind === "camera-microphone" ? ["camera", "microphone"] : [prompt.kind];
    const decision = allow ? "allow" : "deny";
    if (remember && prompt.kind !== "open-external") {
      for (const kind of kinds) this.remember(prompt.origin, kind, decision, entry.private);
    } else {
      // Not remembered: it holds until Luma closes, so the page sees
      // it was allowed (or not) and doesn't ask again at once.
      for (const kind of kinds)
        if (Object.values(PAGE_PERMISSIONS).includes(kind))
          this.sessionDecisions.set(
            `${entry.private ? "p" : "n"} ${prompt.origin} ${kind}`,
            decision,
          );
    }
    for (const resolve of entry.resolvers) resolve(allow);
    if (prompt.kind === "popup" && allow && prompt.detail) {
      const tab = this.browser.tabById(prompt.tabId);
      tab?.window.openTab({ url: prompt.detail, openerId: tab.id });
    }
    this.browser.tabById(prompt.tabId)?.window.update();
  }

  /** Drops the questions of a tab that navigated away or closed. */
  cancelTab(tabId: number): void {
    this.mediaTabs.delete(tabId);
    this.blockedTabs.delete(tabId);
    let changed = false;
    for (const [id, entry] of this.pending) {
      if (entry.prompt.tabId !== tabId) continue;
      this.pending.delete(id);
      for (const resolve of entry.resolvers) resolve(false);
      changed = true;
    }
    if (changed) this.browser.tabById(tabId)?.window.update();
  }

  /** Whether a tab may be in a call, or has a question waiting: not one to put to sleep. */
  inUse(tabId: number): boolean {
    if (this.mediaTabs.has(tabId)) return true;
    for (const p of this.pending.values()) if (p.prompt.tabId === tabId) return true;
    return false;
  }

  popupsAllowed(tab: Tab, origin: string): boolean {
    return this.decision(origin, "popup", tab.window.isPrivate) === "allow";
  }

  /** A pop-up without a click: ask whether to open it after all. */
  blockedPopup(tab: Tab, url: string): void {
    const origin = originOf(tab.url);
    if (this.decision(origin, "popup", tab.window.isPrivate) === "deny") return;
    // One question per page is enough.
    for (const p of this.pending.values()) {
      if (p.prompt.tabId === tab.id && p.prompt.kind === "popup") return;
    }
    this.ask(tab, "popup", origin, url).catch(() => undefined);
  }

  /** A page opens an app's link in a new window: asked, then handed to the system. */
  openApp(tab: Tab, url: string): void {
    const origin = originOf(tab.url);
    if (!isAppLink(url) || !asksPermissions(origin)) return;
    void this.ask(tab, "open-external", origin, url).then((allowed) => {
      if (!allowed) return;
      return shell.openExternal(url).catch((err: unknown) => {
        console.warn("[moon] no app for this link:", err);
      });
    });
  }

  private decision(origin: string, kind: PermissionKind, isPrivate: boolean): Decision | undefined {
    const key = `${origin} ${kind}`;
    if (isPrivate && this.privateDecisions.has(key)) return this.privateDecisions.get(key);
    const forSession = this.sessionDecisions.get(`${isPrivate ? "p" : "n"} ${key}`);
    if (forSession) return forSession;
    return this.browser.profile.permission(origin, kind);
  }

  private remember(
    origin: string,
    kind: PermissionKind,
    decision: Decision,
    isPrivate: boolean,
  ): void {
    this.sessionDecisions.delete(`${isPrivate ? "p" : "n"} ${origin} ${kind}`);
    if (isPrivate) this.privateDecisions.set(`${origin} ${kind}`, decision);
    else this.browser.profile.setPermission(origin, kind, decision);
  }

  /** What a site may do, for the site panel. */
  site(origin: string, isPrivate: boolean): SitePermission[] {
    return SITE_KINDS.map((kind) => ({
      kind,
      decision: this.decision(origin, kind, isPrivate) ?? "ask",
    }));
  }

  /** What the tab's page asked for and Luma refused because of an earlier answer. */
  blockedIn(tabId: number): PermissionKind[] {
    return [...(this.blockedTabs.get(tabId) ?? [])];
  }

  /**
   * The site panel changes a permission: allowed or blocked from now on, as
   * Settings → Site permissions keeps it, or asked for again.
   */
  setSite(tab: Tab, kind: PermissionKind, decision: SiteDecision): void {
    const origin = originOf(tab.url);
    const isPrivate = tab.window.isPrivate;
    if (!asksPermissions(origin)) return;
    if (decision === "ask") {
      this.sessionDecisions.delete(`${isPrivate ? "p" : "n"} ${origin} ${kind}`);
      if (isPrivate) this.privateDecisions.delete(`${origin} ${kind}`);
      else this.browser.profile.resetPermission(origin, kind);
    } else {
      this.remember(origin, kind, decision, isPrivate);
    }
    this.blockedTabs.get(tab.id)?.delete(kind);
    tab.window.update();
  }

  /** Settings → Site permissions reset a site: its answers of this session go too. */
  reset(origin: string, kind?: PermissionKind): void {
    this.browser.profile.resetPermission(origin, kind);
    for (const key of this.sessionDecisions.keys()) {
      const [, keyOrigin, keyKind] = key.split(" ");
      if (keyOrigin === origin && (!kind || keyKind === kind)) this.sessionDecisions.delete(key);
    }
  }

  private ask(tab: Tab, kind: PermissionKind, origin: string, detail?: string): Promise<boolean> {
    if (kind === "camera-microphone") {
      const cam = this.decision(origin, "camera", tab.window.isPrivate);
      const mic = this.decision(origin, "microphone", tab.window.isPrivate);
      if (cam && mic) {
        if (cam === "deny") this.blocked(tab, "camera");
        if (mic === "deny") this.blocked(tab, "microphone");
        return Promise.resolve(cam === "allow" && mic === "allow");
      }
    } else if (kind !== "open-external") {
      const stored = this.decision(origin, kind, tab.window.isPrivate);
      if (stored === "deny") this.blocked(tab, kind);
      if (stored) return Promise.resolve(stored === "allow");
    }
    return new Promise((resolve) => {
      for (const p of this.pending.values()) {
        const same = p.prompt;
        if (
          same.tabId === tab.id &&
          same.kind === kind &&
          same.origin === origin &&
          same.detail === detail
        ) {
          p.resolvers.push(resolve);
          return;
        }
      }
      const prompt: PermissionPrompt = { id: this.nextId++, tabId: tab.id, origin, kind, detail };
      this.pending.set(prompt.id, { prompt, resolvers: [resolve], private: tab.window.isPrivate });
      tab.window.update();
    });
  }

  /** Refused by an earlier answer: the site icon shows it, and changes it. */
  private blocked(tab: Tab, kind: PermissionKind): void {
    let kinds = this.blockedTabs.get(tab.id);
    if (!kinds) this.blockedTabs.set(tab.id, (kinds = new Set()));
    if (kinds.has(kind)) return;
    kinds.add(kind);
    tab.window.update();
  }

  /**
   * Allowed for the site, but Windows or macOS may still keep Luma from the
   * camera or microphone (their privacy settings): then the page only gets
   * "permission denied". macOS asks once; otherwise Luma says where to
   * switch it on, rather than leave the site to blame the browser.
   */
  private async systemAllows(win: MoonWindow, kinds: ("camera" | "microphone")[]): Promise<void> {
    if (process.platform !== "win32" && process.platform !== "darwin") return;
    for (const kind of kinds) {
      let status = systemPreferences.getMediaAccessStatus(kind);
      if (status === "not-determined" && process.platform === "darwin")
        status = (await systemPreferences.askForMediaAccess(kind)) ? "granted" : "denied";
      if (status !== "denied" && status !== "restricted") continue;
      const last = this.systemNotices.get(kind) ?? 0;
      if (Date.now() - last < 60_000) return;
      this.systemNotices.set(kind, Date.now());
      const mac = process.platform === "darwin";
      const device = kind === "camera" ? "camera" : "microphone";
      void win
        .ask({
          tone: "calm",
          glyph: "permission",
          eyebrow: mac ? "macOS settings" : "Windows settings",
          title: `${mac ? "macOS" : "Windows"} doesn't let Luma use the ${device}`,
          message: mac
            ? `Allow Luma under System Settings → Privacy & Security → ${kind === "camera" ? "Camera" : "Microphone"}, then reload the page.`
            : `Switch on “${kind === "camera" ? "Camera" : "Microphone"} access” and “Let desktop apps access your ${device}” under Settings → Privacy & security → ${kind === "camera" ? "Camera" : "Microphone"}, then reload the page.`,
          buttons: [
            { label: "Close", style: "secondary" },
            { label: "Open settings", style: "primary" },
          ],
          defaultId: 1,
          cancelId: 0,
        })
        .then((response) => {
          const url = SYSTEM_SETTINGS[kind][process.platform];
          if (response === 1 && url) void shell.openExternal(url);
        });
      return;
    }
  }

  /** Extensions get what their manifest declares; null for anything that isn't an extension. */
  private forExtension(origin: string, permission: string): boolean | null {
    const id = extensionIdOf(origin);
    if (!id) return null;
    if (ALWAYS_ALLOWED.has(permission)) return true;
    const declared = EXTENSION_PERMISSIONS[permission];
    return !!declared && this.browser.extensions.declares(id, declared);
  }

  private async onRequest(
    wc: WebContents,
    permission: string,
    details: PermissionRequest,
    isPrivate: boolean,
  ): Promise<boolean> {
    if (!isPrivate) {
      const forExtension = this.forExtension(details.requestingUrl || wc.getURL(), permission);
      if (forExtension !== null) return forExtension;
    }
    const tab = this.browser.tabFor(wc.id);
    if (!tab) {
      const panel = this.browser.panelWindow(wc.id);
      return (
        !!panel &&
        panel.isPrivate === isPrivate &&
        this.onPanelRequest(panel, wc, permission, details)
      );
    }
    if (tab.window.isPrivate !== isPrivate) return false;
    if (ALWAYS_ALLOWED.has(permission)) return true;
    const origin = originOf(details.requestingUrl || tab.url);
    if (!asksPermissions(origin)) return false;

    switch (permission) {
      case "media": {
        const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
        const video = types.includes("video");
        const audio = types.includes("audio");
        if (!video && !audio) return false;
        const allowed = await this.ask(
          tab,
          video && audio ? "camera-microphone" : video ? "camera" : "microphone",
          origin,
        );
        if (allowed) {
          this.mediaTabs.add(tab.id);
          await this.systemAllows(tab.window, [
            ...(video ? (["camera"] as const) : []),
            ...(audio ? (["microphone"] as const) : []),
          ]);
        }
        return allowed;
      }
      case "geolocation":
        return this.ask(tab, "geolocation", origin);
      case "notifications":
        return this.ask(tab, "notifications", origin);
      case "clipboard-read":
        return this.ask(tab, "clipboard-read", origin);
      case "local-network":
      case "local-network-access":
      case "loopback-network":
        return this.ask(tab, "local-network", origin);
      case "mediaKeySystem":
        return this.browser.startedWith.protectedContent;
      case "openExternal": {
        const external = (details as { externalURL?: string }).externalURL ?? "";
        // Only real app links, never file:// or javascript: in disguise.
        if (!isAppLink(external)) return false;
        return this.ask(tab, "open-external", origin, external);
      }
      default:
        return false;
    }
  }

  /**
   * A web assistant in the side panel asks like a page in a tab does, only
   * that its question shows in a dialog (the bar above the page belongs to
   * the tabs): the microphone for dictating, the camera, reading the
   * clipboard. The answer holds for that site until Luma closes; one given
   * and remembered in a tab counts here too.
   */
  private async onPanelRequest(
    win: MoonWindow,
    wc: WebContents,
    permission: string,
    details: PermissionRequest,
  ): Promise<boolean> {
    if (ALWAYS_ALLOWED.has(permission)) return true;
    const origin = originOf(details.requestingUrl || wc.getURL());
    if (!/^https?:\/\//.test(origin)) return false;
    let kinds: PermissionKind[];
    switch (permission) {
      case "media": {
        const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
        kinds = [
          ...(types.includes("video") ? (["camera"] as const) : []),
          ...(types.includes("audio") ? (["microphone"] as const) : []),
        ];
        break;
      }
      case "clipboard-read":
      case "notifications":
      case "geolocation":
        kinds = [permission];
        break;
      case "mediaKeySystem":
        return this.browser.startedWith.protectedContent;
      default:
        return false;
    }
    if (!kinds.length) return false;
    const allowed = await this.askPanel(win, origin, kinds);
    const media = kinds.filter((k): k is "camera" | "microphone" =>
      ["camera", "microphone"].includes(k),
    );
    if (allowed && media.length) await this.systemAllows(win, media);
    return allowed;
  }

  private async askPanel(
    win: MoonWindow,
    origin: string,
    kinds: PermissionKind[],
  ): Promise<boolean> {
    const stored = kinds.map((kind) => this.decision(origin, kind, win.isPrivate));
    if (stored.every((d) => d !== undefined)) return stored.every((d) => d === "allow");
    const response = await win.ask({
      tone: "calm",
      glyph: "permission",
      eyebrow: "Luma AI",
      title: `${origin.replace(/^https?:\/\//, "")} wants to ${PANEL_REQUESTS[kinds.join("+")] ?? "use a permission"}`,
      message:
        "The assistant in the side panel asks for this. Your answer holds until Luma closes.",
      buttons: [
        { label: "Don't allow", style: "secondary" },
        { label: "Allow", style: "primary" },
      ],
      defaultId: 0,
      cancelId: 0,
    });
    const decision: Decision = response === 1 ? "allow" : "deny";
    for (const kind of kinds)
      this.sessionDecisions.set(`${win.isPrivate ? "p" : "n"} ${origin} ${kind}`, decision);
    return decision === "allow";
  }

  private onCheck(
    wc: WebContents | null,
    permission: string,
    requestingOrigin: string,
    details: PermissionCheckHandlerHandlerDetails,
    isPrivate: boolean,
  ): boolean {
    if (!isPrivate) {
      const forExtension = this.forExtension(requestingOrigin, permission);
      if (forExtension !== null) return forExtension;
    }
    if (!wc) return false;
    if (!this.browser.tabFor(wc.id) && !this.browser.panelWindow(wc.id)) return false;
    if (ALWAYS_ALLOWED.has(permission)) return true;
    const origin = originOf(requestingOrigin);
    switch (permission) {
      case "media": {
        const kind =
          details.mediaType === "video"
            ? "camera"
            : details.mediaType === "audio"
              ? "microphone"
              : null;
        return kind !== null && this.decision(origin, kind, isPrivate) === "allow";
      }
      case "geolocation":
      case "notifications":
      case "clipboard-read":
        return this.decision(origin, permission, isPrivate) === "allow";
      case "local-network":
      case "local-network-access":
      case "loopback-network":
        return this.decision(origin, "local-network", isPrivate) === "allow";
      case "mediaKeySystem":
        return this.browser.startedWith.protectedContent;
      default:
        return false;
    }
  }
}
