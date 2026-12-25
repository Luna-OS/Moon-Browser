/**
 * Luma's saved passwords.
 *
 * They are kept encrypted with the system's keyring (Electron's
 * safeStorage: DPAPI on Windows, the Keychain on macOS, the secret service
 * on Linux) in a file of their own in the profile. Where the system has
 * nothing to encrypt with (a Linux session without a keyring) nothing is
 * written: they last until Luma closes, and Settings says so.
 *
 * Pages never choose whose passwords they get: the web preload asks, and
 * the origin comes from the frame that asks. The browser window's UI only
 * learns that a sign-in may be saved (the site and the name), and
 * Settings lists sites and names — a password leaves the main process
 * only into its own site's page, or to Settings when asked to show it.
 */
import { ipcMain, safeStorage, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { t } from "@shared/i18n";
import {
  PASSWORD_FILL_CHANNEL,
  PASSWORD_LABELS_CHANNEL,
  PASSWORD_SUBMIT_CHANNEL,
} from "@shared/ipc";
import {
  loginOrigin,
  MAX_PASSWORD,
  MAX_USERNAME,
  mergeLogins,
  type FillLogin,
  type IncomingLogin,
  type LoginSummary,
  type PasswordLabels,
  type PasswordPrompt,
  type PasswordPromptAnswer,
  type PasswordStatus,
  type SavedLogin,
} from "@shared/passwords";
import type { Browser } from "./browser";
import { profilePath } from "./paths";
import { readFileSettledSync, replaceFileSync } from "./replace-file";

interface StoredPasswords {
  version: 1;
  logins: SavedLogin[];
  /** Sites the person said never to save for. */
  never: string[];
}

export class PasswordStore {
  private readonly file = profilePath("passwords.bin");
  private data: StoredPasswords | undefined;
  private persistent = false;
  /** There is a file, but this run couldn't open it: kept, never overwritten. */
  private unreadable = false;
  private retry: NodeJS.Timeout | null = null;

  /** As in the API key store (ai/key.ts): whether the system encrypts for real. */
  private canEncrypt(): boolean {
    if (process.platform !== "linux") return true;
    try {
      return (
        safeStorage.isEncryptionAvailable() &&
        safeStorage.getSelectedStorageBackend() !== "basic_text"
      );
    } catch {
      return false;
    }
  }

  private load(): StoredPasswords {
    if (this.data) return this.data;
    this.data = { version: 1, logins: [], never: [] };
    this.persistent = this.canEncrypt();
    if (!existsSync(this.file)) return this.data;
    try {
      const raw = JSON.parse(
        safeStorage.decryptString(readFileSettledSync(this.file)),
      ) as Partial<StoredPasswords>;
      if (Array.isArray(raw.logins))
        this.data.logins = raw.logins.filter(
          (l): l is SavedLogin =>
            !!l &&
            typeof l.id === "string" &&
            typeof l.origin === "string" &&
            typeof l.username === "string" &&
            typeof l.password === "string",
        );
      if (Array.isArray(raw.never))
        this.data.never = raw.never.filter((o): o is string => typeof o === "string");
    } catch (err) {
      // Encrypted on another computer or by another user — or the key store
      // only said no this once: the file stays, and is put aside when there
      // is something new to save.
      console.warn("[moon] the saved passwords can't be read:", err);
      this.unreadable = true;
    }
    return this.data;
  }

  private save(): void {
    const data = this.load();
    if (!this.persistent) return;
    let sealed: Buffer;
    try {
      sealed = safeStorage.encryptString(JSON.stringify(data));
    } catch (err) {
      // The Keychain was refused, for one: changes then last until Luma
      // closes, and what was saved before stays as it is.
      console.warn("[moon] the passwords can't be encrypted:", err);
      this.persistent = false;
      return;
    }
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      if (this.unreadable) {
        replaceFileSync(this.file, `${this.file}.unreadable-${Date.now()}`);
        this.unreadable = false;
      }
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, sealed, { mode: 0o600 });
      replaceFileSync(tmp, this.file);
    } catch (err) {
      // A full disk, or a program that won't let go of the file: again soon.
      console.warn("[moon] the passwords can't be stored yet:", err);
      this.retry = setTimeout(() => this.save(), 10_000);
    }
  }

  status(): PasswordStatus {
    return { count: this.load().logins.length, persistent: this.persistent };
  }

  list(): LoginSummary[] {
    return this.load()
      .logins.map((l) => ({ id: l.id, origin: l.origin, username: l.username, used: l.used }))
      .sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
  }

  /** All saved logins, for an export the person asked for. */
  all(): SavedLogin[] {
    return this.load().logins.map((l) => ({ ...l }));
  }

  /** The logins of a site, the last used first. */
  forOrigin(origin: string): SavedLogin[] {
    return this.load()
      .logins.filter((l) => l.origin === origin)
      .sort((a, b) => b.used - a.used);
  }

  find(origin: string, username: string): SavedLogin | undefined {
    return this.load().logins.find((l) => l.origin === origin && l.username === username);
  }

  reveal(id: string): string | null {
    return this.load().logins.find((l) => l.id === id)?.password ?? null;
  }

  remove(id: string): void {
    const data = this.load();
    const before = data.logins.length;
    data.logins = data.logins.filter((l) => l.id !== id);
    if (data.logins.length !== before) this.save();
  }

  /** Saves one login, or several imported ones. Returns how many were new or changed. */
  add(logins: IncomingLogin[]): number {
    const changed = mergeLogins(this.load().logins, logins, randomUUID);
    if (changed) this.save();
    return changed;
  }

  touch(id: string): void {
    const login = this.load().logins.find((l) => l.id === id);
    if (!login) return;
    login.used = Date.now();
    this.save();
  }

  isNever(origin: string): boolean {
    return this.load().never.includes(origin);
  }

  setNever(origin: string): void {
    const data = this.load();
    if (data.never.includes(origin)) return;
    data.never.push(origin);
    this.save();
  }
}

