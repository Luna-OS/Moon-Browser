import type * as Fs from "node:fs";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  dir: "",
  /** The key store says no. */
  refused: false,
  /** Another program holds the passwords file open. */
  held: false,
}));

vi.mock("electron", () => ({
  app: { getPath: () => state.dir, getAppPath: () => process.cwd(), isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (text: string) => {
      if (state.refused) throw new Error("refused");
      return Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`);
    },
    decryptString: (data: Buffer) => {
      if (state.refused) throw new Error("refused");
      return Buffer.from(data.toString().replace("sealed:", ""), "base64").toString();
    },
  },
}));
vi.mock("./paths", () => ({ profilePath: (...parts: string[]) => join(state.dir, ...parts) }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    renameSync: (a: string, b: string) => {
      if (state.held) throw Object.assign(new Error("held open"), { code: "EPERM" });
      fs.renameSync(a, b);
    },
  };
});

const { PasswordStore } = await import("./passwords");

const login = (username: string) => ({
  origin: "https://example.com",
  username,
  password: "correct horse",
});
const names = () => new PasswordStore().all().map((l) => l.username);

describe("the saved passwords' file", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.assign(state, {
      dir: mkdtempSync(join(tmpdir(), "moon-passwords-")),
      refused: false,
      held: false,
    });
    new PasswordStore().add([login("luna")]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps its passwords, encrypted", () => {
    expect(names()).toEqual(["luna"]);
    expect(readFileSync(join(state.dir, "passwords.bin"), "utf8")).not.toContain("horse");
  });

  it("stays when another program holds it open, and gets the change later", () => {
    const store = new PasswordStore();
    state.held = true;
    store.add([login("sol")]);
    expect(names()).toEqual(["luna"]);
    expect(store.status()).toEqual({ count: 2, persistent: true });
    state.held = false;
    vi.advanceTimersByTime(10_000);
    expect(names().sort()).toEqual(["luna", "sol"]);
  });

  it("stays when the key store refuses to encrypt", () => {
    const store = new PasswordStore();
    expect(store.status().count).toBe(1);
    state.refused = true;
    store.add([login("sol")]);
    expect(store.status()).toEqual({ count: 2, persistent: false });
    state.refused = false;
    expect(names()).toEqual(["luna"]);
  });

  it("is there again after a start on which it couldn't be opened", () => {
    state.refused = true;
    expect(names()).toEqual([]);
    state.refused = false;
    expect(names()).toEqual(["luna"]);
  });

  it("is put aside, not overwritten, when it can't be opened and there is a new one", () => {
    writeFileSync(join(state.dir, "passwords.bin"), "from another computer");
    new PasswordStore().add([login("sol")]);
    expect(names()).toEqual(["sol"]);
    const aside = readdirSync(state.dir).find((f) => f.includes("unreadable")) ?? "";
    expect(readFileSync(join(state.dir, aside), "utf8")).toBe("from another computer");
    expect(existsSync(join(state.dir, "passwords.bin.tmp"))).toBe(false);
  });
});
