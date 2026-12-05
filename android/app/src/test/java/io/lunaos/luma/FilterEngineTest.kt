package io.lunaos.luma

import io.lunaos.luma.shield.FilterEngine
import io.lunaos.luma.shield.FilterParser
import io.lunaos.luma.shield.FilterRequest
import io.lunaos.luma.shield.ResourceType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FilterEngineTest {
    private val engine = FilterEngine.build(
        """
        ! A comment
        [Adblock Plus 2.0]
        ||ads.example^
        ||tracker.example^${'$'}third-party
        ||cdn.example/ads/*
        /banner-ad-
        ||video.example^${'$'}media
        ||fonts.example^${'$'}~font
        ||social.example^${'$'}domain=news.example|~sports.news.example
        @@||ads.example/allowed/
        ||important.example^${'$'}important
        @@||important.example^
        @@||trusted.example^${'$'}document
        ##.ad-box
        example.com##.sponsored
        ||redirect.example^${'$'}script,redirect=noop.js
        /^https?:\/\/regex\./
        ad
        """.trimIndent().lineSequence()
    )

    private fun blocked(url: String, page: String = "news.example", type: Int = ResourceType.UNKNOWN, pageUrl: String? = null): Boolean {
        val excepted = pageUrl?.let { engine.isPageExcepted(it) } ?: false
        return engine.shouldBlock(FilterRequest(url, page, type), excepted)
    }

    @Test
    fun hostRules() {
        assertTrue(blocked("https://ads.example/x.js"))
        assertTrue(blocked("https://sub.ads.example/x.js"))
        assertFalse(blocked("https://badads.example/x.js"))
        assertFalse(blocked("https://ads.example.org/x.js"))
        assertTrue(blocked("https://cdn.example/ads/a.png", type = ResourceType.IMAGE))
        assertFalse(blocked("https://cdn.example/img/a.png", type = ResourceType.IMAGE))
    }

    @Test
    fun exceptionsAndImportant() {
        assertFalse(blocked("https://ads.example/allowed/x.js"))
        assertTrue(blocked("https://important.example/x.js"))
        assertTrue(blocked("https://ads.example/x.js", page = "trusted.example").let { it })
        assertFalse(blocked("https://ads.example/x.js", page = "trusted.example", pageUrl = "https://trusted.example/"))
    }

    @Test
    fun partyTypesAndDomains() {
        assertTrue(blocked("https://tracker.example/t.gif", page = "news.example", type = ResourceType.IMAGE))
        assertFalse(blocked("https://tracker.example/t.gif", page = "www.tracker.example", type = ResourceType.IMAGE))
        assertTrue(blocked("https://video.example/a.mp4", type = ResourceType.MEDIA))
        assertFalse(blocked("https://video.example/a.js", type = ResourceType.SCRIPT))
        assertFalse(blocked("https://fonts.example/a.woff2", type = ResourceType.FONT))
        assertTrue(blocked("https://fonts.example/a.css", type = ResourceType.STYLESHEET))
        assertTrue(blocked("https://social.example/w.js", page = "news.example"))
        assertFalse(blocked("https://social.example/w.js", page = "sports.news.example"))
        assertFalse(blocked("https://social.example/w.js", page = "other.example"))
    }

    @Test
    fun genericPatterns() {
        assertTrue(blocked("https://site.example/img/banner-ad-1.png"))
        assertFalse(blocked("https://site.example/img/banner-1.png"))
        // Pages themselves are never blocked.
        assertFalse(blocked("https://ads.example/", type = ResourceType.DOCUMENT))
    }

    @Test
    fun leftOut() {
        assertNull(FilterParser.parse("##.ad-box"))
        assertNull(FilterParser.parse("||redirect.example^\$script,redirect=noop.js"))
        assertNull(FilterParser.parse("/^https?:\\/\\/regex\\./"))
        assertNull(FilterParser.parse("ad"))
        assertFalse(blocked("https://redirect.example/x.js", type = ResourceType.SCRIPT))
        assertEquals(11, engine.ruleCount)
    }

    @Test
    fun guessesTypes() {
        assertEquals(ResourceType.SCRIPT, ResourceType.guess("https://a.example/x.js?v=1", "*/*", false))
        assertEquals(ResourceType.IMAGE, ResourceType.guess("https://a.example/x", "image/avif,image/webp", false))
        assertEquals(ResourceType.SUBDOCUMENT, ResourceType.guess("https://a.example/frame", "text/html,application/xhtml+xml", false))
        assertEquals(ResourceType.UNKNOWN, ResourceType.guess("https://a.example/api", "*/*", false))
        assertEquals(ResourceType.DOCUMENT, ResourceType.guess("https://a.example/", "text/html", true))
    }

    @Test
    fun thirdParty() {
        assertFalse(FilterRequest("https://static.bbc.co.uk/x", "www.bbc.co.uk", ResourceType.SCRIPT).thirdParty)
        assertTrue(FilterRequest("https://cdn.other.co.uk/x", "www.bbc.co.uk", ResourceType.SCRIPT).thirdParty)
    }
}
