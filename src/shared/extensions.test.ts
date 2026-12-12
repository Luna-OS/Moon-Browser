import { describe, expect, it } from "vitest";
import {
  addError,
  compareVersions,
  describePermissions,
  EXTENSION_ID,
  extensionPageUrl,
  hasSiteAccess,
  isMessagingNoise,
  coversPattern,
  listsError,
  matchesPattern,
  missingPermissions,
  optionalPermissions,
  parsePermissionSet,
  requiredPermissions,
  siteAccessEntries,
  sidePanelPage,
  localize,
  optionsPage,
  pickIcon,
  siteAccess,
  unsupportedFeatures,
} from "./extensions";
import { timeAgo } from "./format";
import {
  cleanGroupTitle,
  GROUP_COLORS,
  groupAfterMove,
  groupDropIndex,
  groupMoveIndex,
  isGroupColor,
  nextGroupColor,
} from "./tab-groups";
import { clampPanelWidth, SIDE_PANEL_HEADER, sidePanelRects, SPLIT_GAP } from "./layout";
import { internalPageOf, INTERNAL_ALIASES } from "./internal";
import { PAGE_METHODS } from "./ipc";
import { defaultSettings, sanitizeSettings } from "./settings";

describe("extension errors", () => {
  it("leaves out unanswered messages, which Chrome doesn't list either", () => {
    expect(
      isMessagingNoise(
        "Uncaught (in promise) Error: Could not establish connection. Receiving end does not exist. (js/background.js:0)",
      ),
    ).toBe(true);
    expect(
      isMessagingNoise(
        "Unchecked runtime.lastError: The message port closed before a response was received.",
      ),
    ).toBe(true);
    expect(
      isMessagingNoise("Uncaught SyntaxError: Unexpected end of input (js/background.js:64)"),
    ).toBe(false);
    expect(
      isMessagingNoise("The service worker didn't start: Failed to start service worker."),
    ).toBe(false);
  });

  it("lists unanswered messages only for one's own extensions in developer mode", () => {
    const noise =
      "Uncaught (in promise) Error: Could not establish connection. Receiving end does not exist. (js/background.js:0)";
    const real = "Uncaught TypeError: x is not a function (js/background.js:12)";
    // NordPass from the Web Store: never, developer mode or not.
    expect(listsError(noise, { developerMode: true, unpacked: false })).toBe(false);
    expect(listsError(noise, { developerMode: false, unpacked: false })).toBe(false);
    // One's own extension, loaded from a folder: while developing it.
    expect(listsError(noise, { developerMode: true, unpacked: true })).toBe(true);
    // Real errors always.
    expect(listsError(real, { developerMode: false, unpacked: false })).toBe(true);
  });

  it("tells what an extension holds and what it may still ask for", () => {
    // NordPass: clipboard access is optional, asked for before copying.
    const manifest = {
      permissions: ["storage", "tabs"],
      optional_permissions: ["clipboardRead", "clipboardWrite"],
      host_permissions: ["http://*/*", "https://*/*"],
      optional_host_permissions: ["https://*.example.com/*"],
    };
    const held = requiredPermissions(manifest);
    expect(held).toEqual({
      permissions: ["storage", "tabs"],
      origins: ["http://*/*", "https://*/*"],
    });
    expect(optionalPermissions(manifest)).toEqual({
      permissions: ["clipboardRead", "clipboardWrite"],
      origins: ["https://*.example.com/*"],
    });
    // Manifest V2 put sites among the permissions.
    expect(requiredPermissions({ permissions: ["storage", "<all_urls>"] })).toEqual({
      permissions: ["storage"],
      origins: ["<all_urls>"],
    });
    const clipboard = parsePermissionSet({ permissions: ["clipboardWrite", "clipboardWrite"] });
    expect(clipboard).toEqual({ permissions: ["clipboardWrite"], origins: [] });
    expect(missingPermissions(held, clipboard)).toEqual(clipboard);
    expect(
      missingPermissions(held, { permissions: ["tabs"], origins: ["https://moon.example/*"] }),
    ).toEqual({ permissions: [], origins: [] });
    // ReBTRoblox: sites named without a path, and its content scripts' sites,
    // are held as Chrome holds them — whole sites, path ignored.
    const btr = requiredPermissions({
      host_permissions: ["*://*.roblox.com/", "*://*.rbxcdn.com/"],
      content_scripts: [{ matches: ["*://www.roblox.com/*", "*://create.roblox.com/*"] }],
    });
    expect(btr.origins).toContain("*://www.roblox.com/*");
    for (const origin of ["*://www.roblox.com/*", "*://*.roblox.com/*", "*://*.rbxcdn.com/*"])
      expect(missingPermissions(btr, { permissions: [], origins: [origin] }).origins).toEqual([]);
    expect(
      missingPermissions(btr, { permissions: [], origins: ["*://example.com/*"] }).origins,
    ).toEqual(["*://example.com/*"]);
    // What ReBTRoblox 5.2.2 checks one by one (its host permissions, and its
    // content scripts' sites cut to the site): all held, so no red banner,
    // and request() of the same list answers yes without a question.
    for (const origin of [
      "*://*.roblox.com/",
      "*://*.rbxcdn.com/",
      "*://www.roblox.com/*",
      "*://web.roblox.com/*",
      "*://create.roblox.com/*",
    ])
      expect(missingPermissions(btr, { permissions: [], origins: [origin] }).origins).toEqual([]);
    expect(() => parsePermissionSet({ permissions: "tabs" })).toThrow();
    expect(() => parsePermissionSet(null)).toThrow();
  });

  it("compares match patterns", () => {
    expect(coversPattern("<all_urls>", "https://moon.example/*")).toBe(true);
    expect(coversPattern("*://*/*", "https://moon.example/a/*")).toBe(true);
    expect(coversPattern("*://*/*", "<all_urls>")).toBe(false);
    expect(coversPattern("https://*.example.com/*", "https://a.example.com/x")).toBe(true);
    expect(coversPattern("https://*.example.com/*", "https://example.com/*")).toBe(true);
    expect(coversPattern("https://*.example.com/*", "https://*.b.example.com/*")).toBe(true);
    expect(coversPattern("https://*.example.com/*", "https://example.org/*")).toBe(false);
    expect(coversPattern("https://example.com/a/*", "https://example.com/b/*")).toBe(false);
    expect(coversPattern("http://*/*", "https://example.com/*")).toBe(false);
  });

  it("leaves out Electron's own errors in an extension's pages", () => {
    const store = { developerMode: false, unpacked: false };
    const electron = { ...store, source: "node:electron/js2c/renderer_init:1" };
    expect(listsError("Unable to load preload script: /app/out/preload/web.cjs", electron)).toBe(
      false,
    );
    expect(listsError("TypeError: x is undefined", { ...store, source: "js/offscreen.js:3" })).toBe(
      true,
    );
  });

  it("leaves out requests Luma Shield blocked or that failed offline", () => {
    const web = { developerMode: true, unpacked: true };
    expect(listsError("Failed to load resource: net::ERR_BLOCKED_BY_CLIENT", web)).toBe(false);
    expect(listsError("Failed to load resource: net::ERR_INTERNET_DISCONNECTED", web)).toBe(false);
    // The extension's own server answering with an error is the extension's.
    expect(
      listsError("Failed to load resource: the server responded with a status of 500 ()", web),
    ).toBe(true);
    // A fetch the extension didn't catch is its error, whatever the cause.
    expect(listsError("Uncaught (in promise) TypeError: Failed to fetch", web)).toBe(true);
  });

  it("leaves out files a web page asked the extension for", () => {
    const store = { developerMode: false, unpacked: false };
    // A site looking for the extension: not its error.
    expect(
      listsError("Failed to load resource: net::ERR_FAILED", { ...store, onWebPage: true }),
    ).toBe(false);
    // In the extension's own page it is.
    expect(listsError("Failed to load resource: net::ERR_FILE_NOT_FOUND", store)).toBe(true);
    // Its content script's errors on a web page are, too.
    expect(
      listsError("Uncaught TypeError: Cannot read properties of null (reading 'x')", {
        ...store,
        onWebPage: true,
      }),
    ).toBe(true);
  });

  it("leaves out old content scripts that lost their updated extension", () => {
    const text = "Uncaught Error: Extension context invalidated.";
    expect(listsError(text, { developerMode: false, unpacked: false })).toBe(false);
    expect(listsError(text, { developerMode: true, unpacked: false })).toBe(false);
    expect(listsError(text, { developerMode: true, unpacked: true })).toBe(true);
  });

  it("keeps errors about chrome.* APIs Luma lacks", () => {
    const store = { developerMode: false, unpacked: false };
    expect(listsError("chrome.readingList isn't available in Luma.", store)).toBe(true);
    expect(
      listsError("Uncaught TypeError: Cannot read properties of undefined (reading 'onChanged')", {
        ...store,
        onWebPage: true,
      }),
    ).toBe(true);
  });

  it("counts the same error once more instead of listing it again", () => {
    let list = addError([], { message: "boom", source: "bg.js:1" }, 1000, 3);
    list = addError(list, { message: "other", source: "bg.js:2" }, 2000, 3);
    list = addError(list, { message: "boom", source: "bg.js:1" }, 3000, 3);
    expect(list).toEqual([
      { message: "other", source: "bg.js:2", count: 1, last: 2000 },
      { message: "boom", source: "bg.js:1", count: 2, last: 3000 },
    ]);
    // The same message from elsewhere is another error.
    list = addError(list, { message: "boom", source: "popup.js:9" }, 4000, 3);
    expect(list).toHaveLength(3);
    // Without a source, none is kept.
    list = addError(list, { message: "Could not load", source: undefined }, 5000, 3);
    expect(list).toHaveLength(3);
    expect(list[2]).toEqual({ message: "Could not load", count: 1, last: 5000 });
    expect(list[0].message).toBe("boom");
  });
});

