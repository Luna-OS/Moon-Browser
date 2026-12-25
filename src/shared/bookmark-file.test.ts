import { describe, expect, it } from "vitest";
import { bookmarksFromHtml, bookmarksToHtml } from "./bookmark-file";
import type { Bookmark } from "./types";

const entry = (b: Partial<Bookmark> & { id: string }): Bookmark => ({
  url: "",
  title: "",
  favicon: null,
  parent: null,
  isFolder: false,
  created: 1_700_000_000_000,
  ...b,
});

describe("a bookmark file", () => {
  it("comes back as it went out, folders and all", () => {
    const html = bookmarksToHtml([
      entry({ id: "1", url: "https://a.example/?x=1&y=2", title: 'A "quoted" <b>title</b>' }),
      entry({ id: "2", title: "Anime & Films", isFolder: true }),
      entry({ id: "3", url: "https://b.example/", title: "B", parent: "2" }),
      entry({ id: "4", title: "Empty", isFolder: true, parent: "2" }),
    ]);
    expect(html).not.toContain("<b>title");
    expect(bookmarksFromHtml(html)).toEqual([
      { kind: "url", url: "https://a.example/?x=1&y=2", title: 'A "quoted" <b>title</b>' },
      {
        kind: "folder",
        title: "Anime & Films",
        children: [
          { kind: "url", url: "https://b.example/", title: "B" },
          { kind: "folder", title: "Empty", children: [] },
        ],
      },
    ]);
  });

  it("reads another browser's file", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p>
    <DT><A HREF="https://bar.example/" ICON="data:image/png;base64,AA==">On the bar &#8211; first</A>
  </DL><p>
  <DT><H3>Other</H3>
  <DL><p>
    <DT><A HREF="https://other.example/">Other</A>
    <DT><A HREF="javascript:alert(1)">Bookmarklet</A>
  </DL><p>
  <DT><A HREF="https://loose.example/">Loose</A>
</DL><p>`;
    expect(bookmarksFromHtml(html)).toEqual([
      { kind: "url", url: "https://bar.example/", title: "On the bar – first" },
      {
        kind: "folder",
        title: "Other",
        children: [{ kind: "url", url: "https://other.example/", title: "Other" }],
      },
      { kind: "url", url: "https://loose.example/", title: "Loose" },
    ]);
  });

  it("knows when a file is something else", () => {
    expect(bookmarksFromHtml("<html><body>Hello</body></html>")).toBeNull();
  });
});
