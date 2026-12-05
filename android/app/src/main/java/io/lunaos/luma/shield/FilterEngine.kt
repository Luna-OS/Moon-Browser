package io.lunaos.luma.shield

/**
 * What a request loads. Android's WebView doesn't say, so [guess] works it
 * out from the address and the Accept header; when it can't tell, a request
 * may be several of these at once (a mask).
 */
object ResourceType {
    const val DOCUMENT = 1
    const val SUBDOCUMENT = 1 shl 1
    const val SCRIPT = 1 shl 2
    const val STYLESHEET = 1 shl 3
    const val IMAGE = 1 shl 4
    const val MEDIA = 1 shl 5
    const val FONT = 1 shl 6
    const val XHR = 1 shl 7
    const val PING = 1 shl 8
    const val WEBSOCKET = 1 shl 9
    const val OTHER = 1 shl 10
    const val OBJECT = 1 shl 11

    /** Neither a page nor anything the address gives away: a script, a fetch, a beacon … */
    const val UNKNOWN = SCRIPT or XHR or PING or OTHER

    private val extensions = mapOf(
        "js" to SCRIPT, "mjs" to SCRIPT,
        "css" to STYLESHEET,
        "png" to IMAGE, "jpg" to IMAGE, "jpeg" to IMAGE, "gif" to IMAGE, "webp" to IMAGE,
        "svg" to IMAGE, "ico" to IMAGE, "avif" to IMAGE, "bmp" to IMAGE,
        "woff" to FONT, "woff2" to FONT, "ttf" to FONT, "otf" to FONT, "eot" to FONT,
        "mp4" to MEDIA, "webm" to MEDIA, "m3u8" to MEDIA, "mp3" to MEDIA, "m4a" to MEDIA,
        "ogg" to MEDIA, "mpd" to MEDIA, "aac" to MEDIA, "wav" to MEDIA,
    )

    fun guess(url: String, accept: String?, isMainFrame: Boolean): Int {
        if (isMainFrame) return DOCUMENT
        val lower = url.lowercase()
        if (lower.startsWith("ws://") || lower.startsWith("wss://")) return WEBSOCKET
        val a = accept?.lowercase().orEmpty()
        if (a.startsWith("text/html")) return SUBDOCUMENT
        if (a.startsWith("text/css")) return STYLESHEET
        if (a.startsWith("image/")) return IMAGE
        val path = lower.substringAfter("://").substringBefore('#').substringBefore('?')
        val last = path.substringAfterLast('/', "")
        val dot = last.lastIndexOf('.')
        if (dot >= 0) extensions[last.substring(dot + 1)]?.let { return it }
        return UNKNOWN
    }

    fun forOption(name: String): Int? = when (name) {
        "script" -> SCRIPT
        "image" -> IMAGE
        "stylesheet", "css" -> STYLESHEET
        "xmlhttprequest", "xhr" -> XHR
        "subdocument", "frame" -> SUBDOCUMENT
        "media" -> MEDIA
        "font" -> FONT
        "ping", "beacon" -> PING
        "websocket" -> WEBSOCKET
        "other" -> OTHER
        "object", "object-subrequest" -> OBJECT
        "document", "doc" -> DOCUMENT
        else -> null
    }
}

/** One request a page makes. */
class FilterRequest(val url: String, val pageHost: String, val type: Int) {
    val lowerUrl: String = url.lowercase()
    val host: String = hostOf(lowerUrl)
    /** Where the host ends in the URL: the rest is matched by `||host` rules. */
    val hostEnd: Int = lowerUrl.indexOf(host, lowerUrl.indexOf("://").coerceAtLeast(0)).let {
        if (it < 0) 0 else it + host.length
    }
    val thirdParty: Boolean = pageHost.isNotEmpty() && registrableDomain(host) != registrableDomain(pageHost)

    companion object {
        fun hostOf(url: String): String {
            val start = url.indexOf("://").let { if (it < 0) 0 else it + 3 }
            val authority = url.substring(start).takeWhile { it != '/' && it != '?' && it != '#' }
            val host = authority.substringAfterLast('@')
            return if (host.startsWith("[")) host.substringBefore(']') + "]" else host.substringBefore(':')
        }

        /**
         * The site a host belongs to, close enough for first/third party:
         * the last two labels, three under common second-level suffixes
         * ("bbc.co.uk").
         */
        fun registrableDomain(host: String): String {
            val labels = host.trimEnd('.').split('.')
            if (labels.size <= 2) return host
            val secondLevel = labels[labels.size - 2]
            val wide = secondLevel.length <= 3 && labels.last().length == 2 &&
                secondLevel in setOf("co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go")
            val keep = if (wide) 3 else 2
            return labels.takeLast(keep).joinToString(".")
        }
    }
}

