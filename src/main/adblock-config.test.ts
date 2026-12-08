import { describe, expect, it } from "vitest";
import { FILTER_LISTS, isTrusted, MOON_FIXES } from "./adblock-config";
import { shieldNative } from "./shield-native";

// Rules from uBlock Origin's, EasyPrivacy's and HaGeZi's lists that block Netflix's logging.
const LISTS = [
  "||netflix.com/log/",
  "||logs.netflix.com^",
  "||netflix.com/ichnaea/log",
  "||ichnaea.netflix.com^",
  "||netflix.com/msl/playapi/cadmium/logblob/",
  "||doubleclick.net^",
].join("\n");

const { Engine } = shieldNative();
const parse = (...texts: string[]) => Engine.parse(texts.map((text) => ({ text, trusted: true })));
const blocked = (engine: ReturnType<typeof parse>, url: string, type: string) =>
  engine.check(url, "https://www.netflix.com/watch/1", type).block;

describe("Luma's own blocker fixes", () => {
  const engine = parse(LISTS, MOON_FIXES);

  it("let Netflix's player log, so it doesn't stop with NSES-UHX", () => {
    expect(blocked(engine, "https://www.netflix.com/log/www/cl/2", "xhr")).toBe(false);
    expect(blocked(engine, "https://logs.netflix.com/log/wwwhead/cl/2", "xhr")).toBe(false);
    expect(blocked(engine, "https://www.netflix.com/ichnaea/log/x", "ping")).toBe(false);
    expect(blocked(engine, "https://ichnaea.netflix.com/log/x", "xhr")).toBe(false);
    expect(blocked(engine, "https://www.netflix.com/msl/playapi/cadmium/logblob/1", "xhr")).toBe(
      false,
    );
  });

  it("still block everything else", () => {
    expect(blocked(engine, "https://ad.doubleclick.net/x.js", "script")).toBe(true);
    // Without the fixes, the same lists block Netflix's logging.
    expect(blocked(parse(LISTS), "https://logs.netflix.com/log/wwwhead/cl/2", "xhr")).toBe(true);
  });
});

describe("the ad blocker test pages", () => {
  const engine = parse(MOON_FIXES);
  const page = "https://adblock.turtlecute.org/";
  it("block their fake ad scripts, there only", () => {
    for (const script of ["/js/pagead.js", "/js/widget/ads.js"]) {
      expect(engine.check(`https://adblock.turtlecute.org${script}`, page, "script").block).toBe(
        true,
      );
      expect(
        engine.check(`https://news.example${script}`, "https://news.example/", "script").block,
      ).toBe(false);
    }
  });
});

describe("filter lists", () => {
  it("trust only uBlock Origin's own lists with trusted scriptlets", () => {
    expect(FILTER_LISTS.filter(isTrusted).map((l) => l.name)).toEqual(
      FILTER_LISTS.filter((l) => l.name.startsWith("uBlock")).map((l) => l.name),
    );
  });

  it("include HaGeZi's list for the servers the browser lists miss", () => {
    expect(
      FILTER_LISTS.some((l) => l.url.endsWith("/hagezi/dns-blocklists/main/adblock/pro.txt")),
    ).toBe(true);
  });
});
