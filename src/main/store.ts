import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { readFileSettledSync, replaceFile, replaceFileSync } from "./replace-file";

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
/** How old a spare copy gets before the next start makes a new one. */
const SPARE_AGE = 24 * 60 * 60 * 1000;

interface StoreOptions<T> {
  serialize?: (value: T) => unknown;
  delay?: number;
  /** Keeps a copy from the last days, for when the file gets damaged. */
  spare?: boolean;
}

/**
 * A value kept in a JSON file. Reads happen once at start-up; writes are
 * debounced and atomic (a temporary file renamed over the old one), so a
 * crash in the middle of a write never leaves a half-written profile.
 *
 * A sealed store (see seal) is kept encrypted, in `<file>.enc`: what is in
 * it (the history, the open tabs) is nobody's business who gets hold of
 * the profile folder.
 *
 * A file that can't be read (damaged, held by another program, the keyring
 * said no) is never written over: it stays, and a copy of it is put aside
 * before the first write.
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
  /** Files that are there but couldn't be read. */
  private readonly unread = new Set<string>();

  private constructor(
    private readonly file: string,
    private value: T,
    private readonly parse: (raw: unknown) => T,
    private readonly serialize: (value: T) => unknown,
    private readonly delay: number,
    private readonly spare: boolean,
  ) {}

  /** Where a sealed store keeps its encrypted value. */
  get sealedFile(): string {
    return `${this.file}.enc`;
  }

  /**
   * From now on the value is kept encrypted with `cipher`. An encrypted
   * file there is read (it wins over a plain one); a plain one from before
   * is encrypted at the next write and then removed. Without a cipher (a
   * Linux session without a keyring) the store stays as it was. A keyring
   * that says no (the Mac's question answered with "Deny") changes nothing
   * in the files: the next start has everything back.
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
      const raw = this.read(sealed, (data) => cipher.decrypt(data));
      if (raw !== undefined) this.value = this.parse(raw);
    }
    // The plain file of before: written encrypted soon, then gone.
    if (existsSync(this.file)) this.changed();
  }

  static load<T>(
    file: string,
    parse: (raw: unknown) => T,
    options: StoreOptions<T> = {},
  ): JsonStore<T> {
    const store = new JsonStore(
      file,
      parse(undefined),
      parse,
      options.serialize ?? ((v) => v),
      options.delay ?? 1000,
      options.spare ?? false,
    );
    if (existsSync(file)) {
      const raw = store.read(file, (data) => data.toString("utf8"));
      if (raw !== undefined) store.value = parse(raw);
    }
    return store;
  }

  /**
   * What is in `file`, or in its spare copy when the file can't be read;
   * undefined when neither can.
   */
  private read(file: string, open: (data: Buffer) => string): unknown {
    const spare = `${file}.bak`;
    try {
      const raw: unknown = JSON.parse(open(readFileSettledSync(file)));
      if (this.spare) this.keepSpare(file, spare);
      return raw;
    } catch (err) {
      console.warn(`[store] ${file} can't be read:`, err);
      this.unread.add(file);
    }
    if (!this.spare || !existsSync(spare)) return undefined;
    try {
      const raw: unknown = JSON.parse(open(readFileSettledSync(spare)));
      console.warn(`[store] ${spare} is used instead`);
      this.changed();
      return raw;
    } catch {
      return undefined;
    }
  }

  private keepSpare(file: string, spare: string): void {
    try {
      if (existsSync(spare) && Date.now() - statSync(spare).mtimeMs < SPARE_AGE) return;
      const tmp = `${spare}.tmp`;
      copyFileSync(file, tmp);
      replaceFileSync(tmp, spare);
    } catch (err) {
      console.warn(`[store] no spare copy of ${file}:`, err);
    }
  }

  /** Before `target` is written over for the first time: what couldn't be read is kept. */
  private keepUnread(target: string): void {
    if (!this.unread.has(target)) return;
    if (existsSync(target)) copyFileSync(target, `${target}.unreadable-${Date.now()}`);
    this.unread.delete(target);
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
      this.keepUnread(target);
      // Not the name a write under way uses.
      const tmp = `${target}.last.tmp`;
      writeFileSync(tmp, data, { mode: 0o600 });
      replaceFileSync(tmp, target);
      this.savedRevision = this.revision;
      if (this.cipher) for (const file of this.plainFiles) rmSync(file, { force: true });
    } catch (err) {
      console.warn(`[store] could not save ${this.file}:`, err);
    }
  }

  private async writeAsync(): Promise<void> {
    mkdirSync(dirname(this.file), { recursive: true });
    const revision = this.revision;
    const { target, data } = this.encoded();
    this.keepUnread(target);
    const tmp = `${target}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await replaceFile(tmp, target);
    this.savedRevision = Math.max(this.savedRevision, revision);
    // Encrypted now: the plain file of before goes.
    if (this.cipher) for (const file of this.plainFiles) await rm(file, { force: true });
  }

  private get plainFiles(): string[] {
    return this.spare ? [this.file, `${this.file}.bak`] : [this.file];
  }

  /** What to write, and where: plain JSON, or encrypted once sealed. */
  private encoded(): { target: string; data: string | Buffer } {
    const json = JSON.stringify(this.serialize(this.value));
    return this.cipher
      ? { target: this.sealedFile, data: this.cipher.encrypt(json) }
      : { target: this.file, data: json };
  }
}