/**
 * A network rule of an Adblock Plus / uBlock Origin list, the subset that
 * can be applied to a request on its own: address patterns, exceptions,
 * first/third party, resource types, `domain=` and `important`. Rules that
 * need more (redirects, removed parameters, CSP …) are left out, so nothing
 * is blocked that the lists meant to treat more gently.
 */
class NetworkFilter(
    val exception: Boolean,
    val important: Boolean,
    /** `||host` rules: the host they're anchored to. */
    val hostAnchor: String?,
    /** The pattern after the host (`||host` rules) or the whole pattern. */
    private val pattern: String,
    private val leftAnchor: Boolean,
    private val rightAnchor: Boolean,
    private val includeTypes: Int,
    private val excludeTypes: Int,
    private val thirdParty: Boolean?,
    private val includeDomains: List<String>,
    private val excludeDomains: List<String>,
) {
    private val regex: Regex? by lazy(LazyThreadSafetyMode.PUBLICATION) { compile() }

    val appliesToDocument: Boolean get() = includeTypes and ResourceType.DOCUMENT != 0

    fun matches(request: FilterRequest): Boolean {
        if (includeTypes != 0 && request.type and includeTypes == 0) return false
        if (excludeTypes != 0 && request.type and excludeTypes.inv() == 0) return false
        if (thirdParty != null && thirdParty != request.thirdParty) return false
        if (includeDomains.isNotEmpty() && includeDomains.none { isWithin(request.pageHost, it) }) return false
        if (excludeDomains.any { isWithin(request.pageHost, it) }) return false
        return if (hostAnchor != null) {
            if (!isWithin(request.host, hostAnchor)) return false
            if (pattern.isEmpty() || pattern == "^" || pattern == "^|") return true
            val rest = request.lowerUrl.substring(request.hostEnd)
            regex?.containsMatchIn(rest) == true
        } else {
            regex?.containsMatchIn(request.lowerUrl) == true
        }
    }

    private fun compile(): Regex? {
        val out = StringBuilder()
        if (hostAnchor != null || leftAnchor) out.append('^')
        for (c in pattern) {
            when (c) {
                '*' -> out.append(".*")
                '^' -> out.append("(?:[^\\w\\-.%]|$)")
                else -> if (c.isLetterOrDigit()) out.append(c) else out.append('\\').append(c)
            }
        }
        if (rightAnchor) out.append('$')
        return runCatching { Regex(out.toString()) }.getOrNull()
    }

    companion object {
        fun isWithin(host: String, domain: String): Boolean =
            host == domain || (host.length > domain.length && host.endsWith(domain) &&
                host[host.length - domain.length - 1] == '.')
    }
}