describe("extension manifests", () => {
  it("recognizes Chrome Web Store IDs", () => {
    expect(EXTENSION_ID.test("eiaeiblijfjekdanodkjadfinkhbfgcd")).toBe(true);
    expect(EXTENSION_ID.test("eiaeiblijfjekdanodkjadfinkhbfgc")).toBe(false);
    expect(EXTENSION_ID.test("../../../../etc/passwd/aaaaaaaaaa")).toBe(false);
    expect(EXTENSION_ID.test("EIAEIBLIJFJEKDANODKJADFINKHBFGCD")).toBe(false);
  });

  it("compares versions number by number", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("2.0", "2.0.0")).toBe(0);
    expect(compareVersions("3.1.2", "3.1.10")).toBe(-1);
  });

  it("fills in translated texts", () => {
    const messages = { appName: { message: "NordPass" }, appDesc: { message: "Passwords" } };
    expect(localize("__MSG_appName__", messages)).toBe("NordPass");
    expect(localize("__MSG_APPNAME__ – __MSG_appDesc__", messages)).toBe("NordPass – Passwords");
    expect(localize("__MSG_missing__", messages)).toBe("__MSG_missing__");
    expect(localize("Plain name", messages)).toBe("Plain name");
  });

  it("tells all-sites access apart from a few hosts", () => {
    expect(siteAccess({ host_permissions: ["<all_urls>"] })).toBe("all");
    expect(siteAccess({ content_scripts: [{ matches: ["https://*/*"] }] })).toBe("all");
    expect(siteAccess({ permissions: ["tabs", "*://*/*"] })).toBe("all");
    expect(
      siteAccess({ host_permissions: ["https://*.nordpass.com/*", "https://example.org/a/*"] }),
    ).toEqual(["example.org", "nordpass.com"]);
    expect(siteAccess({ permissions: ["storage"] })).toEqual([]);
  });

  it("describes permissions like Chrome's install question", () => {
    expect(
      describePermissions({
        permissions: ["storage", "tabs", "webNavigation", "clipboardWrite", "nativeMessaging"],
        host_permissions: ["<all_urls>"],
      }),
    ).toEqual([
      "Read and change all your data on all websites",
      "Read your browsing history",
      "Change what you copy and paste",
      "Talk to other apps on your computer",
    ]);
    expect(describePermissions({ host_permissions: ["https://a.com/*"] })).toEqual([
      "Read and change your data on a.com",
    ]);
    expect(
      describePermissions({
        host_permissions: [
          "https://a.com/*",
          "https://b.com/*",
          "https://c.com/*",
          "https://d.com/*",
        ],
      }),
    ).toEqual(["Read and change your data on 4 websites"]);
    expect(describePermissions({ permissions: ["storage", "alarms"] })).toEqual([]);
  });

  it("notes what Luma can't offer", () => {
    // Native messaging works (through desktop apps' registrations for Chrome).
    expect(unsupportedFeatures({ permissions: ["nativeMessaging"] })).toEqual([]);
    expect(unsupportedFeatures({ permissions: ["tabGroups"] })).toEqual([]);
    expect(unsupportedFeatures({ permissions: ["declarativeNetRequest"] })).toEqual([]);
    expect(unsupportedFeatures({ permissions: ["proxy"] })).toEqual([]);
    expect(unsupportedFeatures({ permissions: ["storage"] })).toEqual([]);
  });

  it("finds the options page and a fitting icon", () => {
    expect(optionsPage({ options_ui: { page: "options.html" } })).toBe("options.html");
    expect(optionsPage({ options_page: "settings.html" })).toBe("settings.html");
    expect(optionsPage({})).toBeNull();
    const icons = { icons: { "16": "i16.png", "48": "i48.png", "128": "i128.png" } };
    expect(pickIcon(icons, 32)).toBe("i48.png");
    expect(pickIcon(icons, 256)).toBe("i128.png");
    expect(pickIcon({}, 32)).toBeNull();
  });
});

