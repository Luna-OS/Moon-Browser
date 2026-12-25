import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { parseHiddenElements } from "@shared/hidden-elements";
import { PICKER_SCRIPT } from "./element-picker";
import { HiddenElements, pickerScript } from "./hide-element";
import { JsonStore } from "./store";

const make = () => {
  const file = join(mkdtempSync(join(tmpdir(), "moon-hidden-")), "hidden.json");
  const store = JsonStore.load(file, parseHiddenElements);
  return { store, hidden: new HiddenElements(store) };
};

describe("hidden parts of websites", () => {
  it("belong to their site, each once", () => {
    const { store, hidden } = make();
    expect(hidden.add("a.example", "#ad", false)).toBe(true);
    expect(hidden.add("a.example", "#ad", false)).toBe(true);
    expect(hidden.add("a.example", ".x { } body", false)).toBe(false);
    expect(hidden.list("a.example", false)).toEqual(["#ad"]);
    expect(hidden.list("b.example", false)).toEqual([]);
    expect(hidden.list("constructor", false)).toEqual([]);
    hidden.clear("a.example", false);
    expect(store.get()).toEqual({});
  });

  it("in a private window are never written down", () => {
    const { store, hidden } = make();
    hidden.add("a.example", "#ad", false);
    hidden.add("a.example", "#secret", true);
    expect(hidden.list("a.example", true)).toEqual(["#ad", "#secret"]);
    expect(hidden.list("a.example", false)).toEqual(["#ad"]);
    expect(JSON.stringify(store.get())).not.toContain("secret");
    hidden.forgetPrivate();
    expect(hidden.list("a.example", true)).toEqual(["#ad"]);
  });

  it("are chosen by a script that can be run as it is", () => {
    const script = pickerScript(
      { hint: '"</script>', larger: "+", smaller: "-", hide: "Hide", cancel: "Cancel" },
      { x: 1, y: 2 },
    );
    expect(() => new Script(script)).not.toThrow();
  });

  it("are chosen the same way on Android", () => {
    const kotlin = readFileSync(
      `${process.cwd()}/android/app/src/main/java/io/lunaos/luma/core/HideElement.kt`,
      "utf8",
    );
    const copy = /const val PICKER = """([\s\S]*?)"""/.exec(kotlin)?.[1];
    expect(copy).toBe(PICKER_SCRIPT);
  });
});
