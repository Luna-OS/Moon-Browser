import { describe, expect, it } from "vitest";
import { popupFilters } from "./popup-filters";

describe("popupFilters", () => {
  it("keeps only pop-up rules, as $document rules", () => {
    const list = [
      "! a comment",
      "||ads.example^",
      "||pop.example^$popup",
      "&popunder=$popup,third-party",
      "*$popup,3p,domain=voe.sx",
      "@@||ok.example^$popup",
      "||under.example^$popunder",
      "/^https?:\\/\\/.*\\.(club|xyz)\\//$popup,domain=dood.to",
      "example.com##.ad",
      "||script.example^$script",
    ].join("\n");
    expect(popupFilters(list).split("\n")).toEqual([
      "||pop.example^$document",
      "&popunder=$document,third-party",
      "*$document,3p,domain=voe.sx",
      "@@||ok.example^$document",
      "||under.example^$document",
      "/^https?:\\/\\/.*\\.(club|xyz)\\//$document,domain=dood.to",
    ]);
  });

  it("keeps a badfilter for a pop-up rule, so it still cancels it", () => {
    expect(popupFilters("*$popup,3p,domain=voe.sx,badfilter")).toBe(
      "*$document,3p,domain=voe.sx,badfilter",
    );
  });
});
