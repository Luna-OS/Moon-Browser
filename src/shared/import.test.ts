import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  chromeTimeToMs,
  bookmarkTree,
  HISTORY_QUERY,
  historyFromRows,
  PLACES_BOOKMARKS_QUERY,
  PLACES_HISTORY_QUERY,
  placesBookmarkTree,
  profilesFromIni,
  profilesFromLocalState,
  type HistoryRow,
  type PlacesBookmarkRow,
} from "./import";
import { childrenOf, mergeImported } from "./bookmarks";

/** A Chromium time for a JS timestamp. */
const chromeTime = (ms: number) => (ms + 11_644_473_600_000) * 1000;

describe("importing from Chromium browsers (Comet, Chrome, …)", () => {
  it("converts Chromium timestamps", () => {
    const now = Date.UTC(2026, 8, 26, 12);
    expect(chromeTimeToMs(chromeTime(now))).toBe(now);
    expect(chromeTimeToMs(0)).toBe(0);
    expect(chromeTimeToMs(Number.NaN)).toBe(0);
  });

  it("reads a Bookmarks file with its folders, the bar's contents first", () => {
    const file = {
      roots: {
        other: {
          type: "folder",
          name: "Weitere Lesezeichen",
          children: [{ type: "url", name: "Docs", url: "https://docs.example/" }],
        },
        synced: { type: "folder", name: "Mobile", children: [] },
        bookmark_bar: {
          type: "folder",
          name: "Bookmarks bar",
          children: [
            { type: "url", name: "Perplexity", url: "https://www.perplexity.ai/" },
            {
              type: "folder",
              name: "Anime",
              children: [
                { type: "url", name: "Crunchyroll", url: "https://www.crunchyroll.com/" },
                { type: "url", name: "Evil", url: "javascript:alert(1)" },
                {
                  type: "folder",
                  name: "New",
                  children: [{ type: "url", name: "Seasonal", url: "https://anime.example/" }],
                },
              ],
            },
            { type: "folder", name: "Empty", children: [] },
          ],
        },
      },
    };
    expect(bookmarkTree(file)).toEqual([
      { kind: "url", url: "https://www.perplexity.ai/", title: "Perplexity" },
      {
        kind: "folder",
        title: "Anime",
        children: [
          { kind: "url", url: "https://www.crunchyroll.com/", title: "Crunchyroll" },
          {
            kind: "folder",
            title: "New",
            children: [{ kind: "url", url: "https://anime.example/", title: "Seasonal" }],
          },
        ],
      },
      { kind: "folder", title: "Empty", children: [] },
      // "Other bookmarks" as a folder of its own; empty roots are left out.
      {
        kind: "folder",
        title: "Weitere Lesezeichen",
        children: [{ kind: "url", url: "https://docs.example/", title: "Docs" }],
      },
    ]);
    expect(bookmarkTree(null)).toEqual([]);
    expect(bookmarkTree({ roots: "nope" })).toEqual([]);
  });

  it("brings Chrome's account bookmarks together with the ones on this computer", () => {
    const folder = (name: string, children: unknown[]) => ({ type: "folder", name, children });
    const url = (name: string, u: string) => ({ type: "url", name, url: u });
    // Bookmarks: what's only on this computer.
    const local = {
      roots: {
        bookmark_bar: folder("Bookmarks bar", [
          folder("Anime", [url("Crunchyroll", "https://www.crunchyroll.com/")]),
        ]),
        other: folder("Other bookmarks", [url("Docs", "https://docs.example/")]),
        synced: folder("Mobile bookmarks", []),
      },
    };
    // AccountBookmarks: what's saved in the Google Account, subfolders and all.
    const account = {
      roots: {
        bookmark_bar: folder("Bookmarks bar", [
          folder("Anime", [
            url("Crunchyroll", "https://www.crunchyroll.com/"),
            folder("Movie night", [url("Your Name", "https://movies.example/your-name")]),
            folder("Yu-Gi-Oh!", [folder("VANGUARD!!!!!!!!!", [])]),
          ]),
          url("YouTube", "https://www.youtube.com/"),
        ]),
        other: folder("Other bookmarks", [url("Recipes", "https://recipes.example/")]),
        synced: folder("Mobile bookmarks", [url("Phone", "https://phone.example/")]),
      },
    };
    const tree = bookmarkTree(local, account);
    expect(tree.map((n) => n.title)).toEqual([
      "Anime",
      "Anime",
      "YouTube",
      "Other bookmarks",
      "Mobile bookmarks",
    ]);
    // In Luma's list, the two Anime folders become one, subfolders inside.
    let n = 0;
    const { list, added } = mergeImported([], tree, (f) => ({
      id: `b${++n}`,
      favicon: null,
      created: 0,
      ...f,
    }));
    expect(added).toBe(6);
    const anime = list.filter((b) => b.isFolder && b.title === "Anime");
    expect(anime).toHaveLength(1);
    const inAnime = childrenOf(list, anime[0].id).map((b) => b.title);
    expect(inAnime).toEqual(["Crunchyroll", "Movie night", "Yu-Gi-Oh!"]);
    const yugioh = list.find((b) => b.title === "Yu-Gi-Oh!")!;
    expect(childrenOf(list, yugioh.id).map((b) => b.title)).toEqual(["VANGUARD!!!!!!!!!"]);
    const other = list.find((b) => b.title === "Other bookmarks")!;
    expect(childrenOf(list, other.id).map((b) => b.title)).toEqual(["Docs", "Recipes"]);
    // Only one file, as before; none at all, nothing.
    expect(bookmarkTree(account)).toHaveLength(4);
    expect(bookmarkTree()).toEqual([]);
  });

  it("reads the history database with the importer's query", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(
      "CREATE TABLE urls (id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER)",
    );
    const insert = db.prepare(
      "INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const t = Date.UTC(2026, 8, 20);
    insert.run(
      "https://www.perplexity.ai/search?q=moon",
      "moon - Perplexity",
      3,
      0,
      chromeTime(t),
      0,
    );
    insert.run("https://example.com/", "Example", 10, 4, chromeTime(t + 1000), 0);
    insert.run("https://hidden.example/", "Hidden", 1, 0, chromeTime(t), 1);
    insert.run("chrome://settings/", "Settings", 5, 0, chromeTime(t), 0);
    const rows = db.prepare(HISTORY_QUERY).all() as unknown as HistoryRow[];
    db.close();
    expect(historyFromRows(rows)).toEqual([
      { url: "https://example.com/", title: "Example", visits: 10, typed: 4, lastVisit: t + 1000 },
      {
        url: "https://www.perplexity.ai/search?q=moon",
        title: "moon - Perplexity",
        visits: 3,
        typed: 0,
        lastVisit: t,
      },
    ]);
  });

  it("names profiles from Local State", () => {
    const state = {
      profile: {
        info_cache: {
          Default: { name: "Luna" },
          "Profile 1": { name: "" },
          "../evil": { name: "x" },
        },
      },
    };
    expect(profilesFromLocalState(state)).toEqual([
      { dir: "Default", name: "Luna" },
      { dir: "Profile 1", name: "Profile 1" },
    ]);
    expect(profilesFromLocalState({})).toEqual([]);
  });
});

