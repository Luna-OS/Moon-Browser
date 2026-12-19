import { internalPageOf } from "./internal";

/**
 * What the address bar shows for a URL when it isn't focused: no scheme for
 * the web, nothing for the new tab page.
 */
export function displayUrl(url: string): string {
  if (!url || internalPageOf(url) === "newtab") return "";
  const article = readerArticleUrl(url);
  if (article) return displayUrl(article);
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") {
      const rest = `${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
      return `${u.host}${rest}`;
    }
  } catch {
    // fall through
  }
  return url;
}

/** Hostname without "www." for compact labels. */
export function shortHost(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "moon:") return `moon://${u.hostname}`;
    if (u.protocol === "file:") return "file";
    return u.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The article a reader view (moon://reader/#…) shows, or null for any other address. */
export function readerArticleUrl(url: string): string | null {
  if (!url.startsWith("moon://reader/#")) return null;
  try {
    const article = decodeURIComponent(url.slice("moon://reader/#".length));
    return /^https?:\/\//i.test(article) ? article : null;
  } catch {
    return null;
  }
}
