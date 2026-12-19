/**
 * The reader view: Mozilla's Readability (as in Firefox) finds the article
 * in a page. It runs in an isolated world of the page, on a copy of its
 * document, so neither the page's scripts nor its layout change; only the
 * article's text and pictures come back. moon://reader shows it, sanitized
 * once more (src/renderer/pages/ReaderPage.tsx) under a CSP without scripts.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ReaderArticle } from "@shared/types";

/** Readability's own files: next to the bundle (out/main), or from node_modules in development. */
function source(file: string): string {
  const bundled = join(__dirname, file);
  if (existsSync(bundled)) return readFileSync(bundled, "utf8");
  const require = createRequire(__filename);
  return readFileSync(require.resolve(`@mozilla/readability/${file}`), "utf8");
}

let scripts: { readerable: string; extract: string } | null = null;

function load(): { readerable: string; extract: string } {
  if (scripts) return scripts;
  const readability = source("Readability.js");
  const readerable = source("Readability-readerable.js");
  scripts = {
    readerable: `(() => {
${readerable}
return {
  readerable: location.protocol.startsWith("http") && isProbablyReaderable(document, { minContentLength: 140, minScore: 20 }),
  lang: (document.documentElement.lang || "").slice(0, 35),
};
})()`,
    extract: `(() => {
${readability}
const article = new Readability(document.cloneNode(true), { charThreshold: 400 }).parse();
if (!article || !article.content) return null;
return {
  url: location.href,
  title: article.title || document.title || "",
  byline: article.byline || "",
  siteName: article.siteName || "",
  content: article.content,
  length: article.length || 0,
  lang: article.lang || document.documentElement.lang || "",
  dir: article.dir || "",
  excerpt: article.excerpt || "",
};
})()`,
  };
  return scripts;
}

/** The world Readability runs in: its own, apart from the page's and other Luma scripts. */
export const READER_WORLD = 1079;

export const readerableScript = (): string => load().readerable;
export const extractScript = (): string => load().extract;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** What came back from the page, checked: it is the web's data. */
export function parseArticle(raw: unknown): ReaderArticle | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const content = str(r.content, 5_000_000);
  const url = str(r.url, 32_768);
  if (!content || !/^https?:/i.test(url)) return null;
  return {
    url,
    title: str(r.title, 1000),
    byline: str(r.byline, 500),
    siteName: str(r.siteName, 200),
    content,
    length: typeof r.length === "number" && Number.isFinite(r.length) ? r.length : 0,
    lang: str(r.lang, 35),
    dir: r.dir === "rtl" ? "rtl" : "ltr",
    excerpt: str(r.excerpt, 600),
  };
}

/** moon://reader for a tab whose article is `url` (the address keeps the way back). */
export function readerUrl(url: string): string {
  return `moon://reader/#${encodeURIComponent(url)}`;
}
