/**
 * MoonTok, TikTok in Luma's look: the CSS that the page script
 * (./page.ts) switches by attributes on <html>, so a new theme or choice
 * applies at once, without a reload.
 *
 * - `data-moontok="moon|amoled|light|original"`: the theme. Each theme is a
 *   set of `--mt-*` custom properties; one block maps them onto TikTok's own
 *   colour tokens (its TUX design system: `--ui-page-*`, `--ui-text-*`,
 *   `--ui-shape-*`, …), which recolours the whole site without touching its
 *   layout. A new theme is just another set of `--mt-*` values. "original"
 *   sets none of them: TikTok keeps its look, only the fixes below stay.
 * - `data-moontok-calm`, `-hide-app`, `-hide-banners`, `-hide-coins`,
 *   `-hide-suggestions`, `-wide`: the choices in Settings → TikTok.
 *
 * TikTok renames its CSS classes with every build (`css-1x4gp7x-…-DivModalMask`),
 * so the selectors hold on to what stays: its `data-e2e` test hooks, ARIA
 * attributes and links, and only after those the readable part of a class
 * name (`[class*="-DivSideNavContainer"]`). A later build that renames one
 * merely loses that detail, never the page's function: nothing here hides
 * or moves anything the user acts on, except the clutter chosen in Settings.
 */

import { MOON_FACE, MOON_GLOW, TOP_BAR_STARS, TRAIL } from "../youtube/theme";

/** The themes' values. Moon's are MoonTube's (youtube/theme.ts). */
const THEMES = {
  moon: `
    color-scheme: dark;
    --mt-bg: #0d0a23;
    --mt-bg-2: #1a1540;
    --mt-bg-3: #211a4c;
    --mt-sheet: #1a1540;
    --mt-sheet-2: #211a4c;
    --mt-sheet-3: #2c2460;
    --mt-text: #f4f1ff;
    --mt-text-2: #b3abd6;
    --mt-text-3: #786f9e;
    --mt-tint: #b9aefb;
    --mt-line: rgb(185 174 251 / 0.2);
    --mt-accent: #7f6fe0;
    --mt-on-accent: #ffffff;
    --mt-accent-text: #b9aefb;
    --mt-secondary: #9ad7f5;
    --mt-on-secondary: #0d0a23;
    --mt-scrollbar: #4a3f8f;
    --mt-selection: rgb(185 174 251 / 0.35);
    --mt-header: ${TOP_BAR_STARS};
    --mt-trail: ${TRAIL};
  `,
  amoled: `
    color-scheme: dark;
    --mt-bg: #000000;
    --mt-bg-2: #0a0a0a;
    --mt-bg-3: #141414;
    --mt-sheet: #0a0a0a;
    --mt-sheet-2: #141414;
    --mt-sheet-3: #1e1e1e;
    --mt-text: #ececec;
    --mt-text-2: rgb(255 255 255 / 0.68);
    --mt-text-3: rgb(255 255 255 / 0.42);
    --mt-tint: #ffffff;
    --mt-line: rgb(255 255 255 / 0.08);
    --mt-accent: #e8e8e8;
    --mt-on-accent: #000000;
    --mt-accent-text: #ffffff;
    --mt-secondary: #bdbdbd;
    --mt-on-secondary: #000000;
    --mt-scrollbar: #2a2a2a;
    --mt-selection: rgb(255 255 255 / 0.22);
    --mt-header: #000000;
    --mt-trail: #e8e8e8;
  `,
  light: `
    color-scheme: light;
    --mt-bg: #ffffff;
    --mt-bg-2: #f7f7f9;
    --mt-bg-3: #efeff3;
    --mt-sheet: #ffffff;
    --mt-sheet-2: #f7f7f9;
    --mt-sheet-3: #efeff3;
    --mt-text: #1c1b22;
    --mt-text-2: rgb(28 27 34 / 0.72);
    --mt-text-3: rgb(28 27 34 / 0.5);
    --mt-tint: #1c1b22;
    --mt-line: rgb(28 27 34 / 0.08);
    --mt-accent: #5b4bc4;
    --mt-on-accent: #ffffff;
    --mt-accent-text: #5b4bc4;
    --mt-secondary: #3d7fa6;
    --mt-on-secondary: #ffffff;
    --mt-scrollbar: #d4d3dc;
    --mt-selection: rgb(91 75 196 / 0.18);
    --mt-header: #ffffff;
    --mt-trail: #5b4bc4;
  `,
} as const;

export type ThemedTikTok = keyof typeof THEMES;

/** `color-mix` of a theme colour with transparency. */
const mix = (v: string, percent: number) =>
  `color-mix(in srgb, var(${v}) ${percent}%, transparent)`;

/**
 * TikTok's colour tokens, taken from the theme's. TikTok names most of them
 * twice: as `--ui-…` and as `--tux-v2-color-ui-…` (its components read the
 * latter); both are set from this one list.
 */
