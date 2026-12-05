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
}
