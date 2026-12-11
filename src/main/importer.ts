/**
 * Import from other browsers: bookmarks and history from Comet and the
 * other Chromium-based browsers, and from Zen and the other Firefox-based
 * ones, read straight from their profile folders.
 *
 * Passwords come along from Firefox-based browsers, whose key is in the
 * profile (firefox-logins.ts). Chromium-based browsers lock theirs with a
 * key of their own app (Chrome's "app-bound" encryption), which no other
 * program may use: their passwords come in through the CSV file they
 * export (password-files.ts). Cookies and payment data stay behind.
 */
import { dialog, type BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { copyFile, readdir, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  BOOKMARK_FILES,
  bookmarkTree,
  HISTORY_QUERY,
  historyFromRows,
  PLACES_BOOKMARKS_QUERY,
  PLACES_FILE,
  PLACES_HISTORY_QUERY,
  placesBookmarkTree,
  profilesFromIni,
  profilesFromLocalState,
  type HistoryRow,
  type PlacesBookmarkRow,
} from "@shared/import";
import type { ImportableProfile, ImportResult } from "@shared/types";
import { firefoxKey, firefoxLogins, PrimaryPasswordError } from "./firefox-logins";
import type { PasswordStore } from "./passwords";
import type { Profile } from "./profile";

export interface ImportChoice {
  bookmarks: boolean;
  history: boolean;
  passwords: boolean;
}

interface KnownBrowser {
  name: string;
  /** Chromium's "User Data" folder, or the folder of Firefox's profiles.ini. */
  engine?: "firefox";
  win32?: string[];
  linux?: string[];
  darwin?: string[];
}

const LOCAL = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
const CONFIG = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const MAC = join(homedir(), "Library", "Application Support");
const ROAMING = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
const HOME = homedir();

/** Where Chromium-based browsers keep their "User Data" folder. */
const BROWSERS: KnownBrowser[] = [
  {
    name: "Comet",
    win32: [join(LOCAL, "Perplexity", "Comet", "User Data"), join(LOCAL, "Comet", "User Data")],
    darwin: [join(MAC, "Comet"), join(MAC, "Perplexity", "Comet")],
    linux: [join(CONFIG, "Comet"), join(CONFIG, "comet"), join(CONFIG, "perplexity-comet")],
  },
  {
    name: "Google Chrome",
    win32: [join(LOCAL, "Google", "Chrome", "User Data")],
    darwin: [join(MAC, "Google", "Chrome")],
    linux: [join(CONFIG, "google-chrome")],
  },
  {
    name: "Chromium",
    win32: [join(LOCAL, "Chromium", "User Data")],
    darwin: [join(MAC, "Chromium")],
    linux: [join(CONFIG, "chromium")],
  },
  {
    name: "Brave",
    win32: [join(LOCAL, "BraveSoftware", "Brave-Browser", "User Data")],
    darwin: [join(MAC, "BraveSoftware", "Brave-Browser")],
    linux: [join(CONFIG, "BraveSoftware", "Brave-Browser")],
  },
  {
    name: "Microsoft Edge",
    win32: [join(LOCAL, "Microsoft", "Edge", "User Data")],
    darwin: [join(MAC, "Microsoft Edge")],
    linux: [join(CONFIG, "microsoft-edge")],
  },
  {
    name: "Helium",
    win32: [join(LOCAL, "imput", "Helium", "User Data")],
    darwin: [join(MAC, "net.imput.helium")],
    linux: [join(CONFIG, "net.imput.helium")],
  },
  {
    name: "Zen",
    engine: "firefox",
    win32: [join(ROAMING, "zen")],
    darwin: [join(MAC, "zen")],
    linux: [
      join(HOME, ".zen"),
      join(CONFIG, "zen"),
      join(HOME, ".var", "app", "app.zen_browser.zen", ".zen"),
    ],
  },
  {
    name: "Firefox",
    engine: "firefox",
    win32: [join(ROAMING, "Mozilla", "Firefox")],
    darwin: [join(MAC, "Firefox")],
    linux: [
      join(CONFIG, "mozilla", "firefox"),
      join(HOME, ".mozilla", "firefox"),
      join(HOME, "snap", "firefox", "common", ".mozilla", "firefox"),
      join(HOME, ".var", "app", "org.mozilla.firefox", ".mozilla", "firefox"),
    ],
  },
  {
    name: "Vivaldi",
    win32: [join(LOCAL, "Vivaldi", "User Data")],
    darwin: [join(MAC, "Vivaldi")],
    linux: [join(CONFIG, "vivaldi")],
  },
];

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** A folder is a browser profile if it has a bookmarks file or a history database. */
async function isProfileDir(dir: string): Promise<boolean> {
  for (const file of [...BOOKMARK_FILES, "History", PLACES_FILE])
    if (await exists(join(dir, file))) return true;
  return false;
}

/** The profiles of a Firefox-based browser (Zen, Firefox, …) that have data. */
async function firefoxProfilesIn(root: string, browser: string): Promise<ImportableProfile[]> {
  let listed: { name: string; dir: string }[] = [];
  try {
    listed = profilesFromIni(await readFile(join(root, "profiles.ini"), "utf8")).map((p) => ({
      name: p.name,
      dir: p.relative ? join(root, p.path) : p.path,
    }));
  } catch {
    // No profiles.ini: look at the folders in Profiles.
  }
  if (!listed.length) {
    try {
      const base = join(root, "Profiles");
      listed = (await readdir(base, { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => ({ name: e.name, dir: join(base, e.name) }));
    } catch {
      return [];
    }
  }
  const usable: { name: string; dir: string }[] = [];
  for (const p of listed) if (await exists(join(p.dir, PLACES_FILE))) usable.push(p);
  return usable.map((p) => ({
    path: p.dir,
    browser,
    profile: p.name,
    label: usable.length > 1 ? `${browser} — ${p.name}` : browser,
  }));
}

async function profilesIn(userData: string, browser: string): Promise<ImportableProfile[]> {
  let named: { dir: string; name: string }[] = [];
  try {
    named = profilesFromLocalState(
      JSON.parse(await readFile(join(userData, "Local State"), "utf8")),
    );
  } catch {
    // No Local State: fall back to the default profile below.
  }
  if (!named.some((p) => p.dir === "Default")) named.unshift({ dir: "Default", name: "Default" });
  const out: ImportableProfile[] = [];
  for (const p of named) {
    const dir = join(userData, p.dir);
    if (await isProfileDir(dir)) {
      out.push({
        path: dir,
        browser,
        profile: p.name,
        label: named.length > 1 ? `${browser} — ${p.name}` : browser,
      });
    }
  }
  return out;
}

export class Importer {
  /** Folders the import may read: detected profiles and ones the user picked. */
  private readonly allowed = new Set<string>();

  constructor(
    private readonly profile: Profile,
    private readonly passwords: PasswordStore,
  ) {}

  async detect(): Promise<ImportableProfile[]> {
    const platform = process.platform as "win32" | "linux" | "darwin";
    const found: ImportableProfile[] = [];
    for (const browser of BROWSERS) {
      for (const userData of browser[platform] ?? []) {
        if (!(await exists(userData))) continue;
        const profiles =
          browser.engine === "firefox"
            ? await firefoxProfilesIn(userData, browser.name)
            : await profilesIn(userData, browser.name);
        if (!profiles.length) continue;
        found.push(...profiles);
        break;
      }
    }
    for (const p of found) this.allowed.add(resolve(p.path));
    return found;
  }

  /** Lets the user point at a profile folder of any Chromium- or Firefox-based browser. */
  async chooseFolder(win: BrowserWindow): Promise<ImportableProfile | null> {
    const result = await dialog.showOpenDialog(win, {
      title: "Choose a browser profile folder",
      buttonLabel: "Import from here",
      defaultPath:
        process.platform === "win32" ? LOCAL : process.platform === "darwin" ? MAC : CONFIG,
      properties: ["openDirectory", "showHiddenFiles"],
    });
    const picked = result.filePaths[0];
    if (result.canceled || !picked) return null;
    // Chromium's "User Data" folder itself: use its default profile. Firefox's
    // (with profiles.ini): the profile it opens by default.
    let dir = picked;
    if (!(await isProfileDir(dir))) {
      const firefox = await firefoxProfilesIn(picked, "Firefox-based browser");
      dir = firefox[0]?.path ?? join(picked, "Default");
    }
    if (!(await isProfileDir(dir))) return null;
    this.allowed.add(resolve(dir));
    const firefox = await exists(join(dir, PLACES_FILE));
    return {
      path: dir,
      browser: firefox ? "Firefox-based browser" : "Chromium browser",
      profile: dir,
      label: dir,
    };
  }

  async run(dir: string, what: ImportChoice): Promise<ImportResult> {
    const path = resolve(dir);
    if (!isAbsolute(dir) || !this.allowed.has(path)) throw new Error("Unknown profile folder");
    const result: ImportResult = { bookmarks: 0, history: 0, passwords: 0, errors: [] };
    if (await exists(join(path, PLACES_FILE))) {
      await this.runFirefox(path, what, result);
      if (what.passwords) await this.firefoxPasswords(path, result);
      return result;
    }
    if (what.passwords)
      result.errors.push(
        "Passwords: Chromium browsers lock them for their own app — export them as a CSV file from the browser's password settings and use “Import passwords from a file” below.",
      );

    if (what.bookmarks) {
      // Chrome's bookmarks on this computer and those in the Google Account.
      const files: unknown[] = [];
      for (const name of BOOKMARK_FILES) {
        try {
          files.push(JSON.parse(await readFile(join(path, name), "utf8")));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
          result.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (files.length) result.bookmarks = this.profile.importBookmarks(bookmarkTree(...files));
      else if (!result.errors.length) result.errors.push("Bookmarks: this profile has none");
    }

    if (what.history) {
      // The other browser may be running and hold its database open: read a copy.
      const copy = join(tmpdir(), `moon-import-${randomUUID()}.sqlite`);
      try {
        await copyFile(join(path, "History"), copy);
        const { DatabaseSync } = await import("node:sqlite");
        const db = new DatabaseSync(copy, { readOnly: true });
        try {
          const rows = db.prepare(HISTORY_QUERY).all() as unknown as HistoryRow[];
          result.history = this.profile.importHistory(historyFromRows(rows));
        } finally {
          db.close();
        }
      } catch (err) {
        result.errors.push(`History: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        await rm(copy, { force: true }).catch(() => undefined);
      }
    }
    return result;
  }

  /** Zen, Firefox and their kin: bookmarks and history both live in places.sqlite. */
  /** logins.json, opened with the key in key4.db. */
  private async firefoxPasswords(path: string, result: ImportResult): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(await readFile(join(path, "logins.json"), "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        result.errors.push("Passwords: this profile has none saved");
      else result.errors.push(`Passwords: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const copy = join(tmpdir(), `moon-import-${randomUUID()}.sqlite`);
    try {
      await copyFile(join(path, "key4.db"), copy);
      await copyFile(join(path, "key4.db-wal"), `${copy}-wal`).catch(() => undefined);
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(copy);
      let key: Buffer;
      try {
        const meta = db.prepare("SELECT item1, item2 FROM metaData WHERE id = 'password'").get() as
          { item1?: Uint8Array; item2?: Uint8Array } | undefined;
        const rows = db.prepare("SELECT a11 FROM nssPrivate").all() as { a11?: Uint8Array }[];
        if (!meta?.item1 || !meta.item2) throw new Error("key4.db has no key");
        key = firefoxKey({
          globalSalt: Buffer.from(meta.item1),
          check: Buffer.from(meta.item2),
          keys: rows.flatMap((r) => (r.a11 ? [Buffer.from(r.a11)] : [])),
        });
      } finally {
        db.close();
      }
      const { logins, skipped } = firefoxLogins(json, key);
      result.passwords = this.passwords.add(logins);
      if (skipped) result.errors.push(`Passwords: ${skipped} couldn't be read and were skipped`);
    } catch (err) {
      result.errors.push(
        err instanceof PrimaryPasswordError
          ? "Passwords: this profile is locked with a primary password. Export them from the browser as a CSV file instead (Passwords → ⋯ → Export) and import that file below."
          : `Passwords: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"])
        await rm(`${copy}${suffix}`, { force: true }).catch(() => undefined);
    }
  }

  private async runFirefox(
    path: string,
    what: ImportChoice,
    result: ImportResult,
  ): Promise<ImportResult> {
    if (!what.bookmarks && !what.history) return result;
    // The browser may be running: read a copy, with its write-ahead log so
    // the latest changes come along.
    const copy = join(tmpdir(), `moon-import-${randomUUID()}.sqlite`);
    try {
      await copyFile(join(path, PLACES_FILE), copy);
      await copyFile(join(path, `${PLACES_FILE}-wal`), `${copy}-wal`).catch(() => undefined);
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(copy);
      try {
        if (what.bookmarks) {
          try {
            const rows = db.prepare(PLACES_BOOKMARKS_QUERY).all() as unknown as PlacesBookmarkRow[];
            const tree = placesBookmarkTree(rows);
            if (tree.length) result.bookmarks = this.profile.importBookmarks(tree);
            else result.errors.push("Bookmarks: this profile has none");
          } catch (err) {
            result.errors.push(`Bookmarks: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        if (what.history) {
          try {
            const rows = db.prepare(PLACES_HISTORY_QUERY).all() as unknown as HistoryRow[];
            result.history = this.profile.importHistory(historyFromRows(rows));
          } catch (err) {
            result.errors.push(`History: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } finally {
        db.close();
      }
    } catch (err) {
      result.errors.push(
        `${PLACES_FILE}: ${err instanceof Error ? err.message : String(err)} — close the browser and try again`,
      );
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"])
        await rm(`${copy}${suffix}`, { force: true }).catch(() => undefined);
    }
    return result;
  }
}
