import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: () => tmpdir(),
    getAppPath: () => process.cwd(),
    isPackaged: false,
    getName: () => "luma",
  },
  safeStorage: { isEncryptionAvailable: () => false },
  clipboard: { writeText: () => undefined, readText: () => "", clear: () => undefined },
  powerMonitor: { on: () => undefined },
  systemPreferences: { canPromptTouchID: () => false },
}));

const { Authenticator } = await import("./authenticator");
const { LumaPasskeys } = await import("./passkeys");
const { publicKeySpki } = await import("./webauthn-key");
const { pageRpId, cbor, chooseAlgorithm, ES256, ML_DSA_65 } = await import("@shared/passkeys");
const { clientDataJSON, fromBase64Url } = await import("@shared/webauthn");
import type { DialogAnswer, DialogSpec } from "@shared/dialogs";

/** A tiny CBOR reader for the test: maps, byte and text strings, integers. */
function readCbor(buf: Uint8Array, at = 0): [unknown, number] {
  const b = buf[at];
  const major = b >> 5;
  let n = b & 31;
  let i = at + 1;
  if (n === 24) n = buf[i++]!;
  else if (n === 25) {
    n = (buf[i] << 8) | buf[i + 1];
    i += 2;
  } else if (n === 26) {
    n = ((buf[i] << 24) >>> 0) + (buf[i + 1] << 16) + (buf[i + 2] << 8) + buf[i + 3];
    i += 4;
  }
  if (major === 0) return [n, i];
  if (major === 1) return [-1 - n, i];
  if (major === 2) return [buf.slice(i, i + n), i + n];
  if (major === 3) return [new TextDecoder().decode(buf.slice(i, i + n)), i + n];
  if (major === 5) {
    const m = new Map<unknown, unknown>();
    for (let k = 0; k < n; k++) {
      const [key, j] = readCbor(buf, i);
      const [val, l] = readCbor(buf, j);
      m.set(key, val);
      i = l;
    }
    return [m, i];
  }
  throw new Error(`major ${major}`);
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "luma-pk-"));
  dirs.push(dir);
  const file = join(dir, "authenticator.bin");
  const vault = new Authenticator(() => undefined, file);
  await vault.create("moon over the lake");
  const asked: DialogSpec[] = [];
  const answers: Partial<DialogAnswer>[] = [];
  const ask = (spec: DialogSpec) => {
    asked.push(spec);
    const a = answers.shift() ?? { response: spec.defaultId };
    return Promise.resolve({ response: 0, checked: false, ...a } as DialogAnswer);
  };
  return { file, vault, passkeys: new LumaPasskeys(vault), ask, asked, answers };
}

const request = (algorithms: number[]) => ({
  rpName: "Moon",
  user: { id: new Uint8Array([1, 2, 3]), name: "luna@example.com", displayName: "Luna" },
  challenge: new Uint8Array(32).fill(7),
  algorithms,
  timeout: 60_000,
  exclude: [],
  attachment: 0,
  requireResidentKey: true,
  preferResidentKey: true,
  userVerification: 1,
  attestation: 1,
});

describe("rules", () => {
  it("lets a page use its own site only", () => {
    expect(pageRpId("https://login.example.com", undefined)).toBe("login.example.com");
    expect(pageRpId("https://login.example.com", "example.com")).toBe("example.com");
    expect(pageRpId("https://login.example.com", "co.uk")).toBeNull();
    expect(pageRpId("https://example.co.uk", "co.uk")).toBeNull();
    expect(pageRpId("https://example.com", "evil.com")).toBeNull();
    expect(pageRpId("https://notexample.com", "example.com")).toBeNull();
    expect(pageRpId("http://example.com", undefined)).toBeNull();
    expect(pageRpId("http://localhost:8080", undefined)).toBe("localhost");
  });

  it("takes the site's order, post-quantum only when offered", () => {
    expect(chooseAlgorithm([ES256, -257])).toBe(ES256);
    expect(chooseAlgorithm([-257, ML_DSA_65, ES256])).toBe(ML_DSA_65);
    expect(chooseAlgorithm([-257])).toBeNull();
    expect(chooseAlgorithm([])).toBe(ES256);
  });

  it("writes canonical CBOR", () => {
    const m = new Map<number | string, number | string>([
      [-1, 1],
      [3, -7],
      [1, 2],
      ["a", "b"],
    ]);
    // keys sorted by their encoding: 1, 3, -1 (0x20), then "a"
    expect(Buffer.from(cbor(m)).toString("hex")).toBe("a401020326200161616162");
  });
});

