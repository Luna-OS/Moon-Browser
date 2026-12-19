import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
    const aside = readdirSync(dirname(file)).filter((f) => f.includes(".unreadable-"));
    expect(aside).toHaveLength(1);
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
