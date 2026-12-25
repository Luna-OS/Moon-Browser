/**
 * The IPC contract between the main process and its two kinds of renderers:
 *
 *  - the browser UI (moon://ui) sends `UiCommand`s and receives the state of
 *    its window;
 *  - internal pages (moon://settings, …) call `InternalMethod`s, each page
 *    only the ones listed for it in `PAGE_METHODS`.
 *
 * The main process validates every message: who sent it, and what it says.
 */
import type { PaletteMode, ShortcutCommand } from "./shortcuts";
import type { InternalPage } from "./internal";
import type { GroupColor } from "./tab-groups";
import type { PasswordPromptAnswer } from "./passwords";
import type { PermissionKind, Rect, SiteDecision, WindowState } from "./types";

export type Disposition = "current" | "foreground" | "background" | "window" | "private";

export type UiCommand =
  | ShortcutCommand
  | { type: "activate"; tabId: number }
  | { type: "close"; tabId: number }
  | { type: "move"; tabId: number; index: number }
  | { type: "navigate"; input: string; disposition?: Disposition }
  | { type: "openUrl"; url: string; disposition?: Disposition }
  | { type: "stop" }
  | { type: "tabMenu"; tabId: number; x: number; y: number }
  | { type: "bookmarkMenu"; id: string; x: number; y: number }
  /** A right-click on the bookmarks bar itself (not on a bookmark). */
  | { type: "bookmarksBarMenu"; x: number; y: number }
  /** Renames a bookmark or moves it to another folder (null: the bookmarks bar). */
  | { type: "updateBookmark"; id: string; title?: string; parent?: string | null }
  | { type: "removeBookmark"; id: string }
  /** Asks for a name and makes a folder at the end of `parent` (null: the bookmarks bar). */
  | { type: "newBookmarkFolder"; parent: string | null }
  /** Opens every bookmark directly in a folder. */
  | { type: "openBookmarkFolder"; id: string; disposition: "background" | "window" | "private" }
  | { type: "toggleMute"; tabId: number }
  /** Workspaces: show one, make one, rename or delete one (see MoonWindow). */
  | { type: "workspaceSwitch"; id: string }
  | { type: "workspaceNew" }
  | { type: "workspaceRename"; id: string }
  | { type: "workspaceDelete"; id: string }
  /** Reopens one of WindowState.recentlyClosed. */
  | { type: "reopenClosed"; id: number }
  | { type: "respondPrompt"; id: number; allow: boolean; remember: boolean }
  | { type: "respondPassword"; id: number; answer: PasswordPromptAnswer }
  | { type: "answerDialog"; id: number; response: number; text?: string; checked?: boolean }
  | { type: "findInPage"; text: string; forward: boolean; findNext: boolean }
  | { type: "stopFind" }
  | { type: "toggleProtection" }
  /** Lets the person choose a part of the page, and hides it on this site. */
  | { type: "hideElement" }
  /** Shows everything hidden on this site again. */
  | { type: "showHidden" }
  /** The page as a PDF in the downloads folder. */
  | { type: "savePdf" }
  /** Copies the page's address, without what only follows people around. */
  | { type: "copyAddress" }
  /** The page's address as a QR code, to go on with on the phone. */
  | { type: "qrCode" }
  | { type: "media"; tabId: number; action: MediaAction }
  | { type: "sitePermission"; kind: PermissionKind; decision: SiteDecision }
  | { type: "split"; tabId?: number }
  /** A tab dragged out of the tabs and let go there (screen coordinates). */
  | { type: "dropTab"; tabId: number; screenX: number; screenY: number }
  | { type: "dragTabOut"; tabId: number; screenX: number; screenY: number }
  | { type: "dragTabEnd" }
  | { type: "unsplit" }
  | { type: "splitRatio"; ratio: number }
  | { type: "download"; id: string; action: DownloadAction }
  /** Continue past an HTTPS or Luma Shield warning for this tab's page. */
  | { type: "proceed"; tabId: number }
  | { type: "focusPage" }
  /** Restart Luma and install the downloaded update. */
  | { type: "installUpdate" }
  | { type: "whatsNew" }
  | { type: "makeDefaultBrowser" }
  /** Show or hide an extension's button in the toolbar. */
  | { type: "extensionPin"; extensionId: string; pinned: boolean }
  /** The ⋮ menu of an extension (options, pin, remove, …). */
  | { type: "extensionMenu"; extensionId: string; x: number; y: number }
  | { type: "sidePanelToggle"; extensionId: string }
  /** Show an AI assistant in the side panel (switching from another one). */
  | { type: "aiOpen"; assistantId: string }
  | { type: "aiReload" }
  /** Settings → Luma AI. */
  | { type: "aiManage" }
  | { type: "sidePanelClose" }
  | { type: "sidePanelWidth"; width: number }
  /** Tabs at the top or on the side (left or right), and the side bar wide or only icons. */
  | { type: "tabLayout"; vertical?: boolean; collapsed?: boolean; right?: boolean }
  /** Put a tab into a group (a new one without groupId). */
  | { type: "groupTab"; tabId: number; groupId?: number }
  | { type: "ungroupTab"; tabId: number }
  /** Move a whole group: `index` is where its first tab goes, among the other tabs. */
  | { type: "moveGroup"; groupId: number; index: number }
  | {
      type: "groupUpdate";
      groupId: number;
      title?: string;
      color?: GroupColor;
      collapsed?: boolean;
    }
  | { type: "groupAction"; groupId: number; action: GroupAction }
  | { type: "insets"; top: number; bottom: number; left?: number; right?: number };

