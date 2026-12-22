import { describe, expect, it } from "vitest";
import { isAppLink } from "./app-links";

describe("links to apps", () => {
  it("knows apps from pages and from what is never opened", () => {
    for (const url of [
      "discord://-/oauth2/authorize?client_id=1",
      "spotify:track:1",
      "mailto:a@b.c",
      "ZOOMMTG://x",
    ])
      expect(isAppLink(url), url).toBe(true);
    for (const url of [
      "https://discord.com",
      "about:blank",
      "blob:https://a/b",
      "file:///etc",
      "javascript:1",
      "ms-msdt:/id",
      "search-ms:x",
      "SHELL:x",
      "/path",
      "",
    ])
      expect(isAppLink(url), url).toBe(false);
  });
});
