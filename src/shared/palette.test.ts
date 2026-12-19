import { describe, expect, it } from "vitest";
import { paletteFilter, paletteScore } from "./palette";
import { shortcutFor } from "./shortcuts";

describe("command palette", () => {
  it("prefers whole words, then word starts, then letters in order", () => {
    const exact = paletteScore("history", "history");
    const start = paletteScore("hist", "history");
    const word = paletteScore("tab", "new tab");
    const inside = paletteScore("ab", "new tab");
    const letters = paletteScore("nwt", "new tab");
    expect(exact).toBeGreaterThan(start);
    expect(start).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(letters);
    expect(letters).toBeGreaterThan(0);
    expect(paletteScore("xyz", "new tab")).toBe(0);
  });

  it("needs every word, ignores case and accents", () => {
    expect(paletteScore("new win", "New private window")).toBeGreaterThan(0);
    expect(paletteScore("new zebra", "New private window")).toBe(0);
    expect(paletteScore("uber", "Über Luma")).toBeGreaterThan(0);
    expect(paletteScore("", "anything")).toBe(1);
  });

  it("orders by the best of an item's texts, ties as they came", () => {
    const tabs = [
      { title: "Mail", url: "https://mail.example.com" },
      { title: "GitHub", url: "https://github.com" },
      { title: "Docs on GitHub", url: "https://docs.example.com" },
    ];
    const found = paletteFilter(tabs, "github", (t) => [t.title, t.url]);
    expect(found.map((t) => t.title)).toEqual(["GitHub", "Docs on GitHub"]);
    expect(paletteFilter(tabs, "", (t) => [t.title])).toHaveLength(3);
  });

  it("opens with Ctrl+Shift+P, its tab search with Ctrl+Shift+E", () => {
    const key = (key: string, mac = false) =>
      shortcutFor(
        { type: "keyDown", key, control: !mac, meta: mac, shift: true, alt: false },
        mac ? "darwin" : "win32",
      );
    expect(key("P")).toEqual({ type: "palette", mode: "all" });
    expect(key("E")).toEqual({ type: "palette", mode: "tabs" });
    expect(key("P", true)).toEqual({ type: "palette", mode: "all" });
    expect(key("E", true)).toEqual({ type: "palette", mode: "tabs" });
  });
});