/** Parses the lines of a filter list. */
object FilterParser {
    fun parse(line: String): NetworkFilter? {
        var text = line.trim()
        if (text.isEmpty() || text[0] == '!' || text[0] == '[') return null
        // Element hiding and scriptlets.
        if (text.contains("##") || text.contains("#@#") || text.contains("#?#") ||
            text.contains("#$#") || text.contains("#%#")
        ) return null

        val exception = text.startsWith("@@")
        if (exception) text = text.substring(2)

        // Regular expressions are left out: they would be tried on every request.
        if (text.startsWith("/") && text.length > 1) {
            val end = text.lastIndexOf('/')
            if (end > 0 && (end == text.length - 1 || text[end + 1] == '$')) return null
        }

        var options = ""
        val dollar = text.lastIndexOf('$')
        if (dollar >= 0 && dollar < text.length - 1 && !text.substring(dollar + 1).contains('/')) {
            options = text.substring(dollar + 1)
            text = text.substring(0, dollar)
        }

        var includeTypes = 0
        var excludeTypes = 0
        var thirdParty: Boolean? = null
        var important = false
        var includeDomains = emptyList<String>()
        var excludeDomains = emptyList<String>()

        if (options.isNotEmpty()) {
            for (raw in options.split(',')) {
                val option = raw.trim().lowercase()
                if (option.isEmpty()) continue
                val negated = option.startsWith("~")
                val name = option.removePrefix("~")
                when {
                    name == "third-party" || name == "3p" -> thirdParty = !negated
                    name == "first-party" || name == "1p" -> thirdParty = negated
                    name == "important" -> important = true
                    name == "match-case" || name == "all" -> Unit
                    name.startsWith("domain=") || name.startsWith("from=") -> {
                        val domains = raw.trim().substringAfter('=').lowercase().split('|').filter { it.isNotEmpty() }
                        // Entity rules ("example.*") need the public suffix list.
                        if (domains.any { it.endsWith(".*") || it.contains('/') }) return null
                        includeDomains = domains.filterNot { it.startsWith("~") }
                        excludeDomains = domains.filter { it.startsWith("~") }.map { it.substring(1) }
                    }
                    else -> {
                        val type = ResourceType.forOption(name) ?: return null
                        if (negated) excludeTypes = excludeTypes or type else includeTypes = includeTypes or type
                    }
                }
            }
        }
        // Blocking whole pages (and popups) is for a stricter mode than Luma's.
        if (!exception && includeTypes and ResourceType.DOCUMENT != 0) {
            includeTypes = includeTypes and ResourceType.DOCUMENT.inv()
            if (includeTypes == 0) return null
        }

        var hostAnchor: String? = null
        var leftAnchor = false
        var rightAnchor = false
        var pattern = text.lowercase()
        if (pattern.startsWith("||")) {
            pattern = pattern.substring(2)
            val end = pattern.indexOfFirst { it == '^' || it == '/' || it == '*' || it == '|' || it == '?' || it == ':' }
            val host = if (end < 0) pattern else pattern.substring(0, end)
            if (host.isEmpty() || host.endsWith(".") || host.startsWith(".")) {
                // "||ads." and the like: a pattern from the start of the host.
                return null
            }
            hostAnchor = host
            pattern = if (end < 0) "" else pattern.substring(end)
        } else if (pattern.startsWith("|")) {
            leftAnchor = true
            pattern = pattern.substring(1)
        }
        if (pattern.endsWith("|") && !pattern.endsWith("^|")) {
            rightAnchor = true
            pattern = pattern.dropLast(1)
        } else if (pattern.endsWith("^|")) {
            rightAnchor = true
            pattern = pattern.dropLast(1)
        }
        if (!leftAnchor && hostAnchor == null) pattern = pattern.trimStart('*')
        if (!rightAnchor) pattern = pattern.trimEnd('*')
        if (hostAnchor == null && pattern.length < 4 && includeDomains.isEmpty()) {
            // Far too broad without a host ("ad", "*", "/ads").
            return null
        }
        return NetworkFilter(
            exception, important, hostAnchor, pattern, leftAnchor, rightAnchor,
            includeTypes, excludeTypes, thirdParty, includeDomains, excludeDomains,
        )
    }
}

/**
 * The rules of all lists, indexed so a request is only tried against the
 * few rules that could apply: `||host` rules by host and its parents,
 * the others by a word of their pattern.
 */
