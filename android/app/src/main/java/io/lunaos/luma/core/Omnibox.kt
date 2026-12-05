package io.lunaos.luma.core

/** What the address bar input turned into. */
sealed class OmniboxResult {
    abstract val destination: String

    data class Url(override val destination: String) : OmniboxResult()
    data class Search(override val destination: String, val query: String) : OmniboxResult()
    data class BangSearch(override val destination: String, val query: String, val name: String) : OmniboxResult()
}

/**
 * Turns what was typed into the address bar into an address: a URL to open,
 * a bang, or a search with the chosen engine. Pure, so it is unit-tested.
 * Ported from the desktop app (`src/shared/omnibox.ts`), as on iOS.
 */
object Omnibox {
    /** Hostnames that are local by design and have no public suffix. */
    private val localSuffixes = listOf(".localhost", ".local", ".lan", ".home", ".internal", ".home.arpa", ".test")

    private val hostLikePattern = Regex("""^[\p{L}\p{N}_.-]+(:\d{1,5})?([/?#].*)?$""")
    private val ipv6LikePattern = Regex("""^\[[0-9a-fA-F:]+](:\d{1,5})?([/?#].*)?$""")
    private val pathOrPortPattern = Regex("""^(:\d+|[/?#])""")
    private val intranetPattern = Regex("""^(:\d+|/)""")

    fun resolve(input: String, engine: SearchEngine, bangs: Boolean): OmniboxResult? {
        val text = input.trim()
        if (text.isEmpty()) return null

        if (bangs) {
            Bangs.match(text)?.let { match ->
                return OmniboxResult.BangSearch(Bangs.url(match), match.query, match.bang.name)
            }
        }
        explicitUrl(text)?.let { return OmniboxResult.Url(it) }
        guessUrl(text)?.let { return OmniboxResult.Url(it) }
        return OmniboxResult.Search(SearchEngines.searchUrl(engine, text), text)
    }

    /** Input that already carries a scheme we open: http://… or https://… */
    private fun explicitUrl(text: String): String? {
        if (text.any { it.isWhitespace() }) return null
        if (text.equals("about:blank", ignoreCase = true)) return "about:blank"
        val colon = text.indexOf(':')
        if (colon < 0) return null
        val scheme = text.substring(0, colon).lowercase()
        if (scheme != "http" && scheme != "https") return null
        // "localhost:3000" reads "localhost:" as a scheme: that is a host.
        if (!text.substring(colon + 1).startsWith("//")) return null
        // The authority as written (java.net.URI has no host for IDN names).
        val authority = text.substring(colon + 3).takeWhile { it != '/' && it != '?' && it != '#' }
        val host = authority.substringAfterLast('@').substringBefore(':')
        return if (host.isEmpty()) null else text
    }

    /** Input without a scheme that looks like an address: example.com, localhost:3000/x … */
    private fun guessUrl(text: String): String? {
        if (text.any { it.isWhitespace() }) return null
        // Things like "c++" or "user@example.com" are searches, not hosts.
        val hostLike = hostLikePattern.matches(text)
        val ipv6Like = ipv6LikePattern.matches(text)
        if (!hostLike && !ipv6Like) return null

        // Classify by the host as typed: a URL parser would read "3.14" as an
        // IPv4 address, but typed, it is a number to search for.
        val rawHost = if (ipv6Like) {
            text.substring(0, text.indexOf(']') + 1)
        } else {
            val end = text.indexOfFirst { it == ':' || it == '/' || it == '?' || it == '#' }
            if (end >= 0) text.substring(0, end) else text
        }
        val host = rawHost.lowercase().removeSuffix(".")
        if (host.isEmpty()) return null
        val afterHost = text.substring(rawHost.length)
        val hasPathOrPort = pathOrPortPattern.containsMatchIn(afterHost)
        val numeric = host.all { it.isDigit() || it == '.' }
        if (numeric && !isIpAddress(host)) return null

        val url = "http://$text"
        if (host == "localhost" || isIpAddress(host) || localSuffixes.any { host.endsWith(it) }) return url
        if (!host.contains('.')) {
            // A single word is a search unless it clearly is an intranet host
            // ("router/", "nas:5000").
            return if (intranetPattern.containsMatchIn(afterHost)) url else null
        }
        if (TopLevelDomains.hasKnownSuffix(host)) return url
        // Unknown suffix: only an address with a port or a path (e.g. "nas.box:5000").
        return if (hasPathOrPort) url else null
    }

    fun isIpAddress(host: String): Boolean {
        val parts = host.split(".")
        if (parts.size == 4 && parts.all { part ->
                part.isNotEmpty() && part.length <= 3 && part.all { it in '0'..'9' } && part.toInt() <= 255
            }
        ) return true
        return host.startsWith("[") && host.endsWith("]")
    }
}

/**
 * Stands in for the public-suffix list the desktop app uses (tldts): every
 * country-code TLD plus the generic ones people actually type.
 */
object TopLevelDomains {
    fun isKnown(tld: String): Boolean {
        val label = tld.lowercase()
        if (label.startsWith("xn--") && label.length > 4) return true
        return label in known
    }

    /** Whether the host ends in a known top-level domain. */
    fun hasKnownSuffix(host: String): Boolean {
        val name = host.lowercase().removeSuffix(".")
        val dot = name.lastIndexOf('.')
        if (dot < 0) return false
        val tld = name.substring(dot + 1)
        return tld.isNotEmpty() && isKnown(tld)
    }

    private const val COUNTRY_CODES = """
    ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz
    ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk
    fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir
    is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk
    ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl
    pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc
    td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw
    """

    private const val GENERIC = """
    com org net edu gov mil int info biz name pro mobi asia tel travel jobs cat coop aero museum xxx post arpa
    app dev page blog cloud online site store shop tech xyz top club live news email wiki world today life
    space fun art design studio agency digital media network systems solutions company group games game social
    video chat codes code software tools zone link click one works work run services support team house global
    plus guru ninja rocks cool wtf lol earth eco bio green love moe icu vip best win bid cafe bar pub pizza
    photo photos pics gallery graphics audio music film movie show health care fit yoga school academy
    university college education science institute foundation church community center city town berlin hamburg
    koeln cologne bayern nrw ruhr saarland wien swiss paris london nyc tokyo amsterdam brussels africa quebec
    scot wales irish gmbh ltd llc inc bank finance money fund capital exchange market markets trade cash tax law
    legal consulting ventures holdings partners engineering computer hosting domains directory events tickets
    fyi how new google youtube apple microsoft amazon bot foo day dad zip mov nexus sbs cfd lat buzz monster
    rest bond cyou press reviews review guide expert help farm garden kitchen recipes food coffee beer wine
    fashion style clothing shoes toys kids baby family dog pet pets fish bike car cars auto taxi tours flights
    hotel holiday vacations land estate homes immo property rent sale deals discount gift gifts luxury gold
    energy solar build construction industries international institute training careers jobs security
    protection download stream radio fm tv pictures camera express delivery contact here now mom red blue
    pink black kim onl ooo
    """

    private val internationalized = listOf("рф", "укр", "бел", "срб", "中国", "中國", "香港", "台灣", "台湾", "한국", "ไทย", "ελ")

    private val known: Set<String> =
        (COUNTRY_CODES + " " + GENERIC).split(Regex("\\s+")).filter { it.isNotEmpty() }.toSet() + internationalized
}
