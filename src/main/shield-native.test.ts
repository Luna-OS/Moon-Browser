import { describe, expect, it } from "vitest";
import { shieldNative } from "./shield-native";

const shield = shieldNative();
const { Engine } = shield;

// uBlock Origin's resources as the Ghostery mirror publishes them.
const RESOURCES = JSON.stringify({
  redirects: [
    {
      name: "noop.js",
      aliases: ["noopjs"],
      body: "(function(){})();",
      contentType: "application/javascript",
    },
    {
      name: "1x1.gif",
      aliases: [],
      body: "R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=",
      contentType: "image/gif;base64",
    },
  ],
  scriptlets: [
    {
      name: "safe-self.fn",
      aliases: [],
      body: "function safeSelf(){return {}}",
      dependencies: [],
    },
    {
      name: "set-constant.js",
      aliases: ["set.js"],
      body: "function setConstant(a,b){safeSelf();window[a]=b}",
      dependencies: ["safe-self.fn"],
    },
    {
      name: "trusted-set-cookie.js",
      aliases: [],
      body: "function trustedSetCookie(n,v){document.cookie=n+'='+v}",
      dependencies: [],
      requiresTrust: true,
    },
  ],
});

const LIST = [
  "||ads.example^",
  "||tracker.example^$third-party",
  "||cdn.example/ads/*",
  "||analytics.example/ga.js$script,redirect=noop.js",
  "@@||ads.example/allowed/",
  "||important.example^$important",
  "@@||important.example^",
  "||malware.example^",
  "||docs.example^$document",
  "||site.example^$csp=script-src 'self'",
  "news.example##.sponsored",
  "##.ad-banner",
  "news.example#@#.ad-banner",
  "news.example##+js(set, adsAllowed, true)",
  "news.example##+js(trusted-set-cookie, consent, yes)",
].join("\n");

const build = (trusted: boolean) => {
  const parsed = Engine.parse([{ text: LIST, trusted }]);
  // The way Luma uses it: serialized into the profile, loaded from there.
  const engine = Engine.deserialize(parsed.serialize());
  engine.useResources(shield.convertResources(RESOURCES));
  return engine;
};

describe("Luma Shield's engine (adblock-rust)", () => {
  const engine = build(false);
  const check = (url: string, type = "script", page = "https://news.example/") =>
    engine.check(url, page, type);

  it("blocks by host, path and party", () => {
    expect(check("https://ads.example/x.js").block).toBe(true);
    expect(check("https://sub.ads.example/x.js").block).toBe(true);
    expect(check("https://badads.example/x.js").block).toBe(false);
    expect(check("https://cdn.example/ads/a.png", "image").block).toBe(true);
    expect(check("https://cdn.example/img/a.png", "image").block).toBe(false);
    expect(check("https://tracker.example/t.gif", "image").block).toBe(true);
    expect(
      check("https://tracker.example/t.gif", "image", "https://www.tracker.example/").block,
    ).toBe(false);
  });

  it("honours exceptions and $important, and names the rule", () => {
    expect(check("https://ads.example/allowed/x.js").block).toBe(false);
    expect(check("https://important.example/x.js").block).toBe(true);
    expect(check("https://ads.example/x.js").rule).toBe("||ads.example^");
  });

  it("redirects to a resource instead of breaking the page", () => {
    const result = check("https://analytics.example/ga.js");
    expect(result.block).toBe(true);
    expect(result.redirect).toMatch(/^data:application\/javascript;base64,/);
    expect(Buffer.from(result.redirect!.split(",")[1], "base64").toString()).toBe(
      "(function(){})();",
    );
  });

  it("finds the rules that block a page itself", () => {
    const page = (url: string) => engine.check(url, url, "mainFrame");
    expect(page("https://malware.example/").rule).toBe("||malware.example^");
    expect(page("https://docs.example/").rule).toBe("||docs.example^$document");
    expect(page("https://news.example/").block).toBe(false);
  });

  it("adds CSP directives to documents", () => {
    expect(engine.csp("https://site.example/", "https://site.example/", "mainFrame")).toBe(
      "script-src 'self'",
    );
    expect(engine.csp("https://other.example/", "https://other.example/", "mainFrame")).toBeNull();
  });

  it("hides elements, with generic rules only where not excepted", () => {
    const c = engine.cosmetics("https://news.example/article");
    expect(c.hideSelectors).toContain(".sponsored");
    expect(c.generichide).toBe(false);
    expect(engine.hiddenSelectors(["ad-banner"], [], c.exceptions)).toEqual([]);
    const other = engine.cosmetics("https://other.example/");
    expect(engine.hiddenSelectors(["ad-banner", "x"], [], other.exceptions)).toContain(
      ".ad-banner",
    );
  });

  it("injects scriptlets with their helpers, trusted ones only from trusted lists", () => {
    const script = engine.cosmetics("https://news.example/").script;
    expect(script).toContain("function safeSelf()");
    expect(script).toContain('setConstant("adsAllowed", "true")');
    expect(script).not.toContain("trustedSetCookie");
    expect(build(true).cosmetics("https://news.example/").script).toContain("trustedSetCookie");
  });

  it("rejects a damaged cache", () => {
    expect(() => Engine.deserialize(new Uint8Array([1, 2, 3]))).toThrow();
  });
});