describe("extensions page", () => {
  it("is an internal page with its own methods", () => {
    expect(internalPageOf("moon://extensions/")).toBe("extensions");
    expect(INTERNAL_ALIASES["chrome://extensions"]).toBe("moon://extensions/");
    expect(PAGE_METHODS.extensions).toContain("extensions.remove");
    // Only the extensions page may remove extensions.
    for (const [page, methods] of Object.entries(PAGE_METHODS)) {
      if (page !== "extensions") expect(methods).not.toContain("extensions.remove");
    }
  });
});

describe("updates", () => {
  it("look for updates by default, and the choice is kept", () => {
    expect(defaultSettings("win32").autoUpdate).toBe(true);
    expect(sanitizeSettings({ autoUpdate: false }, "linux").autoUpdate).toBe(false);
    expect(sanitizeSettings({ autoUpdate: "no" }, "linux").autoUpdate).toBe(true);
  });

  it("only the settings and about pages can install updates", () => {
    const pages = Object.entries(PAGE_METHODS)
      .filter(([, methods]) => methods.includes("update.install"))
      .map(([page]) => page)
      .sort();
    expect(pages).toEqual(["about", "settings"]);
  });

  it("says how long ago something happened", () => {
    const now = 1_000_000_000;
    expect(timeAgo(now - 20_000, now)).toBe("just now");
    expect(timeAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(timeAgo(now - 4 * 86_400_000, now)).toBe("4 days ago");
  });
});

describe("extension site access", () => {
  it("matches Chrome's match patterns", () => {
    expect(matchesPattern("<all_urls>", "https://example.com/")).toBe(true);
    expect(matchesPattern("<all_urls>", "moon://settings/")).toBe(false);
    expect(matchesPattern("*://*.nordpass.com/*", "https://app.nordpass.com/login")).toBe(true);
    expect(matchesPattern("*://*.nordpass.com/*", "https://nordpass.com/")).toBe(true);
    expect(matchesPattern("*://*.nordpass.com/*", "https://evilnordpass.com/")).toBe(false);
    expect(matchesPattern("*://*/*", "ftp://example.com/")).toBe(false);
    expect(matchesPattern("https://example.com/docs/*", "https://example.com/docs/a?b=1")).toBe(
      true,
    );
    expect(matchesPattern("https://example.com/docs/*", "https://example.com/blog/")).toBe(false);
    expect(matchesPattern("http://127.0.0.1/*", "http://127.0.0.1:8080/page")).toBe(true);
  });

  it("puts extensions into Full access or No access needed", () => {
    const manifest = {
      host_permissions: ["https://*.example.com/*"],
      content_scripts: [{ matches: ["https://moon.test/*"] }],
    };
    expect(hasSiteAccess(manifest, "https://www.example.com/")).toBe(true);
    expect(hasSiteAccess(manifest, "https://moon.test/x")).toBe(true);
    expect(hasSiteAccess(manifest, "https://other.org/")).toBe(false);
    expect(hasSiteAccess({ permissions: ["activeTab"] }, "https://other.org/")).toBe(false);
  });
});

describe("side panel", () => {
  const id = "eiaeiblijfjekdanodkjadfinkhbfgcd";

  it("only shows the extension's own pages", () => {
    expect(extensionPageUrl(id, "panel.html")).toBe(`chrome-extension://${id}/panel.html`);
    expect(extensionPageUrl(id, "/ui/panel.html?x=1")).toBe(
      `chrome-extension://${id}/ui/panel.html?x=1`,
    );
    expect(extensionPageUrl(id, "https://evil.example/")).toBeNull();
    expect(extensionPageUrl(id, `chrome-extension://${"a".repeat(32)}/x.html`)).toBeNull();
    expect(extensionPageUrl("not-an-id", "panel.html")).toBeNull();
    expect(sidePanelPage({ side_panel: { default_path: "sp.html" } })).toBe("sp.html");
    expect(sidePanelPage({})).toBeNull();
  });

  it("splits the page area between the pages and the panel", () => {
    const area = { x: 0, y: 100, width: 1200, height: 700 };
    const { pages, panel, view } = sidePanelRects(area, 400);
    expect(panel.width).toBe(400);
    expect(pages.width + SPLIT_GAP + panel.width).toBe(1200);
    expect(view.y).toBe(100 + SIDE_PANEL_HEADER);
    expect(view.height).toBe(700 - SIDE_PANEL_HEADER);
    // Never so wide that the pages disappear, never too narrow to use.
    expect(clampPanelWidth(5000, 1200)).toBeLessThanOrEqual(1200 - 320 - SPLIT_GAP);
    expect(clampPanelWidth(10, 1200)).toBe(280);
  });
});

describe("tab groups", () => {
  it("keeps groups in one piece when a tab moves", () => {
    // Dropped between two tabs of group 1: joins it.
    expect(groupAfterMove([1, null, 1], 1)).toBe(1);
    // Moved to the edge of its own group: stays.
    expect(groupAfterMove([null, 2, 2], 1)).toBe(2);
    expect(groupAfterMove([2, 2, null], 1)).toBe(2);
    // Moved away from its group: leaves it.
    expect(groupAfterMove([1, 1, 3, null], 2)).toBeNull();
    // Next to a group it doesn't belong to: stays outside.
    expect(groupAfterMove([1, 1, null], 2)).toBeNull();
    expect(groupAfterMove([null], 0)).toBeNull();
  });

  it("moves whole groups only to where they stay in one piece", () => {
    // The other tabs: one pinned, then a loose tab, group 7 (3 tabs), a loose tab.
    const rest = [null, null, 7, 7, 7, null];
    expect(groupMoveIndex(rest, 1, 1)).toBe(1);
    expect(groupMoveIndex(rest, 1, 2)).toBe(2);
    expect(groupMoveIndex(rest, 1, 5)).toBe(5);
    expect(groupMoveIndex(rest, 1, -1)).toBe(6);
    // Among the pinned tabs, inside group 7, out of range: not allowed.
    expect(groupMoveIndex(rest, 1, 0)).toBeNull();
    expect(groupMoveIndex(rest, 1, 3)).toBeNull();
    expect(groupMoveIndex(rest, 1, 4)).toBeNull();
    expect(groupMoveIndex(rest, 1, 7)).toBeNull();
    expect(groupMoveIndex(rest, 1, 1.5)).toBeNull();

    // Dragging snaps instead: past the pinned tabs, to group 7's nearer end.
    expect(groupDropIndex(rest, 1, 0)).toBe(1);
    expect(groupDropIndex(rest, 1, 3)).toBe(2);
    expect(groupDropIndex(rest, 1, 4)).toBe(5);
    expect(groupDropIndex(rest, 1, 99)).toBe(6);
    expect(groupDropIndex([4, 4], 0, 1)).toBe(0);
  });

  it("picks an unused colour for a new group, grey last", () => {
    expect(nextGroupColor([])).toBe("blue");
    expect(nextGroupColor(["blue", "red"])).toBe("yellow");
    const all = GROUP_COLORS.filter((c) => c !== "grey");
    expect(nextGroupColor(all)).toBe("grey");
    expect(isGroupColor("purple")).toBe(true);
    expect(isGroupColor("magenta")).toBe(false);
  });

  it("keeps group names to one short line", () => {
    expect(cleanGroupTitle("  Work \n stuff  ")).toBe("Work stuff");
    expect(cleanGroupTitle("x".repeat(100))).toHaveLength(60);
    expect(cleanGroupTitle(42)).toBe("");
  });
});

describe("site access on the extensions page", () => {
  const manifest = {
    host_permissions: ["*://*.roblox.com/"],
    content_scripts: [{ matches: ["*://www.roblox.com/*"] }],
    optional_host_permissions: ["https://moon.example/*", "<all_urls>"],
  };
  it("lists the manifest's sites as allowed and the optional ones as switches", () => {
    expect(siteAccessEntries(manifest, { permissions: [], origins: [] })).toEqual([
      { pattern: "*://*.roblox.com/", label: "*.roblox.com", optional: false, allowed: true },
      { pattern: "*://www.roblox.com/*", label: "www.roblox.com", optional: false, allowed: true },
      { pattern: "https://moon.example/*", label: "moon.example", optional: true, allowed: false },
      { pattern: "<all_urls>", label: "All websites", optional: true, allowed: false },
    ]);
  });
  it("shows an optional site on once it was allowed", () => {
    const list = siteAccessEntries(manifest, {
      permissions: [],
      origins: ["https://moon.example/*"],
    });
    expect(list.find((s) => s.label === "moon.example")?.allowed).toBe(true);
    expect(list.find((s) => s.label === "All websites")?.allowed).toBe(false);
  });
});
