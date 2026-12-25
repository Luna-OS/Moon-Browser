/**
 * Parts of websites the person hid ("Hide this part of the page…"): per site
 * a list of CSS selectors, which Luma turns into its own style for every
 * page of that site. Pure, so it's tested.
 */

/** Site (as in the Shield panel) → what is hidden there, oldest first. */
export type HiddenElementsMap = Record<string, string[]>;

export const MAX_HIDDEN_PER_SITE = 200;
const MAX_SITES = 2000;
const MAX_SELECTOR = 1000;

/**
 * The selector if it can only ever select: names in it come from the page,
 * so anything that could end the rule and start another one is refused
 * (escaped characters, as CSS.escape writes them, are fine).
 */
export function safeSelector(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const selector = value.trim();
  if (!selector || selector.length > MAX_SELECTOR) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(selector)) return null;
  // What stands in quotes or behind a backslash is text, not syntax.
  const syntax = selector.replace(/\\[0-9a-f]{1,6} ?|\\./gi, "x").replace(/"[^"]*"/g, "x");
  if (/["'{}@;,<\\]|\/\*|\*\//.test(syntax)) return null;
  // Never the whole page.
  if (/^(\*|:root|html|body)$/i.test(syntax)) return null;
  return selector;
}

export function parseHiddenElements(raw: unknown): HiddenElementsMap {
  const out: HiddenElementsMap = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [site, list] of Object.entries(raw).slice(-MAX_SITES)) {
    if (!site || site.length > 255 || !Array.isArray(list)) continue;
    const selectors = [...new Set(list.map(safeSelector))].filter((s): s is string => s !== null);
    if (selectors.length) out[site] = selectors.slice(-MAX_HIDDEN_PER_SITE);
  }
  return out;
}

/** One rule each: a selector the engine doesn't know leaves the others alone. */
export function hiddenCss(selectors: readonly string[]): string {
  return selectors.map((s) => `${s} { display: none !important; }`).join("\n");
}