interface Pending extends PasswordPrompt {
  password: string;
}

const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Filling in and offering to save, for the pages of the tabs. */
export class PasswordManager {
  readonly store = new PasswordStore();
  private readonly pending = new Map<number, Pending>();
  /** A sign-in's name step (name first, password on the next page), per tab. */
  private readonly names = new Map<number, { origin: string; username: string }>();
  private nextId = 1;
  private readonly watched = new Set<number>();

  constructor(private readonly browser: Browser) {}

  /** The frame's origin, for a frame of a tab showing an http(s) page. */
  private originOf(event: IpcMainEvent | IpcMainInvokeEvent): string | null {
    const frame = event.senderFrame;
    if (!frame || frame.isDestroyed?.()) return null;
    return loginOrigin(frame.url);
  }

  listen(): void {
    ipcMain.handle(PASSWORD_FILL_CHANNEL, (event): FillLogin[] => {
      const tab = this.browser.tabFor(event.sender.id);
      const origin = this.originOf(event);
      if (!tab || !origin || !this.browser.settings.savePasswords) return [];
      return this.store
        .forOrigin(origin)
        .map((l) => ({ username: l.username, password: l.password }));
    });
    ipcMain.handle(PASSWORD_LABELS_CHANNEL, (): PasswordLabels => ({
      saved: t("Saved in Luma"),
      noName: t("(no name)"),
      strong: t("Use a strong password"),
    }));
    ipcMain.on(PASSWORD_SUBMIT_CHANNEL, (event, login: unknown) => {
      const tab = this.browser.tabFor(event.sender.id);
      const origin = this.originOf(event);
      if (!tab || !origin || tab.window.isPrivate || !this.browser.settings.savePasswords) return;
      const l = (login ?? {}) as { username?: unknown; password?: unknown };
      if (!isStr(l.username, MAX_USERNAME) || !isStr(l.password, MAX_PASSWORD)) return;
      let username = l.username.trim();
      this.watch(tab.id, event.sender);
      if (!l.password) {
        if (username) this.names.set(tab.id, { origin, username });
        return;
      }
      const step = this.names.get(tab.id);
      if (!username && step?.origin === origin) username = step.username;
      this.offer(tab.id, origin, username, l.password);
    });
  }

  private watch(tabId: number, contents: Electron.WebContents): void {
    if (this.watched.has(tabId)) return;
    this.watched.add(tabId);
    contents.once("destroyed", () => this.forget(tabId));
  }

  private offer(tabId: number, origin: string, username: string, password: string): void {
    if (this.store.isNever(origin)) return;
    const saved = this.store.find(origin, username);
    if (saved?.password === password) {
      this.store.touch(saved.id);
      return;
    }
    const current = this.pending.get(tabId);
    if (
      current?.origin === origin &&
      current.username === username &&
      current.password === password
    )
      return;
    this.pending.set(tabId, {
      id: this.nextId++,
      tabId,
      origin,
      username,
      password,
      update: !!saved,
    });
    this.browser.updateAllWindows();
  }

  private forget(tabId: number): void {
    this.watched.delete(tabId);
    this.names.delete(tabId);
    if (this.pending.delete(tabId)) this.browser.updateAllWindows();
  }

  /** The offers to save of these tabs, without their passwords. */
  prompts(tabIds: ReadonlySet<number>): PasswordPrompt[] {
    const out: PasswordPrompt[] = [];
    for (const p of this.pending.values())
      if (tabIds.has(p.tabId))
        out.push({
          id: p.id,
          tabId: p.tabId,
          origin: p.origin,
          username: p.username,
          update: p.update,
        });
    return out;
  }

  respond(id: number, answer: PasswordPromptAnswer): void {
    for (const [tabId, p] of this.pending) {
      if (p.id !== id) continue;
      this.pending.delete(tabId);
      if (answer === "save") {
        this.store.add([{ origin: p.origin, username: p.username, password: p.password }]);
        this.browser.notifyInternal("passwords");
      } else if (answer === "never") this.store.setNever(p.origin);
      this.browser.updateAllWindows();
      return;
    }
  }
}
