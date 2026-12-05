import { describe, expect, it } from "vitest";
import { addSearch, MAX_SEARCHES, parseSearches, querySearches } from "./search-history";

const ddg = (q: string) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;

describe("search history", () => {
  it("adds searches in front and merges a repeat within a minute", () => {
    let list = addSearch([], { query: " luma ", engine: "DuckDuckGo", url: ddg("luma") }, 1000);
    expect(list).toEqual([{ query: "luma", engine: "DuckDuckGo", url: ddg("luma"), time: 1000 }]);
    list = addSearch(list, { query: "moon", engine: "DuckDuckGo", url: ddg("moon") }, 2000);
    list = addSearch(list, { query: "luma", engine: "Perplexity", url: ddg("luma") }, 30_000);
    expect(list.map((e) => e.query)).toEqual(["luma", "moon"]);
    expect(list[0].engine).toBe("Perplexity");
    // An hour later it is a search of its own.
    list = addSearch(list, { query: "luma", engine: "DuckDuckGo", url: ddg("luma") }, 4_000_000);
    expect(list.map((e) => e.query)).toEqual(["luma", "luma", "moon"]);
  });

  it("records nothing empty or outside the web", () => {
    expect(addSearch([], { query: "  ", engine: "X", url: ddg("") }, 1)).toEqual([]);
    expect(addSearch([], { query: "x", engine: "X", url: "javascript:alert(1)" }, 1)).toEqual([]);
  });

  it("keeps at most the newest searches", () => {
    let list = parseSearches(
      Array.from({ length: MAX_SEARCHES }, (_, i) => ({
        query: `q${i}`,
        engine: "E",
        url: ddg(`q${i}`),
        time: i,
      })),
    );
    list = addSearch(list, { query: "new", engine: "E", url: ddg("new") }, 10_000_000);
    expect(list).toHaveLength(MAX_SEARCHES);
    expect(list[0].query).toBe("new");
  });

  it("finds searches by every word, older than a time", () => {
    const list = [
      { query: "moon phase today", engine: "DuckDuckGo", url: ddg("a"), time: 3 },
      { query: "luma browser", engine: "Perplexity", url: ddg("b"), time: 2 },
      { query: "moon landing", engine: "Google", url: ddg("c"), time: 1 },
    ];
    expect(querySearches(list, "moon", 10).map((e) => e.time)).toEqual([3, 1]);
    expect(querySearches(list, "moon google", 10).map((e) => e.time)).toEqual([1]);
    expect(querySearches(list, "", 10, 3).map((e) => e.time)).toEqual([2, 1]);
    expect(querySearches(list, "", 1)).toHaveLength(1);
  });

  it("drops malformed stored entries", () => {
    expect(
      parseSearches([
        { query: "ok", engine: "E", url: ddg("ok"), time: 5 },
        { query: "", engine: "E", url: ddg("x"), time: 1 },
        { query: "bad", engine: "E", url: "file:///etc", time: 1 },
        { query: "bad", url: ddg("x"), time: "soon" },
        null,
        "text",
      ]),
    ).toEqual([{ query: "ok", engine: "E", url: ddg("ok"), time: 5 }]);
    expect(parseSearches({})).toEqual([]);
  });
});
