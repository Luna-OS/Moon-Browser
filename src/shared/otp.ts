import { getDomain, getPublicSuffix } from "tldts";

/**
 * Two-factor codes (TOTP, RFC 6238, and HOTP, RFC 4226): reading the
 * accounts other apps hand over — otpauth:// links (any authenticator's QR
 * code), Google Authenticator's export (otpauth-migration://, a QR code of
 * protobuf data), and the JSON exports of Proton Authenticator and Aegis.
 *
 * Only parsing lives here; the codes are made in the main process
 * (src/main/authenticator.ts), where the secrets stay.
 */

export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export interface OtpAccount {
  type: "totp" | "hotp";
  issuer: string;
  account: string;
  /** The shared secret, base32 (RFC 4648, upper case, no padding). */
  secret: string;
  algorithm: OtpAlgorithm;
  digits: 6 | 7 | 8;
  /** Seconds per code (TOTP). */
  period: number;
  /** The next counter value (HOTP). */
  counter: number;
}

/** An account as the list shows it: no secret. */
export interface OtpEntry {
  id: string;
  type: "totp" | "hotp";
  issuer: string;
  account: string;
  digits: number;
  period: number;
  /** The current code (TOTP) or the last one asked for (HOTP, else ""). */
  code: string;
  /** Seconds the code is still valid (TOTP). */
  remaining: number;
}