const UI_TOKENS: Record<string, string> = {
  "ui-page-flat-1": "var(--mt-bg)",
  "ui-page-flat-2": "var(--mt-bg-2)",
  "ui-page-flat-3": "var(--mt-bg-3)",
  "ui-page-grouped-1": "var(--mt-bg)",
  "ui-page-grouped-2": "var(--mt-bg-2)",
  "ui-page-grouped-3": "var(--mt-bg-3)",
  "ui-sheet-flat-1": "var(--mt-sheet)",
  "ui-sheet-flat-2": "var(--mt-sheet-2)",
  "ui-sheet-flat-3": "var(--mt-sheet-3)",
  "ui-sheet-grouped-1": "var(--mt-sheet)",
  "ui-sheet-grouped-2": "var(--mt-sheet-2)",
  "ui-sheet-grouped-3": "var(--mt-sheet-3)",
  "ui-text-1": "var(--mt-text)",
  "ui-text-1-display": "var(--mt-text)",
  "ui-text-2": "var(--mt-text-2)",
  "ui-text-3": "var(--mt-text-3)",
  "ui-text-placeholder": "var(--mt-text-3)",
  "ui-text-primary": "var(--mt-accent-text)",
  "ui-text-primary-display": "var(--mt-accent-text)",
  "ui-text-secondary": "var(--mt-secondary)",
  "ui-text-secondary-display": "var(--mt-secondary)",
  "ui-shape-primary": "var(--mt-accent)",
  "ui-shape-primary-2": mix("--mt-accent", 60),
  "ui-shape-primary-3": mix("--mt-accent", 43),
  "ui-shape-primary-4": mix("--mt-accent", 27),
  "ui-shape-text-1-on-primary": "var(--mt-on-accent)",
  "ui-shape-text-2-on-primary": mix("--mt-on-accent", 78),
  "ui-shape-secondary": "var(--mt-secondary)",
  "ui-shape-secondary-2": mix("--mt-secondary", 50),
  "ui-shape-secondary-3": mix("--mt-secondary", 32),
  "ui-shape-secondary-4": mix("--mt-secondary", 21),
  "ui-shape-secondary-5": mix("--mt-secondary", 13),
  "ui-shape-text-1-on-secondary": "var(--mt-on-secondary)",
  "ui-shape-neutral-2": mix("--mt-tint", 30),
  "ui-shape-neutral-3": mix("--mt-tint", 18),
  "ui-shape-neutral-4": mix("--mt-tint", 12),
  "ui-sheet-backdrop-1": mix("--mt-bg", 72),
  "ui-sheet-backdrop-2": mix("--mt-bg", 52),
  "brand-tiktok-razzmatazz": "var(--mt-accent)",
  "brand-tiktok-splash": "var(--mt-secondary)",
  "brand-tiktok-background": "var(--mt-bg)",
  "feed-anchor-bg": mix("--mt-bg-2", 40),
};

/** The older names TikTok's components still read (`--tux-color…`). */
const TUX_TOKENS: Record<string, string> = {
  colorPrimary: "var(--mt-accent)",
  "colorPrimary-tint-4": "var(--mt-accent)",
  "colorPrimary-tint-8": "var(--mt-accent)",
  "colorPrimary-tint-12": "var(--mt-accent)",
  "colorPrimary-opacity-0": mix("--mt-accent", 0),
  "colorPrimary-opacity-4": mix("--mt-accent", 4),
  "colorPrimary-opacity-8": mix("--mt-accent", 8),
  "colorPrimary-opacity-12": mix("--mt-accent", 12),
  colorBGBrand: mix("--mt-accent", 34),
  colorLink: "var(--mt-accent-text)",
  colorSecondary: "var(--mt-secondary)",
  colorBGPrimary: "var(--mt-bg)",
  colorBGSecondary: "var(--mt-bg-2)",
  "colorBGSecondary-tint-4": "var(--mt-bg-2)",
  "colorBGSecondary-tint-8": "var(--mt-bg-3)",
  "colorBGSecondary-tint-12": "var(--mt-bg-3)",
  colorBGTertiary: "var(--mt-bg-3)",
  colorBGQuaternary: "var(--mt-sheet-3)",
  colorBGQuinary: "var(--mt-sheet-3)",
  colorBGPlaceholderOpaque: "var(--mt-bg-2)",
  colorBGCreation: "var(--mt-bg)",
  colorBGCreation2: "var(--mt-bg-2)",
  colorBGCreation3: "var(--mt-bg)",
  colorBGCreation4: "var(--mt-bg-2)",
  colorBGInput: mix("--mt-tint", 12),
  colorBGInput2: mix("--mt-tint", 8),
  colorBGSecondary2: mix("--mt-tint", 8),
  colorBGTertiary2: mix("--mt-tint", 12),
  colorBGPlaceholderDefault: mix("--mt-tint", 8),
  colorBGView: mix("--mt-tint", 4),
  colorLineSecondary: "var(--mt-line)",
  colorTextPrimary: "var(--mt-text)",
  colorTextSecondary: "var(--mt-text-2)",
  colorTextTertiary: "var(--mt-text-3)",
  colorTextQuaternary: "var(--mt-text-3)",
};

