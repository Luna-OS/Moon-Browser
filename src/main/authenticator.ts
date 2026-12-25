/**
 * Luma's two-factor codes (Settings → Two-factor codes).
 *
 * The accounts' secrets are the keys to people's accounts, so they get two
 * locks:
 *
 *  1. A passphrase only the person knows. It never gets written anywhere:
 *     scrypt (N = 2^17, r = 8, p = 1, 128 MB of memory per try) turns it into
 *     an AES-256-GCM key that seals the accounts. Someone holding the file —
 *     a backup, a stolen disk, malware reading the profile — has to guess the
 *     passphrase, and each guess costs that much work. AES-256 also holds up
 *     against quantum computers (Grover's search only halves its strength).
 *  2. The system's keyring (Electron's safeStorage) seals the file again,
 *     where the system has one, as for passwords.
 *
 * Unlocked, the key stays in this process's memory for at most five
 * minutes of not being used, and goes at once when the screen locks or the
 * computer sleeps. The secrets never leave the main process: Settings gets
 * the codes, and copies go through the clipboard here, which is cleared
 * again after 30 seconds. Wrong passphrases make the next try wait longer.
 */
import { clipboard, powerMonitor, safeStorage, type BrowserWindow } from "electron";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  accountMatches,
  issuerKey,
  pageKeys,
  base32Decode,
  importOtp,
  makeAccount,
  sameAccount,
  type OtpAccount,
  type OtpEntry,
  type OtpStatus,
} from "@shared/otp";
import { t } from "@shared/i18n";
import { profilePath } from "./paths";
import { readFileSettledSync, replaceFileSync } from "./replace-file";

export const MIN_PASSPHRASE = 8;
const KDF = { N: 2 ** 17, r: 8, p: 1 } as const;
const IDLE_LOCK_MS = 5 * 60_000;
const CLIPBOARD_CLEAR_MS = 30_000;
const CHECK = "luma-authenticator-v1";
const BACKUP_FORMAT = "luma-two-factor-backup";

interface Stored {
  version: 1;
  /** scrypt's salt, random per passphrase. */
  salt: string;
  kdf: typeof KDF;
  /** CHECK sealed with the key: tells a wrong passphrase from a damaged file. */
  check: string;
  /** The accounts, sealed with the key. */
  data: string;
  /**
   * Hashes (SHA-256, hex) of the passkeys' credential IDs and sites, outside
   * the passphrase's seal: so a sign-in can tell, while locked, whether
   * it's one of Luma's passkeys or a security key, without asking.
   */
  index?: { ids: string[]; sites: string[]; otp?: string[] };
  /** Sites (hashed, as the index) whose code fields are left alone: "Don't ask on this site again". */
  muted?: string[];
}

interface Account extends OtpAccount {
  id: string;
  added: number;
  /** HOTP: the last code shown (until the next is asked for). */
  shown?: string;
  /** The site it was set up on in Luma ("github.com"), for filling its codes there. */
  site?: string;
}

/** The code for `counter` (RFC 4226), `digits` long. */
export function hotp(secret: Uint8Array, counter: number, algorithm: string, digits: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algorithm.toLowerCase(), secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(bin).padStart(digits, "0");
}

/** The TOTP code (RFC 6238) at `time` (ms). */
export function totp(a: OtpAccount, time: number): string {
  const secret = base32Decode(a.secret) ?? new Uint8Array();
  return hotp(secret, Math.floor(time / 1000 / a.period), a.algorithm, a.digits);
}

const seal = (key: Buffer, text: string): string => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
};

const open = (key: Buffer, sealed: string): string => {
  const raw = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
};

const derive = (passphrase: string, salt: Buffer, kdf: typeof KDF) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(passphrase.normalize("NFC"), salt, 32, { ...kdf, maxmem: 256 * 1024 * 1024 }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );

