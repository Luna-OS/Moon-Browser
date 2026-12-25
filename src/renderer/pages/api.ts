/**
 * Typed access to the internal page API (window.moon). The main process
 * decides per page which of these calls are allowed.
 */
import type { Language } from "@shared/i18n";
import type { SearchEntry } from "@shared/search-history";
import { useEffect, useState } from "react";
import type {
  AiApprovalAnswer,
  AiChatState,
  AiKeyStatus,
  AiModelId,
  McpServerStatus,
} from "@shared/ai";
import type { Bang } from "@shared/bangs";
import type { LeakCheck, PasswordCheck } from "@shared/password-tools";
import type { LoginSummary, PasswordStatus } from "@shared/passwords";
import type { OtpEntry, OtpStatus } from "@shared/otp";
import type { SearchEngine } from "@shared/engines";
import type { Disposition, InternalEvent } from "@shared/ipc";
import type {
  AboutInfo,
  AdblockStatus,
  Bookmark,
  ClearDataOptions,
  DownloadInfo,
  ExtensionInfo,
  HistoryEntry,
  ImportableProfile,
  ImportResult,
  ReaderArticle,
  ReadingItem,
  ResolvedTheme,
  Settings,
  SiteSettingsEntry,
  UpdateStatus,
} from "@shared/types";
import type { DownloadAction } from "@shared/ipc";

const m = () => window.moon;

export interface SettingsInfo {
  settings: Settings;
  theme: ResolvedTheme;
  /** The interface's language, resolved. */
  language: Language;
  platform: string;
  /** A setting changed that takes effect after a restart. */
  restartNeeded: boolean;
  /** Chromium's WebGPU status now ("enabled", "unavailable_software", …). */
  webgpu: string;
  /** Chromium's status of video decoding on the graphics card ("enabled", …). */
  videoDecode: string;
}

export interface NewTabInfo {
  topSites: { url: string; title: string; favicon: string | null }[];
  totalBlocked: number;
  engine: string;
  private: boolean;
  /** A browser to offer importing from on a fresh profile. */
  importFrom: string | null;
  /** Offer to make Luma the default browser. */
  suggestDefault: boolean;
}

export interface SyncStatus {
  enabled: boolean;
  canEncrypt: boolean;
  listening: boolean;
  devices: { id: string; name: string; pairedAt: number; lastSync: number; tabs: number }[];
}

type OtpAdded = { added: number; found: number; error?: string };

