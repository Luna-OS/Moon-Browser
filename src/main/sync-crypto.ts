/**
 * The cryptography of sync (src/main/sync.ts), the same on Android
 * (android/.../sync/SyncCrypto.kt):
 *
 * Pairing. The computer shows a QR code with a one-time secret S (32 random
 * bytes, valid two minutes) and a fresh P-256 public key. The phone answers
 * with its own public key and an HMAC-SHA256 over it keyed with S: proof it
 * saw the QR code. Both work out an ECDH secret and from it, with HKDF-SHA256
 * salted with S, the pair's key K. Someone listening in the network sees the
 * public keys only: without S they can't take part, without a private key
 * they can't work out K. The computer also asks its person before pairing.
 *
 * Messages. AES-256-GCM with K, a random 96-bit nonce each, and the device
 * and direction as associated data, so a message can't be bent or bounced
 * back. Its time and nonce let the receiver refuse anything replayed.
 */
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  type ECDH,
} from "node:crypto";

export type Direction = "to-computer" | "to-phone";

export const b64u = (b: Buffer | Uint8Array): string => Buffer.from(b).toString("base64url");
export const unb64u = (s: string): Buffer => Buffer.from(s, "base64url");

const INFO = "luma-sync-v1";

export interface Pairing {
  secret: Buffer;
  ecdh: ECDH;
  /** The computer's public key for this pairing, uncompressed P-256. */
  publicKey: Buffer;
  expires: number;
}

export function newPairing(now: number, windowMs: number): Pairing {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys();
  return { secret: randomBytes(32), ecdh, publicKey, expires: now + windowMs };
}

/** What the phone signs to show it saw the QR code. */
export function pairProof(secret: Buffer, deviceId: string, publicKey: string): Buffer {
  return createHmac("sha256", secret).update(`luma-pair|${deviceId}|${publicKey}`).digest();
}

/** What the computer answers with: the phone checks it paired with the right one. */
export function pairedProof(secret: Buffer, deviceId: string): Buffer {
  return createHmac("sha256", secret).update(`luma-paired|${deviceId}`).digest();
}

export function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The pair's key, from this side's ECDH and the other's public key. */
export function pairKey(ecdh: ECDH, otherPublicKey: Buffer, secret: Buffer): Buffer {
  const shared = ecdh.computeSecret(otherPublicKey);
  return Buffer.from(hkdfSync("sha256", shared, secret, INFO, 32));
}

const aad = (deviceId: string, direction: Direction) =>
  Buffer.from(`${INFO}|${deviceId}|${direction}`);

/** nonce (12) · tag (16) · ciphertext, as base64url. */
export function seal(key: Buffer, deviceId: string, direction: Direction, text: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(deviceId, direction));
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return b64u(Buffer.concat([nonce, cipher.getAuthTag(), body]));
}

/** The plain text, or null for anything not sealed by this pair for this direction. */
export function open(
  key: Buffer,
  deviceId: string,
  direction: Direction,
  sealed: string,
): { text: string; nonce: string } | null {
  try {
    const data = unb64u(sealed);
    if (data.length < 28) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    decipher.setAAD(aad(deviceId, direction));
    decipher.setAuthTag(data.subarray(12, 28));
    const text = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString(
      "utf8",
    );
    return { text, nonce: b64u(data.subarray(0, 12)) };
  } catch {
    return null;
  }
}
