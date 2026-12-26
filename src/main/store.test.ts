import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonStore, type StoreCipher } from "./store";

const saved = async (file: string) => {
  await vi.waitFor(() => expect(existsSync(file)).toBe(true));
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
};

describe("a JSON store", () => {
  afterEach(() => vi.useRealTimers());

  it("writes a change once things are quiet", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const file = join(mkdtempSync(join(tmpdir(), "moon-store-")), "value.json");
    const store = JsonStore.load(file, (raw) => (typeof raw === "number" ? raw : 0));
    store.set(1);
    vi.advanceTimersByTime(900);
    store.set(2);
    vi.advanceTimersByTime(900);
    expect(existsSync(file)).toBe(false);
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
    expect(await saved(file)).toBe(2);
  });

  it("doesn't put a write off forever while changes keep coming", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const file = join(mkdtempSync(join(tmpdir(), "moon-store-")), "value.json");
    const store = JsonStore.load(file, (raw) => (typeof raw === "number" ? raw : 0));
    // A change every half second, as from a page whose title ticks.
    for (let i = 1; i <= 20; i++) {
      store.set(i);
      vi.advanceTimersByTime(500);
    }
    vi.useRealTimers();
    expect(await saved(file)).toBeGreaterThanOrEqual(19);
  });
});

describe("a store whose file can't be read", () => {
  const parse = (raw: unknown) => (Array.isArray(raw) ? (raw as string[]) : []);
  const dir = () => mkdtempSync(join(tmpdir(), "moon-damaged-"));
  const asideIn = (folder: string) => readdirSync(folder).filter((f) => f.includes(".unreadable-"));

  it("keeps a copy of a damaged file before writing over it", () => {
    const file = join(dir(), "downloads.json");
    writeFileSync(file, '["https://half.exam');
    const store = JsonStore.load(file, parse);
    expect(store.get()).toEqual([]);
    store.set(["https://new.example"]);
    store.flush();
    const [aside] = asideIn(dirname(file));
    expect(readFileSync(join(dirname(file), aside), "utf8")).toBe('["https://half.exam');
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(["https://new.example"]);
    // Only once: the file is Luma's again.
    store.set([]);
    store.flush();
    expect(asideIn(dirname(file))).toHaveLength(1);
  });

  it("goes on with the spare copy of the last start", () => {
    const file = join(dir(), "bookmarks.json");
    writeFileSync(file, JSON.stringify(["https://kept.example"]));
    JsonStore.load(file, parse, { spare: true });
    expect(existsSync(`${file}.bak`)).toBe(true);
    writeFileSync(file, "\0\0\0\0"); // what a power cut leaves behind
    const store = JsonStore.load(file, parse, { spare: true });
    expect(store.get()).toEqual(["https://kept.example"]);
    store.flush();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(["https://kept.example"]);
  });

  it("makes no spare copy where nobody asked for one", () => {
    const file = join(dir(), "history.json");
    writeFileSync(file, "[]");
    JsonStore.load(file, parse);
    expect(readdirSync(dirname(file))).toEqual(["history.json"]);
  });
});

