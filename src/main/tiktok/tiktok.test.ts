import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { defaultSettings, mergeSettings } from "@shared/settings";
import { isTikTok, isTikTokTheme, TIKTOK_THEMES, tiktokPrefs } from "@shared/tiktok";
import { tiktokScript } from "./page";
import { TIKTOK_CSS } from "./theme";

describe("MoonTok", () => {
  it("is only for TikTok and its subdomains, over HTTPS", () => {
    expect(isTikTok("https://www.tiktok.com/foryou")).toBe(true);
    expect(isTikTok("https://tiktok.com/@someone/video/1")).toBe(true);
    expect(isTikTok("https://m.tiktok.com/")).toBe(true);
    expect(isTikTok("http://www.tiktok.com/")).toBe(false);
    expect(isTikTok("https://tiktok.com.example.com/")).toBe(false);
    expect(isTikTok("https://nottiktok.com/")).toBe(false);
    expect(isTikTok("https://example.com/?tiktok.com")).toBe(false);
    expect(isTikTok("not a url")).toBe(false);
  });

  it("has its four themes, each a set of CSS variables", () => {
    expect(TIKTOK_THEMES).toEqual(["moon", "amoled", "light", "original"]);
    for (const theme of ["moon", "amoled", "light"])
      expect(TIKTOK_CSS).toContain(`html[data-moontok="${theme}"] {`);
    // Original sets no colours, so TikTok keeps its own.
    expect(TIKTOK_CSS).not.toContain('html[data-moontok="original"] {');
    // Moon is MoonTube's night and lavender.
    expect(TIKTOK_CSS).toContain("--mt-bg: #0d0a23");
    expect(TIKTOK_CSS).toContain("--mt-accent-text: #b9aefb");
    // TikTok's tokens under all three of their names.
    expect(TIKTOK_CSS).toContain("--ui-shape-primary: var(--mt-accent) !important");
    expect(TIKTOK_CSS).toContain("--tux-v2-color-ui-shape-primary: var(--mt-accent) !important");
    expect(TIKTOK_CSS).toContain("--tux-colorPrimary: var(--mt-accent) !important");
  });

  it("holds on to TikTok's stable hooks, each choice on its own switch", () => {
    for (const hook of [
      '[data-e2e="side-nav-utilities-get-app"]',
      '[data-e2e="side-nav-utilities-get-coin"]',
      '[data-e2e="anchoring-ambient"]',
      '[data-e2e="user-post-item"]',
    ])
      expect(TIKTOK_CSS).toContain(hook);
    for (const flag of [
      "calm",
      "hide-app",
      "hide-banners",
      "hide-coins",
      "hide-suggestions",
      "wide",
    ])
      expect(TIKTOK_CSS).toContain(`html[data-moontok-${flag}]`);
    expect(TIKTOK_CSS).toContain("content-visibility: auto");
    // Live's gift panel is a feature, not an advert.
    expect(TIKTOK_CSS).not.toMatch(/\[[^\]]*gift/i);
  });

  it("never hides a box that holds the post's video or picture", () => {
    for (const rule of TIKTOK_CSS.split("}")) {
      if (!rule.includes("display: none") || !/ambient|blur|banner/i.test(rule)) continue;
      expect(rule).toContain(":not(:has(video, canvas");
    }
  });

  it("is on by default and keeps only themes it knows", () => {
    const d = defaultSettings("win32");
    expect(d.tiktokMod).toBe(true);
    expect(d.tiktokTheme).toBe("moon");
    expect(mergeSettings(d, { tiktokTheme: "neon" as never }, "win32").tiktokTheme).toBe("moon");
    expect(mergeSettings(d, { tiktokTheme: "amoled" }, "win32").tiktokTheme).toBe("amoled");
    expect(isTikTokTheme("light")).toBe(true);
    expect(isTikTokTheme("x")).toBe(false);
  });

  it("gives the page script the settings, and runs on its own", () => {
    const prefs = tiktokPrefs(defaultSettings("win32"));
    const script = tiktokScript(prefs);
    expect(script).toContain('"theme":"moon"');
    expect(script).toContain('"Clean Light"');
    // A self-contained expression: it parses without anything around it.
    expect(() => new Script(script)).not.toThrow();
    expect(() => new Script(tiktokScript(null))).not.toThrow();
  });
});
