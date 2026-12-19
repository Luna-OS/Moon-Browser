/**
 * Sync between Luma on a computer and Luma for Android, in the same Wi-Fi
 * (src/main/sync.ts, android/.../sync). This file is the protocol's data:
 * what is exchanged, how it is checked, and how two sides are merged. The
 * cryptography is in src/main/sync-crypto.ts; nothing here leaves a device
 * unencrypted.
 *
 * What syncs: bookmarks (by address), the reading list, and each side's
 * open tabs (shown on the other as "Tabs on …", never opened by themselves).
 * A removal travels as a tombstone (the address and when), so a bookmark
 * removed on one side doesn't come back from the other.
 */

export const SYNC_VERSION = 1;
/** Removals are remembered this long; a device away longer may bring one back. */
export const TOMBSTONE_DAYS = 60;
/** Sync messages older (or newer) than this are refused: no replaying old ones. */
export const MESSAGE_WINDOW_MS = 2 * 60_000;
/** A pairing QR code works this long, once. */
export const PAIRING_WINDOW_MS = 2 * 60_000;

export interface SyncBookmark {
  url: string;
  title: string;
  addedAt: number;
}

export interface SyncReading {
  url: string;
  title: string;
  excerpt: string;
  addedAt: number;
  readAt: number;
}

export interface Tombstone {
  url: string;
  at: number;
}

export interface SyncTab {
  url: string;
  title: string;
}

/** What one side sends: its whole state (small: a few hundred entries). */
export interface SyncState {
  bookmarks: SyncBookmark[];
  reading: SyncReading[];
  /** Removed bookmarks and reading list entries. */
  removed: { bookmarks: Tombstone[]; reading: Tombstone[] };
  tabs: SyncTab[];
}

/** The plain text of a sync message, before encryption. */
export interface SyncMessage extends SyncState {
  v: number;
  /** The sending device. */
  from: { id: string; name: string };
  /** When it was sent (ms): checked against MESSAGE_WINDOW_MS. */
  time: number;
}

const LIMIT = { list: 5000, tabs: 500, url: 4096, text: 500 };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const time = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
/** Only web addresses: nothing that could run code or open files. */
const webUrl = (v: unknown) => {
  const url = str(v, LIMIT.url);
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : "";
};

function list<T>(raw: unknown, max: number, item: (r: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const r of raw.slice(0, max)) {
    if (!isObj(r)) continue;
    const v = item(r);
    if (v) out.push(v);
  }
  return out;
}

/** A received message, checked field by field: the other device is trusted, its data still isn't. */
export function parseSyncMessage(raw: unknown): SyncMessage | null {
  if (!isObj(raw) || raw.v !== SYNC_VERSION || !isObj(raw.from)) return null;
  const id = str(raw.from.id, 64);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return null;
  const removed = isObj(raw.removed) ? raw.removed : {};
  const tomb = (r: Record<string, unknown>) => {
    const url = webUrl(r.url);
    return url ? { url, at: time(r.at) } : null;
  };
  return {
    v: SYNC_VERSION,
    from: { id, name: str(raw.from.name, 60) || "Device" },
    time: time(raw.time),
    bookmarks: list(raw.bookmarks, LIMIT.list, (r) => {
      const url = webUrl(r.url);
      return url ? { url, title: str(r.title, LIMIT.text), addedAt: time(r.addedAt) } : null;
    }),
    reading: list(raw.reading, LIMIT.list, (r) => {
      const url = webUrl(r.url);
      return url
        ? {
            url,
            title: str(r.title, LIMIT.text),
            excerpt: str(r.excerpt, LIMIT.text),
            addedAt: time(r.addedAt),
            readAt: time(r.readAt),
          }
        : null;
    }),
    removed: {
      bookmarks: list(removed.bookmarks, LIMIT.list, tomb),
      reading: list(removed.reading, LIMIT.list, tomb),
    },
    tabs: list(raw.tabs, LIMIT.tabs, (r) => {
      const url = webUrl(r.url);
      return url ? { url, title: str(r.title, LIMIT.text) } : null;
    }),
  };
}

/** Tombstones of both sides: the latest per address, the old ones dropped. */
export function mergeTombstones(a: Tombstone[], b: Tombstone[], now: number): Tombstone[] {
  const latest = new Map<string, number>();
  for (const t of [...a, ...b]) latest.set(t.url, Math.max(latest.get(t.url) ?? 0, t.at));
  const cutoff = now - TOMBSTONE_DAYS * 86_400_000;
  return [...latest].filter(([, at]) => at >= cutoff).map(([url, at]) => ({ url, at }));
}

/**
 * Both sides' entries as one list: every address once (the one added first
 * keeps its place, the newer title wins), without those removed after they
 * were added.
 */
export function mergeBookmarks(
  mine: SyncBookmark[],
  theirs: SyncBookmark[],
  removed: Tombstone[],
): SyncBookmark[] {
  const gone = new Map(removed.map((t) => [t.url, t.at]));
  const byUrl = new Map<string, SyncBookmark>();
  for (const b of [...mine, ...theirs]) {
    const known = byUrl.get(b.url);
    if (!known) byUrl.set(b.url, { ...b });
    else if (b.addedAt > known.addedAt && b.title) known.title = b.title;
  }
  return [...byUrl.values()].filter((b) => !((gone.get(b.url) ?? -1) >= b.addedAt));
}

/** The reading list merged: as bookmarks, and read where either side read it. */
export function mergeReading(
  mine: SyncReading[],
  theirs: SyncReading[],
  removed: Tombstone[],
): SyncReading[] {
  const gone = new Map(removed.map((t) => [t.url, t.at]));
  const byUrl = new Map<string, SyncReading>();
  for (const r of [...mine, ...theirs]) {
    const known = byUrl.get(r.url);
    if (!known) byUrl.set(r.url, { ...r });
    else {
      known.readAt = Math.max(known.readAt, r.readAt);
      known.addedAt = Math.min(known.addedAt || r.addedAt, r.addedAt || known.addedAt);
      if (!known.excerpt) known.excerpt = r.excerpt;
    }
  }
  return [...byUrl.values()]
    .filter((r) => !((gone.get(r.url) ?? -1) >= r.addedAt))
    .sort((a, b) => b.addedAt - a.addedAt);
}

/** What the QR code says: where the computer is, and the one-time secret. */
export interface PairingCode {
  v: number;
  /** The computer's addresses in the network, and its port. */
  hosts: string[];
  port: number;
  /** One-time pairing secret (base64url, 32 bytes). */
  secret: string;
  /** The computer's public key for this pairing (P-256, uncompressed, base64url). */
  key: string;
  /** The computer's name, shown on the phone. */
  name: string;
}

export function pairingText(code: PairingCode): string {
  return `luma-sync:${JSON.stringify(code)}`;
}

/** Private network addresses only: sync never answers the internet. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 127
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}
