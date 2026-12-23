/**
 * Open lists are always readable: on Windows and Linux Chromium paints the
 * list of a <select> as the option's background over the field's background
 * over white, in dark pages too (color-scheme changes nothing about it). A
 * dark page with light text and a see-through field then shows light text on
 * white. Just before a list opens, Luma checks its entries the way they will
 * be painted; where they can't be read, they get the colour the closed field
 * has on the page. Readable lists stay as they are. macOS shows its own menu.
 */
export const SELECT_CONTRAST_SCRIPT = `(() => {
  if (window.__lumaSelectContrast) return;
  window.__lumaSelectContrast = true;
  const WHITE = { r: 255, g: 255, b: 255, a: 1 };
  // Computed colours are rgb() or color(srgb …); a canvas knows the others
  // (oklch, lab, …).
  let paint;
  const drawn = (c) => {
    try {
      paint ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "transparent";
      paint.fillStyle = c;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    } catch {
      return { r: 0, g: 0, b: 0, a: 0 };
    }
  };
  const parse = (c) => {
    const m = c.match(/^(rgba?|color)\\((?:srgb )?([-\\d.,/\\se]+)\\)$/);
    if (!m) return drawn(c);
    const p = m[2].split(/[\\s,/]+/).filter(Boolean).map(parseFloat);
    const k = m[1] === "color" ? 255 : 1;
    return { r: p[0] * k, g: p[1] * k, b: p[2] * k, a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, under) => {
    const mix = (x) => top[x] * top.a + under[x] * (1 - top.a);
    return { r: mix("r"), g: mix("g"), b: mix("b"), a: 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const readable = (text, bg) => {
    const a = lum(over(text, bg));
    const b = lum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 3;
  };
  const background = (el) => parse(getComputedStyle(el).backgroundColor);
  const text = (el) => parse(getComputedStyle(el).color);
  /** What is seen behind the closed field's text. */
  const seen = (select) => {
    const layers = [];
    for (let e = select; e; e = e.parentElement || (e.getRootNode && e.getRootNode().host)) {
      const c = background(e);
      layers.push(c);
      if (c.a >= 1) break;
    }
    const scheme = getComputedStyle(document.documentElement).colorScheme || "";
    const dark = scheme === "dark" ||
      (scheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches);
    const canvas = dark ? { r: 18, g: 18, b: 18, a: 1 } : WHITE;
    return layers.reduceRight((under, top) => over(top, under), canvas);
  };
  // What Luma changed, with what the page had there: when a page changes its
  // look and the list needs it again, that starts from the page's own colours.
  const changed = new WeakMap();
  const restore = (el) => {
    const own = changed.get(el);
    if (!own) return;
    el.style.setProperty("background-color", own[0], own[1]);
    changed.delete(el);
  };
  const check = (select) => {
    if (select.multiple || select.size > 1) return;
    if (getComputedStyle(select).appearance === "base-select") return;
    const entries = [...select.querySelectorAll("option, optgroup")];
    const field = over(background(select), WHITE);
    const unreadable = () => entries.filter(
      (el) => !el.disabled && !readable(text(el), over(background(el), field)),
    );
    if (!unreadable().length) return;
    entries.forEach(restore);
    const bad = unreadable();
    if (!bad.length) return;
    const behind = seen(select);
    const colour = readable(text(bad[0]), behind)
      ? "rgb(" + [behind.r, behind.g, behind.b].map(Math.round).join(", ") + ")"
      : lum(text(bad[0])) > 0.18 ? "rgb(32, 33, 36)" : "rgb(255, 255, 255)";
    // Entries without a colour of their own go along, so the list is one piece.
    for (const el of entries) {
      if (!bad.includes(el) && background(el).a > 0) continue;
      changed.set(el, [
        el.style.getPropertyValue("background-color"),
        el.style.getPropertyPriority("background-color"),
      ]);
      el.style.setProperty("background-color", colour, "important");
    }
  };
  const opening = (event) => {
    const el = event.composedPath()[0];
    const select = el && el.nodeType === 1 ? el.closest("select") : null;
    if (select) check(select);
  };
  for (const type of ["focusin", "mousedown", "keydown"]) {
    document.addEventListener(type, opening, true);
  }
})()`;
