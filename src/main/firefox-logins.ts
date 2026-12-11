/**
 * The passwords of a Firefox-based profile (Zen, Firefox, LibreWolf, …):
 * logins.json, whose fields are locked with a key kept in the profile
 * itself (key4.db) — opened without asking as long as no primary password
 * is set, as Firefox itself does.
 */
import { createDecipheriv, createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { loginOrigin, MAX_PASSWORD, MAX_USERNAME, type IncomingLogin } from "@shared/passwords";

/* ---------------------------------------------------------------------- */

interface Der {
  tag: number;
  /** The content bytes. */
  value: Buffer;
  /** The parts of a SEQUENCE. */
  children?: Der[];
}

/** Reads one DER value (the little ASN.1 that Firefox's NSS uses). */
export function readDer(buf: Buffer, start = 0): { node: Der; end: number } {
  const tag = buf[start];
  let length = buf[start + 1];
  let offset = start + 2;
  if (tag === undefined || length === undefined) throw new Error("Truncated DER");
  if (length & 0x80) {
    const bytes = length & 0x7f;
    if (bytes < 1 || bytes > 4) throw new Error("Bad DER length");
    length = 0;
    for (let i = 0; i < bytes; i++) length = length * 256 + (buf[offset + i] ?? 0);
    offset += bytes;
  }
  const end = offset + length;
  if (end > buf.length) throw new Error("Truncated DER");
  const value = buf.subarray(offset, end);
  const node: Der = { tag, value };
  if (tag === 0x30) {
    node.children = [];
    let at = 0;
    while (at < value.length) {
      const child = readDer(value, at);
      node.children.push(child.node);
      at = child.end;
    }
  }
  return { node, end };
}

function oid(value: Buffer): string {
  const first = value[0] ?? 0;
  const parts = [Math.floor(first / 40), first % 40];
  let n = 0;
  for (let i = 1; i < value.length; i++) {
    const byte = value[i] ?? 0;
    n = n * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  return parts.join(".");
}

const int = (value: Buffer) => value.reduce((n, b) => n * 256 + b, 0);

const at = (node: Der | undefined, ...path: number[]): Der => {
  let n = node;
  for (const i of path) n = n?.children?.[i];
  if (!n) throw new Error("Unexpected key format");
  return n;
};

const OID_PBES2 = "1.2.840.113549.1.5.13";
const OID_PBE_SHA1_3DES = "1.2.840.113549.1.12.5.1.3";
const OID_AES256_CBC = "2.16.840.1.101.3.4.1.42";
const OID_3DES_CBC = "1.2.840.113549.3.7";

function decrypt(algorithm: string, key: Buffer, iv: Buffer, data: Buffer): Buffer {
  const d = createDecipheriv(algorithm, key, iv);
  d.setAutoPadding(false);
  const out = Buffer.concat([d.update(data), d.final()]);
  // PKCS #7 padding, when it is there.
  const pad = out[out.length - 1] ?? 0;
  if (pad > 0 && pad <= 16 && out.length >= pad && out.subarray(-pad).every((b) => b === pad))
    return out.subarray(0, -pad);
  return out;
}

/**
 * Opens a password-based encrypted value of key4.db (the password check
 * and the key itself), with the primary password ("" when none is set).
 */
export function nssPbeDecrypt(der: Buffer, globalSalt: Buffer, primaryPassword = ""): Buffer {
  const root = readDer(der).node;
  const algo = at(root, 0);
  const id = oid(at(algo, 0).value);
  const data = at(root, 1).value;
  const hashed = createHash("sha1")
    .update(Buffer.concat([globalSalt, Buffer.from(primaryPassword, "utf8")]))
    .digest();
  if (id === OID_PBES2) {
    const kdf = at(algo, 1, 0, 1);
    const salt = at(kdf, 0).value;
    const iterations = int(at(kdf, 1).value);
    const keyLength = int(at(kdf, 2).value) || 32;
    const cipher = at(algo, 1, 1);
    if (oid(at(cipher, 0).value) !== OID_AES256_CBC) throw new Error("Unknown cipher");
    const ivPart = at(cipher, 1).value;
    // NSS stores 14 bytes and puts an OCTET STRING header in front of them.
    const iv = ivPart.length === 16 ? ivPart : Buffer.concat([Buffer.from([0x04, 0x0e]), ivPart]);
    const key = pbkdf2Sync(hashed, salt, iterations, keyLength, "sha256");
    return decrypt("aes-256-cbc", key, iv, data);
  }
  if (id === OID_PBE_SHA1_3DES) {
    const entrySalt = at(algo, 1, 0).value;
    const padded = Buffer.concat([entrySalt, Buffer.alloc(Math.max(0, 20 - entrySalt.length))]);
    const chp = createHash("sha1")
      .update(Buffer.concat([hashed, entrySalt]))
      .digest();
    const hmac = (data: Buffer) => createHmac("sha1", chp).update(data).digest();
    const k1 = hmac(Buffer.concat([padded, entrySalt]));
    const tk = hmac(padded);
    const k2 = hmac(Buffer.concat([tk, entrySalt]));
    const k = Buffer.concat([k1, k2]);
    return decrypt("des-ede3-cbc", k.subarray(0, 24), k.subarray(-8), data);
  }
  throw new Error("Unknown key encryption");
}

/** The parts of key4.db the key comes from. */
export interface Key4 {
  /** metaData "password": item1 (the global salt) and item2 (the check). */
  globalSalt: Buffer;
  check: Buffer;
  /** nssPrivate a11: the encrypted keys. */
  keys: Buffer[];
}

export class PrimaryPasswordError extends Error {
  constructor() {
    super("This profile is locked with a primary password");
  }
}

/** The key that opens a Firefox profile's logins.json. */
export function firefoxKey(key4: Key4, primaryPassword = ""): Buffer {
  let check: Buffer;
  try {
    check = nssPbeDecrypt(key4.check, key4.globalSalt, primaryPassword);
  } catch {
    throw new PrimaryPasswordError();
  }
  if (!check.toString("latin1").startsWith("password-check")) throw new PrimaryPasswordError();
  for (const encrypted of key4.keys) {
    try {
      const key = nssPbeDecrypt(encrypted, key4.globalSalt, primaryPassword);
      if (key.length >= 24) return key;
    } catch {
      // Not this one.
    }
  }
  throw new Error("No key found in key4.db");
}

/** Opens a field of logins.json (encryptedUsername, encryptedPassword). */
export function firefoxDecryptField(base64: string, key: Buffer): string {
  const root = readDer(Buffer.from(base64, "base64")).node;
  const cipher = at(root, 1);
  const id = oid(at(cipher, 0).value);
  const iv = at(cipher, 1).value;
  const data = at(root, 2).value;
  if (id === OID_3DES_CBC) return decrypt("des-ede3-cbc", key.subarray(0, 24), iv, data).toString();
  if (id === OID_AES256_CBC)
    return decrypt("aes-256-cbc", key.subarray(0, 32), iv, data).toString();
  throw new Error("Unknown login encryption");
}

interface FirefoxLoginEntry {
  hostname?: unknown;
  httpRealm?: unknown;
  encryptedUsername?: unknown;
  encryptedPassword?: unknown;
  timeCreated?: unknown;
  timeLastUsed?: unknown;
}

/** The logins of a Firefox profile's logins.json, opened with its key. */
export function firefoxLogins(
  json: unknown,
  key: Buffer,
): { logins: IncomingLogin[]; skipped: number } {
  const entries = (json as { logins?: unknown }).logins;
  const logins: IncomingLogin[] = [];
  let skipped = 0;
  if (!Array.isArray(entries)) return { logins, skipped };
  for (const entry of entries as FirefoxLoginEntry[]) {
    try {
      // Logins of HTTP authentication (httpRealm) aren't filled into pages.
      if (typeof entry.hostname !== "string" || entry.httpRealm) throw new Error("skip");
      const origin = loginOrigin(entry.hostname);
      if (!origin || typeof entry.encryptedPassword !== "string") throw new Error("skip");
      const password = firefoxDecryptField(entry.encryptedPassword, key);
      const username =
        typeof entry.encryptedUsername === "string" && entry.encryptedUsername
          ? firefoxDecryptField(entry.encryptedUsername, key)
          : "";
      if (!password || password.length > MAX_PASSWORD || username.length > MAX_USERNAME)
        throw new Error("skip");
      const created = typeof entry.timeCreated === "number" ? entry.timeCreated : undefined;
      const used = typeof entry.timeLastUsed === "number" ? entry.timeLastUsed : created;
      logins.push({ origin, username, password, created, used });
    } catch {
      skipped++;
    }
  }
  return { logins, skipped };
}
