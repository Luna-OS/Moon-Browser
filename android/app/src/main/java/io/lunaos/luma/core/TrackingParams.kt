package io.lunaos.luma.core

import java.net.URLDecoder

/**
 * Query parameters that only exist to follow people across sites (click IDs
 * of ad networks, newsletter tracking, campaign tags). They are removed
 * before a page loads. Ported from the desktop app (`src/shared/security.ts`).
 */
object TrackingParams {
    private val names = setOf(
        "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "twclid", "ttclid",
        "igshid", "li_fat_id", "epik", "mc_eid", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp",
        "hsctatracking", "oly_anon_id", "oly_enc_id", "rb_clickid", "s_cid", "vero_id", "vero_conv",
        "wickedid", "ml_subscriber", "ml_subscriber_hash", "mkt_tok", "_openstat", "srsltid", "si",
    )
    private val prefixes = listOf("utm_", "pk_", "mtm_")

    /** Sites where "si" is a share-tracking ID; elsewhere it may mean anything. */
    private val shareIdSites = listOf("youtube.com", "youtu.be", "spotify.com")

    fun isTrackingParam(name: String, host: String): Boolean {
        val n = name.lowercase()
        if (n == "si") return shareIdSites.any { host == it || host.endsWith(".$it") }
        return n in names || prefixes.any { n.startsWith(it) }
    }

    /** The URL without tracking parameters, or null when nothing was removed. */
    fun strip(url: String): String? {
        val schemeEnd = url.indexOf("://")
        if (schemeEnd < 0) return null
        val scheme = url.substring(0, schemeEnd).lowercase()
        if (scheme != "http" && scheme != "https") return null
        val hashIndex = url.indexOf('#').let { if (it < 0) url.length else it }
        val queryIndex = url.indexOf('?')
        if (queryIndex < 0 || queryIndex > hashIndex) return null
        val query = url.substring(queryIndex + 1, hashIndex)
        if (query.isEmpty()) return null
        val authority = url.substring(schemeEnd + 3).takeWhile { it != '/' && it != '?' && it != '#' }
        val host = authority.substringAfterLast('@').substringBefore(':').lowercase()

        var removed = false
        val kept = query.split('&').filter { part ->
            val rawName = part.substringBefore('=')
            val name = runCatching { URLDecoder.decode(rawName, "UTF-8") }.getOrDefault(rawName)
            val tracking = name.isNotEmpty() && isTrackingParam(name, host)
            if (tracking) removed = true
            !tracking && part.isNotEmpty()
        }
        if (!removed) return null
        val base = url.substring(0, queryIndex)
        val fragment = url.substring(hashIndex)
        return if (kept.isEmpty()) base + fragment else base + "?" + kept.joinToString("&") + fragment
    }
}