/** One of Luma's own passkeys (src/main/passkeys.ts), kept in the same vault. */
export interface StoredPasskey {
  /** The credential ID, base64url. */
  id: string;
  rpId: string;
  /** The site's user handle, base64url. */
  userId: string;
  userName: string;
  displayName: string;
  /** COSE algorithm: -7 (ES256) or ML-DSA (-48, -49). */
  alg: number;
  /** The private key: PKCS #8 (ES256) or ML-DSA's secret key, base64. */
  privateKey: string;
  created: number;
  used: number;
}

/** A passkey as Settings lists it: no key. */
export interface PasskeySummary {
  id: string;
  rpId: string;
  userName: string;
  alg: number;
  created: number;
  used: number;
}

export class Authenticator {
  private readonly file: string;
  private key: Buffer | null = null;
  private accounts: Account[] = [];
  private passkeys: StoredPasskey[] = [];
  /** When the passphrase was last typed (it counts as the person's verification for a moment). */
  private verifiedAt = 0;
  private lockTimer: NodeJS.Timeout | null = null;
  private failures = 0;
  private waitUntil = 0;
  private clearTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly onChange: () => void,
    file = profilePath("authenticator.bin"),
    private readonly idleLock = IDLE_LOCK_MS,
  ) {
    this.file = file;
  }

  /** Locks when the screen locks or the computer sleeps. */
  listen(): void {
    for (const event of ["lock-screen", "suspend"] as const)
      powerMonitor.on(event as "suspend", () => this.lock());
  }

  private keyring(): boolean {
    try {
      return (
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")
      );
    } catch {
      return false;
    }
  }

  private read(): Stored | null {
    if (!existsSync(this.file)) return null;
    const raw = readFileSettledSync(this.file);
    // "{" first: written without a keyring (the passphrase still seals it).
    const text = raw[0] === 0x7b ? raw.toString("utf8") : safeStorage.decryptString(raw);
    return JSON.parse(text) as Stored;
  }

  private write(stored: Stored): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const json = JSON.stringify(stored);
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, this.keyring() ? safeStorage.encryptString(json) : json, { mode: 0o600 });
    replaceFileSync(tmp, this.file);
  }

  private save(): void {
    if (!this.key) return;
    const stored = this.read();
    if (!stored) return;
    stored.data = seal(this.key, this.payload());
    // The index names sites (as hashes, but a list of known sites would
    // find them): only where the keyring seals the file too.
    if (this.keyring()) stored.index = this.index();
    else delete stored.index;
    this.write(stored);
  }

  status(): OtpStatus {
    let exists = false;
    try {
      exists = existsSync(this.file);
    } catch {
      // unreadable: as if there were none
    }
    return {
      exists,
      unlocked: !!this.key,
      persistent: true,
      muted: this.mutedSites().size,
      wait: Math.max(0, Math.ceil((this.waitUntil - Date.now()) / 1000)),
    };
  }

  /** Makes the vault with a new passphrase (only when there is none yet). */
  async create(passphrase: string): Promise<string | null> {
    if (existsSync(this.file)) return "There already are two-factor codes.";
    if (passphrase.length < MIN_PASSPHRASE)
      return `Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`;
    const salt = randomBytes(32);
    const key = await derive(passphrase, salt, KDF);
    this.write({
      version: 1,
      salt: salt.toString("base64"),
      kdf: KDF,
      check: seal(key, CHECK),
      data: seal(key, "[]"),
    });
    this.accounts = [];
    this.passkeys = [];
    this.verifiedAt = Date.now();
    this.unlocked(key);
    return null;
  }

  /** Unlocks with the passphrase; an error message, or null when unlocked. */
  async unlock(passphrase: string): Promise<string | null> {
    const wait = this.status().wait;
    if (wait > 0) return `Too many wrong tries — wait ${wait} seconds.`;
    let stored: Stored | null;
    try {
      stored = this.read();
    } catch (err) {
      console.warn("[moon] two-factor vault:", err);
      return "Your system's keyring didn't open the file. Allow Luma to use it, then try again.";
    }
    if (!stored) return "There are no two-factor codes yet.";
    const key = await derive(passphrase, Buffer.from(stored.salt, "base64"), stored.kdf);
    let check = "";
    try {
      check = open(key, stored.check);
    } catch {
      // wrong passphrase
    }
    if (check.length !== CHECK.length || !timingSafeEqual(Buffer.from(check), Buffer.from(CHECK))) {
      this.failures++;
      if (this.failures >= 3)
        this.waitUntil = Date.now() + 2 ** Math.min(this.failures - 3, 10) * 5_000;
      return "Wrong passphrase.";
    }
    this.failures = 0;
    const data = JSON.parse(open(key, stored.data)) as
      Account[] | { accounts?: Account[]; passkeys?: StoredPasskey[] };
    // Before passkeys, the vault held the accounts' list alone.
    const list = Array.isArray(data) ? data : (data.accounts ?? []);
    this.accounts = list.filter((a) => a && typeof a.id === "string" && makeAccount(a));
    this.passkeys = Array.isArray(data)
      ? []
      : (data.passkeys ?? []).filter(
          (p) =>
            p &&
            typeof p.id === "string" &&
            typeof p.rpId === "string" &&
            typeof p.privateKey === "string",
        );
    this.verifiedAt = Date.now();
    this.unlocked(key);
    // A vault from before the index knew the codes: brought up to date, so
    // sign-in pages without an account stop asking for the passphrase.
    if (!stored.index?.otp && this.keyring() && this.accounts.length) this.save();
    return null;
  }

  /**
   * An encrypted backup: the accounts and passkeys sealed exactly as in the
   * vault — AES-256-GCM under the passphrase's scrypt key — but without the
   * keyring's layer, so the file opens on another computer, and only with
   * the passphrase. Unlocked only.
   */
  backup(): string | null {
    if (!this.key) return null;
    const stored = this.read();
    if (!stored) return null;
    return JSON.stringify(
      {
        format: BACKUP_FORMAT,
        version: 1,
        created: new Date().toISOString(),
        salt: stored.salt,
        kdf: stored.kdf,
        check: stored.check,
        data: seal(this.key, this.payload()),
      },
      null,
      1,
    );
  }

  /**
   * Restores a backup's accounts and passkeys into this (unlocked) vault,
   * with the passphrase it was made under. Returns what came in, or an error.
   */
  async restore(
    text: string,
    passphrase: string,
  ): Promise<{ accounts: number; passkeys: number } | { error: string }> {
    if (!this.key) return { error: "Unlock the two-factor codes first." };
    let b: Partial<Stored> & { format?: unknown };
    try {
      b = JSON.parse(text) as typeof b;
    } catch {
      return { error: "This isn't a Luma backup." };
    }
    if (
      b.format !== BACKUP_FORMAT ||
      typeof b.salt !== "string" ||
      typeof b.check !== "string" ||
      typeof b.data !== "string"
    )
      return { error: "This isn't a Luma backup." };
    const kdf =
      b.kdf && b.kdf.N >= 2 ** 14 && b.kdf.N <= 2 ** 20 && b.kdf.r === 8 && b.kdf.p === 1
        ? b.kdf
        : null;
    if (!kdf) return { error: "This isn't a Luma backup." };
    const wait = this.status().wait;
    if (wait > 0) return { error: `Too many wrong tries — wait ${wait} seconds.` };
    const key = await derive(passphrase, Buffer.from(b.salt, "base64"), kdf);
    let data: { accounts?: Account[]; passkeys?: StoredPasskey[] } | Account[];
    try {
      if (open(key, b.check) !== CHECK) throw new Error("wrong");
      data = JSON.parse(open(key, b.data)) as typeof data;
    } catch {
      if (++this.failures >= 3)
        this.waitUntil = Date.now() + 2 ** Math.min(this.failures - 3, 10) * 5_000;
      return { error: "Wrong passphrase for this backup." };
    } finally {
      key.fill(0);
    }
    this.failures = 0;
    const accounts = (Array.isArray(data) ? data : (data.accounts ?? [])).filter(
      (a) => a && typeof a.id === "string" && makeAccount(a),
    );
    const passkeys = Array.isArray(data)
      ? []
      : (data.passkeys ?? []).filter(
          (p) =>
            p &&
            typeof p.id === "string" &&
            typeof p.rpId === "string" &&
            typeof p.privateKey === "string",
        );
    let added = 0;
    for (const a of accounts)
      if (!this.accounts.some((x) => sameAccount(x, a))) {
        this.accounts.push(a);
        added++;
      }
    let keys = 0;
    for (const p of passkeys)
      if (!this.passkeys.some((x) => x.id === p.id)) {
        this.passkeys.push(p);
        keys++;
      }
    if (added || keys) {
      this.save();
      this.onChange();
    }
    return { accounts: added, passkeys: keys };
  }

  async changePassphrase(current: string, next: string): Promise<string | null> {
    if (next.length < MIN_PASSPHRASE)
      return `Choose a passphrase of at least ${MIN_PASSPHRASE} characters.`;
    const err = await this.unlock(current);
    if (err) return err;
    const salt = randomBytes(32);
    const key = await derive(next, salt, KDF);
    this.write({
      // The index and the muted sites stay as they are.
      ...this.read(),
      version: 1,
      salt: salt.toString("base64"),
      kdf: KDF,
      check: seal(key, CHECK),
      data: seal(key, this.payload()),
    });
    this.unlocked(key);
    return null;
  }

  /** Sites not to ask on, for this session where the file can't name any. */
  private readonly mutedNow = new Set<string>();

  private muteKey(host: string): string {
    return createHash("sha256")
      .update(`muted:${pageKeys(host)?.site ?? host}`)
      .digest("hex");
  }

  /** "Don't ask on this site again" (kept only where the keyring seals the file). */
  mute(host: string): void {
    const key = this.muteKey(host);
    this.mutedNow.add(key);
    try {
      const stored = this.read();
      if (!stored || !this.keyring()) return;
      stored.muted = [...new Set([...(stored.muted ?? []), key])];
      this.write(stored);
    } catch (err) {
      console.warn("[moon] two-factor vault:", err);
    } finally {
      this.onChange();
    }
  }

  /** Asks on every site again. */
  unmuteAll(): void {
    this.mutedNow.clear();
    const stored = this.read();
    if (stored?.muted) {
      delete stored.muted;
      this.write(stored);
    }
    this.onChange();
  }

  private mutedSites(): Set<string> {
    try {
      return new Set([...this.mutedNow, ...(this.read()?.muted ?? [])]);
    } catch {
      return this.mutedNow;
    }
  }

  isMuted(host: string): boolean {
    return this.mutedSites().has(this.muteKey(host));
  }

  private index(): NonNullable<Stored["index"]> {
    const h = (s: string) => createHash("sha256").update(s).digest("hex");
    const otp = new Set<string>();
    for (const a of this.accounts) {
      if (a.site) otp.add(h(`site:${a.site}`));
      const name = issuerKey(a.issuer);
      if (name) otp.add(h(`name:${name}`));
    }
    return {
      ids: this.passkeys.map((p) => h(p.id)),
      sites: [...new Set(this.passkeys.map((p) => h(p.rpId)))],
      otp: [...otp],
    };
  }

  /**
   * Whether an account may be for the page at `host` (works while locked:
   * hashes only, so a sign-in page doesn't ask for the passphrase in vain).
   */
  mayHaveCode(host: string): boolean {
    const keys = pageKeys(host);
    if (!keys) return false;
    if (this.key) return this.accounts.some((a) => accountMatches(a, host));
    let index: Stored["index"];
    try {
      index = this.read()?.index;
    } catch {
      return false;
    }
    // Written before the index knew the codes: maybe.
    if (!index?.otp) return !!index || this.status().exists;
    const h = (s: string) => createHash("sha256").update(s).digest("hex");
    return [h(`site:${keys.site}`), h(`name:${keys.name}`), h(`name:${issuerKey(keys.site)}`)].some(
      (k) => index.otp!.includes(k),
    );
  }

  /** The accounts for the page at `host`, with their codes (unlocked only). */
  codesFor(host: string, now = Date.now()): OtpEntry[] {
    if (!this.key) return [];
    const ids = new Set(this.accounts.filter((a) => accountMatches(a, host)).map((a) => a.id));
    return this.list(now, true).filter((e) => ids.has(e.id));
  }

  /** Whether an account with this secret is kept already. */
  hasAccount(a: OtpAccount): boolean {
    return this.accounts.some((b) => sameAccount(a, b));
  }

  /** Whether a passkey of Luma's could answer (works while locked: hashes only). */
  mayHavePasskey(rpId: string, credentialIds: string[]): boolean {
    // Unlocked: the passkeys themselves tell.
    if (this.key) {
      const mine = this.passkeys.filter((p) => p.rpId === rpId);
      return credentialIds.length
        ? mine.some((p) => credentialIds.includes(p.id))
        : mine.length > 0;
    }
    let index: Stored["index"];
    try {
      index = this.read()?.index;
    } catch {
      return false;
    }
    // No index (no keyring): can't tell while locked; Luma's vault is asked.
    if (!index) return this.status().exists;
    const h = (s: string) => createHash("sha256").update(s).digest("hex");
    if (credentialIds.length) return credentialIds.some((id) => index.ids.includes(h(id)));
    return index.sites.includes(h(rpId));
  }

  private payload(): string {
    return JSON.stringify({ accounts: this.accounts, passkeys: this.passkeys });
  }

  get isUnlocked(): boolean {
    return !!this.key;
  }

  /** The passphrase was typed within the last `ms` (WebAuthn's user verification). */
  verifiedWithin(ms: number): boolean {
    return !!this.key && Date.now() - this.verifiedAt < ms;
  }

  /** Checks the passphrase without changing anything (to confirm a passkey). */
  async verify(passphrase: string): Promise<boolean> {
    if (!this.key) return (await this.unlock(passphrase)) === null;
    if (this.status().wait > 0) return false;
    const stored = this.read();
    if (!stored) return false;
    const key = await derive(passphrase, Buffer.from(stored.salt, "base64"), stored.kdf);
    const ok = timingSafeEqual(key, this.key);
    key.fill(0);
    if (ok) {
      this.failures = 0;
      this.verifiedAt = Date.now();
    } else if (++this.failures >= 3)
      this.waitUntil = Date.now() + 2 ** Math.min(this.failures - 3, 10) * 5_000;
    return ok;
  }

  // ── Passkeys ──

  passkeysFor(rpId: string): StoredPasskey[] {
    this.touch();
    return this.passkeys.filter((p) => p.rpId === rpId);
  }

  addPasskey(p: StoredPasskey): void {
    if (!this.key) throw new Error("locked");
    // One passkey per account on a site, as platform authenticators keep it.
    this.passkeys = this.passkeys.filter((x) => !(x.rpId === p.rpId && x.userId === p.userId));
    this.passkeys.push(p);
    this.save();
    this.onChange();
  }

  usedPasskey(id: string): void {
    const p = this.passkeys.find((x) => x.id === id);
    if (!p) return;
    p.used = Date.now();
    this.save();
  }

  listPasskeys(): PasskeySummary[] {
    if (!this.key) return [];
    return this.passkeys
      .map(({ id, rpId, userName, alg, created, used }) => ({
        id,
        rpId,
        userName,
        alg,
        created,
        used,
      }))
      .sort((a, b) => a.rpId.localeCompare(b.rpId) || a.userName.localeCompare(b.userName));
  }

  removePasskey(id: string): void {
    if (!this.key) return;
    const before = this.passkeys.length;
    this.passkeys = this.passkeys.filter((p) => p.id !== id);
    if (this.passkeys.length !== before) {
      this.save();
      this.onChange();
    }
  }

  private unlocked(key: Buffer): void {
    this.key?.fill(0);
    this.key = key;
    this.touch();
    this.onChange();
  }

  private touch(): void {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = setTimeout(() => this.lock(), this.idleLock);
    this.lockTimer.unref?.();
  }

  lock(): void {
    if (!this.key) return;
    this.key.fill(0);
    this.key = null;
    this.accounts = [];
    this.passkeys = [];
    this.verifiedAt = 0;
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
    this.onChange();
  }

  /** Forgets everything (a forgotten passphrase can't be recovered). */
  erase(): void {
    this.lock();
    rmSync(this.file, { force: true });
    this.onChange();
  }

  /** The accounts with their current codes; empty while locked. */
  /**
   * `active`: the person did something since the last look. The page asks
   * every second for the codes; that alone mustn't keep the vault open.
   */
  list(now = Date.now(), active = false): OtpEntry[] {
    if (!this.key) return [];
    if (active) this.touch();
    return this.accounts
      .map((a) => ({
        id: a.id,
        type: a.type,
        issuer: a.issuer,
        account: a.account,
        digits: a.digits,
        period: a.period,
        code: a.type === "totp" ? totp(a, now) : (a.shown ?? ""),
        remaining: a.type === "totp" ? a.period - (Math.floor(now / 1000) % a.period) : 0,
      }))
      .sort(
        (x, y) =>
          (x.issuer || x.account).localeCompare(y.issuer || y.account) ||
          x.account.localeCompare(y.account),
      );
  }

  /** Adds the accounts found in pasted, scanned or picked text. */
  add(
    input: string,
    site?: string,
  ): { added: number; found: number; error?: string; ids?: string[] } {
    if (!this.key) return { added: 0, found: 0, error: "Unlock the two-factor codes first." };
    const { accounts, error } = importOtp(input);
    let added = 0;
    const ids: string[] = [];
    for (const a of accounts) {
      const known = this.accounts.find((b) => sameAccount(a, b));
      if (known) {
        ids.push(known.id);
        continue;
      }
      const id = randomUUID();
      this.accounts.push({ ...a, id, added: Date.now(), ...(site ? { site } : {}) });
      ids.push(id);
      added++;
    }
    if (added) {
      this.save();
      this.onChange();
    }
    this.touch();
    return { added, found: accounts.length, ids, ...(error ? { error } : {}) };
  }

  rename(id: string, issuer: string, account: string): void {
    const a = this.accounts.find((x) => x.id === id);
    if (!a || !this.key) return;
    const tidy = makeAccount({ ...a, issuer, account });
    if (!tidy) return;
    a.issuer = tidy.issuer;
    a.account = tidy.account;
    this.save();
    this.onChange();
  }

  remove(id: string): void {
    if (!this.key) return;
    const before = this.accounts.length;
    this.accounts = this.accounts.filter((a) => a.id !== id);
    if (this.accounts.length !== before) {
      this.save();
      this.onChange();
    }
  }

  /** HOTP: the next code (the counter moves on and is saved first). */
  next(id: string): void {
    const a = this.accounts.find((x) => x.id === id);
    if (!a || !this.key || a.type !== "hotp") return;
    a.shown = hotp(base32Decode(a.secret)!, a.counter, a.algorithm, a.digits);
    a.counter++;
    this.save();
    this.onChange();
  }

  /** Copies an account's code; the clipboard is cleared again after 30 s. */
  copy(id: string): boolean {
    const entry = this.list(Date.now(), true).find((e) => e.id === id);
    if (!entry?.code) return false;
    void clipboard.writeText(entry.code);
    if (this.clearTimer) clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => {
      // Only if it still holds the code (in this Electron, reading may be a promise).
      void Promise.resolve(clipboard.readText()).then((text) => {
        if (text === entry.code) void clipboard.clear();
      });
    }, CLIPBOARD_CLEAR_MS);
    this.clearTimer.unref?.();
    return true;
  }
}