export type GroupAction = "newTab" | "newWindow" | "ungroup" | "close";

/** The media panel: pause or go on, sound off or on, go to the tab. */
export type MediaAction = "toggle" | "mute" | "show";

export type DownloadAction = "open" | "show" | "cancel" | "pause" | "resume" | "remove";

/** Messages from the main process to the browser UI. */
export type UiEvent =
  | { type: "focusAddressBar" }
  | { type: "find" }
  | { type: "closePopovers" }
  /** Open the name-and-colour editor of a (new) tab group. */
  | { type: "editGroup"; groupId: number }
  /** Open the editor of the page's bookmark (after the star or Ctrl+D). */
  | { type: "showBookmark" }
  /** Show the page's address as a QR code (a data: image). */
  | { type: "qrCode"; image: string; url: string }
  /** A short message in the address bar for a few seconds. */
  | { type: "notice"; text: string }
  /** Open the command palette (Ctrl+Shift+P), or its tab search (Ctrl+Shift+E). */
  | { type: "palette"; mode: PaletteMode }
  /** Press an extension's toolbar button (its keyboard shortcut). */
  | { type: "extensionAction"; extensionId: string };

export interface OverlaySnapshot {
  rect: Rect;
  dataUrl: string;
}

export const UI_CHANNELS = {
  command: "ui:command",
  suggest: "ui:suggest",
  suggestOnline: "ui:suggest-online",
  bookmarkChildren: "ui:bookmark-children",
  bookmarkFolders: "ui:bookmark-folders",
  addBookmarkFolder: "ui:add-bookmark-folder",
  overlayOpen: "ui:overlay-open",
  overlayReady: "ui:overlay-ready",
  overlayClose: "ui:overlay-close",
  state: "ui:state",
  event: "ui:event",
  ready: "ui:ready",
} as const;

export type UiStateListener = (state: WindowState) => void;