const TOKENS = [
  ...Object.entries(UI_TOKENS).flatMap(([name, value]) => [
    `--${name}: ${value} !important;`,
    `--tux-v2-color-${name}: ${value} !important;`,
  ]),
  ...Object.entries(TUX_TOKENS).map(([name, value]) => `--tux-${name}: ${value} !important;`),
].join("\n  ");

/** A post's picture: what hiding clutter must never take along. */
const MEDIA =
  'video, canvas, [data-e2e="feed-video"], [class*="-DivVideoPlayerContainer"], [class*="-DivPhotoVideoContainer"]';

/** <html> with a theme on (not "original"). */
const THEMED = 'html[data-moontok]:not([data-moontok="original"])';
/** The same, and TikTok's own nested scopes, which redefine its tokens. */
const SCOPES = `${THEMED}, ${THEMED} [data-tux-color-scheme], ${THEMED} [data-theme]`;

const THEME_CSS = `
${Object.entries(THEMES)
  .map(([name, values]) => `html[data-moontok="${name}"] { ${values} }`)
  .join("\n")}

${SCOPES} { ${TOKENS} }

${THEMED},
${THEMED} body {
  background: var(--mt-bg) !important;
  color: var(--mt-text);
  scrollbar-color: var(--mt-scrollbar) transparent;
}
${THEMED} ::selection { background: var(--mt-selection); }

/* The top bar and the sidebar: the night (Moon's has its stars). */
${THEMED} [class*="-DivHeaderWrapperMain"] {
  background: var(--mt-header) !important;
}
${THEMED} [class*="-DivSideNavContainer"] {
  background: var(--mt-bg) !important;
  border-color: var(--mt-line) !important;
}
${THEMED} [data-e2e="search-box"],
${THEMED} [data-e2e="nav-search"] {
  border-color: var(--mt-line) !important;
}

/* TikTok's sign-in and other dialogs bring colours of their own. */
${THEMED} [class*="-DivModalContent"] {
  background: var(--mt-sheet) !important;
  color: var(--mt-text) !important;
}
${THEMED} [data-e2e="channel-item"] {
  background: ${mix("--mt-tint", 10)} !important;
  border-color: var(--mt-line) !important;
  color: var(--mt-text) !important;
}
${THEMED} [data-e2e="login-modal"] :is(h1, h2, h3, p, span, div) {
  color: var(--mt-text) !important;
}
${THEMED} [data-e2e="login-modal"] :is([data-e2e="policy-confirm-tips"], [data-e2e="bottom-text"]) {
  color: var(--mt-text-2) !important;
}
${THEMED} [data-e2e="login-modal"] a,
${THEMED} [data-e2e="login-modal"] a *,
${THEMED} [data-e2e="bottom-sign-up"] {
  color: var(--mt-accent-text) !important;
}
${THEMED} [data-e2e="top-login-button"] {
  background: var(--mt-accent) !important;
  color: var(--mt-on-accent) !important;
}

/* The progress bar: MoonTube's lavender trail, and its moon on Moon. */
${THEMED} [data-e2e="anchoring-progress-bar"] [class*="-DivProgressBarElapsed"] {
  background: var(--mt-trail) !important;
}
html[data-moontok="moon"] [data-e2e="anchoring-progress-bar"] [class*="-DivProgressBarElapsed"] {
  box-shadow: 0 0 6px rgb(185 174 251 / 0.65);
}
html[data-moontok="moon"] [data-e2e="anchoring-progress-bar"] [class*="-DivProgressBarScrubHead"] {
  background-color: #c9c7d4 !important;
  background-image: ${MOON_FACE} !important;
  box-shadow: ${MOON_GLOW} !important;
  border-radius: 50% !important;
}

/* Clean Light: calm, with more room between the parts of a page. */
html[data-moontok="light"] [class*="-DivSideNavContainer"] {
  border-right: 1px solid var(--mt-line) !important;
}
html[data-moontok="light"] [data-e2e^="nav-"] {
  margin-block: 2px !important;
}
html[data-moontok="light"] [data-e2e="recommend-list-item-container"] {
  padding-block: 8px !important;
}
`;

/**
 * Lighter pages, in every theme ("original" too): long lists draw only what
 * is in view.
 */
