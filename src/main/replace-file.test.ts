import type * as Fs from "node:fs";
import type * as FsPromises from "node:fs/promises";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How often the next renames fail, as when a virus scanner holds the file. */
const held = vi.hoisted(() => ({ times: 0, code: "EPERM", tries: 0 }));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return { ...fs, renameSync: (a: string, b: string) => (refuse(), fs.renameSync(a, b)) };
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof FsPromises>();
  return { ...fs, rename: async (a: string, b: string) => (refuse(), fs.rename(a, b)) };
});

function refuse(): void {
  held.tries++;
  if (held.times-- > 0) throw Object.assign(new Error("held open"), { code: held.code });
}

const { replaceFile, replaceFileSync } = await import("./replace-file");
const { JsonStore } = await import("./store");

const platform = process.platform;
const setPlatform = (value: string) => Object.defineProperty(process, "platform", { value });

describe("replacing a file another program holds open", () => {
  let tmp = "";
  let target = "";

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "moon-replace-"));
    [tmp, target] = [join(dir, "new"), join(dir, "value.json")];
    writeFileSync(tmp, "2");
    writeFileSync(target, "1");
    Object.assign(held, { times: 0, code: "EPERM", tries: 0 });
    setPlatform("win32");
  });
  afterEach(() => void setPlatform(platform));

  it("waits until they let go", async () => {
    held.times = 3;
    await replaceFile(tmp, target);
    expect(readFileSync(target, "utf8")).toBe("2");
    expect(held.tries).toBe(4);

    writeFileSync(tmp, "3");
    held.times = 3;
    replaceFileSync(tmp, target);
    expect(readFileSync(target, "utf8")).toBe("3");
  });

  it("gives up in the end, and at once on any other error", async () => {
    held.times = 100;
    expect(() => replaceFileSync(tmp, target)).toThrow("held open");
    Object.assign(held, { times: 1, code: "ENOSPC", tries: 0 });
    await expect(replaceFile(tmp, target)).rejects.toThrow("held open");
    expect(held.tries).toBe(1);
    // Elsewhere the same code means "not allowed", now and later.
    setPlatform("linux");
    Object.assign(held, { times: 1, code: "EPERM", tries: 0 });
    expect(() => replaceFileSync(tmp, target)).toThrow("held open");
    expect(held.tries).toBe(1);
    expect(readFileSync(target, "utf8")).toBe("1");
  });

  it("a store's change survives a write that failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = JsonStore.load(target, (raw) => (typeof raw === "number" ? raw : 0), {
      delay: 0,
    });
    Object.assign(held, { times: 1, code: "ENOSPC" });
    store.set(5);
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(readFileSync(target, "utf8")).toBe("1");
    // Quitting writes what didn't make it…
    store.flush();
    expect(readFileSync(target, "utf8")).toBe("5");
    // …and nothing when all is written.
    held.tries = 0;
    store.flush();
    expect(held.tries).toBe(0);
    vi.restoreAllMocks();
  });
});