export type InternalMethod =
  | "settings.get"
  | "settings.set"
  | "app.restart"
  | "engines.list"
  | "newtab.info"
  | "topSites.hide"
  | "navigate"
  | "history.query"
  | "searches.query"
  | "searches.remove"
  | "history.remove"
  | "bookmarks.list"
  | "bookmarks.update"
  | "bookmarks.remove"
  | "bookmarks.addFolder"
  | "bookmarks.showBar"
  | "bookmarks.export"
  | "bookmarks.importFile"
  | "downloads.list"
  | "downloads.action"
  | "downloads.clear"
  | "data.clear"
  | "adblock.status"
  | "adblock.update"
  | "permissions.list"
  | "permissions.reset"
  | "protection.remove"
  | "defaultBrowser.get"
  | "defaultBrowser.set"
  | "defaultBrowser.dismissHint"
  | "defaultPdf.get"
  | "defaultPdf.set"
  | "downloads.chooseFolder"
  | "about.info"
  | "extensions.list"
  | "extensions.setEnabled"
  | "extensions.remove"
  | "extensions.options"
  | "extensions.clearErrors"
  | "extensions.developerMode"
  | "extensions.setDeveloperMode"
  | "extensions.loadUnpacked"
  | "extensions.reload"
  | "extensions.repair"
  | "extensions.setSiteAccess"
  | "extensions.setShortcut"
  | "update.status"
  | "update.check"
  | "update.install"
  | "import.detect"
  | "import.choose"
  | "import.run"
  | "import.dismissHint"
  | "passwords.list"
  | "passwords.reveal"
  | "passwords.remove"
  | "passwords.importCsv"
  | "passwords.export"
  | "passwords.check"
  | "passwords.leaks"
  | "otp.status"
  | "otp.create"
  | "otp.unlock"
  | "otp.lock"
  | "otp.list"
  | "otp.add"
  | "otp.importFile"
  | "otp.remove"
  | "otp.rename"
  | "otp.next"
  | "otp.copy"
  | "otp.changePassphrase"
  | "otp.erase"
  | "otp.passkeys"
  | "otp.removePasskey"
  | "otp.saveBackup"
  | "otp.unmuteAll"
  | "otp.systemPasskeys"
  | "otp.restoreBackup"
  | "ai.keyStatus"
  | "ai.setKey"
  | "ai.removeKey"
  | "ai.mcpStatus"
  | "ai.mcpNewToken"
  | "ai.state"
  | "ai.send"
  | "ai.stop"
  | "ai.reset"
  | "ai.approve"
  | "ai.setModel"
  | "reader.article"
  | "reading.list"
  | "reading.add"
  | "reading.update"
  | "reading.remove"
  | "sync.status"
  | "sync.pair"
  | "sync.remove"
  | "openUrl";

const COMMON: InternalMethod[] = ["settings.get", "navigate", "openUrl"];

export const PAGE_METHODS: Record<InternalPage, readonly InternalMethod[]> = {
  newtab: [
    ...COMMON,
    "newtab.info",
    "topSites.hide",
    "import.dismissHint",
    "defaultBrowser.set",
    "defaultBrowser.dismissHint",
  ],
  settings: [
    ...COMMON,
    "settings.set",
    "app.restart",
    "engines.list",
    "data.clear",
    "adblock.status",
    "adblock.update",
    "permissions.list",
    "permissions.reset",
    "protection.remove",
    "defaultBrowser.get",
    "defaultBrowser.set",
    "defaultPdf.get",
    "defaultPdf.set",
    "downloads.chooseFolder",
    "about.info",
    "update.status",
    "update.check",
    "update.install",
    "import.detect",
    "import.choose",
    "import.run",
    "passwords.list",
    "passwords.reveal",
    "passwords.remove",
    "passwords.importCsv",
    "passwords.export",
    "passwords.check",
    "passwords.leaks",
    "otp.status",
    // The API key is set and removed here too; the chat itself is the AI page's alone.
    "ai.keyStatus",
    "ai.setKey",
    "ai.removeKey",
    "ai.mcpStatus",
    "ai.mcpNewToken",
    "sync.status",
    "sync.pair",
    "sync.remove",
  ],
  history: [
    ...COMMON,
    "history.query",
    "history.remove",
    "searches.query",
    "searches.remove",
    "data.clear",
  ],
  bookmarks: [
    ...COMMON,
    "bookmarks.list",
    "bookmarks.update",
    "bookmarks.remove",
    "bookmarks.addFolder",
    "bookmarks.showBar",
    "bookmarks.export",
    "bookmarks.importFile",
  ],
  downloads: [...COMMON, "downloads.list", "downloads.action", "downloads.clear"],
  extensions: [
    ...COMMON,
    "extensions.list",
    "extensions.setEnabled",
    "extensions.remove",
    "extensions.options",
    "extensions.clearErrors",
    "extensions.developerMode",
    "extensions.setDeveloperMode",
    "extensions.loadUnpacked",
    "extensions.reload",
    "extensions.repair",
    "extensions.setSiteAccess",
    "extensions.setShortcut",
  ],
  about: [...COMMON, "about.info", "update.status", "update.check", "update.install"],
  // Luma's chat with Claude (the side panel's page). It stays where it is: no
  // "navigate" or "openUrl" — its links open as tabs like any page's.
  ai: [
    "settings.get",
    "ai.keyStatus",
    "ai.setKey",
    "ai.removeKey",
    "ai.state",
    "ai.send",
    "ai.stop",
    "ai.reset",
    "ai.approve",
    "ai.setModel",
  ],
  reader: [...COMMON, "reader.article", "reading.add", "reading.update"],
  reading: [...COMMON, "reading.list", "reading.update", "reading.remove"],
  // The two-factor codes and passkeys: only their own page may touch them.
  authenticator: [
    ...COMMON,
    "otp.status",
    "otp.create",
    "otp.unlock",
    "otp.lock",
    "otp.list",
    "otp.add",
    "otp.importFile",
    "otp.remove",
    "otp.rename",
    "otp.next",
    "otp.copy",
    "otp.changePassphrase",
    "otp.erase",
    "otp.passkeys",
    "otp.removePasskey",
    "otp.saveBackup",
    "otp.unmuteAll",
    "otp.systemPasskeys",
    "otp.restoreBackup",
  ],
};

