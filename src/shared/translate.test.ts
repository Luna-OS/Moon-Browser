import { describe, expect, it } from "vitest";
import { isTranslated, offersTranslation, translateUrl } from "./translate";

describe("translating a page", () => {
  it("goes through Google Translate in the interface's language", () => {
    expect(translateUrl("https://moon.example/a?b=1", "de")).toBe(
      "https://translate.google.com/translate?sl=auto&tl=de&u=https%3A%2F%2Fmoon.example%2Fa%3Fb%3D1",
    );
    expect(translateUrl("https://x.example/", "zh")).toContain("tl=zh-CN");
  });

  it("is offered only for web pages in another language", () => {
    expect(offersTranslation("https://moon.example/", "en-US", "de")).toBe(true);
    expect(offersTranslation("https://moon.example/", "de-DE", "de")).toBe(false);
    expect(offersTranslation("https://moon.example/", "", "de")).toBe(false);
    expect(offersTranslation("https://moon.example/", "x-klingon", "de")).toBe(false);
    expect(offersTranslation("moon://settings/", "en", "de")).toBe(false);
    expect(offersTranslation("https://moon-example.translate.goog/", "en", "de")).toBe(false);
  });

  it("knows a page shown through Google Translate", () => {
    expect(isTranslated("https://www-example-com.translate.goog/a")).toBe(true);
    expect(isTranslated("https://example.com/")).toBe(false);
  });
});
