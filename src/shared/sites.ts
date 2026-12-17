/**
 * Sites and parties: which requests are "third-party" is decided by the
 * registrable domain (eTLD+1) from the Public Suffix List, the same way
 * Chromium draws the line for cookies.
 */
import { getDomain, getHostname } from "tldts";

/** The site of an URL: its registrable domain, or the host for IPs/localhost. */
export function siteOf(url: string): string | null {
  const host = getHostname(url);
  if (!host) return null;
  return (getDomain(url, { allowPrivateDomains: true }) ?? host).toLowerCase();
}

/** The site for protection toggles: like siteOf, without "www.". */
export function protectionSiteOf(url: string): string | null {
  if (!/^https?:/i.test(url)) return null;
  return siteOf(url)?.replace(/^www\./, "") ?? null;
}

/** True when `requestUrl` belongs to another site than the page `topUrl`. */
export function isThirdParty(requestUrl: string, topUrl: string): boolean {
  const a = siteOf(requestUrl);
  const b = siteOf(topUrl);
  if (!a || !b) return false;
  return a !== b;
}

/**
 * An ad pop-up from an embedded player: the click that opened it was in a
 * frame of another site than the page (a video host such as VOE inside
 * AniWorld), and it leads to a third site, neither the page's nor the
 * frame's. A player's own links stay with the frame's site, and well-known
 * embeds (OPEN_EMBEDS) may open anything.
 */
/**
 * Well-known embeds whose links lead anywhere on purpose (comments, posts,
 * videos, sign-in and payment): their pop-ups are never taken for ads.
 */
const OPEN_EMBEDS = new Set([
  "youtube.com",
  "youtube-nocookie.com",
  "google.com",
  "vimeo.com",
  "twitch.tv",
  "spotify.com",
  "soundcloud.com",
  "disqus.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "reddit.com",
  "redditmedia.com",
  "linkedin.com",
  "bsky.app",
  "github.com",
  "codepen.io",
  "stripe.com",
  "paypal.com",
  "apple.com",
  "microsoft.com",
  "live.com",
]);

export function isEmbedAdPopup(
  popupUrl: string,
  topUrl: string,
  frameOrigin: string | null,
): boolean {
  if (!frameOrigin) return false;
  const top = siteOf(topUrl);
  const frame = siteOf(frameOrigin);
  const popup = siteOf(popupUrl);
  if (!top || !frame || !popup || frame === top || OPEN_EMBEDS.has(frame)) return false;
  return popup !== top && popup !== frame;
}

export function originOf(url: string): string {
  try {
    const u = new URL(url);
    return u.origin === "null" ? url : u.origin;
  } catch {
    return url;
  }
}
