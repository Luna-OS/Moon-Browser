import { describe, expect, it } from "vitest";
import {
  allTabsOf,
  MAX_CLOSED_WINDOWS,
  mergeSessions,
  onScreen,
  parseSession,
  withATab,
  worthKeeping,
  type SavedWindow,
} from "./saved-session";

const tab = (url: string) => ({ url, title: url, pinned: false });
const win = (...urls: string[]): SavedWindow => ({ tabs: urls.map(tab), active: 0 });
const NEW = "moon://newtab/";

describe("the saved session", () => {
  it("reads what earlier versions wrote", () => {
    const session = parseSession({ windows: [win("https://a.example/", "https://b.example/")] });
    expect(session.windows[0].tabs.map((t) => t.url)).toEqual([
      "https://a.example/",
      "https://b.example/",
    ]);
    expect(session.closed).toEqual([]);
    expect(parseSession(undefined)).toEqual({ windows: [], closed: [] });
    expect(parseSession("[")).toEqual({ windows: [], closed: [] });
  });

  it("keeps closed windows, the last few", () => {
    const closed = Array.from({ length: 8 }, (_, i) => win(`https://${i}.example/`));
    const session = parseSession({ windows: [], closed });
    expect(session.closed).toHaveLength(MAX_CLOSED_WINDOWS);
    expect(session.closed.at(-1)?.tabs[0].url).toBe("https://7.example/");
  });

  it("keeps the other workspaces of a window whose last tab was closed", () => {
    const workspaces = [
      { id: "a", name: "A", color: "blue" as const, tabs: [], active: 0 },
      { id: "b", name: "B", color: "red" as const, ...win("https://kept.example/") },
    ];
    const saved = { ...win(), workspaces, activeWorkspace: "a" };
    for (const kept of [parseSession({ windows: [saved] }).windows, withATab(saved)]) {
      expect(kept).toHaveLength(1);
      expect(kept[0].tabs.map((t) => t.url)).toEqual([NEW]);
      expect(allTabsOf(kept[0]).map((t) => t.url)).toContain("https://kept.example/");
      expect(worthKeeping(kept[0])).toBe(true);
    }
    // Without any tab left there is nothing to bring back.
    expect(withATab(win())).toEqual([]);
    expect(withATab({ ...saved, workspaces: [workspaces[0]] })).toEqual([]);
    // Workspaces stay, also with all their tabs closed.
    const empty = { ...saved, workspaces: [workspaces[0], { ...workspaces[0], id: "c" }] };
    expect(withATab(empty)[0].workspaces).toHaveLength(2);
    expect(worthKeeping(withATab(empty)[0])).toBe(true);
  });

  it("lists a closed window once, and none with only Luma's own pages", () => {
    const settings = win("moon://settings/");
    const film = win("https://film.example/", NEW);
    const closed = [settings, film, win("https://a.example/"), settings, film, settings];
    expect(parseSession({ closed }).closed.map((w) => w.tabs[0].url)).toEqual([
      "https://a.example/",
      "https://film.example/",
    ]);
    expect(worthKeeping(win("moon://reader/#https%3A%2F%2Fa.example%2F"))).toBe(true);
  });

  it("doesn't call a window of new tabs a loss", () => {
    expect(worthKeeping(win(NEW, NEW))).toBe(false);
    expect(worthKeeping(win(NEW, "https://a.example/"))).toBe(true);
    // A new tab one could go back from was a page.
    const back = { ...tab(NEW), entries: [tab("https://a.example/"), tab(NEW)], index: 1 };
    expect(worthKeeping({ tabs: [back], active: 0 })).toBe(true);
  });

  it("puts the tabs of a run without the keyring together with the ones from before", () => {
    const kept = { windows: [win("https://old.example/")], closed: [win("https://c.example/")] };
    expect(mergeSessions(kept, { windows: [win(NEW)], closed: [] })).toEqual(kept);
    const both = mergeSessions(kept, { windows: [win("https://new.example/")], closed: [] });
    expect(both.windows.map((w) => w.tabs[0].url)).toEqual([
      "https://old.example/",
      "https://new.example/",
    ]);
  });
});

describe("where a saved window opens", () => {
  const laptop = { x: 0, y: 0, width: 1440, height: 860 };
  const right = { x: 1440, y: 0, width: 1920, height: 1040 };
  const there = { x: 1600, y: 100, width: 1280, height: 820 };

  it("is where it was, on any screen", () => {
    expect(onScreen(there, [laptop, right])).toBe(there);
    // Partly off the edge, as people leave windows.
    const edge = { x: -900, y: 40, width: 1280, height: 820 };
    expect(onScreen(edge, [laptop])).toBe(edge);
  });

  it("is the first screen when the one it was on is gone", () => {
    expect(onScreen(there, [laptop])).toEqual({ x: 80, y: 20, width: 1280, height: 820 });
    const huge = { x: 3000, y: -2000, width: 2400, height: 1600 };
    expect(onScreen(huge, [laptop])).toEqual(laptop);
    expect(onScreen(huge, [])).toBe(huge);
  });
});