export const INTERNAL_CHANNEL = "moon:invoke";
export const INTERNAL_EVENT_CHANNEL = "moon:event";

/**
 * A page's alert(), confirm() or prompt(), asked synchronously by the web
 * preload; the answer is a PageDialogReply.
 */
export const PAGE_DIALOG_CHANNEL = "moon:page-dialog";

export type PageDialogKind = "alert" | "confirm" | "prompt";

/** "native": Electron's own box asks (outside a tab, e.g. an extension's pop-up). */
export type PageDialogReply = { native: true } | { ok: boolean; text: string | null };

/**
 * Whether a page's permission (by its web name: "notifications", "camera",
 * …) is still to be asked for, asked synchronously by the web preload; the
 * answer is a PermissionState.
 */
export const PERMISSION_STATE_CHANNEL = "moon:permission-state";

/** "ask": nobody decided yet, so the page may ask (Chrome's "default" and "prompt"). */
export type PermissionState = "allow" | "deny" | "ask";

/**
 * The web preload asks for the saved logins of its frame's origin (the
 * main process takes the origin from the frame, never from the page); the
 * answer is a FillLogin[].
 */
export const PASSWORD_FILL_CHANNEL = "moon:passwords-fill";

/**
 * A click or key press in an embedded frame (the web preload sends it): the
 * tab counts it as the person's own, as it does input in the page itself,
 * so a pop-up the frame opens for it isn't blocked.
 */
export const PAGE_GESTURE_CHANNEL = "moon:page-gesture";

/** MoonTok's switcher on a TikTok page picked a theme (the web preload sends it). */
export const TIKTOK_THEME_CHANNEL = "moon:tiktok-theme";

/**
 * navigator.credentials of a web page (src/preload/page-webauthn.ts):
 * (method, requestId, options) → { native: true } | WebAuthnReply.
 */
export const PAGE_WEBAUTHN_CHANNEL = "moon:page-webauthn";

/**
 * Two-factor codes in pages (src/preload/otp-fill.ts): (kind, value) with
 * kind "code" | "scan" | "link" → the code to fill, or null.
 */
export const OTP_FILL_CHANNEL = "moon:otp-fill";

/** The web preload tells of a sign-in: { username, password } (password "" for a name-only step). */
export const PASSWORD_SUBMIT_CHANNEL = "moon:passwords-submit";

/** The words of the password list in pages, in Luma's language (PasswordLabels). */
export const PASSWORD_LABELS_CHANNEL = "moon:passwords-labels";

export type InternalEvent =
  | "settings"
  | "passwords"
  | "otp"
  | "downloads"
  | "bookmarks"
  | "history"
  | "adblock"
  | "extensions"
  | "update"
  | "ai"
  | "reading"
  | "sync";
