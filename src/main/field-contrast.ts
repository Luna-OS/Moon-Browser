/**
 * Typing is always readable: when a text field gets the focus (or text),
 * Luma checks how its text stands against the background behind it. Where
 * the two are about as light (black on black, white on white: pages with a
 * half-done dark mode), that one field gets readable colours. Nothing else
 * on the page changes. The same script runs in Luma for Android
 * (android/.../core/FieldContrast.kt).
 */
export const FIELD_CONTRAST_SCRIPT = `(() => {
  if (window.__lumaFieldContrast) return;
  window.__lumaFieldContrast = true;
  // Computed colours are rgb() or color(srgb …); a canvas knows the others
  // (oklch, lab, …).
  let paint;
  const drawn = (c) => {
    try {
      if (!paint) {
        const canvas = typeof OffscreenCanvas === "function"
          ? new OffscreenCanvas(1, 1)
          : Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
        paint = canvas.getContext("2d", { willReadFrequently: true });
      }
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "transparent";
      paint.fillStyle = c;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    } catch {
      return null;
    }
  };
  const parse = (c) => {
    if (!c) return null;
    const m = c.match(/^(rgba?|color)\\((?:srgb )?([-\\d.,/\\se]+)\\)$/);
    if (!m) return drawn(c);
    const p = m[2].split(/[\\s,/]+/).filter(Boolean).map(parseFloat);
    const k = m[1] === "color" ? 255 : 1;
    return { r: p[0] * k, g: p[1] * k, b: p[2] * k, a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const background = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    // Nothing painted behind it: the page itself, dark where the page says so.
    const scheme = getComputedStyle(document.documentElement).colorScheme || "";
    const dark = scheme === "dark" ||
      (scheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches);
    return dark ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  };
  const FIELD = 'input, textarea, [contenteditable=""], [contenteditable="true"]';
  const NOT_TEXT = /^(checkbox|radio|range|color|file|submit|button|image|reset|hidden)$/i;
  // Checked on every focus (a page may change its look), but typing checks
  // a field only once: for fields focused before this script was there.
  const typed = new WeakSet();
  const fix = (el) => {
    if (!el || el.nodeType !== 1 || !el.matches(FIELD)) return;
    typed.add(el);
    if (el.tagName === "INPUT" && NOT_TEXT.test(el.type || "")) return;
    const style = getComputedStyle(el);
    const fill = parse(style.webkitTextFillColor);
    const text = fill && fill.a > 0 ? fill : parse(style.color);
    if (!text) return;
    const bg = background(el);
    const a = lum(text);
    const b = lum(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio >= 3 && text.a >= 0.4) return;
    const readable = b > 0.35 ? "#111111" : "#f2f2f2";
    el.style.setProperty("color", readable, "important");
    el.style.setProperty("-webkit-text-fill-color", readable, "important");
    el.style.setProperty("caret-color", readable, "important");
  };
  document.addEventListener("focusin", (e) => fix(e.target), true);
  document.addEventListener("input", (e) => typed.has(e.target) || fix(e.target), true);
  if (document.activeElement) fix(document.activeElement);
})()`;

/** The world it runs in on the main frame: apart from the page's scripts. */
export const FIELD_CONTRAST_WORLD = 1081;
