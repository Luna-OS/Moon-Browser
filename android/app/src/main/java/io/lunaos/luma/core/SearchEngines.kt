package io.lunaos.luma.core

import java.net.URI
import java.net.URLEncoder

/** A search engine of the address bar. [searchUrl] contains `%s` for the query. */
data class SearchEngine(val id: String, val name: String, val searchUrl: String, val home: String)

/** Ported from the desktop app (`src/shared/engines.ts`), as on iOS. */
object SearchEngines {
    /**
     * Perplexity is the default: answers instead of a list of links. The
     * private engines follow; the big two stay available by choice.
     */
    val all = listOf(
        SearchEngine("perplexity", "Perplexity", "https://www.perplexity.ai/search?q=%s", "https://www.perplexity.ai/"),
        SearchEngine("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q=%s", "https://duckduckgo.com/"),
        SearchEngine("startpage", "Startpage", "https://www.startpage.com/sp/search?query=%s", "https://www.startpage.com/"),
        SearchEngine("brave", "Brave Search", "https://search.brave.com/search?q=%s", "https://search.brave.com/"),
        SearchEngine("kagi", "Kagi", "https://kagi.com/search?q=%s", "https://kagi.com/"),
        SearchEngine("ecosia", "Ecosia", "https://www.ecosia.org/search?q=%s", "https://www.ecosia.org/"),
        SearchEngine("qwant", "Qwant", "https://www.qwant.com/?q=%s", "https://www.qwant.com/"),
        SearchEngine("google", "Google", "https://www.google.com/search?q=%s", "https://www.google.com/"),
        SearchEngine("bing", "Bing", "https://www.bing.com/search?q=%s", "https://www.bing.com/"),
    )

    val default: SearchEngine = all[0]

    /** A custom search URL must be http(s) and contain the `%s` placeholder. */
    fun isValidCustomSearchUrl(value: String): Boolean {
        val text = value.trim()
        if (!text.contains("%s") || text.contains(" ")) return false
        val uri = runCatching { URI(replaceFirstPlaceholder(text, "test")) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false
        return !uri.host.isNullOrEmpty()
    }

    fun resolve(id: String, customSearchUrl: String): SearchEngine {
        if (id == "custom") {
            val custom = customSearchUrl.trim()
            if (!isValidCustomSearchUrl(custom)) return default
            val home = origin(custom) ?: return default
            val host = runCatching { URI(home).host }.getOrNull().orEmpty()
            val name = if (host.isEmpty()) "Custom search" else host.removePrefix("www.")
            return SearchEngine("custom", name, custom, home)
        }
        return all.firstOrNull { it.id == id } ?: default
    }

    /** The results page for a query; an empty query goes to the engine's home. */
    fun searchUrl(engine: SearchEngine, query: String): String {
        val q = query.trim()
        if (q.isEmpty()) return engine.home
        return fillTemplate(engine.searchUrl, q)
    }

    /** Replaces the first `%s` by the encoded query (spaces become `+`). */
    fun fillTemplate(template: String, query: String): String =
        replaceFirstPlaceholder(template, encodeQuery(query))

    /** Like JavaScript's `encodeURIComponent`, with `+` for spaces. */
    fun encodeQuery(query: String): String =
        URLEncoder.encode(query, "UTF-8")
            // URLEncoder leaves these to encodeURIComponent's taste.
            .replace("%21", "!").replace("%27", "'").replace("%28", "(").replace("%29", ")").replace("%7E", "~")

    /** "https://www.example.com/search?q=%s" -> "https://www.example.com/" */
    fun origin(template: String): String? {
        val uri = runCatching { URI(replaceFirstPlaceholder(template, "")) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase()?.takeIf { it.isNotEmpty() } ?: return null
        val port = if (uri.port != -1) ":${uri.port}" else ""
        return "$scheme://$host$port/"
    }

    private fun replaceFirstPlaceholder(template: String, value: String): String {
        val index = template.indexOf("%s")
        if (index < 0) return template
        return template.substring(0, index) + value + template.substring(index + 2)
    }
}
