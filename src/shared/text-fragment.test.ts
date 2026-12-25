import { describe, expect, it } from "vitest";
import { textFragmentUrl } from "./text-fragment";

const page = "https://news.example/story?id=7";

describe("a link to a passage", () => {
  it("carries a short passage whole", () => {
    expect(textFragmentUrl(page, "  the  quick brown fox ")).toBe(
      `${page}#:~:text=the%20quick%20brown%20fox`,
    );
  });

  it("escapes what has a meaning in the link", () => {
    expect(textFragmentUrl(page, "well-known, A&B")).toBe(
      `${page}#:~:text=well%2Dknown%2C%20A%26B`,
    );
  });

  it("names the first and last words of a long passage", () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ");
    expect(textFragmentUrl(page, words)).toBe(
      `${page}#:~:text=w0%20w1%20w2%20w3%20w4,w55%20w56%20w57%20w58%20w59`,
    );
  });

  it("reaches from one paragraph into another", () => {
    expect(textFragmentUrl(page, "One title\n\nand its text")).toBe(
      `${page}#:~:text=One%20title,and%20its%20text`,
    );
  });

  it("keeps the page's own fragment, and replaces an older text link", () => {
    expect(textFragmentUrl(`${page}#top:~:text=old`, "new")).toBe(`${page}#top:~:text=new`);
    expect(textFragmentUrl(page, " \n ")).toBe(page);
  });
});
