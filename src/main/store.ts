import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { replaceFile, replaceFileSync } from "./replace-file";

/**
 * Encrypts what a store writes: the system's keyring in Luma (see
 * profile-cipher.ts), a stand-in in tests. Decrypt throws on data it can't
 * open (another key, a damaged file).
 */
export interface StoreCipher {
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

/** The longest a change waits for its write while more changes keep coming. */
const MAX_WAIT = 10_000;

/**
 * A value kept in a JSON file. Reads happen once at start-up; writes are
 * debounced and atomic (a temporary file renamed over the old one), so a
 * crash in the middle of a write never leaves a half-written profile.
 *
 * A sealed store (see seal) is kept encrypted, in `<file>.enc`: what is in
 * it (the history, the open tabs) is nobody's business who gets hold of
 * the profile folder.
 */
export class JsonStore<T> {
  private timer: NodeJS.Timeout | null = null;
  /** When the oldest change not yet written was made. */
  private pendingSince = 0;
  /** Counts the changes; the last one that is safely in the file. */
  private revision = 0;
  private savedRevision = 0;
  private writing: Promise<void> = Promise.resolve();
  private cipher: StoreCipher | null = null;

  private constructor(
    private readonly file: string,
    private value: T,
    private readonly parse: (raw: unknown) => T,
    private readonly serialize: (value: T) => unknown,
    private readonly delay: number,
  ) {}

  /** Where a sealed store keeps its encrypted value. */
  get sealedFile(): string {
    return `${this.file}.enc`;
  }

  /**
   * From now on the value is kept encrypted with `cipher`. An encrypted
   * file there is read (it wins over a plain one); a plain one from before
   * is encrypted at the next write and then removed. Without a cipher (a
   * Linux session without a keyring) the store stays as it was.
   */
  seal(cipher: StoreCipher | null): void {
    if (!cipher || this.cipher) return;
    this.cipher = cipher;
    const sealed = this.sealedFile;
    // A plain file newer than the encrypted one was written on a run that
    // couldn't encrypt (the keyring wasn't there): it is the current value.
    const plainIsNewer =
      existsSync(this.file) &&
      existsSync(sealed) &&
      statSync(this.file).mtimeMs > statSync(sealed).mtimeMs;
    if (existsSync(sealed) && !plainIsNewer) {
      try {
        this.value = this.parse(JSON.parse(cipher.decrypt(readFileSync(sealed))));
      } catch (err) {
        // Not ours to open any more (the keyring was reset): kept aside,
        // never overwritten, and the store goes on with what it has.
        console.warn(`[store] ${sealed} can't be decrypted, set aside:`, err);
        try {
          renameSync(sealed, `${sealed}.unreadable-${Date.now()}`);
        } catch {
          // Left where it is.
        }
      }
    }
    // The plain file of before: written encrypted soon, then gone.
    if (existsSync(this.file)) this.changed();
  }

  static load<T>(
    file: string,
    parse: (raw: unknown) => T,
    options: { serialize?: (value: T) => unknown; delay?: number } = {},
  ): JsonStore<T> {
    let raw: unknown = undefined;
    try {
      if (existsSync(file)) raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      console.warn(`[store] ${file} is unreadable, starting fresh:`, err);
    }
    return new JsonStore(
      file,
      parse(raw),
      parse,
      options.serialize ?? ((v) => v),
      options.delay ?? 1000,
    );
  }

  get(): T {
    return this.value;
  }

  set(value: T): void {
    this.value = value;
    this.changed();
  }

  /** Call after mutating the value in place. */
  changed(): void {
    this.revision++;
    const now = Date.now();
    if (this.timer) clearTimeout(this.timer);
    else this.pendingSince = now;
    // Debounced, but a value that never stops changing (a page whose title
    // ticks) is still written at least every ten seconds.
    const wait = Math.max(0, Math.min(this.delay, this.pendingSince + MAX_WAIT - now));
    this.writeIn(wait);
  }

  private writeIn(wait: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      this.writing = this.writing
        .then(() => this.writeAsync())
        .catch((err: unknown) => {
          console.warn(`[store] could not save ${this.file}:`, err);
          // The change isn't lost: tried again later (or when quitting).
          if (this.timer) return;
          this.pendingSince = Date.now();
          this.writeIn(MAX_WAIT);
        });
    }, wait);
  }

  /** Writes what isn't in the file yet right away (used when quitting). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.savedRevision === this.revision) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const { target, data } = this.encoded();
      // Not the name a write under way uses.
      const tmp = `${target}.last.tmp`;
      writeFileSync(tmp, data, { mode: 0o600 });
      replaceFileSync(tmp, target);
      this.savedRevision = this.revision;
      if (this.cipher) rmSync(this.file, { force: true });
    } catch (err) {
      console.warn(`[store] could not save ${this.file}:`, err);
    }
  }

  private async writeAsync(): Promise<void> {
    mkdirSync(dirname(this.file), { recursive: true });
    const revision = this.revision;
    const { target, data } = this.encoded();
    const tmp = `${target}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await replaceFile(tmp, target);
    this.savedRevision = Math.max(this.savedRevision, revision);
    // Encrypted now: the plain file of before goes.
    if (this.cipher) await rm(this.file, { force: true });
  }

  /** What to write, and where: plain JSON, or encrypted once sealed. */
  private encoded(): { target: string; data: string | Buffer } {
    const json = JSON.stringify(this.serialize(this.value));
    return this.cipher
      ? { target: this.sealedFile, data: this.cipher.encrypt(json) }
      : { target: this.file, data: json };
  }
}
