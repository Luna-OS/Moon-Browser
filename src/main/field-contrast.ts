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
  const parse = (c) => {
    if (!c) return null;
    let m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (m) {
      const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
    }
    m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(/[\\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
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
    return { r: 255, g: 255, b: 255, a: 1 };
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