describe("Luma's passkeys", () => {
  it(
    "creates an ES256 passkey and signs in with it, sealed with the passphrase",
    { timeout: 60_000 },
    async () => {
      const { file, vault, passkeys, ask, asked, answers } = await setup();
      const origin = "https://example.com";
      const made = await passkeys.create(
        request([ES256]),
        "example.com",
        clientDataJSON("webauthn.create", new Uint8Array(32), origin),
        ask,
      );
      const att = readCbor(fromBase64Url(made.attestationObject, "att"))[0] as Map<string, unknown>;
      expect(att.get("fmt")).toBe("none");
      const authData = att.get("authData") as Uint8Array;
      const rpIdHash = createHash("sha256").update("example.com").digest();
      expect(Buffer.from(authData.slice(0, 32)).equals(rpIdHash)).toBe(true);
      expect(authData[32] & 0x45).toBe(0x45); // UP, UV, AT
      const idLen = (authData[53] << 8) | authData[54];
      const cose = readCbor(authData, 55 + idLen)[0] as Map<number, unknown>;
      expect(cose.get(3)).toBe(ES256);
      const publicKey = createPublicKey({
        key: {
          kty: "EC",
          crv: "P-256",
          x: Buffer.from(cose.get(-2) as Uint8Array).toString("base64url"),
          y: Buffer.from(cose.get(-3) as Uint8Array).toString("base64url"),
        },
        format: "jwk",
      });
      // getPublicKey(): the same key, as sites import it.
      const spki = publicKeySpki(authData)!;
      expect(Buffer.from(spki).equals(publicKey.export({ format: "der", type: "spki" }))).toBe(
        true,
      );
      // The private key isn't readable in the file.
      expect(readFileSync(file, "latin1")).not.toContain("example.com");

      // Locked: signing in asks for the passphrase first, then signs.
      vault.lock();
      answers.push({ response: 1, text: "moon over the lake" });
      const clientData = clientDataJSON("webauthn.get", new Uint8Array(32).fill(9), origin);
      const got = await passkeys.get(
        { challenge: new Uint8Array(32), timeout: 60_000, allow: [], userVerification: 1 },
        "example.com",
        clientData,
        ask,
      );
      expect(got.id).toBe(made.id);
      expect(got.userHandle).toBe(Buffer.from([1, 2, 3]).toString("base64url"));
      const signed = Buffer.concat([
        fromBase64Url(got.authenticatorData, "ad"),
        createHash("sha256").update(clientData).digest(),
      ]);
      expect(verify("sha256", signed, publicKey, fromBase64Url(got.signature, "sig"))).toBe(true);
      expect(asked.some((s) => s.input?.secret)).toBe(true);

      // Another site gets nothing.
      await expect(
        passkeys.get(
          { challenge: new Uint8Array(32), timeout: 60_000, allow: [], userVerification: 1 },
          "evil.example",
          clientData,
          ask,
        ),
      ).rejects.toMatchObject({ domName: "NotAllowedError" });
      // Unlocked, the passkeys themselves tell whose they are.
      expect(vault.mayHavePasskey("example.com", [made.id])).toBe(true);
      expect(vault.mayHavePasskey("other.com", [])).toBe(false);
      // Locked and without a keyring (as here), the file names no sites at
      // all: no index, so Luma's vault is asked (it says when it has none).
      vault.lock();
      expect(readFileSync(file, "latin1")).not.toContain("index");
      expect(vault.mayHavePasskey("example.com", [made.id])).toBe(true);
    },
  );

  it(
    "makes a post-quantum ML-DSA-65 passkey when the site offers it",
    { timeout: 60_000 },
    async () => {
      const { passkeys, ask } = await setup();
      const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
      const origin = "https://pq.example";
      const made = await passkeys.create(
        request([ML_DSA_65, ES256]),
        "pq.example",
        clientDataJSON("webauthn.create", new Uint8Array(32), origin),
        ask,
      );
      expect(made.publicKeyAlgorithm).toBe(ML_DSA_65);
      const authData = (
        readCbor(fromBase64Url(made.attestationObject, "a"))[0] as Map<string, unknown>
      ).get("authData") as Uint8Array;
      const idLen = (authData[53] << 8) | authData[54];
      const cose = readCbor(authData, 55 + idLen)[0] as Map<number, unknown>;
      expect(cose.get(1)).toBe(7); // AKP
      const pub = cose.get(-1) as Uint8Array;
      const clientData = clientDataJSON("webauthn.get", new Uint8Array(32), origin);
      const got = await passkeys.get(
        {
          challenge: new Uint8Array(32),
          timeout: 60_000,
          allow: [{ id: fromBase64Url(made.id, "id"), transports: 0 }],
          userVerification: 1,
        },
        "pq.example",
        clientData,
        ask,
      );
      const signed = Uint8Array.from([
        ...fromBase64Url(got.authenticatorData, "ad"),
        ...createHash("sha256").update(clientData).digest(),
      ]);
      expect(ml_dsa65.verify(fromBase64Url(got.signature, "sig"), signed, pub)).toBe(true);
    },
  );

  it("refuses when the person cancels", { timeout: 60_000 }, async () => {
    const { passkeys, ask, answers, vault } = await setup();
    vault.lock();
    answers.push({ response: 0 });
    await expect(
      passkeys.create(request([ES256]), "example.com", new Uint8Array(1), ask),
    ).rejects.toMatchObject({ domName: "NotAllowedError" });
  });

  it("says what went wrong when setting the passphrase up", { timeout: 60_000 }, async () => {
    const { vault, passkeys, ask, asked, answers } = await setup();
    vault.erase();
    answers.push(
      { response: 1, text: "moon over the lake" },
      { response: 1, text: "moon over the hill" },
      { response: 1, text: "short" },
      { response: 1, text: "short" },
      { response: 0 },
    );
    expect(await passkeys.open(ask, "example.com")).toBe(false);
    expect(asked[2].message).toContain("differ");
    expect(asked[4].message).toContain("at least");
  });

  it(
    "asks 'Is it you?' once in a while, and mutes a site only when cancelled",
    { timeout: 60_000 },
    async () => {
      const { vault, passkeys, ask, asked, answers } = await setup();
      answers.push({ response: 1, text: "wrong" }, { response: 1, text: "moon over the lake" });
      expect(await passkeys.confirm(ask, "r", "t")).toBe(true);
      expect(await passkeys.confirm(ask, "r", "t")).toBe(true);
      expect(asked).toHaveLength(2);
      vault.lock();
      let muted = 0;
      answers.push({ response: 0, checked: true });
      expect(await passkeys.open(ask, "a.example", "codes", () => muted++)).toBe(false);
      expect(muted).toBe(1);
      answers.push({ response: 0 });
      expect(await passkeys.open(ask, "a.example", "codes", () => muted++)).toBe(false);
      expect(muted).toBe(1);
    },
  );
});
