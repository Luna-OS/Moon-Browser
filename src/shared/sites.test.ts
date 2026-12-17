import { describe, expect, it } from "vitest";
import { isEmbedAdPopup } from "./sites";

describe("isEmbedAdPopup", () => {
  const top = "https://aniworld.to/anime/one-piece/staffel-1/episode-1";
  it("blocks a player's pop-up to a third site", () => {
    expect(isEmbedAdPopup("https://win-big.example/landing", top, "https://voe.sx")).toBe(true);
  });
  it("keeps the player's own links and the page's", () => {
    expect(isEmbedAdPopup("https://voe.sx/e/abc", top, "https://voe.sx")).toBe(false);
    expect(isEmbedAdPopup("https://aniworld.to/support", top, "https://voe.sx")).toBe(false);
    expect(
      isEmbedAdPopup(
        "https://www.youtube.com/watch?v=x",
        "https://blog.example/post",
        "https://www.youtube-nocookie.com",
      ),
    ).toBe(false);
    expect(
      isEmbedAdPopup("https://some-blog.example/", "https://news.example/", "https://disqus.com"),
    ).toBe(false);
    expect(
      isEmbedAdPopup(
        "https://www.youtube.com/watch?v=x",
        "https://blog.example/post",
        "https://www.youtube.com",
      ),
    ).toBe(false);
  });
  it("leaves clicks in the page itself and same-site frames alone", () => {
    expect(isEmbedAdPopup("https://win-big.example/", top, null)).toBe(false);
    expect(isEmbedAdPopup("https://win-big.example/", top, "https://player.aniworld.to")).toBe(
      false,
    );
  });
});
