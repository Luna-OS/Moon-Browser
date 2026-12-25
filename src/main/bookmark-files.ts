/** Bookmarks in and out of an HTML file, which every browser reads and writes. */
import { dialog, type BrowserWindow } from "electron";
import { readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { bookmarksFromHtml, bookmarksToHtml } from "@shared/bookmark-file";
import type { Profile } from "./profile";

const MAX_FILE = 64 * 1024 * 1024;

/** Null when it was cancelled; else how many bookmarks came in, or what went wrong. */
export async function importBookmarkFile(
  win: BrowserWindow,
  profile: Profile,
): Promise<{ added: number; error?: string } | null> {
  const result = await dialog.showOpenDialog(win, {
    title: "Import bookmarks",
    buttonLabel: "Import",
    defaultPath: join(homedir(), "Downloads"),
    filters: [{ name: "Bookmark file (HTML)", extensions: ["html", "htm"] }],
    properties: ["openFile"],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return null;
  try {
    if ((await stat(file)).size > MAX_FILE) return { added: 0, error: "This file is too large" };
    const nodes = bookmarksFromHtml(await readFile(file, "utf8"));
    if (!nodes) return { added: 0, error: "This isn't a bookmark file." };
    return { added: profile.importBookmarks(nodes) };
  } catch (err) {
    return { added: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function exportBookmarkFile(win: BrowserWindow, profile: Profile): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const result = await dialog.showSaveDialog(win, {
    title: "Export bookmarks",
    defaultPath: join(homedir(), "Downloads", `Luma Bookmarks ${day}.html`),
    filters: [{ name: "Bookmark file (HTML)", extensions: ["html"] }],
  });
  if (result.canceled || !result.filePath) return false;
  await writeFile(result.filePath, bookmarksToHtml(profile.bookmarks.get()), { mode: 0o600 });
  return true;
}
