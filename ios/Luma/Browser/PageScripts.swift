import Foundation

/// Scripts Luma runs on pages for translation and per-site permissions.
enum PageScripts {
    /// Collects the page's visible text pieces (in Luma's own script world)
    /// and keeps them, with their original text, for `translateApply` and
    /// `translateRestore`. Returns a JSON array of strings.
    static let translateCollect = """
    (() => {
      const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'KBD', 'SAMP', 'SVG', 'MATH', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE']);
      const state = window.__lumaTranslate || (window.__lumaTranslate = { nodes: [], originals: [] });
      state.nodes.forEach((node, i) => { node.nodeValue = state.originals[i]; });
      state.nodes = [];
      state.originals = [];
      if (!document.body) return '[]';
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const text = node.nodeValue;
          if (!text || text.trim().length < 2 || !/\\p{L}/u.test(text)) return NodeFilter.FILTER_REJECT;
          for (let el = node.parentElement; el; el = el.parentElement) {
            if (skip.has(el.tagName) || el.isContentEditable || el.getAttribute('translate') === 'no' || el.classList.contains('notranslate')) {
              return NodeFilter.FILTER_REJECT;
            }
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const texts = [];
      while (texts.length < \(maxTranslatedPieces) && walker.nextNode()) {
        const node = walker.currentNode;
        state.nodes.push(node);
        state.originals.push(node.nodeValue);
        texts.push(node.nodeValue.trim());
      }
      return JSON.stringify(texts);
    })()
    """

    /// At most this many text pieces of a page are translated.
    static let maxTranslatedPieces = 3000

    /// Function body for `callAsyncJavaScript` with the argument `t`: the
    /// translations, by position (null where there is none yet).
    static let translateApply = """
    const s = window.__lumaTranslate;
    if (!s) return 0;
    let done = 0;
    t.forEach((text, i) => {
      const node = s.nodes[i];
      if (!node || typeof text !== 'string' || !text) return;
      const original = s.originals[i];
      node.nodeValue = original.match(/^\\s*/)[0] + text + original.match(/\\s*$/)[0];
      done++;
    });
    return done;
    """

    /// Function body for `callAsyncJavaScript`: puts the original text back.
    static let translateRestore = """
    const s = window.__lumaTranslate;
    if (!s) return 0;
    s.nodes.forEach((node, i) => { node.nodeValue = s.originals[i]; });
    s.nodes = [];
    s.originals = [];
    return 1;
    """

    /// A page script that answers "denied" for the location on the given
    /// sites (and their subdomains). WebKit always asks for the location
    /// itself, so blocking is done here.
    static func locationBlock(sites: [String]) -> String? {
        guard !sites.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: sites),
              let list = String(data: data, encoding: .utf8) else { return nil }
        return """
        (function () {
          var blocked = \(list);
          var host = location.hostname.toLowerCase().replace(/^www\\./, '');
          if (!blocked.some(function (s) { return host === s || host.endsWith('.' + s); })) return;
          var deny = function (success, error) {
            if (typeof error === 'function') {
              setTimeout(function () {
                error({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
              }, 0);
            }
          };
          try {
            var proto = window.Geolocation && Geolocation.prototype;
            if (proto) {
              Object.defineProperty(proto, 'getCurrentPosition', { value: deny, configurable: true, writable: true });
              Object.defineProperty(proto, 'watchPosition', { value: function (s, e) { deny(s, e); return 0; }, configurable: true, writable: true });
            }
          } catch (e) {}
        })();
        """
    }

    /// Typing is always readable: when a text field gets the focus or text,
    /// its text is checked against the background behind it, and where the two
    /// are about as light (black on black, white on white) that one field gets
    /// readable colours. The same script as on the desktop
    /// (src/main/field-contrast.ts); runs in every frame of every page.
    static let fieldContrast = #"""
    (() => {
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
        const m = c.match(/^(rgba?|color)\((?:srgb )?([-\d.,/\se]+)\)$/);
        if (!m) return drawn(c);
        const p = m[2].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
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
    })()
    """#
}
