/**
 * Runs in every page and service worker of the browsing sessions, before
 * their own scripts:
 *
 * - `window.chrome` gets Chrome's own members (chrome-object.ts): Electron
 *   leaves it empty, and Google's sign-in turns such a browser away.
 * - The Badging API (navigator.setAppBadge) answers as in Chrome for sites
 *   that aren't installed apps — it resolves and does nothing. Electron
 *   would put every site's unread count ("99+") on Luma's taskbar
 *   icon.
 * - alert(), confirm() and prompt() ask in Luma's own dialog over
 *   the tab (page-dialogs.ts), not in the system's message box.
 * - Permissions nobody decided yet read as undecided, as in Chrome
 *   (permissions.ts): Notification.permission "default" and
 *   navigator.permissions "prompt", where Electron says "denied".
 * - Saved passwords are filled into sign-in forms, and new ones offered
 *   for saving (passwords.ts).
 * - On TikTok, the theme picked in MoonTok's switcher goes to Luma's
 *   settings (src/main/tiktok/page.ts).
 */
import { contextBridge, ipcRenderer } from "electron";
import { completeChromeObject } from "@shared/chrome-object";
import { PICK_ATTRIBUTE, PICK_EVENT } from "@shared/tiktok";
import { installPasswords } from "./passwords";
import { installOtpFill } from "./otp-fill";
import { pageWebAuthn } from "./page-webauthn";
import {
  PAGE_DIALOG_CHANNEL,
  PAGE_GESTURE_CHANNEL,
  PAGE_WEBAUTHN_CHANNEL,
  PERMISSION_STATE_CHANNEL,
  TIKTOK_THEME_CHANNEL,
  type PageDialogKind,
  type PageDialogReply,
  type PermissionState,
} from "@shared/ipc";

/**
 * Pages Chromium makes by itself — an extension's offscreen document — have
 * no isolated world, and Electron 45 runs this script in them all the same.
 * There is nothing for it to do there, and the context bridge refuses.
 */
const isolated = process.contextIsolated;

if (isolated && typeof window !== "undefined")
  contextBridge.executeInMainWorld({ func: completeChromeObject });

/** Whether a permission of this page is still to be asked for (see permissions.ts). */
function permissionState(name: string): PermissionState {
  try {
    return ipcRenderer.sendSync(PERMISSION_STATE_CHANNEL, name) as PermissionState;
  } catch {
    return "deny";
  }
}

// Runs in the page's world (serialized: everything it needs is inside).
function undecidedPermissions(state: typeof permissionState): void {
  const g = globalThis as unknown as {
    Notification?: object;
    PermissionStatus?: { prototype: object };
  };
  /** Swaps a getter's "denied" for `undecided` while nobody has decided. */
  const wrap = (
    owner: object | undefined,
    property: string,
    undecided: string,
    nameOf: (self: unknown) => string,
  ) => {
    const descriptor = owner ? Object.getOwnPropertyDescriptor(owner, property) : undefined;
    const original: unknown = descriptor ? Reflect.get(descriptor, "get") : undefined;
    if (!owner || !descriptor || typeof original !== "function") return;
    // A proxy keeps the getter's name, length and native look.
    const get = new Proxy(original as (this: unknown) => unknown, {
      apply(target, self: unknown, args: unknown[]): unknown {
        const value: unknown = Reflect.apply(target, self, args);
        return value === "denied" && state(nameOf(self)) === "ask" ? undecided : value;
      },
    });
    Object.defineProperty(owner, property, { ...descriptor, get });
  };
  wrap(g.Notification, "permission", "default", () => "notifications");
  wrap(g.PermissionStatus?.prototype, "state", "prompt", (self) =>
    String((self as { name?: unknown }).name),
  );
}

if (isolated && typeof window !== "undefined")
  contextBridge.executeInMainWorld({ func: undecidedPermissions, args: [permissionState] });