describe("a sealed store", () => {
  /** A stand-in for the keyring: AES-GCM with a key of its own. */
  const cipher = (key = randomBytes(32)): StoreCipher => ({
    encrypt(text) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    decrypt(data) {
      const d = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      d.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString("utf8");
    },
  });
  const parse = (raw: unknown) => (Array.isArray(raw) ? (raw as string[]) : []);
  const dir = () => mkdtempSync(join(tmpdir(), "moon-sealed-"));

  it("keeps its value encrypted, never in plain text", () => {
    const file = join(dir(), "history.json");
    const key = cipher();
    const store = JsonStore.load(file, parse);
    store.seal(key);
    store.set(["https://secret.example/diary"]);
    store.flush();
    expect(existsSync(file)).toBe(false);
    const bytes = readFileSync(`${file}.enc`);
    expect(bytes.toString("latin1")).not.toContain("secret.example");
    // Read back with the same key, as at the next start.
    const again = JsonStore.load(file, parse);
    again.seal(key);
    expect(again.get()).toEqual(["https://secret.example/diary"]);
  });

  it("takes the plain file of before over, encrypts it and removes it", async () => {
    const file = join(dir(), "session.json");
    writeFileSync(file, JSON.stringify(["https://tab.example"]));
    const store = JsonStore.load(file, parse);
    store.seal(cipher());
    expect(store.get()).toEqual(["https://tab.example"]);
    await vi.waitFor(() => expect(existsSync(file)).toBe(false), { timeout: 4000 });
    expect(existsSync(`${file}.enc`)).toBe(true);
  });

  it("sets aside what another key wrote, without losing it", () => {
    const file = join(dir(), "bookmarks.json");
    const first = JsonStore.load(file, parse);
    first.seal(cipher());
    first.set(["https://kept.example"]);
    first.flush();
    const other = JsonStore.load(file, parse);
    other.seal(cipher()); // a new keyring: can't open it
    expect(other.get()).toEqual([]);
    const aside = () => readdirSync(dirname(file)).filter((f) => f.includes(".unreadable-"));
    // Nothing is touched while there is nothing new to save…
    other.flush();
    expect(aside()).toHaveLength(0);
    // …and a copy is kept once there is.
    other.set(["https://new.example"]);
    other.flush();
    expect(aside()).toHaveLength(1);
  });

  it("takes the spare copy with it when it encrypts", () => {
    const file = join(dir(), "bookmarks.json");
    const key = cipher();
    writeFileSync(file, JSON.stringify(["https://kept.example"]));
    const first = JsonStore.load(file, parse, { spare: true });
    first.seal(key);
    first.flush();
    // Nothing is left that anyone could read.
    expect(readdirSync(dirname(file))).toEqual(["bookmarks.json.enc"]);
    const second = JsonStore.load(file, parse, { spare: true });
    second.seal(key);
    writeFileSync(`${file}.enc`, "damaged");
    const third = JsonStore.load(file, parse, { spare: true });
    third.seal(key);
    expect(third.get()).toEqual(["https://kept.example"]);
    for (const name of readdirSync(dirname(file)))
      expect(readFileSync(join(dirname(file), name)).toString("latin1")).not.toContain("kept.ex");
  });

  it("changes nothing while the keyring says no", () => {
    const file = join(dir(), "bookmarks.json");
    const key = cipher();
    const first = JsonStore.load(file, parse);
    first.seal(key);
    first.set(["https://kept.example"]);
    first.flush();
    const no = () => {
      throw new Error("denied");
    };
    const denied = JsonStore.load(file, parse);
    denied.seal({ encrypt: no, decrypt: no });
    denied.set(["https://lost.example"]);
    denied.flush();
    const again = JsonStore.load(file, parse);
    again.seal(key);
    expect(again.get()).toEqual(["https://kept.example"]);
  });

  /** A run without the keyring, between two with it. */
  const lockedOut = (merge?: (kept: string[], since: string[]) => string[]) => {
    const file = join(dir(), "session.json");
    const key = cipher();
    const first = JsonStore.load(file, parse, { merge });
    first.seal(key);
    first.set(["https://kept.example"]);
    first.flush();
    utimesSync(`${file}.enc`, new Date(1000), new Date(1000));
    const denied = JsonStore.load(file, parse, { merge });
    denied.seal(null);
    expect(denied.get()).toEqual([]);
    denied.set(["https://since.example"]);
    denied.flush();
    return { file, key, denied };
  };

  it("has both back after a run the keyring wasn't there for", () => {
    const merge = (kept: string[], since: string[]) => [...kept, ...since];
    const { file, key } = lockedOut(merge);
    const again = JsonStore.load(file, parse, { merge });
    again.seal(key);
    expect(again.get()).toEqual(["https://kept.example", "https://since.example"]);
    again.flush();
    // One encrypted file again, with all of it.
    expect(readdirSync(dirname(file))).toEqual(["session.json.enc"]);
    const later = JsonStore.load(file, parse, { merge });
    later.seal(key);
    expect(later.get()).toHaveLength(2);
  });

  it("deletes every copy of what the person wants gone", () => {
    const { file, key, denied } = lockedOut();
    for (const name of [".bak", ".enc.bak", ".enc.unreadable-17", ".unreadable-18"])
      writeFileSync(file + name, "old");
    writeFileSync(join(dirname(file), "session.jsonx"), "another file");
    denied.set([]);
    denied.forgetCopies();
    denied.flush();
    expect(readdirSync(dirname(file)).sort()).toEqual(["session.json", "session.jsonx"]);
    // With the keyring, the encrypted file is the store itself and stays.
    const again = JsonStore.load(file, parse);
    again.seal(key);
    again.set(["https://new.example"]);
    again.flush();
    again.forgetCopies();
    expect(readdirSync(dirname(file)).sort()).toEqual(["session.json.enc", "session.jsonx"]);
  });

  it("stays plain where the system has no keyring", () => {
    const file = join(dir(), "searches.json");
    const store = JsonStore.load(file, parse);
    store.seal(null);
    store.set(["moon"]);
    store.flush();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(["moon"]);
    expect(existsSync(`${file}.enc`)).toBe(false);
  });
});
