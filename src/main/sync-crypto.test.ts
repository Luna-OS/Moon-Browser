import { createECDH } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  b64u,
  newPairing,
  open,
  pairKey,
  pairProof,
  pairedProof,
  sameBytes,
  seal,
  unb64u,
} from "./sync-crypto";

describe("sync's cryptography", () => {
  it("gives computer and phone the same key, and nobody else", () => {
    const pairing = newPairing(0, 120_000);
    const phone = createECDH("prime256v1");
    const phonePublic = phone.generateKeys();
    const computerKey = pairKey(pairing.ecdh, phonePublic, pairing.secret);
    const phoneKey = pairKey(phone, pairing.publicKey, pairing.secret);
    expect(sameBytes(computerKey, phoneKey)).toBe(true);
    // Someone with their own key pair, listening, gets another key.
    const eve = createECDH("prime256v1");
    eve.generateKeys();
    expect(sameBytes(pairKey(eve, pairing.publicKey, pairing.secret), computerKey)).toBe(false);
  });

  it("checks that the phone saw the QR code", () => {
    const pairing = newPairing(0, 120_000);
    const proof = pairProof(pairing.secret, "phone-1234", "PUB");
    expect(sameBytes(proof, pairProof(pairing.secret, "phone-1234", "PUB"))).toBe(true);
    expect(sameBytes(proof, pairProof(Buffer.alloc(32), "phone-1234", "PUB"))).toBe(false);
    expect(sameBytes(proof, pairProof(pairing.secret, "phone-1234", "OTHER"))).toBe(false);
    expect(sameBytes(pairedProof(pairing.secret, "a"), pairedProof(pairing.secret, "b"))).toBe(
      false,
    );
  });

  it("seals messages that can't be read, changed or bounced back", () => {
    const key = Buffer.alloc(32, 7);
    const sealed = seal(key, "phone-1234", "to-computer", '{"bookmarks":[]}');
    expect(unb64u(sealed).toString("latin1")).not.toContain("bookmarks");
    expect(open(key, "phone-1234", "to-computer", sealed)?.text).toBe('{"bookmarks":[]}');
    // Another direction, device or key: refused.
    expect(open(key, "phone-1234", "to-phone", sealed)).toBeNull();
    expect(open(key, "phone-9999", "to-computer", sealed)).toBeNull();
    expect(open(Buffer.alloc(32, 8), "phone-1234", "to-computer", sealed)).toBeNull();
    // One bit changed: refused.
    const bytes = unb64u(sealed);
    bytes[bytes.length - 1] ^= 1;
    expect(open(key, "phone-1234", "to-computer", b64u(bytes))).toBeNull();
    expect(open(key, "phone-1234", "to-computer", "short")).toBeNull();
  });

  it("uses a new nonce for every message", () => {
    const key = Buffer.alloc(32, 1);
    const a = open(key, "d-12345678", "to-phone", seal(key, "d-12345678", "to-phone", "x"));
    const b = open(key, "d-12345678", "to-phone", seal(key, "d-12345678", "to-phone", "x"));
    expect(a?.nonce).not.toBe(b?.nonce);
  });
});
