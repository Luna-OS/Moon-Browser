/**
 * navigator.credentials for web pages (src/preload/page-webauthn.ts).
 * Electron refuses passkeys by itself, so Luma answers:
 *
 *  - Windows: everything goes to Windows Hello, as in Chrome — passkeys on
 *    the computer, on a phone (QR code) and security keys, in Windows' own
 *    dialog (extension-webauthn.ts does the talking).
 *  - macOS and Linux: passkeys are Luma's own (passkeys.ts). A security key
 *    — a sign-in with credentials that aren't Luma's, or a new credential
 *    asked of a "cross-platform" authenticator — goes to Chromium.
 *
 * The origin is always the asking frame's, never the page's word; a
 * relying party must be its site (pageRpId). Embedded frames of other
 * sites are left to Chromium, which applies their permission policy.
 */
import { app, ipcMain, type IpcMainInvokeEvent } from "electron";
import { PAGE_WEBAUTHN_CHANNEL } from "@shared/ipc";
import { pageRpId } from "@shared/passkeys";
import type { Browser } from "./browser";
import { TEST_LIBRARY } from "./extension-webauthn";

const NATIVE = { native: true } as const;

function ids(list: unknown): string[] {
  return Array.isArray(list)
    ? list
        .map((d) => (d && typeof d === "object" ? (d as { id?: unknown }).id : undefined))
        .filter((id): id is string => typeof id === "string")
    : [];
}

export function installPageWebAuthn(browser: Browser): void {
  const windowsHello =
    process.platform === "win32" || (!app.isPackaged && !!process.env[TEST_LIBRARY]);
  ipcMain.handle(
    PAGE_WEBAUTHN_CHANNEL,
    async (event: IpcMainInvokeEvent, method: unknown, requestId: unknown, options: unknown) => {
      const webauthn = browser.extensions.webauthn;
      const tab = browser.tabFor(event.sender.id);
      const frame = event.senderFrame;
      if (method === "isAvailable") return webauthn.isAvailable();
      const key = `page:${event.sender.id}`;
      if (method === "cancel") return webauthn.cancel(key, requestId);
      if ((method !== "create" && method !== "get") || !tab || !frame) return NATIVE;
      const origin = frame.origin;
      const top = event.sender.mainFrame.origin;
      if (!pageRpId(origin, undefined) || origin !== top) return NATIVE;
      if (!windowsHello) {
        const o = (options && typeof options === "object" ? options : {}) as Record<
          string,
          unknown
        >;
        if (method === "create") {
          const sel = o.authenticatorSelection as { authenticatorAttachment?: unknown } | undefined;
          if (sel?.authenticatorAttachment === "cross-platform") return NATIVE;
        } else {
          const rpId = pageRpId(origin, o.rpId);
          const allowed = ids(o.allowCredentials);
          if (!rpId || !browser.authenticator.mayHavePasskey(rpId, allowed)) {
            // A security key's sign-in — or a site asking for a passkey Luma
            // doesn't have yet: with no list, nothing else could answer.
            if (allowed.length || !browser.authenticator.status().exists) return NATIVE;
          }
        }
      }
      return webauthn.request(key, event.sender, method, requestId, options, { origin });
    },
  );
}
