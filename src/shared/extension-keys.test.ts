import { describe, expect, it } from "vitest";
import {
  assignKeys,
  extensionCommands,
  isReserved,
  keysLabel,
  keysOf,
  normalizeKeys,
} from "./extension-keys";

const press = (key: string, mods: string, code?: string) => ({
  key,
  code,
  control: mods.includes("c"),
  meta: mods.includes("m"),
  alt: mods.includes("a"),
  shift: mods.includes("s"),
});

describe("the keys of extensions", () => {
  it("reads shortcuts as a manifest writes them", () => {
    expect(normalizeKeys("Ctrl+Shift+Y", "win32")).toBe("Ctrl+Shift+Y");
    expect(normalizeKeys("Shift+Ctrl+Y", "linux")).toBe("Ctrl+Shift+Y");
    expect(normalizeKeys("Alt+Period", "linux")).toBe("Alt+Period");
    // Ctrl means Cmd on a Mac, and MacCtrl the key called Control.
    expect(normalizeKeys("Ctrl+Shift+Y", "darwin")).toBe("Command+Shift+Y");
    expect(normalizeKeys("MacCtrl+Shift+Y", "darwin")).toBe("MacCtrl+Shift+Y");
  });

  it("refuses what can't be a shortcut", () => {
    for (const bad of [
      "Y",
      "Shift+Y",
      "Ctrl",
      "Ctrl+Alt+Y",
      "Ctrl+Y+X",
      "Ctrl+Foo",
      "Command+Y",
      "MediaPlayPause",
      "Ctrl+constructor",
      "",
      7,
      null,
    ])
      expect(normalizeKeys(bad, "win32"), String(bad)).toBe("");
  });

  it("knows a key press by what it types, or by its place", () => {
    expect(keysOf(press("Y", "cs", "KeyY"), "win32")).toBe("Ctrl+Shift+Y");
    // A German keyboard: Z and Y are swapped, and the printed letter counts.
    expect(keysOf(press("y", "a", "KeyZ"), "win32")).toBe("Alt+Y");
    expect(keysOf(press("!", "cs", "Digit1"), "linux")).toBe("Ctrl+Shift+1");
    expect(keysOf(press("н", "a", "KeyY"), "linux")).toBe("Alt+Y");
    expect(keysOf(press("¥", "a", "KeyY"), "darwin")).toBe("Alt+Y");
    expect(keysOf(press("ArrowUp", "as"), "linux")).toBe("Alt+Shift+Up");
    expect(keysOf(press("Shift", "cs", "ShiftLeft"), "linux")).toBe("");
    expect(keysOf(press("y", "", "KeyY"), "linux")).toBe("");
    // AltGr, and the Windows key.
    expect(keysOf(press("@", "ca", "KeyQ"), "win32")).toBe("");
    expect(keysOf(press("y", "mc", "KeyY"), "win32")).toBe("");
  });

  it("keeps Luma's and the system's keys", () => {
    for (const own of ["Ctrl+T", "Ctrl+Shift+P", "Ctrl+C", "Ctrl+1", "Alt+Left", "Ctrl+Shift+Z"])
      expect(isReserved(own, "win32"), own).toBe(true);
    for (const free of ["Ctrl+Shift+Y", "Alt+Shift+N", "Ctrl+Shift+L", "Ctrl+Shift+X"])
      expect(isReserved(free, "win32"), free).toBe(false);
    for (const own of ["Command+T", "Command+H", "Command+M", "Command+V", "Alt+Command+U"])
      expect(isReserved(normalizeKeys(own, "darwin"), "darwin"), own).toBe(true);
    expect(isReserved("Command+Shift+Y", "darwin")).toBe(false);
  });

  it("writes them for people", () => {
    expect(keysLabel("Ctrl+Shift+Y", "win32")).toBe("Ctrl+Shift+Y");
    expect(keysLabel("Command+Shift+Y", "darwin")).toBe("⇧⌘Y");
    expect(keysLabel("MacCtrl+Alt+Up", "darwin")).toBe("⌃⌥↑");
    expect(keysLabel("", "win32")).toBe("");
  });

  it("takes the commands from the manifest, for this platform", () => {
    const manifest = {
      commands: {
        _execute_action: { suggested_key: { default: "Ctrl+Shift+Y", mac: "MacCtrl+Shift+Y" } },
        fill: { suggested_key: "Alt+Shift+F", description: "Fill in" },
        none: { description: "Nothing yet" },
      },
    };
    expect(extensionCommands(manifest, "win32")).toEqual([
      { name: "_execute_action", description: "", suggested: "Ctrl+Shift+Y" },
      { name: "fill", description: "Fill in", suggested: "Alt+Shift+F" },
      { name: "none", description: "Nothing yet", suggested: "" },
    ]);
    expect(extensionCommands(manifest, "darwin")[0].suggested).toBe("MacCtrl+Shift+Y");
    for (const commands of [undefined, null, [], "x"])
      expect(extensionCommands({ commands }, "linux")).toEqual([]);
  });

  it("gives each key to one command: chosen ones first, Luma's never", () => {
    const command = (name: string, suggested: string) => ({ name, description: "", suggested });
    const list = [
      { id: "a", commands: [command("one", "Ctrl+Shift+Y"), command("tab", "Ctrl+T")] },
      { id: "b", commands: [command("two", "Ctrl+Shift+Y"), command("three", "Alt+Shift+N")] },
    ];
    const plain = assignKeys(list, {}, "win32");
    expect([...plain]).toEqual([
      ["Ctrl+Shift+Y", { id: "a", name: "one" }],
      ["Alt+Shift+N", { id: "b", name: "three" }],
    ]);
    const chosen = assignKeys(list, { b: { two: "Ctrl+Shift+Y", three: "" } }, "win32");
    expect([...chosen]).toEqual([["Ctrl+Shift+Y", { id: "b", name: "two" }]]);
  });

  it("gives an extension at most four of the keys it suggests", () => {
    const commands = ["1", "2", "3", "4", "5"].map((n) => ({
      name: n,
      description: "",
      suggested: `Alt+Shift+${n}`,
    }));
    expect(assignKeys([{ id: "a", commands }], {}, "linux").size).toBe(4);
    expect(assignKeys([{ id: "a", commands }], { a: { "5": "Alt+Shift+5" } }, "linux").size).toBe(
      5,
    );
  });
});
