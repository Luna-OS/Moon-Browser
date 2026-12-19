/**
 * Dark websites everywhere (Settings → Appearance): a light page is shown
 * inverted, with its pictures and videos turned back, as Dark Reader's
 * filter mode does. Pages that are dark already, or say they have a dark
 * scheme of their own, stay as they are; so do sites on the exception list.
 */

/** The page's colours, flipped; pictures, videos and frames flipped back. */
export const FORCE_DARK_CSS = `
html {
  filter: invert(0.9) hue-rotate(180deg) !important;
  background: #fff !important;
}
img, picture, video, canvas, iframe, embed, object, svg image,
[style*="background-image"], [role="img"] {
  filter: invert(1) hue-rotate(180deg) !important;
}
picture img, a[style*="background-image"] img {
  filter: none !important;
}
`;

/**
 * Runs in the page's isolated world: true where the page is light and has
 * no dark look of its own (its background, or that of its body, is bright).
 */
export const LIGHT_PAGE_SCRIPT = `(() => {
  const root = document.documentElement;
  if (!root || !document.body) return false;
  const scheme = getComputedStyle(root).colorScheme || "";
  if (/^dark$/.test(scheme.trim())) return false;
  const bg = (el) => {
    const c = getComputedStyle(el).backgroundColor;
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(",").map((x) => parseFloat(x));
    return a < 0.1 ? null : 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const light = bg(document.body) ?? bg(root) ?? 255;
  return light > 140;
})()`;

/** The world the check runs in: apart from the page's and Luma's other scripts. */
export const FORCE_DARK_WORLD = 1080;