describe("importing from Firefox-based browsers (Zen, Firefox, …)", () => {
  it("lists profiles.ini's profiles, the one in use first", () => {
    const ini = [
      "[General]",
      "StartWithLastProfile=1",
      "",
      "[Profile1]",
      "Name=default",
      "IsRelative=1",
      "Path=Profiles/abc.default",
      "Default=1",
      "",
      "[Profile0]",
      "Name=Default (release)",
      "IsRelative=1",
      "Path=Profiles/xyz.Default (release)",
      "",
      "[Profile2]",
      "Name=Elsewhere",
      "IsRelative=0",
      "Path=/data/zen",
      "",
      "[Profile3]",
      "Name=Sneaky",
      "Path=../../etc",
      "",
      "[Install4F96D1932A9F858E]",
      "Default=Profiles/xyz.Default (release)",
    ].join("\r\n");
    expect(profilesFromIni(ini)).toEqual([
      {
        name: "Default (release)",
        path: "Profiles/xyz.Default (release)",
        relative: true,
        default: true,
      },
      { name: "default", path: "Profiles/abc.default", relative: true, default: false },
      { name: "Elsewhere", path: "/data/zen", relative: false, default: false },
    ]);
    // Without an [Install…] section, Default=1 decides.
    expect(
      profilesFromIni("[Profile0]\nName=a\nPath=a\n[Profile1]\nName=b\nPath=b\nDefault=1")[0].name,
    ).toBe("b");
  });

  it("reads bookmarks and history from places.sqlite", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER,
        typed INTEGER, hidden INTEGER, last_visit_date INTEGER);
      CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER,
        position INTEGER, title TEXT, guid TEXT);
      INSERT INTO moz_places VALUES
        (1, 'https://zen-browser.app/', 'Zen', 4, 1, 0, 1765000000000000),
        (2, 'https://docs.example/', 'Docs page', 1, 0, 0, 1765000100000000),
        (3, 'place:sort=8', NULL, 0, 0, 1, NULL),
        (4, 'https://hidden.example/', 'Hidden', 1, 0, 1, 1765000200000000);
      INSERT INTO moz_bookmarks VALUES
        (1, 2, NULL, 0, 0, '', 'root________'),
        (2, 2, NULL, 1, 0, 'menu', 'menu________'),
        (3, 2, NULL, 1, 1, 'toolbar', 'toolbar_____'),
        (5, 2, NULL, 1, 3, 'unfiled', 'unfiled_____'),
        (6, 2, NULL, 1, 4, 'mobile', 'mobile______'),
        (10, 1, 1, 3, 0, 'Zen', 'a1'),
        (11, 2, NULL, 3, 1, 'Work', 'a2'),
        (12, 1, 2, 11, 0, NULL, 'a3'),
        (13, 3, NULL, 3, 2, NULL, 'a4'),
        (14, 1, 3, 3, 3, 'Smart', 'a5'),
        (15, 1, 2, 5, 0, 'Later', 'a6');
    `);
    const tree = placesBookmarkTree(
      db.prepare(PLACES_BOOKMARKS_QUERY).all() as unknown as PlacesBookmarkRow[],
    );
    expect(tree).toEqual([
      { kind: "url", url: "https://zen-browser.app/", title: "Zen" },
      {
        kind: "folder",
        title: "Work",
        children: [{ kind: "url", url: "https://docs.example/", title: "Docs page" }],
      },
      {
        kind: "folder",
        title: "Other Bookmarks",
        children: [{ kind: "url", url: "https://docs.example/", title: "Later" }],
      },
    ]);

    const history = historyFromRows(
      db.prepare(PLACES_HISTORY_QUERY).all() as unknown as HistoryRow[],
    );
    expect(history).toEqual([
      {
        url: "https://docs.example/",
        title: "Docs page",
        visits: 1,
        typed: 0,
        lastVisit: 1765000100000,
      },
      {
        url: "https://zen-browser.app/",
        title: "Zen",
        visits: 4,
        typed: 1,
        lastVisit: 1765000000000,
      },
    ]);
    db.close();
  });
});