const PERFORMANCE_CSS = `
html[data-moontok] [data-e2e="user-post-item"],
html[data-moontok] [data-e2e="user-liked-item"],
html[data-moontok] [data-e2e="favorites-item"],
html[data-moontok] [data-e2e="search_top-item"],
html[data-moontok] [data-e2e="search_video-item"] {
  content-visibility: auto;
  contain-intrinsic-size: auto 320px auto 420px;
}
html[data-moontok] [data-e2e="comment-level-1"],
html[data-moontok] [class*="-DivCommentObjectWrapper"],
html[data-moontok] [class*="-DivCommentItemWrapper"] {
  content-visibility: auto;
  contain-intrinsic-size: auto 96px;
}
`;

/** No transitions, animations or blur: the page settles at once. */
const CALM_CSS = `
html[data-moontok-calm],
html[data-moontok-calm] *,
html[data-moontok-calm] *::before,
html[data-moontok-calm] *::after {
  /* A millisecond, not none: TikTok waits for some of them to end. */
  transition-duration: 1ms !important;
  transition-delay: 0s !important;
  animation-duration: 1ms !important;
  animation-delay: 0s !important;
  animation-iteration-count: 1 !important;
  scroll-behavior: auto !important;
  backdrop-filter: none !important;
}
/* The blurred glow of the video's colours around it. Never a box that holds
   the video or picture itself: some layouts put the player in one, and the
   post would show only its buttons. */
html[data-moontok-calm] :is([data-e2e="anchoring-ambient"], [class*="-DivAmbientLayer"], [class*="-DivBlurBackground"]):not(:has(${MEDIA})) {
  display: none !important;
}
`;

/** The clutter, each kind on its own switch. */
const HIDE_CSS = `
html[data-moontok-hide-app] :is([data-e2e="side-nav-utilities-get-app"], [data-e2e*="get-app" i], [data-e2e*="download-app" i], [class*="-DivDownloadApp"], [class*="-DivGetApp"], [class*="-DivAppPrompt"], [class*="-DivOpenAppBanner"], [data-moontok-app-prompt]):not(:has(${MEDIA})) {
  display: none !important;
}

html[data-moontok-hide-banners] :is([data-e2e*="banner" i], [class*="-DivBannerContainer"], [class*="-DivPromotionBanner"], [class*="-DivTopBanner"]):not(:has(${MEDIA})) {
  display: none !important;
}

/* Coin promotions in the sidebar and the top bar; Live's gift panel stays. */
html[data-moontok-hide-coins] [data-e2e="side-nav-utilities-get-coin"],
html[data-moontok-hide-coins] [data-e2e*="get-coin" i],
html[data-moontok-hide-coins] [class*="-DivSideNavContainer"] a[href*="/coin"],
html[data-moontok-hide-coins] [class*="-DivHeaderWrapperMain"] a[href*="/coin"] {
  display: none !important;
}
/* With both of its buttons gone, their row goes too. */
html[data-moontok-hide-app][data-moontok-hide-coins] [data-e2e="side-nav-utilities"] {
  display: none !important;
}

/* Suggested accounts and the footer of links in the sidebar. */
html[data-moontok-hide-suggestions] [class*="-DivSideNavContainer"] [data-e2e*="suggest" i],
html[data-moontok-hide-suggestions] [class*="-DivSideNavContainer"] [class*="-DivSuggest"],
html[data-moontok-hide-suggestions] [class*="-DivSideNavContainer"] [class*="-DivFooterContainer"],
html[data-moontok-hide-suggestions] [class*="-DivSideNavContainer"] [data-e2e="copyright"] {
  display: none !important;
}
`;

/**
 * The desktop layout: the video larger and in the middle; with the comments
 * open, they sit beside it instead of over it.
 */
const WIDE_CSS = `
html[data-moontok-wide] [data-e2e="anchoring-player-column"] {
  padding-inline: 0 !important;
}
html[data-moontok-wide] [data-e2e="feed-video"] video,
html[data-moontok-wide] [class*="-DivBrowserModeContainer"] video {
  object-fit: contain !important;
}
html[data-moontok-wide] [data-e2e="recommend-list-item-container"]:has([data-moontok-comments]) {
  display: flex !important;
  gap: 16px;
}
html[data-moontok-wide] [data-e2e="recommend-list-item-container"]:has([data-moontok-comments]) > * {
  flex: 1 1 auto;
  min-width: 0;
}
html[data-moontok-wide] [data-moontok-comments] {
  position: relative !important;
  inset: auto !important;
  flex: 0 0 min(420px, 34vw) !important;
  max-height: 100% !important;
  overflow: auto !important;
  border-radius: 16px;
  background: var(--mt-sheet, var(--ui-sheet-flat-1)) !important;
}
`;

export const TIKTOK_CSS = THEME_CSS + PERFORMANCE_CSS + CALM_CSS + HIDE_CSS + WIDE_CSS;