/** The text of a QR code in an image (a screenshot of an export, say), or null. */
export async function qrTextOf(file: string): Promise<string | null> {
  const { nativeImage } = await import("electron");
  const { default: jsQR } = await import("jsqr");
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  // Electron gives BGRA; jsQR wants RGBA.
  const data = new Uint8ClampedArray(image.toBitmap());
  for (let i = 0; i < data.length; i += 4) [data[i], data[i + 2]] = [data[i + 2], data[i]];
  return jsQR(data, width, height)?.data ?? null;
}

const MAX_FILE = 16 * 1024 * 1024;

/**
 * Settings → Two-factor codes → Import from a file: Proton Authenticator's
 * or Aegis' JSON export, a text file of otpauth:// links, or a picture of a
 * QR code (Google Authenticator's export, any site's setup code).
 */
export async function importOtpFile(
  win: BrowserWindow,
  auth: Authenticator,
): Promise<{ added: number; found: number; error?: string } | null> {
  const { dialog } = await import("electron");
  const { readFile, stat } = await import("node:fs/promises");
  const result = await dialog.showOpenDialog(win, {
    title: t("Import two-factor codes"),
    buttonLabel: t("Import"),
    filters: [
      {
        name: t("Exports and QR code pictures"),
        extensions: ["json", "txt", "png", "jpg", "jpeg"],
      },
    ],
    properties: ["openFile"],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return null;
  try {
    if ((await stat(file)).size > MAX_FILE) throw new Error("This file is too large");
    if (/\.(png|jpe?g)$/i.test(file)) {
      const text = await qrTextOf(file);
      if (!text) return { added: 0, found: 0, error: "No QR code found in this picture." };
      return auth.add(text);
    }
    return auth.add(await readFile(file, "utf8"));
  } catch (err) {
    return { added: 0, found: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Settings → Two-factor codes → Save an encrypted backup. */
export async function saveOtpBackup(win: BrowserWindow, auth: Authenticator): Promise<boolean> {
  const { dialog } = await import("electron");
  const { writeFile } = await import("node:fs/promises");
  const text = auth.backup();
  if (!text) return false;
  const day = new Date().toISOString().slice(0, 10);
  const result = await dialog.showSaveDialog(win, {
    title: t("Save an encrypted backup"),
    defaultPath: `Luma two-factor backup ${day}.luma2fa`,
    filters: [{ name: t("Luma backup"), extensions: ["luma2fa"] }],
  });
  if (result.canceled || !result.filePath) return false;
  await writeFile(result.filePath, text, { mode: 0o600 });
  return true;
}

/** Settings → Two-factor codes → Restore from a backup (its passphrase given). */
export async function restoreOtpBackup(
  win: BrowserWindow,
  auth: Authenticator,
  passphrase: string,
): Promise<{ accounts: number; passkeys: number } | { error: string } | null> {
  const { dialog } = await import("electron");
  const { readFile, stat } = await import("node:fs/promises");
  const result = await dialog.showOpenDialog(win, {
    title: t("Restore from a backup"),
    buttonLabel: t("Restore"),
    filters: [{ name: t("Luma backup"), extensions: ["luma2fa", "json"] }],
    properties: ["openFile"],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return null;
  if ((await stat(file)).size > MAX_FILE) return { error: "This file is too large" };
  return auth.restore(await readFile(file, "utf8"), passphrase);
}
