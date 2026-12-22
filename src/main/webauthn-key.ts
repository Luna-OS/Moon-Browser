/**
 * The public key of a new credential as sites ask for it with
 * AuthenticatorAttestationResponse.getPublicKey(): DER SubjectPublicKeyInfo,
 * read from the COSE key in the authenticator data. Null for algorithms
 * WebAuthn has no such form for in Chromium (ML-DSA), as the standard says.
 */
import { createPublicKey, type webcrypto } from "node:crypto";
import { attestedKey } from "@shared/webauthn";

export function publicKeySpki(authData: Uint8Array): Uint8Array | null {
  const cose = attestedKey(authData);
  if (!cose) return null;
  const b64 = (label: number) => {
    const v = cose.get(label);
    return v instanceof Uint8Array ? Buffer.from(v).toString("base64url") : undefined;
  };
  let jwk: webcrypto.JsonWebKey | null = null;
  const curve = cose.get(-1);
  switch (cose.get(1)) {
    case 1: // OKP
      if (curve === 6) jwk = { kty: "OKP", crv: "Ed25519", x: b64(-2) };
      break;
    case 2: {
      // EC2
      const crv = curve === 1 ? "P-256" : curve === 2 ? "P-384" : curve === 3 ? "P-521" : null;
      if (crv) jwk = { kty: "EC", crv, x: b64(-2), y: b64(-3) };
      break;
    }
    case 3: // RSA
      jwk = { kty: "RSA", n: b64(-1), e: b64(-2) };
  }
  if (!jwk) return null;
  try {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    return new Uint8Array(key.export({ format: "der", type: "spki" }));
  } catch {
    return null;
  }
}
