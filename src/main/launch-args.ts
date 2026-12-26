/** What Luma was started with, and starting it again. */
import { app } from "electron";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isOpenableFile } from "@shared/files";

/** The address an argument opens: a web address or a local file. */
function urlOf(arg: string): string | null {
  if (!arg || arg.startsWith("-")) return null;
  if (/^https?:\/\//i.test(arg) || /^file:\/\//i.test(arg)) return arg;
  return isOpenableFile(arg) && existsSync(arg) ? pathToFileURL(resolve(arg)).href : null;
}

/** Web addresses and local files passed on the command line. */
export function urlsFromArgv(argv: string[]): string[] {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .map(urlOf)
    .filter((url) => url !== null);
}

/**
 * Starts Luma again once it has quit, with these links — and without the
 * ones it was started with, which are open (or closed) tabs by now.
 */
export function relaunch(urls: string[]): void {
  const args = process.argv.slice(1).filter((arg) => !urlOf(arg));
  // Linux: Electron sets this for itself, and a Luma that inherits it crashes
  // as it starts (its GPU process can't be launched).
  delete process.env.CHROME_DESKTOP;
  app.relaunch({
    args: [...args, ...urls],
    // An AppImage runs from a folder that is gone once it quits.
    ...(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : {}),
  });
}
