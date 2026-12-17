/**
 * The filter lists and engine settings of Luma's built-in blocker.
 *
 * The lists are uBlock Origin's own lists plus EasyList, EasyPrivacy and
 * Peter Lowe's list — "unbiased" in Helium's words: no "acceptable ads"
 * exceptions for anyone. They are fetched from the Ghostery adblocker's
 * mirror of the upstream lists (a stable copy on GitHub).
 *
 * HaGeZi's Multi PRO list adds the ad, tracking and telemetry servers the
 * browser lists miss (Yahoo, Yandex, TikTok, Unity ads, phone makers'
 * telemetry). It only lists whole hosts; Luma blocks their requests inside
 * pages but doesn't stop a page on them (see blocksWholePage), so links
 * through them still open.
 */
const MIRROR =
  "https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets";

export interface FilterList {
  name: string;
  url: string;
  /** Another copy of the list, for when the first address can't be reached. */
  mirror?: string;
  annoyance?: boolean;
}

/**
 * uBlock Origin's own lists may use its "trusted" scriptlets (setting
 * cookies and the like), as in uBlock Origin; the others may not.
 */
export function isTrusted(list: FilterList): boolean {
  return list.url.includes("/ublock-origin/");
}

export const FILTER_LISTS: readonly FilterList[] = [
  { name: "uBlock filters", url: `${MIRROR}/ublock-origin/filters.txt` },
  { name: "uBlock filters – 2020", url: `${MIRROR}/ublock-origin/filters-2020.txt` },
  { name: "uBlock filters – 2021", url: `${MIRROR}/ublock-origin/filters-2021.txt` },
  { name: "uBlock filters – 2022", url: `${MIRROR}/ublock-origin/filters-2022.txt` },
  { name: "uBlock filters – 2023", url: `${MIRROR}/ublock-origin/filters-2023.txt` },
  { name: "uBlock filters – 2024", url: `${MIRROR}/ublock-origin/filters-2024.txt` },
  { name: "uBlock filters – 2025", url: `${MIRROR}/ublock-origin/filters-2025.txt` },
  { name: "uBlock filters – 2026", url: `${MIRROR}/ublock-origin/filters-2026.txt` },
  { name: "uBlock filters – Privacy", url: `${MIRROR}/ublock-origin/privacy.txt` },
  { name: "uBlock filters – Badware risks", url: `${MIRROR}/ublock-origin/badware.txt` },
  { name: "uBlock filters – Resource abuse", url: `${MIRROR}/ublock-origin/resource-abuse.txt` },
  { name: "uBlock filters – Quick fixes", url: `${MIRROR}/ublock-origin/quick-fixes.txt` },
  { name: "uBlock filters – Unbreak", url: `${MIRROR}/ublock-origin/unbreak.txt` },
  { name: "EasyList", url: `${MIRROR}/easylist/easylist.txt` },
  { name: "EasyPrivacy", url: `${MIRROR}/easylist/easyprivacy.txt` },
  { name: "Peter Lowe's list", url: `${MIRROR}/peter-lowe/serverlist.txt` },
  {
    name: "HaGeZi's Multi PRO",
    url: "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/pro.txt",
    mirror: "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/pro.txt",
  },
  { name: "EasyList Cookie", url: `${MIRROR}/easylist/easylist-cookie.txt`, annoyance: true },
  {
    name: "uBlock filters – Cookie notices",
    url: `${MIRROR}/ublock-origin/annoyances-cookies.txt`,
    annoyance: true,
  },
  {
    name: "uBlock filters – Other annoyances",
    url: `${MIRROR}/ublock-origin/annoyances-others.txt`,
    annoyance: true,
  },
];

/**
 * Luma's own fixes, after the lists. Bump the version when they
 * change: cached engines without them are then rebuilt at once.
 */
export const MOON_FIXES_ID = "moon-fixes:5";
export const MOON_FIXES = [
  // Netflix's player stops with error NSES-UHX when its own logging requests
  // fail. uBlock Origin blocks them but fakes their success with a scriptlet
  // (no-fetch-if), which in Luma can come too late; let them through.
  "@@||netflix.com/log/$xhr,ping,other",
  "@@||logs.netflix.com^$xhr,ping,other",
  "@@||netflix.com/ichnaea/log$xhr,ping,other",
  "@@||ichnaea.netflix.com^$xhr,ping,other",
  "@@||netflix.com/msl/playapi/cadmium/logblob/$xhr,ping,other",
  // DDoS-Guard's browser check (in front of video hosts such as VOE, which
  // AniWorld and others embed) never finishes when EasyPrivacy blocks its
  // requests: "Checking your browser …" forever.
  "@@||check.ddos-guard.net^$third-party",
].join("\n");

/** Redirect resources and scriptlets (uBlock Origin's resources). */
export const RESOURCES_URL = `${MIRROR}/ublock-origin/resources.json`;

export function listsFor(annoyances: boolean): FilterList[] {
  return FILTER_LISTS.filter((l) => annoyances || !l.annoyance);
}