class FilterEngine private constructor(
    private val blocksByHost: Map<String, List<NetworkFilter>>,
    private val blocksByToken: Map<String, List<NetworkFilter>>,
    private val blocksUntokened: List<NetworkFilter>,
    private val exceptionsByHost: Map<String, List<NetworkFilter>>,
    private val exceptionsByToken: Map<String, List<NetworkFilter>>,
    private val exceptionsUntokened: List<NetworkFilter>,
    val ruleCount: Int,
) {
    /** Whether the request should be blocked. */
    /**
     * Whether the request should be blocked. [pageExcepted]: the page in
     * front has a `@@||site^$document` exception ([isPageExcepted]), so only
     * `important` rules apply on it.
     */
    fun shouldBlock(request: FilterRequest, pageExcepted: Boolean = false): Boolean {
        if (request.type == ResourceType.DOCUMENT) return false
        val block = firstMatch(request, blocksByHost, blocksByToken, blocksUntokened) ?: return false
        if (block.important) return true
        if (pageExcepted) return false
        return firstMatch(request, exceptionsByHost, exceptionsByToken, exceptionsUntokened) == null
    }

    fun isPageExcepted(pageUrl: String): Boolean {
        val page = FilterRequest(pageUrl, FilterRequest.hostOf(pageUrl.lowercase()), ResourceType.DOCUMENT)
        val candidates = candidates(page, exceptionsByHost, exceptionsByToken, exceptionsUntokened)
        return candidates.any { it.appliesToDocument && it.matches(page) }
    }

    private fun firstMatch(
        request: FilterRequest,
        byHost: Map<String, List<NetworkFilter>>,
        byToken: Map<String, List<NetworkFilter>>,
        untokened: List<NetworkFilter>,
    ): NetworkFilter? = candidates(request, byHost, byToken, untokened).firstOrNull { it.matches(request) }

    private fun candidates(
        request: FilterRequest,
        byHost: Map<String, List<NetworkFilter>>,
        byToken: Map<String, List<NetworkFilter>>,
        untokened: List<NetworkFilter>,
    ): Sequence<NetworkFilter> = sequence {
        var host = request.host
        while (true) {
            byHost[host]?.let { yieldAll(it) }
            val dot = host.indexOf('.')
            if (dot < 0) break
            host = host.substring(dot + 1)
        }
        for (token in tokens(request.lowerUrl)) byToken[token]?.let { yieldAll(it) }
        yieldAll(untokened)
    }

    companion object {
        val EMPTY = build(emptySequence())

        fun build(lines: Sequence<String>): FilterEngine {
            val blocksByHost = HashMap<String, MutableList<NetworkFilter>>()
            val blocksByToken = HashMap<String, MutableList<NetworkFilter>>()
            val blocksUntokened = ArrayList<NetworkFilter>()
            val exceptionsByHost = HashMap<String, MutableList<NetworkFilter>>()
            val exceptionsByToken = HashMap<String, MutableList<NetworkFilter>>()
            val exceptionsUntokened = ArrayList<NetworkFilter>()
            val seen = HashSet<String>()
            var count = 0
            for (line in lines) {
                val trimmed = line.trim()
                if (!seen.add(trimmed)) continue
                val filter = FilterParser.parse(trimmed) ?: continue
                count++
                val byHost = if (filter.exception) exceptionsByHost else blocksByHost
                val byToken = if (filter.exception) exceptionsByToken else blocksByToken
                val untokened = if (filter.exception) exceptionsUntokened else blocksUntokened
                val anchor = filter.hostAnchor
                if (anchor != null) {
                    byHost.getOrPut(anchor) { ArrayList(1) }.add(filter)
                } else {
                    val token = bestToken(trimmed.removePrefix("@@").substringBefore('$').lowercase())
                    if (token != null) byToken.getOrPut(token) { ArrayList(1) }.add(filter) else untokened.add(filter)
                }
            }
            return FilterEngine(
                blocksByHost, blocksByToken, blocksUntokened,
                exceptionsByHost, exceptionsByToken, exceptionsUntokened, count,
            )
        }

        private fun isTokenChar(c: Char) = c in 'a'..'z' || c in '0'..'9' || c == '%'

        /** The words of a URL, as the index knows them. */
        fun tokens(url: String): Set<String> {
            val result = HashSet<String>()
            var start = -1
            for (i in 0..url.length) {
                val c = if (i < url.length) url[i] else ' '
                if (isTokenChar(c)) {
                    if (start < 0) start = i
                } else if (start >= 0) {
                    if (i - start >= 3) result.add(url.substring(start, i))
                    start = -1
                }
            }
            return result
        }

        /**
         * The longest whole word of a pattern: one that a matching URL must
         * contain as a word of its own (not next to a `*`, not cut off by
         * the pattern's ends unless they're anchored).
         */
        fun bestToken(pattern: String): String? {
            var best: String? = null
            var start = -1
            for (i in 0..pattern.length) {
                val c = if (i < pattern.length) pattern[i] else ' '
                if (isTokenChar(c)) {
                    if (start < 0) start = i
                } else if (start >= 0) {
                    val before = if (start > 0) pattern[start - 1] else null
                    val after = if (i < pattern.length) pattern[i] else null
                    val cutLeft = before == null && !pattern.startsWith("|") || before == '*'
                    val cutRight = after == null && !pattern.endsWith("|") || after == '*'
                    val word = pattern.substring(start, i)
                    if (!cutLeft && !cutRight && word.length >= 3 && (best == null || word.length > best.length)) {
                        best = word
                    }
                    start = -1
                }
            }
            return best
        }
    }
}