function quietBadges(): void {
  const g = globalThis as {
    Navigator?: { prototype: object };
    WorkerNavigator?: { prototype: object };
  };
  for (const proto of [g.Navigator?.prototype, g.WorkerNavigator?.prototype]) {
    if (!proto) continue;
    for (const name of ["setAppBadge", "clearAppBadge"]) {
      const original = (proto as Record<string, unknown>)[name];
      if (typeof original !== "function") continue;
      // A proxy keeps the function's name, length and native look.
      const quiet = new Proxy(original, { apply: () => Promise.resolve() });
      Object.defineProperty(proto, name, {
        value: quiet,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
}

if (isolated) contextBridge.executeInMainWorld({ func: quietBadges });

/** Asks the browser and waits for the answer, as the real dialogs make the page wait. */
function askBrowser(kind: PageDialogKind, message: string, value: string): PageDialogReply {
  try {
    return ipcRenderer.sendSync(PAGE_DIALOG_CHANNEL, kind, message, value) as PageDialogReply;
  } catch {
    return { native: true };
  }
}

// Runs in the page's world (serialized: everything it needs is inside).
function moonDialogs(ask: typeof askBrowser): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const wrap = (kind: PageDialogKind) => {
    const original = g[kind];
    if (typeof original !== "function") return;
    // A proxy keeps the function's name, length and native look.
    const replacement = new Proxy(original, {
      apply(target, thisArg, args: unknown[]) {
        // Turned into text as the real ones do it (which may throw, as there).
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- what the real ones do
        const text = (v: unknown) => (v === undefined ? "" : String(v));
        const message = args.length ? text(args[0]) : "";
        const value = kind === "prompt" && args.length > 1 ? text(args[1]) : "";
        const reply = ask(kind, message, value);
        if ("native" in reply)
          return Reflect.apply(target as () => unknown, thisArg, args) as unknown;
        if (kind === "alert") return undefined;
        if (kind === "confirm") return reply.ok;
        return reply.ok ? reply.text : null;
      },
    });
    Object.defineProperty(g, kind, {
      value: replacement,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  };
  wrap("alert");
  wrap("confirm");
  wrap("prompt");
}

if (isolated && typeof window !== "undefined")
  contextBridge.executeInMainWorld({ func: moonDialogs, args: [askBrowser] });

if (isolated) installPasswords();
if (isolated) installOtpFill();

// Passkeys: to Windows Hello, or Luma's own (src/main/page-webauthn.ts).
if (isolated && typeof window !== "undefined")
  contextBridge.executeInMainWorld({
    func: pageWebAuthn,
    args: [
      (method: string, ...args: unknown[]) =>
        ipcRenderer.invoke(PAGE_WEBAUTHN_CHANNEL, method, ...args) as Promise<unknown>,
    ],
  });

/**
 * Input in an embedded frame doesn't reach the tab's own input events: the
 * frame tells of it. Only real input (isTrusted) — a page's script can't
 * make one up — and at most twice a second.
 */
if (isolated && typeof window !== "undefined" && window !== window.top) {
  let last = 0;
  const report = (e: Event) => {
    if (!e.isTrusted) return;
    const now = Date.now();
    if (now - last < 500) return;
    last = now;
    ipcRenderer.send(PAGE_GESTURE_CHANNEL);
  };
  for (const type of ["pointerdown", "keydown", "touchstart"])
    window.addEventListener(type, report, { capture: true, passive: true });
}

/**
 * MoonTok's switcher runs in an isolated world of its own, without Luma's
 * IPC: it puts the theme on <html> and fires an event, and this hands it on.
 * Main checks that the tab is on TikTok and that the theme is one of
 * MoonTok's — a page that fired it itself could only pick a theme.
 */
if (
  isolated &&
  typeof window !== "undefined" &&
  window === window.top &&
  /(^|\.)tiktok\.com$/i.test(location.hostname)
) {
  document.addEventListener(PICK_EVENT, () => {
    const theme = document.documentElement.getAttribute(PICK_ATTRIBUTE);
    if (theme) ipcRenderer.send(TIKTOK_THEME_CHANNEL, theme);
  });
}
