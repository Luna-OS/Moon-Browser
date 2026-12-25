/** The page as a PDF in the downloads folder: "Save as PDF" in the page's menu and the palette. */
import type { WebContents } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { uniquePath } from "./downloads";

/** The most bytes of a name: systems take 255, and " (12).pdf" may follow. */
const MAX_BYTES = 200;

/** The start of `text` that fits, cut between whole characters. */
function fitting(text: string): string {
  let out = "";
  let bytes = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > MAX_BYTES) break;
    out += char;
  }
  return out;
}

/** A file name from a page's title, that every system takes. */
export function pdfName(title: string, fallback: string): string {
  const clean = (text: string) =>
    fitting(
      text
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120),
    ).replace(/^[. ]+|[. ]+$/g, "");
  let name = clean(title) || clean(fallback) || "Luma";
  // Names Windows keeps for itself.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = `_${name}`;
  return `${name}.pdf`;
}

export async function savePagePdf(
  wc: WebContents,
  folder: string,
  name: string,
): Promise<{ path: string; size: number }> {
  const pdf = await wc.printToPDF({
    printBackground: true,
    preferCSSPageSize: true,
    pageSize: "A4",
    margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
  });
  await mkdir(folder, { recursive: true });
  const path = uniquePath(folder, name);
  await writeFile(path, pdf);
  return { path, size: pdf.length };
}
