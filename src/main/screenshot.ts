/**
 * Screenshots of a page (Ctrl+Shift+S, the menu, the palette): what is in
 * view, or the whole page however long. The picture goes to the clipboard
 * and, as a PNG, to the downloads folder. The whole page is taken through
 * Chromium's own screenshot of the page beyond the window (DevTools
 * protocol), cut off at a height no image viewer chokes on.
 */
import { ClipboardItem, clipboard, type WebContents } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type ScreenshotMode = "visible" | "page";

/** Taller pages are cut here: 16384 is where many image tools give up. */
const MAX_HEIGHT = 16_384;

async function wholePage(wc: WebContents): Promise<Buffer | null> {
  const dbg = wc.debugger;
  const attached = dbg.isAttached();
  try {
    if (!attached) dbg.attach("1.3");
    const metrics = (await dbg.sendCommand("Page.getLayoutMetrics")) as {
      cssContentSize?: { width: number; height: number };
      contentSize?: { width: number; height: number };
    };
    const size = metrics.cssContentSize ?? metrics.contentSize;
    if (!size) return null;
    const shot = (await dbg.sendCommand("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: {
        x: 0,
        y: 0,
        width: Math.ceil(size.width),
        height: Math.min(MAX_HEIGHT, Math.ceil(size.height)),
        scale: 1,
      },
    })) as { data?: string };
    return shot.data ? Buffer.from(shot.data, "base64") : null;
  } catch {
    // DevTools of another tool is attached, or the page went away.
    return null;
  } finally {
    if (!attached && dbg.isAttached()) dbg.detach();
  }
}

/** The file name: "Luma Screenshot 2026-12-19 20.15.03.png". */
export function screenshotName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Luma Screenshot ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}.${p(now.getSeconds())}.png`;
}

/**
 * Takes the screenshot, copies it and saves it in `folder`. Returns the
 * file's path, or null where nothing could be taken.
 */
export async function takeScreenshot(
  wc: WebContents,
  mode: ScreenshotMode,
  folder: string,
): Promise<{ path: string; whole: boolean } | null> {
  let png = mode === "page" ? await wholePage(wc) : null;
  const whole = png !== null;
  if (!png) png = (await wc.capturePage()).toPNG();
  if (!png.length) return null;
  await clipboard
    .write([
      new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) }),
    ])
    .catch(() => undefined);
  await mkdir(folder, { recursive: true });
  const path = join(folder, screenshotName());
  await writeFile(path, png);
  return { path, whole };
}