export const api = {
  otpStatus: () => m().invoke("otp.status") as Promise<OtpStatus>,
  otpCreate: (pass: string) => m().invoke("otp.create", pass) as Promise<string | null>,
  otpUnlock: (pass: string) => m().invoke("otp.unlock", pass) as Promise<string | null>,
  otpLock: () => m().invoke("otp.lock") as Promise<void>,
  /** `active`: the person did something since the last call (the vault stays open). */
  otpList: (active = false) => m().invoke("otp.list", active) as Promise<OtpEntry[]>,
  otpUnmuteAll: () => m().invoke("otp.unmuteAll") as Promise<void>,
  systemPasskeys: () => m().invoke("otp.systemPasskeys") as Promise<void>,
  otpAdd: (text: string) => m().invoke("otp.add", text) as Promise<OtpAdded>,
  otpImportFile: () => m().invoke("otp.importFile") as Promise<OtpAdded | null>,
  otpRemove: (id: string) => m().invoke("otp.remove", id) as Promise<void>,
  otpNext: (id: string) => m().invoke("otp.next", id) as Promise<void>,
  otpCopy: (id: string) => m().invoke("otp.copy", id) as Promise<boolean>,
  otpChangePassphrase: (current: string, next: string) =>
    m().invoke("otp.changePassphrase", current, next) as Promise<string | null>,
  otpErase: () => m().invoke("otp.erase") as Promise<void>,
  passkeys: () =>
    m().invoke("otp.passkeys") as Promise<
      { id: string; rpId: string; userName: string; alg: number; created: number; used: number }[]
    >,
  removePasskey: (id: string) => m().invoke("otp.removePasskey", id) as Promise<void>,
  otpSaveBackup: () => m().invoke("otp.saveBackup") as Promise<boolean>,
  otpRestoreBackup: (pass: string) =>
    m().invoke("otp.restoreBackup", pass) as Promise<
      { accounts: number; passkeys: number } | { error: string } | null
    >,
  syncStatus: () => m().invoke("sync.status") as Promise<SyncStatus>,
  syncPair: () =>
    m().invoke("sync.pair") as Promise<{ qr: string; text: string; expires: number } | null>,
  syncRemove: (id: string) => m().invoke("sync.remove", id) as Promise<void>,
  readerArticle: () => m().invoke("reader.article") as Promise<ReaderArticle | null>,
  readingList: () => m().invoke("reading.list") as Promise<ReadingItem[]>,
  addToReadingList: () => m().invoke("reading.add") as Promise<void>,
  updateReading: (id: string, patch: { read?: boolean }) =>
    m().invoke("reading.update", id, patch) as Promise<void>,
  removeReading: (id: string) => m().invoke("reading.remove", id) as Promise<void>,
  settings: () => m().invoke("settings.get") as Promise<SettingsInfo>,
  setSettings: (patch: Partial<Settings>) => m().invoke("settings.set", patch) as Promise<Settings>,
  engines: () => m().invoke("engines.list") as Promise<{ engines: SearchEngine[]; bangs: Bang[] }>,
  newTab: () => m().invoke("newtab.info") as Promise<NewTabInfo>,
  hideTopSite: (url: string) => m().invoke("topSites.hide", url) as Promise<void>,
  navigate: (input: string) => m().invoke("navigate", input) as Promise<void>,
  openUrl: (url: string, disposition: Disposition = "current") =>
    m().invoke("openUrl", url, disposition) as Promise<void>,
  history: (q: { text: string; limit?: number; before?: number }) =>
    m().invoke("history.query", q) as Promise<HistoryEntry[]>,
  removeHistory: (urls: string[]) => m().invoke("history.remove", urls) as Promise<void>,
  searches: (q: { text: string; limit?: number; before?: number }) =>
    m().invoke("searches.query", q) as Promise<SearchEntry[]>,
  removeSearches: (times: number[]) => m().invoke("searches.remove", times) as Promise<void>,
  bookmarks: () => m().invoke("bookmarks.list") as Promise<Bookmark[]>,
  updateBookmark: (
    id: string,
    patch: { title?: string; url?: string; parent?: string | null; index?: number },
  ) => m().invoke("bookmarks.update", id, patch) as Promise<void>,
  showBookmarksBar: (visible: boolean) => m().invoke("bookmarks.showBar", visible) as Promise<void>,
  addBookmarkFolder: (title: string, parent: string | null) =>
    m().invoke("bookmarks.addFolder", title, parent) as Promise<Bookmark>,
  exportBookmarks: () => m().invoke("bookmarks.export") as Promise<boolean>,
  importBookmarkFile: () =>
    m().invoke("bookmarks.importFile") as Promise<{ added: number; error?: string } | null>,
  removeBookmark: (id: string) => m().invoke("bookmarks.remove", id) as Promise<void>,
  downloads: () => m().invoke("downloads.list") as Promise<DownloadInfo[]>,
  downloadAction: (id: string, action: DownloadAction) =>
    m().invoke("downloads.action", id, action) as Promise<void>,
  clearDownloads: () => m().invoke("downloads.clear") as Promise<void>,
  chooseDownloadFolder: () => m().invoke("downloads.chooseFolder") as Promise<string>,
  clearData: (options: ClearDataOptions) => m().invoke("data.clear", options) as Promise<void>,
  adblock: () => m().invoke("adblock.status") as Promise<AdblockStatus>,
  updateAdblock: () => m().invoke("adblock.update") as Promise<AdblockStatus>,
  permissions: () => m().invoke("permissions.list") as Promise<SiteSettingsEntry[]>,
  resetPermission: (origin: string, kind?: string) =>
    m().invoke("permissions.reset", origin, kind) as Promise<void>,
  removeProtectionException: (site: string) =>
    m().invoke("protection.remove", site) as Promise<void>,
  isDefaultBrowser: () => m().invoke("defaultBrowser.get") as Promise<boolean>,
  restart: () => m().invoke("app.restart") as Promise<void>,
  makeDefaultBrowser: () => m().invoke("defaultBrowser.set") as Promise<boolean>,
  isDefaultPdf: () => m().invoke("defaultPdf.get") as Promise<boolean>,
  makeDefaultPdf: () => m().invoke("defaultPdf.set") as Promise<boolean>,
  dismissDefaultHint: () => m().invoke("defaultBrowser.dismissHint") as Promise<void>,
  extensions: () => m().invoke("extensions.list") as Promise<ExtensionInfo[]>,
  setExtensionEnabled: (id: string, enabled: boolean) =>
    m().invoke("extensions.setEnabled", id, enabled) as Promise<void>,
  removeExtension: (id: string) => m().invoke("extensions.remove", id) as Promise<void>,
  extensionOptions: (id: string) => m().invoke("extensions.options", id) as Promise<void>,
  clearExtensionErrors: (id: string) => m().invoke("extensions.clearErrors", id) as Promise<void>,
  developerMode: () => m().invoke("extensions.developerMode") as Promise<boolean>,
  setDeveloperMode: (on: boolean) => m().invoke("extensions.setDeveloperMode", on) as Promise<void>,
  loadUnpacked: () => m().invoke("extensions.loadUnpacked") as Promise<string | null>,
  reloadExtension: (id: string) => m().invoke("extensions.reload", id) as Promise<void>,
  repairExtension: (id: string) => m().invoke("extensions.repair", id) as Promise<void>,
  setSiteAccess: (id: string, pattern: string, allowed: boolean) =>
    m().invoke("extensions.setSiteAccess", id, pattern, allowed) as Promise<void>,
  setShortcut: (id: string, name: string, keys: string) =>
    m().invoke("extensions.setShortcut", id, name, keys) as Promise<
      { taken: "luma" | "invalid" } | { taken: "extension"; by: string } | null
    >,
  updateStatus: () => m().invoke("update.status") as Promise<UpdateStatus>,
  checkForUpdate: () => m().invoke("update.check") as Promise<UpdateStatus>,
  installUpdate: () => m().invoke("update.install") as Promise<void>,
  about: () => m().invoke("about.info") as Promise<AboutInfo>,
  detectImports: () => m().invoke("import.detect") as Promise<ImportableProfile[]>,
  chooseImportFolder: () => m().invoke("import.choose") as Promise<ImportableProfile | null>,
  runImport: (path: string, what: { bookmarks: boolean; history: boolean; passwords: boolean }) =>
    m().invoke("import.run", path, what) as Promise<ImportResult>,
  passwords: () =>
    m().invoke("passwords.list") as Promise<PasswordStatus & { logins: LoginSummary[] }>,
  revealPassword: (id: string) => m().invoke("passwords.reveal", id) as Promise<string | null>,
  removePassword: (id: string) => m().invoke("passwords.remove", id) as Promise<void>,
  importPasswords: () =>
    m().invoke("passwords.importCsv") as Promise<{
      added: number;
      skipped: number;
      error?: string;
    } | null>,
  checkPasswords: () => m().invoke("passwords.check") as Promise<PasswordCheck>,
  findLeaks: () => m().invoke("passwords.leaks") as Promise<LeakCheck>,
  exportPasswords: () => m().invoke("passwords.export") as Promise<boolean>,
  dismissImportHint: () => m().invoke("import.dismissHint") as Promise<void>,
  // Luma AI. The key goes in and never comes back: pages only learn whether one is set.
  aiKeyStatus: () => m().invoke("ai.keyStatus") as Promise<AiKeyStatus>,
  aiSetKey: (key: string) => m().invoke("ai.setKey", key) as Promise<AiKeyStatus>,
  aiRemoveKey: () => m().invoke("ai.removeKey") as Promise<AiKeyStatus>,
  mcpStatus: () => m().invoke("ai.mcpStatus") as Promise<McpServerStatus>,
  mcpNewToken: () => m().invoke("ai.mcpNewToken") as Promise<McpServerStatus>,
  aiState: () => m().invoke("ai.state") as Promise<AiChatState>,
  aiSend: (text: string) => m().invoke("ai.send", text) as Promise<void>,
  aiStop: () => m().invoke("ai.stop") as Promise<void>,
  aiReset: () => m().invoke("ai.reset") as Promise<void>,
  aiApprove: (id: number, answer: AiApprovalAnswer) =>
    m().invoke("ai.approve", id, answer) as Promise<void>,
  aiSetModel: (model: AiModelId) => m().invoke("ai.setModel", model) as Promise<void>,
};

/**
 * Re-runs `load` whenever the main process reports a change of `kind`. A
 * page out of view (a New Tab page in a background tab) catches up once it
 * is shown again instead.
 */
export function useLive<T>(load: () => Promise<T>, kinds: InternalEvent[]): [T | null, () => void] {
  const [value, setValue] = useState<T | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void load().then((v) => {
      if (alive) setValue(v);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  useEffect(() => {
    let missed = false;
    const off = m().on((event) => {
      if (!kinds.includes(event)) return;
      if (document.visibilityState === "hidden") missed = true;
      else setTick((t) => t + 1);
    });
    const shown = () => {
      if (document.visibilityState === "hidden" || !missed) return;
      missed = false;
      setTick((t) => t + 1);
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      off();
      document.removeEventListener("visibilitychange", shown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, () => setTick((t) => t + 1)];
}
