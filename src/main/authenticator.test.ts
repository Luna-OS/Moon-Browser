import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

let clip = "";
vi.mock("electron", () => ({
  app: {
    getPath: () => tmpdir(),
    getAppPath: () => process.cwd(),
    isPackaged: false,
    getName: () => "luma",
  },
  safeStorage: { isEncryptionAvailable: () => false },
  clipboard: {
    writeText: (t: string) => (clip = t),
    readText: () => Promise.resolve(clip),
    clear: () => (clip = ""),
  },
  powerMonitor: { on: () => undefined },
}));

const { Authenticator, hotp, totp } = await import("./authenticator");

const ascii = (s: string) => new TextEncoder().encode(s);
const b32 = (s: string) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const b of ascii(s)) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5)
    out += A[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
};

describe("codes", () => {
  it("matches RFC 4226's HOTP values", () => {
    const key = ascii("12345678901234567890");
    expect([0, 1, 9].map((c) => hotp(key, c, "SHA1", 6))).toEqual(["755224", "287082", "520489"]);
  });

  it("matches RFC 6238's TOTP values for SHA-1, SHA-256 and SHA-512", () => {
    const base = {
      type: "totp" as const,
      issuer: "",
      account: "",
      digits: 8 as const,
      period: 30,
      counter: 0,
    };
    const sha1 = { ...base, secret: b32("12345678901234567890"), algorithm: "SHA1" as const };
    const sha256 = {
      ...base,
      secret: b32("12345678901234567890123456789012"),
      algorithm: "SHA256" as const,
    };
    const sha512 = {
      ...base,
      secret: b32("1234567890123456789012345678901234567890123456789012345678901234"),
      algorithm: "SHA512" as const,
    };
    expect(totp(sha1, 59_000)).toBe("94287082");
    expect(totp(sha256, 59_000)).toBe("46119246");
    expect(totp(sha512, 59_000)).toBe("90693936");
    expect(totp(sha1, 1111111109_000)).toBe("07081804");
    expect(totp(sha512, 20000000000_000)).toBe("47863826");
  });
});

describe("the vault", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const make = () => {
    const dir = mkdtempSync(join(tmpdir(), "luma-otp-"));
    dirs.push(dir);
    return {
      file: join(dir, "authenticator.bin"),
      auth: new Authenticator(() => undefined, join(dir, "authenticator.bin")),
    };
  };
  const LINK = "otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example";

  it(
    "keeps secrets sealed with the passphrase, and only opens with it",
    { timeout: 30_000 },
    async () => {
      const { file, auth } = make();
      expect(await auth.create("short")).toMatch(/at least/);
      expect(await auth.create("correct horse battery")).toBeNull();
      expect(auth.add(LINK)).toMatchObject({ added: 1, found: 1 });
      expect(auth.add(LINK).added).toBe(0); // not twice
      const disk = readFileSync(file, "utf8");
      expect(disk).not.toContain("JBSWY3DPEHPK3PXP");
      expect(disk).not.toContain("alice");
      auth.lock();
      expect(auth.list()).toEqual([]);

      const again = new Authenticator(() => undefined, file);
      expect(await again.unlock("wrong one!")).toMatch(/Wrong/);
      expect(await again.unlock("correct horse battery")).toBeNull();
      const [entry] = again.list(59_000);
      expect(entry).toMatchObject({
        issuer: "Example",
        account: "alice@example.com",
        remaining: 1,
      });
      expect(entry.code).toMatch(/^\d{6}$/);
      expect(again.copy(entry.id)).toBe(true);
      expect(clip).toBe(again.list().find((e) => e.id === entry.id)!.code);
    },
  );

  it("makes wrong guesses wait", { timeout: 60_000 }, async () => {
    const { file, auth } = make();
    await auth.create("correct horse battery");
    const guesser = new Authenticator(() => undefined, file);
    for (let i = 0; i < 3; i++) await guesser.unlock(`guess ${i}!!`);
    expect(guesser.status().wait).toBeGreaterThan(0);
    expect(await guesser.unlock("correct horse battery")).toMatch(/wait/);
  });

  it("changes the passphrase and erases", { timeout: 60_000 }, async () => {
    const { file, auth } = make();
    await auth.create("first passphrase");
    auth.add(LINK);
    expect(await auth.changePassphrase("first passphrase", "second passphrase")).toBeNull();
    const other = new Authenticator(() => undefined, file);
    expect(await other.unlock("first passphrase")).toMatch(/Wrong/);
    expect(await other.unlock("second passphrase")).toBeNull();
    expect(other.list()).toHaveLength(1);
    other.erase();
    expect(other.status()).toMatchObject({ exists: false, unlocked: false });
  });

  it(
    "backs up encrypted, and restores only with the backup's passphrase",
    { timeout: 90_000 },
    async () => {
      const a = make();
      await a.auth.create("first computer pass");
      a.auth.add(LINK);
      const backup = a.auth.backup()!;
      expect(backup).not.toContain("JBSWY3DPEHPK3PXP");
      expect(backup).not.toContain("alice");
      expect((JSON.parse(backup) as { format: string }).format).toBe("luma-two-factor-backup");

      const b = make();
      await b.auth.create("second computer pass");
      expect(await b.auth.restore(backup, "not the passphrase")).toEqual({
        error: "Wrong passphrase for this backup.",
      });
      expect(await b.auth.restore("{}", "x")).toEqual({ error: "This isn't a Luma backup." });
      expect(await b.auth.restore(backup, "first computer pass")).toEqual({
        accounts: 1,
        passkeys: 0,
      });
      expect(b.auth.list()).toHaveLength(1);
      // Twice: nothing doubles.
      expect(await b.auth.restore(backup, "first computer pass")).toEqual({
        accounts: 0,
        passkeys: 0,
      });
      // Locked: no backup, no restore.
      b.auth.lock();
      expect(b.auth.backup()).toBeNull();
      expect(await b.auth.restore(backup, "first computer pass")).toEqual({
        error: "Unlock the two-factor codes first.",
      });
    },
  );

  it(
    "locks after a while of no use, though a page keeps looking",
    { timeout: 60_000 },
    async () => {
      const { file } = make();
      const auth = new Authenticator(() => undefined, file, 400);
      await auth.create("correct horse battery");
      auth.add(LINK);
      const look = setInterval(() => auth.list(), 50);
      await new Promise((r) => setTimeout(r, 900));
      expect(auth.status().unlocked).toBe(false);
      // Using it keeps it open.
      await auth.unlock("correct horse battery");
      const use = setInterval(() => auth.list(Date.now(), true), 50);
      await new Promise((r) => setTimeout(r, 900));
      expect(auth.status().unlocked).toBe(true);
      clearInterval(look);
      clearInterval(use);
    },
  );

  it("leaves sites alone where it was told to", { timeout: 60_000 }, async () => {
    const { auth, file } = make();
    await auth.create("correct horse battery");
    expect(auth.isMuted("www.epicgames.com")).toBe(false);
    auth.mute("www.epicgames.com");
    expect(auth.isMuted("store.epicgames.com")).toBe(true);
    expect(auth.isMuted("github.com")).toBe(false);
    expect(auth.status().muted).toBe(1);
    // No keyring here: the file names no site, not even as a hash.
    expect(readFileSync(file, "latin1")).not.toContain("muted");
    auth.unmuteAll();
    expect(auth.isMuted("www.epicgames.com")).toBe(false);
  });
});
