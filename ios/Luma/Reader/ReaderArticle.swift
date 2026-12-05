import Foundation

/// An article taken out of a page for the reader view: its text and
/// pictures, without the page's scripts, menus and ads.
struct ReaderArticle: Identifiable, Equatable {
    let id = UUID()
    let url: URL
    let title: String
    let byline: String
    let siteName: String
    /// Cleaned HTML: no scripts, styles, frames or forms, links and images absolute.
    let html: String
    let length: Int

    static func == (lhs: ReaderArticle, rhs: ReaderArticle) -> Bool { lhs.id == rhs.id }

    /// Shorter than this, a page is not an article.
    static let minimumLength = 400

    /// Reads what `extractionScript` returned (a JSON string, or "null").
    static func parse(_ result: Any?, url: URL) -> ReaderArticle? {
        guard let string = result as? String, let data = string.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let html = object["html"] as? String, !html.isEmpty else { return nil }
        let length = (object["length"] as? NSNumber)?.intValue ?? 0
        guard length >= minimumLength else { return nil }
        func text(_ key: String) -> String {
            ((object[key] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let title = text("title")
        return ReaderArticle(url: url,
                             title: title.isEmpty ? (url.host ?? "") : title,
                             byline: text("byline"),
                             siteName: text("siteName").isEmpty ? (url.host ?? "") : text("siteName"),
                             html: html,
                             length: length)
    }

    /// Minutes to read, at about 1000 characters a minute.
    var minutesToRead: Int { max(1, Int((Double(length) / 1000).rounded())) }

    /// The page the reader view shows. Scripts are switched off in its web
    /// view, and the page's own policy forbids them as well.
    func page(dark: Bool, fontScale: Double) -> String {
        let colors = dark
            ? (background: "#0b1020", text: "#e4e7f2", muted: "#9aa3bd", accent: "#a9bcff", rule: "#232a44")
            : (background: "#fbfaf6", text: "#1c1e26", muted: "#5f6475", accent: "#3e5bd8", rule: "#e3e1da")
        let size = Int((18 * min(max(fontScale, 0.7), 2.0)).rounded())
        var meta = [String]()
        if !siteName.isEmpty { meta.append(siteName) }
        if !byline.isEmpty, byline != siteName { meta.append(byline) }
        meta.append("\(minutesToRead) min read")
        return """
        <!doctype html>
        <html><head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src * data:; media-src *; style-src 'unsafe-inline'">
        <style>
        :root { color-scheme: \(dark ? "dark" : "light"); }
        html { -webkit-text-size-adjust: 100%; }
        body { margin: 0; background: \(colors.background); color: \(colors.text);
               font: \(size)px/1.6 -apple-system-font, "New York", Georgia, serif; }
        main { max-width: 38em; margin: 0 auto; padding: 24px 20px 64px; }
        h1 { font: 700 1.6em/1.25 -apple-system, system-ui, sans-serif; margin: 0 0 .4em; }
        .meta { color: \(colors.muted); font: .8em/1.4 -apple-system, system-ui, sans-serif; margin-bottom: 1.6em;
                padding-bottom: 1em; border-bottom: 1px solid \(colors.rule); }
        a { color: \(colors.accent); }
        img, figure, video { max-width: 100%; height: auto; }
        figure { margin: 1.2em 0; }
        figcaption { color: \(colors.muted); font-size: .8em; }
        pre, code { font-family: ui-monospace, Menlo, monospace; font-size: .85em; }
        pre { overflow-x: auto; padding: .8em; background: \(colors.rule); border-radius: 8px; }
        blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid \(colors.rule); color: \(colors.muted); }
        table { border-collapse: collapse; display: block; overflow-x: auto; }
        td, th { border: 1px solid \(colors.rule); padding: .3em .5em; }
        </style>
        </head><body><main>
        <h1>\(ReaderArticle.escape(title))</h1>
        <div class="meta">\(meta.map(ReaderArticle.escape).joined(separator: " · "))</div>
        <article>\(html)</article>
        </main></body></html>
        """
    }

    static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    /// Runs in Luma's own script world on the page: finds the block with the
    /// most running text, copies it without what isn't the article and
    /// returns it as JSON (or "null").
    static let extractionScript = """
    (() => {
      try {
        const noise = /comment|share|social|related|promo|advert|sponsor|sidebar|newsletter|cookie|footer|menu|banner|popup|modal|subscribe|recommend|outbrain|taboola/i;
        const content = /article|content|post|story|entry|body|main|text/i;
        const scores = new Map();
        const add = (el, s) => { if (el && el !== document.documentElement) scores.set(el, (scores.get(el) || 0) + s); };
        for (const p of document.querySelectorAll('p, pre, blockquote, li')) {
          const text = (p.textContent || '').trim();
          if (text.length < 40) continue;
          const s = 1 + Math.min(text.length / 100, 3) + (text.split(',').length - 1) * 0.3;
          add(p.parentElement, s);
          if (p.parentElement) add(p.parentElement.parentElement, s / 2);
        }
        let best = null, bestScore = 0;
        for (const [el, s] of scores) {
          const name = (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '');
          const score = noise.test(name) && !content.test(name) ? s * 0.3 : s;
          if (score > bestScore) { best = el; bestScore = score; }
        }
        if (!best) return 'null';
        const article = best.closest('article, [itemprop="articleBody"]');
        if (article && (article.textContent || '').length < (best.textContent || '').length * 2) best = article;

        const root = best.cloneNode(true);
        root.querySelectorAll('script, style, link, noscript, iframe, object, embed, form, input, button, select, textarea, nav, aside, footer, svg, canvas, dialog, template, [hidden], [aria-hidden="true"]').forEach((n) => n.remove());
        root.querySelectorAll('*').forEach((el) => {
          const name = (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '');
          if (noise.test(name) && !content.test(name) && (el.textContent || '').trim().length < 300) el.remove();
        });
        const absolute = (value) => { try { return new URL(value, location.href).href; } catch (e) { return ''; } };
        root.querySelectorAll('*').forEach((el) => {
          const tag = el.tagName.toLowerCase();
          const keep = {};
          if (tag === 'a') {
            const href = absolute(el.getAttribute('href') || '');
            if (/^https?:/i.test(href)) keep.href = href;
          } else if (tag === 'img') {
            const src = absolute(el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.getAttribute('data-original') || el.getAttribute('src') || '');
            if (!/^(https?:|data:image\\/)/i.test(src)) { el.remove(); return; }
            keep.src = src;
            keep.alt = el.getAttribute('alt') || '';
          } else if (tag === 'td' || tag === 'th') {
            if (el.getAttribute('colspan')) keep.colspan = el.getAttribute('colspan');
            if (el.getAttribute('rowspan')) keep.rowspan = el.getAttribute('rowspan');
          }
          for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
          for (const name in keep) el.setAttribute(name, keep[name]);
        });
        const meta = (selector) => { const m = document.querySelector(selector); return m ? (m.getAttribute('content') || m.textContent || '').trim() : ''; };
        const h1 = document.querySelector('h1');
        const title = meta('meta[property="og:title"]') || (h1 ? h1.textContent.trim() : '') || document.title;
        const first = root.querySelector('h1');
        if (first && first.textContent.trim() === title) first.remove();
        const byline = meta('meta[name="author"]') || meta('[rel="author"]') || meta('[itemprop="author"]') || meta('.byline');
        const siteName = meta('meta[property="og:site_name"]');
        const length = (root.textContent || '').replace(/\\s+/g, ' ').trim().length;
        return JSON.stringify({ title, byline: byline.slice(0, 120), siteName: siteName.slice(0, 80), html: root.innerHTML, length });
      } catch (e) {
        return 'null';
      }
    })()
    """
}
