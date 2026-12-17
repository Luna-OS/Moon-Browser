/**
 * MoonTok, Luma's TikTok mod: which pages it is for, its themes and the
 * choices it reads from the settings. The look is in src/main/tiktok/theme.ts,
 * the page script (performance, shortcuts, the theme switcher on the page)
 * in src/main/tiktok/page.ts.
 */

/** The themes, in the order the switchers show them. */
export const TIKTOK_THEMES = ["moon", "amoled", "light", "original"] as const;
export type TikTokTheme = (typeof TIKTOK_THEMES)[number];

export const TIKTOK_THEME_LABELS: Record<TikTokTheme, string> = {
  moon: "Moon",
  amoled: "AMOLED",
  light: "Clean Light",
  original: "Original",
};

/** The event and attribute by which the switcher on the page hands a theme to the preload. */
export const PICK_EVENT = "moontok-pick";
export const PICK_ATTRIBUTE = "data-moontok-pick";

/** What the page script needs to know, from the settings. */
export interface TikTokPrefs {
  theme: TikTokTheme;
  /** No transitions, animations or blur behind glass. */
  calm: boolean;
  /** "Get the app" buttons and pop-ups. */
  hideApp: boolean;
  /** Promotion banners. */
  hideBanners: boolean;
  /** "Get coins" links and coin promotions (not Live's gift panel). */
  hideCoins: boolean;
  /** Suggested accounts and the footer in the sidebar. */
  hideSuggestions: boolean;
  /** A larger video in the middle, comments beside it. */
  wide: boolean;
  /** ↑/↓ next/previous video, L like, M mute, C comments. */
  shortcuts: boolean;
}

export function isTikTokTheme(value: unknown): value is TikTokTheme {
  return typeof value === "string" && (TIKTOK_THEMES as readonly string[]).includes(value);
}

/** TikTok's own pages (and its subdomains), over HTTPS. */
export function isTikTok(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "tiktok.com" || hostname.endsWith(".tiktok.com"));
  } catch {
    return false;
  }
}

export function tiktokPrefs(s: {
  tiktokTheme: TikTokTheme;
  tiktokCalm: boolean;
  tiktokHideApp: boolean;
  tiktokHideBanners: boolean;
  tiktokHideCoins: boolean;
  tiktokHideSuggestions: boolean;
  tiktokWide: boolean;
  tiktokShortcuts: boolean;
}): TikTokPrefs {
  return {
    theme: s.tiktokTheme,
    calm: s.tiktokCalm,
    hideApp: s.tiktokHideApp,
    hideBanners: s.tiktokHideBanners,
    hideCoins: s.tiktokHideCoins,
    hideSuggestions: s.tiktokHideSuggestions,
    wide: s.tiktokWide,
    shortcuts: s.tiktokShortcuts,
  };
}
