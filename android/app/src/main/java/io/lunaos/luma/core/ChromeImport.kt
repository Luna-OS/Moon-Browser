package io.lunaos.luma.core

/**
 * Reading what Chrome hands out. Chrome on Android keeps its data to itself;
 * what it can export: passwords as CSV (Settings → Password Manager →
 * Settings → Export passwords) and, from Chrome on a computer, bookmarks as
 * an HTML file (Bookmarks → Export). Only web addresses are taken.
 */
object ChromeImport {
    data class Login(val url: String, val username: String, val password: String)
    data class Link(val title: String, val url: String)

    /** Chrome's password CSV: name,url,username,password(,note), quoted where needed. */
    fun passwords(csv: String): List<Login> {
        val rows = parseCsv(csv.removePrefix("\uFEFF"))
        if (rows.isEmpty()) return emptyList()
        val header = rows.first().map { it.trim().lowercase() }
        val url = header.indexOf("url")
        val user = header.indexOf("username")
        val pass = header.indexOf("password")
        if (url < 0 || pass < 0) return emptyList()
        return rows.drop(1).mapNotNull { row ->
            val address = row.getOrNull(url)?.trim().orEmpty()
            val password = row.getOrNull(pass).orEmpty()
            if (!address.startsWith("https://") && !address.startsWith("http://")) return@mapNotNull null
            if (password.isEmpty()) return@mapNotNull null
            Login(address, row.getOrNull(user).orEmpty(), password)
        }
    }

    /** RFC 4180: commas, quotes doubled inside quotes, line breaks inside quotes. */
    fun parseCsv(text: String): List<List<String>> {
        val rows = ArrayList<List<String>>()
        var row = ArrayList<String>()
        val field = StringBuilder()
        var quoted = false
        var i = 0
        while (i < text.length) {
            val c = text[i]
            when {
                quoted && c == '"' && text.getOrNull(i + 1) == '"' -> { field.append('"'); i++ }
                c == '"' -> quoted = !quoted
                !quoted && c == ',' -> { row.add(field.toString()); field.clear() }
                !quoted && (c == '\n' || c == '\r') -> {
                    if (c == '\r' && text.getOrNull(i + 1) == '\n') i++
                    row.add(field.toString()); field.clear()
                    if (row.any { it.isNotEmpty() }) rows.add(row)
                    row = ArrayList()
                }
                else -> field.append(c)
            }
            i++
        }
        row.add(field.toString())
        if (row.any { it.isNotEmpty() }) rows.add(row)
        return rows
    }

    private val LINK = Regex("""<A\s[^>]*HREF\s*=\s*"([^"]*)"[^>]*>(.*?)</A>""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** A Netscape bookmark file (what every browser exports): its links, in order. */
    fun bookmarks(html: String): List<Link> =
        LINK.findAll(html).mapNotNull { m ->
            val url = unescape(m.groupValues[1]).trim()
            if (!url.startsWith("https://") && !url.startsWith("http://")) return@mapNotNull null
            val title = unescape(m.groupValues[2].replace(Regex("<[^>]+>"), "")).trim()
            Link(title.ifEmpty { url }.take(500), url.take(4096))
        }.distinctBy { it.url }.toList()

    private fun unescape(s: String) = s
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}
