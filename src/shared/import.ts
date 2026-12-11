/**
 * Reading the data of other browsers: Chromium-based ones (Comet, Chrome, Brave, Edge,
 * Helium, …) and Firefox-based ones (Zen, Firefox, …). Pure parts, tested
 * without a real profile.
 */

/** Chromium stores times as microseconds since 1601-01-01 (UTC). */
export function chromeTimeToMs(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return Math.round(time / 1000 - 11_644_473_600_000);
}

/**
 * The visited pages of a Chromium `History` database. Its timestamps are
 * too large for JavaScript numbers, so they become milliseconds in SQL.
 */
export const HISTORY_QUERY = `SELECT url, title, visit_count, typed_count,
  CASE WHEN last_visit_time > 0 THEN last_visit_time / 1000 - 11644473600000 ELSE 0 END AS last_visit
  FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 20000`;

/** A bookmark or a folder from another browser. */
export type ImportedNode =
  | { kind: "url"; url: string; title: string }
  | { kind: "folder"; title: string; children: ImportedNode[] };

const IMPORTABLE = /^(https?|file):/i;

/** Names Chromium gives its roots where the file doesn't say. */
const ROOTS: [key: string, name: string][] = [
  ["other", "Other bookmarks"],
  ["synced", "Mobile bookmarks"],
];

/**
 * The files a Chromium profile keeps bookmarks in: `Bookmarks` for those on
 * this computer, and since Chrome 128 `AccountBookmarks` for those saved in
 * the Google Account (signed in without full sync). Chrome shows both
 * together; both are imported.
 */
export const BOOKMARK_FILES = ["Bookmarks", "AccountBookmarks"] as const;

/**
 * The bookmarks of Chromium bookmark files (see BOOKMARK_FILES), folders
 * and all: the bookmarks bar's contents as they are, then "Other bookmarks"
 * and "Mobile bookmarks" as folders of their own (when they hold anything).
 * Several files come together in one tree, root by root.
 */
export function bookmarkTree(...files: unknown[]): ImportedNode[] {
  const read = (node: unknown, depth: number): ImportedNode | null => {
    if (!node || typeof node !== "object" || depth > 32) return null;
    const n = node as { type?: string; url?: string; name?: string; children?: unknown[] };
    const title = typeof n.name === "string" ? n.name.slice(0, 512) : "";
    if (n.type === "url")
      return typeof n.url === "string" && IMPORTABLE.test(n.url)
        ? { kind: "url", url: n.url, title }
        : null;
    if (!Array.isArray(n.children)) return null;
    return { kind: "folder", title, children: contents(n.children, depth + 1) };
  };
  const contents = (children: unknown[], depth: number): ImportedNode[] =>
    children.map((c) => read(c, depth)).filter((c): c is ImportedNode => c !== null);

  /** A root of every file, its contents one after the other. */
  const root = (key: string): { title: string; children: ImportedNode[] } => {
    let title = "";
    const children: ImportedNode[] = [];
    for (const file of files) {
      const roots = (file as { roots?: unknown } | null)?.roots;
      if (!roots || typeof roots !== "object") continue;
      const node = read((roots as Record<string, unknown>)[key], 0);
      if (node?.kind !== "folder") continue;
      title ||= node.title;
      children.push(...node.children);
    }
    return { title, children };
  };

  const out = root("bookmark_bar").children;
  for (const [key, name] of ROOTS) {
    const { title, children } = root(key);
    if (children.length) out.push({ kind: "folder", title: title || name, children });
  }
  return out;
}

export interface HistoryRow {
  url: unknown;
  title: unknown;
  visit_count: unknown;
  typed_count: unknown;
  /** Milliseconds since 1970, see HISTORY_QUERY. */
  last_visit: unknown;
}

export interface ImportedVisit {
  url: string;
  title: string;
  visits: number;
  typed: number;
  lastVisit: number;
}

/** Rows of Chromium's `urls` table as history entries; junk is skipped. */
export function historyFromRows(rows: readonly HistoryRow[]): ImportedVisit[] {
  const out: ImportedVisit[] = [];
  for (const row of rows) {
    if (typeof row.url !== "string" || !/^https?:/i.test(row.url) || row.url.length > 8192)
      continue;
    const lastVisit = Number(row.last_visit);
    if (!Number.isFinite(lastVisit) || lastVisit <= 0) continue;
    out.push({
      url: row.url,
      title: typeof row.title === "string" ? row.title.slice(0, 512) : "",
      visits: Math.max(1, Number(row.visit_count) || 1),
      typed: Math.max(0, Number(row.typed_count) || 0),
      lastVisit,
    });
  }
  return out;
}

/** Profile names from Chromium's `Local State` file: folder → display name. */
export function profilesFromLocalState(json: unknown): { dir: string; name: string }[] {
  const cache = (json as { profile?: { info_cache?: Record<string, { name?: unknown }> } } | null)
    ?.profile?.info_cache;
  if (!cache || typeof cache !== "object") return [];
  return Object.entries(cache)
    .filter(([dir]) => /^[\w .-]+$/.test(dir))
    .map(([dir, info]) => ({
      dir,
      name: typeof info?.name === "string" && info.name ? info.name : dir,
    }));
}

