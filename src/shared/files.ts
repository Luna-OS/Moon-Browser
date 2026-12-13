/**
 * The kinds of files Luma opens itself (Ctrl+O, "Open with", a file given
 * on the command line): PDFs in Chromium's viewer, pages, images, text.
 */
export const OPENABLE_FILES = [
  "pdf",
  "html",
  "htm",
  "xhtml",
  "svg",
  "txt",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
];

/** Whether a path names a file Luma opens itself. */
export function isOpenableFile(path: string): boolean {
  const dot = path.lastIndexOf(".");
  return dot > 0 && OPENABLE_FILES.includes(path.slice(dot + 1).toLowerCase());
}
