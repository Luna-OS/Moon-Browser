/**
 * The searches made from the address bar (and the New Tab page's search
 * box), newest first. Private windows never record any.
 */
export interface SearchEntry {
  query: string;
  /** The engine's or the bang's name. */
  engine: string;
  /** The results page, opened again from the history. */
  url: string;
  time: number;
}

export const MAX_SEARCHES = 2000;

/** The list with the search added in front; the same query within a minute only moves up. */
export function addSearch(
  list: readonly SearchEntry[],
  search: Omit<SearchEntry, "time">,
  now: number,
): SearchEntry[] {
  const query = search.query.trim().slice(0, 1000);
  if (!query || !/^https?:\/\//i.test(search.url)) return [...list];
  const entry: SearchEntry = {
    query,
    engine: search.engine.slice(0, 100),
    url: search.url,
    time: now,
  };
  const recent = list.findIndex((e) => e.query === query && now - e.time < 60_000);
  const rest = recent >= 0 ? list.filter((_, i) => i !== recent) : list;
  return [entry, ...rest].slice(0, MAX_SEARCHES);
}

/** Searches older than `before` whose text holds every word of `text`. */
export function querySearches(
  list: readonly SearchEntry[],
  text: string,
  limit: number,
  before = Number.MAX_SAFE_INTEGER,
): SearchEntry[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const out: SearchEntry[] = [];
  for (const e of list) {
    if (e.time >= before) continue;
    const hay = `${e.query} ${e.engine}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

/** Reads the stored list; anything malformed is dropped. */
export function parseSearches(raw: unknown): SearchEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SearchEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const { query, engine, url, time } = e as Record<string, unknown>;
    if (typeof query !== "string" || !query.trim() || typeof url !== "string") continue;
    if (!/^https?:\/\//i.test(url) || typeof time !== "number" || !Number.isFinite(time)) continue;
    out.push({
      query: query.slice(0, 1000),
      engine: typeof engine === "string" ? engine.slice(0, 100) : "",
      url,
      time,
    });
  }
  return out.sort((a, b) => b.time - a.time).slice(0, MAX_SEARCHES);
}
