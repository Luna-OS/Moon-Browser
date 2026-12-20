/**
 * Luma's own passkeys (src/main/passkeys.ts): the bytes WebAuthn wants
 * from an authenticator — CBOR (RFC 8949, the subset WebAuthn uses),
 * authenticator data, COSE keys — and which site may ask for which
 * relying party.
 */
import { getDomain } from "tldts";

/** COSE algorithms Luma's authenticator signs with, the post-quantum ones first when a site offers them. */
export const ES256 = -7;
/** ML-DSA-65 (FIPS 204), COSE (draft-ietf-cose-dilithium). */
export const ML_DSA_65 = -49;
/** ML-DSA-44. */
export const ML_DSA_44 = -48;
export const SUPPORTED_ALGORITHMS = [ML_DSA_65, ML_DSA_44, ES256] as const;

/** Luma's authenticator model (AAGUID), the same on every copy. */
export const LUMA_AAGUID = Uint8Array.from([
  0x6c, 0x75, 0x6d, 0x61, 0x2d, 0x70, 0x61, 0x73, 0x73, 0x6b, 0x65, 0x79, 0x73, 0x2d, 0x76, 0x31,
]);

/**
 * The algorithm to make a key with: the site's own order, as WebAuthn asks;
 * a post-quantum one only when the site lists it.
 */
export function chooseAlgorithm(offered: readonly number[]): number | null {
  const list = offered.length ? offered : [ES256];
  return list.find((alg) => (SUPPORTED_ALGORITHMS as readonly number[]).includes(alg)) ?? null;
}

// ── CBOR ────────────────────────────────────────────────────────────────

export type Cbor = number | string | Uint8Array | boolean | Cbor[] | Map<Cbor, Cbor>;

function head(major: number, n: number): number[] {
  const m = major << 5;
  if (n < 24) return [m | n];
  if (n < 0x100) return [m | 24, n];
  if (n < 0x10000) return [m | 25, n >> 8, n & 0xff];
  return [m | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** Canonical CBOR (CTAP2): map keys sorted by their encoding. */
export function cbor(value: Cbor): Uint8Array {
  const out: number[] = [];
  const write = (v: Cbor) => {
    if (typeof v === "number") {
      if (!Number.isInteger(v) || Math.abs(v) > 0xffffffff) throw new Error("CBOR: integers only");
      out.push(...(v >= 0 ? head(0, v) : head(1, -1 - v)));
    } else if (typeof v === "boolean") out.push(v ? 0xf5 : 0xf4);
    else if (typeof v === "string") {
      const b = new TextEncoder().encode(v);
      out.push(...head(3, b.length), ...b);
    } else if (v instanceof Uint8Array) out.push(...head(2, v.length), ...v);
    else if (Array.isArray(v)) {
      out.push(...head(4, v.length));
      v.forEach(write);
    } else {
      const entries = [...v.entries()].map(([k, val]) => [cbor(k), val] as const);
      entries.sort(([a], [b]) => a.length - b.length || compareBytes(a, b));
      out.push(...head(5, entries.length));
      for (const [k, val] of entries) {
        out.push(...k);
        write(val);
      }
    }
  };
  write(value);
  return Uint8Array.from(out);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
  return a.length - b.length;
}

/** A COSE public key: EC2 P-256 (x, y) or AKP (ML-DSA, the raw public key). */
export function coseKey(alg: number, pub: { x?: Uint8Array; y?: Uint8Array; raw?: Uint8Array }) {
  if (alg === ES256)
    return cbor(
      new Map<Cbor, Cbor>([
        [1, 2],
        [3, ES256],
        [-1, 1],
        [-2, pub.x!],
        [-3, pub.y!],
      ]),
    );
  return cbor(
    new Map<Cbor, Cbor>([
      [1, 7],
      [3, alg],
      [-1, pub.raw!],
    ]),
  );
}

export const FLAG_UP = 0x01;
export const FLAG_UV = 0x04;
/** Attested credential data follows (a new credential). */
export const FLAG_AT = 0x40;

/** Authenticator data: rpIdHash ‖ flags ‖ signCount ‖ [aaguid ‖ credId length ‖ credId ‖ key]. */
export function authenticatorData(
  rpIdHash: Uint8Array,
  flags: number,
  signCount: number,
  attested?: { credentialId: Uint8Array; publicKey: Uint8Array },
): Uint8Array {
  const parts: number[] = [...rpIdHash, flags | (attested ? FLAG_AT : 0)];
  parts.push(
    (signCount >>> 24) & 0xff,
    (signCount >>> 16) & 0xff,
    (signCount >>> 8) & 0xff,
    signCount & 0xff,
  );
  if (attested) {
    const id = attested.credentialId;
    parts.push(...LUMA_AAGUID, id.length >> 8, id.length & 0xff, ...id, ...attested.publicKey);
  }
  return Uint8Array.from(parts);
}

/** "none" attestation: no claim about the maker, nothing to track people by. */
export function attestationObject(authData: Uint8Array): Uint8Array {
  return cbor(
    new Map<Cbor, Cbor>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]),
  );
}

/**
 * The relying party a page may use, as browsers decide it: the page's own
 * host, or a registrable domain above it — never a public suffix, never
 * another site. Pages must be https (or http://localhost).
 */
export function pageRpId(origin: string, asked: unknown): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const local = host === "localhost" || host.endsWith(".localhost");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (asked === undefined || asked === null || asked === "") return host;
  if (typeof asked !== "string") return null;
  const rpId = asked.toLowerCase();
  if (rpId === host) return host;
  if (!host.endsWith(`.${rpId}`)) return null;
  const site = getDomain(host);
  if (!site || (rpId !== site && !rpId.endsWith(`.${site}`))) return null;
  return rpId;
}
