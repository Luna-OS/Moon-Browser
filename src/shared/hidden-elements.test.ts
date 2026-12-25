import { describe, expect, it } from "vitest";
import { hiddenCss, parseHiddenElements, safeSelector } from "./hidden-elements";

describe("selectors of hidden elements", () => {
  it("takes what the picker writes", () => {
    for (const s of [
      "#cookie-bar",
      "div.banner.sticky",
      "main > section:nth-of-type(3) > div.promo",
      'aside[aria-label="Deals, {today} only"]',
      "#\\31 23",
      ".md\\:flex",
      ".w-\\[10px\\]",
    ])
      expect(safeSelector(s), s).toBe(s);
  });

  it("refuses anything that could be more than a selector", () => {
    for (const s of [
      "a { } body",
      "a } body { color: red",
      "@import url(x)",
      "a, body",
      "a /* x */",
      'a[title="x]',
      "a\nb",
      "a\\",
      "body",
      "html",
      "*",
      "",
      "x".repeat(1001),
      7,
      null,
    ])
      expect(safeSelector(s), String(s)).toBeNull();
  });

  it("reads back only what is well-formed", () => {
    expect(
      parseHiddenElements({
        "a.example": ["#x", "#x", "a, body", 3],
        "b.example": ["body"],
        "c.example": "x",
      }),
    ).toEqual({ "a.example": ["#x"] });
    expect(parseHiddenElements([1])).toEqual({});
    expect(parseHiddenElements(undefined)).toEqual({});
  });

  it("writes one rule for each", () => {
    expect(hiddenCss(["#a", ".b"])).toBe(
      "#a { display: none !important; }\n.b { display: none !important; }",
    );
  });
});
