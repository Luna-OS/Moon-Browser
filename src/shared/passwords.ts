/**
 * Luma's saved passwords: what one is, where it may be filled in, and the
 * import of other browsers' passwords from a CSV file (Chrome, Comet,
 * Helium, Edge, Brave, Safari, Bitwarden, 1Password and Firefox all export
 * one). Firefox-based profiles are read directly: main/firefox-logins.ts.
 */
export interface SavedLogin {
  id: string;
  /** Where it was saved: a page's origin, "https://example.com". */
  origin: string;
  username: string;
  password: string;
  created: number;
  /** Last filled in or saved again. */
  used: number;
}

/** A saved password as the settings page lists it: without the password. */
export interface LoginSummary {
  id: string;
  origin: string;
  username: string;
  used: number;
}

export interface PasswordStatus {
  count: number;
  /** Kept encrypted on disk; false where the system has nothing to encrypt with. */
  persistent: boolean;
}

/** What a page may fill in: a saved login of its own origin. */
export interface FillLogin {
  username: string;
  password: string;
}

/** The words on the list Luma shows at a sign-in field. */
export interface PasswordLabels {
  saved: string;
  noName: string;
  strong: string;
}

/** A login the page just signed in with, offered for saving. */
export interface PasswordPrompt {
  id: number;
  tabId: number;
  origin: string;
  username: string;
  /** A login of this name is saved with another password. */
  update: boolean;
}

export type PasswordPromptAnswer = "save" | "never" | "dismiss";

export const MAX_PASSWORD = 4096;
export const MAX_USERNAME = 1024;

/** The origin a login belongs to: http(s) pages only, without path or query. */
export function loginOrigin(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.includes("://") ? url : `https://${url}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!u.hostname) return null;
  return u.origin;
}

/**
 * Turns CSV text into rows (RFC 4180: quoted fields may hold commas,
 * quotes as "" and line breaks).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

export type IncomingLogin = Pick<SavedLogin, "origin" | "username" | "password"> & {
  created?: number;
  used?: number;
};

const URL_COLUMNS = ["url", "login_uri", "origin", "website", "hostname", "web site"];
const USER_COLUMNS = ["username", "login_username", "user", "login", "user name", "email"];
const PASSWORD_COLUMNS = ["password", "login_password"];

/**
 * The logins of a password export. Knows the columns of Chrome and its
 * kin (name,url,username,password,note), Firefox, Safari, Bitwarden and
 * 1Password; rows without an http(s) address or a password are skipped.
 */
export function loginsFromCsv(text: string): { logins: IncomingLogin[]; skipped: number } {
  const rows = parseCsv(text);
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const column = (names: string[]) => header.findIndex((h) => names.includes(h));
  const url = column(URL_COLUMNS);
  const user = column(USER_COLUMNS);
  const password = column(PASSWORD_COLUMNS);
  if (url < 0 || password < 0)
    throw new Error("This file has no url and password columns — is it a password export?");
  const logins: IncomingLogin[] = [];
  let skipped = 0;
  for (const row of rows) {
    const origin = loginOrigin((row[url] ?? "").trim());
    const pw = row[password] ?? "";
    const name = user >= 0 ? (row[user] ?? "") : "";
    if (!origin || !pw || pw.length > MAX_PASSWORD || name.length > MAX_USERNAME) {
      skipped++;
      continue;
    }
    logins.push({ origin, username: name, password: pw });
  }
  return { logins, skipped };
}

/**
 * Adds imported or saved logins to a list: a login of the same origin and
 * name gets the new password, the others are added. Returns how many
 * were new or changed.
 */
export function mergeLogins(
  list: SavedLogin[],
  incoming: IncomingLogin[],
  makeId: () => string,
  now = Date.now(),
): number {
  let changed = 0;
  const index = new Map(list.map((l) => [`${l.origin}\n${l.username}`, l]));
  for (const login of incoming) {
    const key = `${login.origin}\n${login.username}`;
    const existing = index.get(key);
    if (existing) {
      if (existing.password === login.password) continue;
      existing.password = login.password;
      existing.used = Math.max(existing.used, login.used ?? now);
      changed++;
      continue;
    }
    const added: SavedLogin = {
      id: makeId(),
      origin: login.origin,
      username: login.username,
      password: login.password,
      created: login.created ?? now,
      used: login.used ?? login.created ?? now,
    };
    list.push(added);
    index.set(key, added);
    changed++;
  }
  return changed;
}