export interface OtpStatus {
  /** A vault exists (its passphrase was set). */
  exists: boolean;
  unlocked: boolean;
  /** The system encrypts for real (as for passwords). */
  persistent: boolean;
  /** How many sites Luma was told not to ask on. */
  muted: number;
  /** Seconds before another unlock may be tried (after wrong passphrases). */
  wait: number;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Shorter secrets are too weak to be real; longer ones are not secrets. */
const MIN_SECRET_BYTES = 10;
const MAX_SECRET_BYTES = 128;
const MAX_LABEL = 200;

export function base32Decode(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

const label = (s: unknown) =>
  typeof s === "string"
    ? s
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, MAX_LABEL)
    : "";

function algorithmOf(s: unknown): OtpAlgorithm | null {
  const a = (typeof s === "string" ? s : "SHA1").toUpperCase().replace("-", "");
  return a === "SHA1" || a === "SHA256" || a === "SHA512" ? a : null;
}

/** Checks and tidies an account; null when it can't make codes. */
export function makeAccount(a: {
  type?: unknown;
  issuer?: unknown;
  account?: unknown;
  secret?: unknown;
  algorithm?: unknown;
  digits?: unknown;
  period?: unknown;
  counter?: unknown;
}): OtpAccount | null {
  const type = (typeof a.type === "string" ? a.type : "totp").toLowerCase();
  if (type !== "totp" && type !== "hotp") return null;
  const bytes = typeof a.secret === "string" ? base32Decode(a.secret) : null;
  if (!bytes || bytes.length < MIN_SECRET_BYTES || bytes.length > MAX_SECRET_BYTES) return null;
  const algorithm = algorithmOf(a.algorithm);
  const digits = Number(a.digits ?? 6);
  const period = Number(a.period ?? 30);
  const counter = Number(a.counter ?? 0);
  if (!algorithm || (digits !== 6 && digits !== 7 && digits !== 8)) return null;
  if (!Number.isInteger(period) || period < 5 || period > 3600) return null;
  if (!Number.isSafeInteger(counter) || counter < 0) return null;
  return {
    type,
    issuer: label(a.issuer),
    account: label(a.account),
    secret: base32Encode(bytes),
    algorithm,
    digits,
    period,
    counter,
  };
}

/** One otpauth://totp/Issuer:name?secret=…&issuer=… link. */
export function parseOtpauth(uri: string): OtpAccount | null {
  let url: URL;
  try {
    url = new URL(uri.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "otpauth:") return null;
  const type = url.hostname.toLowerCase();
  let name = "";
  try {
    name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
  const colon = name.indexOf(":");
  const fromLabel = colon >= 0 ? name.slice(0, colon) : "";
  const account = colon >= 0 ? name.slice(colon + 1) : name;
  const q = url.searchParams;
  return makeAccount({
    type,
    issuer: q.get("issuer") || fromLabel,
    account,
    secret: q.get("secret") ?? "",
    algorithm: q.get("algorithm") ?? undefined,
    digits: q.get("digits") ?? undefined,
    period: q.get("period") ?? undefined,
    counter: q.get("counter") ?? undefined,
  });
}

/** The otpauth:// link of an account (to show it as a QR code elsewhere). */
export function otpauthOf(a: OtpAccount): string {
  const name = a.issuer ? `${a.issuer}:${a.account}` : a.account;
  const q = new URLSearchParams({ secret: a.secret });
  if (a.issuer) q.set("issuer", a.issuer);
  if (a.algorithm !== "SHA1") q.set("algorithm", a.algorithm);
  if (a.digits !== 6) q.set("digits", String(a.digits));
  if (a.type === "totp" && a.period !== 30) q.set("period", String(a.period));
  if (a.type === "hotp") q.set("counter", String(a.counter));
  return `otpauth://${a.type}/${encodeURIComponent(name)}?${q}`;
}

// ── Google Authenticator's export (protobuf) ──────────────────────────────

function fromBase64(text: string): Uint8Array | null {
  try {
    const s = text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]*=*$/.test(s)) return null;
    const bin = atob(s);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The fields of one protobuf message: number → values (varints or bytes). */
function protoFields(buf: Uint8Array): Map<number, (number | Uint8Array)[]> | null {
  const fields = new Map<number, (number | Uint8Array)[]>();
  let i = 0;
  const varint = (): number | null => {
    let result = 0;
    let mul = 1;
    for (let n = 0; n < 10; n++) {
      if (i >= buf.length) return null;
      const b = buf[i++];
      result += (b & 0x7f) * mul;
      if (!(b & 0x80)) return result;
      mul *= 128;
    }
    return null;
  };
  while (i < buf.length) {
    const key = varint();
    if (key === null) return null;
    const field = Math.floor(key / 8);
    const wire = key & 7;
    let value: number | Uint8Array;
    if (wire === 0) {
      const v = varint();
      if (v === null) return null;
      value = v;
    } else if (wire === 2) {
      const len = varint();
      if (len === null || i + len > buf.length) return null;
      value = buf.subarray(i, i + len);
      i += len;
    } else if (wire === 1 || wire === 5) {
      i += wire === 1 ? 8 : 4;
      if (i > buf.length) return null;
      continue;
    } else return null;
    const list = fields.get(field) ?? [];
    list.push(value);
    fields.set(field, list);
  }
  return fields;
}

const text = (v: unknown) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : "");

/** otpauth-migration://offline?data=… — every account in it. */
export function parseMigration(uri: string): OtpAccount[] | null {
  let url: URL;
  try {
    url = new URL(uri.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "otpauth-migration:") return null;
  const data = fromBase64(url.searchParams.get("data") ?? "");
  const payload = data && protoFields(data);
  if (!payload) return null;
  const out: OtpAccount[] = [];
  for (const raw of payload.get(1) ?? []) {
    if (!(raw instanceof Uint8Array)) continue;
    const p = protoFields(raw);
    if (!p) continue;
    const secret = p.get(1)?.[0];
    if (!(secret instanceof Uint8Array)) continue;
    const alg = { 2: "SHA256", 3: "SHA512" }[Number(p.get(4)?.[0] ?? 1)] ?? "SHA1";
    const digits = Number(p.get(5)?.[0] ?? 1) === 2 ? 8 : 6;
    const type = Number(p.get(6)?.[0] ?? 2) === 1 ? "hotp" : "totp";
    let name = text(p.get(2)?.[0]);
    const issuer = text(p.get(3)?.[0]);
    // Google writes "Issuer:name" into the name, too.
    if (issuer && name.startsWith(`${issuer}:`)) name = name.slice(issuer.length + 1);
    const a = makeAccount({
      type,
      issuer,
      account: name,
      secret: base32Encode(secret),
      algorithm: alg,
      digits,
      counter: Number(p.get(7)?.[0] ?? 0),
    });
    if (a) out.push(a);
  }
  return out;
}

// ── JSON exports ──────────────────────────────────────────────────────────

/** Aegis' plain export: db.entries[] with info { secret, algo, digits, period, counter }. */
function fromAegis(json: unknown): OtpAccount[] {
  const db = (json as { db?: unknown })?.db;
  if (typeof db === "string") throw new Error("encrypted");
  const entries = (db as { entries?: unknown })?.entries;
  if (!Array.isArray(entries)) return [];
  const out: OtpAccount[] = [];
  type AegisEntry = {
    type?: unknown;
    name?: unknown;
    issuer?: unknown;
    info?: {
      secret?: unknown;
      algo?: unknown;
      digits?: unknown;
      period?: unknown;
      counter?: unknown;
    };
  };
  for (const e of entries as (AegisEntry | null)[]) {
    const info = e?.info ?? {};
    const a = makeAccount({
      type: e?.type,
      issuer: e?.issuer,
      account: e?.name,
      secret: info.secret,
      algorithm: info.algo,
      digits: info.digits,
      period: info.period,
      counter: info.counter,
    });
    if (a) out.push(a);
  }
  return out;
}

/** Every otpauth:// link in a JSON document (Proton Authenticator: entries[].content.uri). */
function linksIn(value: unknown, out: string[], depth = 0): void {
  if (depth > 8 || out.length > 5000) return;
  if (typeof value === "string") {
    if (value.startsWith("otpauth://")) out.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) linksIn(v, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) linksIn(v, out, depth + 1);
  }
}

export interface ImportResult {
  accounts: OtpAccount[];
  /** Why nothing could be read, when nothing could. */
  error?: string;
}

/**
 * Whatever was pasted, scanned or picked: an otpauth:// link, Google
 * Authenticator's export link, a list of links (one per line), or a JSON
 * export of Proton Authenticator or Aegis.
 */
export function importOtp(input: string): ImportResult {
  const s = input.trim().replace(/^\uFEFF/, "");
  if (!s) return { accounts: [], error: "Nothing to import." };
  if (s.startsWith("{") || s.startsWith("[")) {
    let json: unknown;
    try {
      json = JSON.parse(s);
    } catch {
      return { accounts: [], error: "This file isn't readable JSON." };
    }
    const j = json as { encrypted?: unknown; salt?: unknown; content?: unknown };
    try {
      const aegis = fromAegis(json);
      if (aegis.length) return { accounts: aegis };
    } catch {
      return { accounts: [], error: ENCRYPTED };
    }
    const links: string[] = [];
    linksIn(json, links);
    const accounts = links.map(parseOtpauth).filter((a): a is OtpAccount => !!a);
    if (accounts.length) return { accounts };
    if (j.encrypted === true || (j.salt && j.content)) return { accounts: [], error: ENCRYPTED };
    return { accounts: [], error: "No two-factor accounts found in this file." };
  }
  const accounts: OtpAccount[] = [];
  for (const line of s.split(/\s+/)) {
    if (line.startsWith("otpauth-migration:")) accounts.push(...(parseMigration(line) ?? []));
    else if (line.startsWith("otpauth:")) {
      const a = parseOtpauth(line);
      if (a) accounts.push(a);
    }
  }
  return accounts.length
    ? { accounts }
    : { accounts: [], error: "No two-factor account found — expected an otpauth:// link." };
}

const ENCRYPTED =
  "This export is encrypted with a password. Export again without a password, import it, then delete the file.";

/** The same account (so an import doesn't add it twice). */
export const sameAccount = (a: OtpAccount, b: OtpAccount) =>
  a.secret === b.secret && a.type === b.type;

// ── Which site an account belongs to ─────────────────────────────────────

/** An issuer's name as it can be matched: "GitHub, Inc." → "githubinc". */
export const issuerKey = (issuer: string) =>
  issuer
    .toLowerCase()
    .normalize("NFKD")
    // "GitHub, Inc." and "github.com" are both GitHub
    .replace(/[,.]?\s*(inc|llc|ltd|gmbh|ag|corp|corporation|co)\.?$/i, "")
    .replace(/\.(com|net|org|io|de|app)$/i, "")
    .replace(/[^a-z0-9]/g, "");

/**
 * The keys a page's address matches accounts by: its site ("github.com")
 * and the site's name ("github", from the issuer of an imported account).
 */
export function pageKeys(host: string): { site: string; name: string } | null {
  const h = host.toLowerCase();
  if (!h) return null;
  // localhost and the like: the host itself.
  const site = getDomain(h) ?? h;
  const suffix = getPublicSuffix(site) ?? "";
  const name = issuerKey(suffix ? site.slice(0, -(suffix.length + 1)) : site);
  return { site, name };
}

/** Whether an account is for the page at `host`. */
export function accountMatches(a: { issuer: string; site?: string }, host: string): boolean {
  const keys = pageKeys(host);
  if (!keys) return false;
  if (a.site) return a.site === keys.site;
  // Only the exact name: "micro.com" mustn't get Microsoft's code.
  const issuer = issuerKey(a.issuer);
  return !!issuer && issuer === keys.name;
}

// ── Which fields want a two-factor code ──────────────────────────────────

/** Words that say a field is surely for a two-factor code. */
const STRONG_HINT =
  /one.?time|\botp\b|totp|2fa|mfa|two.?factor|zwei.?faktor|authenticat|verification.?code|verif.?code|security.?code|sicherheitscode|bestätigungscode|einmal.?code|login.?code|anmeldecode/i;
/** Words that only might: "code", "token", "PIN". */
const WEAK_HINT = /\bcode\b|\btoken\b|\bpin\b/i;
/** Codes of other kinds: gift cards, vouchers, keys, addresses. */
const NOT_A_SIGN_IN =
  /redeem|einlös|gift.?card|geschenk|voucher|gutschein|coupon|promo|rabatt|discount|referral|invite|einladung|product.?key|produktschlüssel|licen[cs]e.?key|lizenzschlüssel|serial|seriennummer|captcha|activation.?code|aktivierungscode/i;
/** A field for a number of another kind (said of the field itself only). */
const OTHER_NUMBER = /zip|postal|postleitzahl|phone|mobile|telefon|handy/i;

/**
 * Whether an input looks like it wants a two-factor code: what it says of
 * itself (name, id, placeholder, label), its length, and the text around
 * it — a gift card's or a voucher's "Enter code" is not one.
 */
export function looksLikeCodeField(f: {
  autocomplete: string;
  words: string;
  context: string;
  maxLength: number;
}): boolean {
  const ac = f.autocomplete.toLowerCase();
  if (ac.includes("one-time-code")) return true;
  if (ac && /username|email|name|tel|address|postal|cc-/.test(ac)) return false;
  if (NOT_A_SIGN_IN.test(f.words) || NOT_A_SIGN_IN.test(f.context) || OTHER_NUMBER.test(f.words))
    return false;
  const max = f.maxLength;
  if (STRONG_HINT.test(f.words) || (STRONG_HINT.test(f.context) && WEAK_HINT.test(f.words)))
    return max <= 0 || (max >= 4 && max <= 10);
  // "Code" alone: only a field as long as a two-factor code.
  return WEAK_HINT.test(f.words) && max >= 6 && max <= 8;
}
