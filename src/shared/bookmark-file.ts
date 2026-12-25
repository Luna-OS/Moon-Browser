/**
 * Bookmarks in and out of an HTML file, the format every browser exports and
 * imports ("Netscape bookmark file"): nested <DL> lists, <H3> for a folder,
 * <A> for a bookmark. Read as text, never as a page.
 */
import { childrenOf } from "./bookmarks";
import type { ImportedNode } from "./import";
import type { Bookmark } from "./types";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const unescapeHtml = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[(name as string).toLowerCase()] ?? all;
    const code = hex ? parseInt(hex as string, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

export function bookmarksToHtml(list: readonly Bookmark[]): string {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
    // Other browsers put what is in this folder on their own bar.
    '    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>',
    "    <DL><p>",
  ];
  const seconds = (b: Bookmark) => Math.floor((b.created || 0) / 1000);
  const walk = (parent: string | null, depth: number) => {
    if (depth > 34) return;
    const pad = "    ".repeat(depth);
    for (const b of childrenOf(list, parent)) {
      if (b.isFolder) {
        lines.push(`${pad}<DT><H3 ADD_DATE="${seconds(b)}">${escapeHtml(b.title)}</H3>`);
        lines.push(`${pad}<DL><p>`);
        walk(b.id, depth + 1);
        lines.push(`${pad}</DL><p>`);
      } else {
        lines.push(
          `${pad}<DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${seconds(b)}">${escapeHtml(b.title)}</A>`,
        );
      }
    }
  };
  walk(null, 2);
  lines.push("    </DL><p>", "</DL><p>", "");
  return lines.join("\n");
}

/** What a bookmark file holds; null when it isn't one. */
export function bookmarksFromHtml(html: string): ImportedNode[] | null {
  if (!/<!DOCTYPE\s+NETSCAPE-Bookmark-file/i.test(html.slice(0, 2000)) && !/<DL\b/i.test(html))
    return null;
  const root: ImportedNode[] = [];
  /** The lists open right now, the innermost last. */
  const open: ImportedNode[][] = [];
  let folder: { node: Extract<ImportedNode, { kind: "folder" }>; bar: boolean } | null = null;
  const tags = /<DL\b[^>]*>|<\/DL\s*>|<H3\b([^>]*)>([^<]*)<\/H3\s*>|<A\b([^>]*)>([^<]*)<\/A\s*>/gi;
  for (const m of html.matchAll(tags)) {
    const tag = m[0].slice(0, 4).toUpperCase();
    const into = open[open.length - 1] ?? root;
    if (tag.startsWith("<DL")) {
      // The list right after a folder's name is that folder's; the bookmarks
      // bar's own goes straight onto Luma's.
      open.push(folder ? (folder.bar ? root : folder.node.children) : into);
      folder = null;
    } else if (tag === "</DL") {
      open.pop();
    } else if (tag.startsWith("<H3")) {
      const bar = /PERSONAL_TOOLBAR_FOLDER\s*=\s*"?true/i.test(m[1]);
      const title = unescapeHtml(m[2]).trim().slice(0, 512);
      const node = { kind: "folder" as const, title, children: [] };
      folder = { node, bar };
      if (!bar && open.length < 32) into.push(node);
    } else {
      const href = /\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]);
      const url = unescapeHtml(href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
      if (/^(https?|file):/i.test(url) && url.length <= 8192)
        into.push({ kind: "url", url, title: unescapeHtml(m[4]).trim().slice(0, 512) });
    }
  }
  return root;
}