/*
 * Firefox-based browsers (Zen, Firefox, LibreWolf, …) keep bookmarks and
 * history together in one database, `places.sqlite`, and list their
 * profiles in `profiles.ini`.
 */

/** The database a Firefox profile keeps bookmarks and history in. */
export const PLACES_FILE = "places.sqlite";

/** Visited pages of `places.sqlite`; Firefox's times are microseconds since 1970. */
export const PLACES_HISTORY_QUERY = `SELECT url, title, visit_count, typed AS typed_count,
  CASE WHEN last_visit_date > 0 THEN last_visit_date / 1000 ELSE 0 END AS last_visit
  FROM moz_places WHERE hidden = 0 AND last_visit_date IS NOT NULL
  ORDER BY last_visit_date DESC LIMIT 20000`;

/** Every bookmark, folder and separator of `places.sqlite`, in their order. */
export const PLACES_BOOKMARKS_QUERY = `SELECT b.id, b.parent, b.type, b.title, b.guid,
  p.url, p.title AS page_title
  FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk
  ORDER BY b.parent, b.position`;

export interface PlacesBookmarkRow {
  id: unknown;
  parent: unknown;
  /** 1 a bookmark, 2 a folder, 3 a separator. */
  type: unknown;
  title: unknown;
  guid: unknown;
  url: unknown;
  page_title: unknown;
}

/** Firefox's built-in folders, by their fixed guid; the toolbar's contents come first. */
const PLACES_ROOTS: [guid: string, name: string][] = [
  ["menu________", "Bookmarks Menu"],
  ["unfiled_____", "Other Bookmarks"],
  ["mobile______", "Mobile Bookmarks"],
];

/**
 * The bookmarks of `places.sqlite` (see PLACES_BOOKMARKS_QUERY) as a tree
 * like bookmarkTree's: the toolbar's contents as they are, then the menu,
 * "Other Bookmarks" and the mobile ones as folders (when they hold anything).
 */
export function placesBookmarkTree(rows: readonly PlacesBookmarkRow[]): ImportedNode[] {
  const children = new Map<number, PlacesBookmarkRow[]>();
  const byGuid = new Map<string, number>();
  for (const row of rows) {
    const parent = Number(row.parent);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(row);
    if (typeof row.guid === "string") byGuid.set(row.guid, Number(row.id));
  }
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 512) : "");

  const contents = (id: number, depth: number, seen: Set<number>): ImportedNode[] => {
    if (depth > 32 || seen.has(id)) return [];
    seen.add(id);
    const out: ImportedNode[] = [];
    for (const row of children.get(id) ?? []) {
      const type = Number(row.type);
      if (type === 1) {
        if (typeof row.url === "string" && IMPORTABLE.test(row.url) && row.url.length <= 8192)
          out.push({ kind: "url", url: row.url, title: text(row.title) || text(row.page_title) });
      } else if (type === 2) {
        out.push({
          kind: "folder",
          title: text(row.title),
          children: contents(Number(row.id), depth + 1, seen),
        });
      }
    }
    return out;
  };

  const seen = new Set<number>();
  const root = (guid: string) => {
    const id = byGuid.get(guid);
    return id === undefined ? [] : contents(id, 0, seen);
  };
  const out = root("toolbar_____");
  for (const [guid, name] of PLACES_ROOTS) {
    const items = root(guid);
    if (items.length) out.push({ kind: "folder", title: name, children: items });
  }
  return out;
}

export interface FirefoxProfile {
  name: string;
  /** As written in profiles.ini: relative to its folder, or absolute. */
  path: string;
  relative: boolean;
  /** The profile the browser opens by default. */
  default: boolean;
}

/**
 * The profiles of a `profiles.ini`. Newer versions name the profile in use
 * in an `[Install…]` section; older ones mark it `Default=1`.
 */
export function profilesFromIni(ini: string): FirefoxProfile[] {
  const sections: { name: string; keys: Record<string, string> }[] = [];
  for (const raw of ini.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      sections.push({ name: header[1], keys: {} });
      continue;
    }
    const eq = line.indexOf("=");
    const current = sections[sections.length - 1];
    if (eq > 0 && current) current.keys[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  const installed = new Set(
    sections.filter((s) => /^Install/i.test(s.name) && s.keys.Default).map((s) => s.keys.Default),
  );
  const out: FirefoxProfile[] = [];
  for (const s of sections) {
    if (!/^Profile\d+$/i.test(s.name) || !s.keys.Path) continue;
    const path = s.keys.Path;
    if (path.split(/[\\/]/).includes("..")) continue;
    out.push({
      name: s.keys.Name || path,
      path,
      relative: s.keys.IsRelative !== "0",
      default: installed.size ? installed.has(path) : s.keys.Default === "1",
    });
  }
  // The one in use first.
  return out.sort((a, b) => Number(b.default) - Number(a.default));
}
