package io.lunaos.luma.core

/**
 * Bangs: shortcuts that search a site directly from the address bar. They
 * are resolved locally, so `!w moon` goes straight to Wikipedia.
 *
 *     !w moon      searches Wikipedia for "moon"
 *     moon !w      the same (the bang may also come last)
 *     !gh          opens GitHub itself (a bang without a query)
 */
data class Bang(val trigger: String, val name: String, val url: String, val home: String)

data class BangMatch(val bang: Bang, val query: String)

/** Ported from the desktop app (`src/shared/bangs.ts`), as on iOS. */
object Bangs {
    private fun make(trigger: String, name: String, url: String, home: String? = null) =
        Bang(trigger, name, url, home ?: SearchEngines.origin(url) ?: url)

    val all = listOf(
        // Search engines
        make("p", "Perplexity", "https://www.perplexity.ai/search?q=%s"),
        make("pplx", "Perplexity", "https://www.perplexity.ai/search?q=%s"),
        make("ddg", "DuckDuckGo", "https://duckduckgo.com/?q=%s"),
        make("sp", "Startpage", "https://www.startpage.com/sp/search?query=%s"),
        make("brave", "Brave Search", "https://search.brave.com/search?q=%s"),
        make("kagi", "Kagi", "https://kagi.com/search?q=%s"),
        make("ec", "Ecosia", "https://www.ecosia.org/search?q=%s"),
        make("qw", "Qwant", "https://www.qwant.com/?q=%s"),
        make("g", "Google", "https://www.google.com/search?q=%s"),
        make("gi", "Google Images", "https://www.google.com/search?tbm=isch&q=%s"),
        make("gn", "Google News", "https://news.google.com/search?q=%s"),
        make("b", "Bing", "https://www.bing.com/search?q=%s"),
        make("yandex", "Yandex", "https://yandex.com/search/?text=%s"),
        // Knowledge
        make("w", "Wikipedia", "https://en.wikipedia.org/w/index.php?search=%s"),
        make("wde", "Wikipedia (Deutsch)", "https://de.wikipedia.org/w/index.php?search=%s"),
        make("wt", "Wiktionary", "https://en.wiktionary.org/w/index.php?search=%s"),
        make("wa", "Wolfram Alpha", "https://www.wolframalpha.com/input?i=%s"),
        make("dict", "Merriam-Webster", "https://www.merriam-webster.com/dictionary/%s"),
        make("leo", "LEO", "https://dict.leo.org/englisch-deutsch/%s"),
        make("dcc", "dict.cc", "https://www.dict.cc/?s=%s"),
        make("deepl", "DeepL", "https://www.deepl.com/translator#auto/auto/%s"),
        make("wb", "Wayback Machine", "https://web.archive.org/web/*/%s"),
        make("arxiv", "arXiv", "https://arxiv.org/search/?query=%s&searchtype=all"),
        make("scholar", "Google Scholar", "https://scholar.google.com/scholar?q=%s"),
        // Maps & travel
        make("osm", "OpenStreetMap", "https://www.openstreetmap.org/search?query=%s"),
        make("maps", "Google Maps", "https://www.google.com/maps/search/%s"),
        make("gm", "Google Maps", "https://www.google.com/maps/search/%s"),
        // Video, music & social
        make("yt", "YouTube", "https://www.youtube.com/results?search_query=%s"),
        make("twitch", "Twitch", "https://www.twitch.tv/search?term=%s"),
        make("r", "Reddit", "https://www.reddit.com/search/?q=%s"),
        make("x", "X", "https://x.com/search?q=%s"),
        make("bsky", "Bluesky", "https://bsky.app/search?q=%s"),
        make("mastodon", "Mastodon", "https://mastodon.social/search?q=%s"),
        make("spotify", "Spotify", "https://open.spotify.com/search/%s"),
        make("sc", "SoundCloud", "https://soundcloud.com/search?q=%s"),
        make("genius", "Genius", "https://genius.com/search?q=%s"),
        make("imdb", "IMDb", "https://www.imdb.com/find/?q=%s"),
        make("lb", "Letterboxd", "https://letterboxd.com/search/%s/"),
        make("hn", "Hacker News", "https://hn.algolia.com/?q=%s", home = "https://news.ycombinator.com/"),
        // Shopping
        make("a", "Amazon", "https://www.amazon.com/s?k=%s"),
        make("ade", "Amazon.de", "https://www.amazon.de/s?k=%s"),
        make("e", "eBay", "https://www.ebay.com/sch/i.html?_nkw=%s"),
        make("ede", "eBay.de", "https://www.ebay.de/sch/i.html?_nkw=%s"),
        make("idealo", "idealo", "https://www.idealo.de/preisvergleich/MainSearchProductCategory.html?q=%s"),
        // Developers
        make("gh", "GitHub", "https://github.com/search?q=%s&type=repositories"),
        make("gl", "GitLab", "https://gitlab.com/search?search=%s"),
        make("so", "Stack Overflow", "https://stackoverflow.com/search?q=%s"),
        make("mdn", "MDN Web Docs", "https://developer.mozilla.org/search?q=%s"),
        make("caniuse", "Can I use", "https://caniuse.com/?search=%s"),
        make("npm", "npm", "https://www.npmjs.com/search?q=%s"),
        make("pypi", "PyPI", "https://pypi.org/search/?q=%s"),
        make("crates", "crates.io", "https://crates.io/search?q=%s"),
        make("docsrs", "Docs.rs", "https://docs.rs/releases/search?query=%s"),
        make("py", "Python docs", "https://docs.python.org/3/search.html?q=%s"),
        make("rust", "Rust std docs", "https://doc.rust-lang.org/std/?search=%s"),
        make("go", "Go packages", "https://pkg.go.dev/search?q=%s"),
        make("dh", "Docker Hub", "https://hub.docker.com/search?q=%s"),
        make("aw", "ArchWiki", "https://wiki.archlinux.org/index.php?search=%s"),
        make("aur", "AUR", "https://aur.archlinux.org/packages?K=%s"),
        make("flathub", "Flathub", "https://flathub.org/apps/search?q=%s"),
    )

    private val byTrigger: Map<String, Bang> = all.associateBy { it.trigger }

    fun find(trigger: String): Bang? = byTrigger[trigger.lowercase()]

    /** Finds a `!bang` at the start or the end of the input. */
    fun match(input: String): BangMatch? {
        val text = input.trim()
        if (!text.contains('!')) return null
        val words = text.split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        for (index in listOf(0, words.size - 1)) {
            val word = words[index]
            if (!word.startsWith("!") || word.length < 2) continue
            val trigger = word.substring(1)
            if (!trigger.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' }) continue
            val found = find(trigger) ?: continue
            val rest = words.filterIndexed { i, _ -> i != index }
            return BangMatch(found, rest.joinToString(" "))
        }
        return null
    }

    fun url(match: BangMatch): String =
        if (match.query.isEmpty()) match.bang.home else SearchEngines.fillTemplate(match.bang.url, match.query)
}
