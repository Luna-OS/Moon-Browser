package io.lunaos.luma

import io.lunaos.luma.core.Bangs
import io.lunaos.luma.core.Moon
import io.lunaos.luma.core.Omnibox
import io.lunaos.luma.core.OmniboxResult
import io.lunaos.luma.core.SearchEngines
import io.lunaos.luma.core.TrackingParams
import io.lunaos.luma.data.BookmarkStore
import io.lunaos.luma.data.HistoryStore
import io.lunaos.luma.data.SearchHistoryStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OmniboxTest {
    private val engine = SearchEngines.resolve("duckduckgo", "")

    private fun resolve(text: String) = Omnibox.resolve(text, engine, bangs = true)

    @Test
    fun addresses() {
        assertEquals(OmniboxResult.Url("http://example.com"), resolve("example.com"))
        assertEquals(OmniboxResult.Url("https://example.com/a?b"), resolve(" https://example.com/a?b "))
        assertEquals(OmniboxResult.Url("http://localhost:3000"), resolve("localhost:3000"))
        assertEquals(OmniboxResult.Url("http://192.168.1.1"), resolve("192.168.1.1"))
        assertEquals(OmniboxResult.Url("http://router/"), resolve("router/"))
        assertEquals(OmniboxResult.Url("http://nas.box:5000"), resolve("nas.box:5000"))
    }

    @Test
    fun searches() {
        assertEquals(OmniboxResult.Search("https://duckduckgo.com/?q=moon+phase", "moon phase"), resolve("moon phase"))
        assertTrue(resolve("3.14") is OmniboxResult.Search)
        assertTrue(resolve("c++") is OmniboxResult.Search)
        assertTrue(resolve("user@example.com") is OmniboxResult.Search)
        assertTrue(resolve("hello") is OmniboxResult.Search)
        assertTrue(resolve("file.unknowntld") is OmniboxResult.Search)
        assertNull(resolve("   "))
    }

    @Test
    fun bangs() {
        assertEquals(
            OmniboxResult.BangSearch("https://en.wikipedia.org/w/index.php?search=moon", "moon", "Wikipedia"),
            resolve("!w moon"),
        )
        assertEquals("https://github.com/", (resolve("!gh") as OmniboxResult.BangSearch).destination)
        assertEquals("moon", Bangs.match("moon !yt")?.query)
        assertNull(Bangs.match("hello!"))
        assertTrue(Omnibox.resolve("!w moon", engine, bangs = false) is OmniboxResult.Search)
    }

    @Test
    fun encoding() {
        assertEquals("a+b%26c%3Dd", SearchEngines.encodeQuery("a b&c=d"))
        assertEquals("caf%C3%A9+(1)", SearchEngines.encodeQuery("café (1)"))
        assertTrue(SearchEngines.isValidCustomSearchUrl("https://search.example/?q=%s"))
        assertFalse(SearchEngines.isValidCustomSearchUrl("ftp://x/?q=%s"))
        assertFalse(SearchEngines.isValidCustomSearchUrl("https://search.example/"))
        assertEquals("search.example", SearchEngines.resolve("custom", "https://www.search.example/?q=%s").name)
    }
}

class TrackingParamsTest {
    @Test
    fun strips() {
        assertEquals("https://a.example/p?x=1#top", TrackingParams.strip("https://a.example/p?utm_source=n&x=1&fbclid=abc#top"))
        assertEquals("https://a.example/p", TrackingParams.strip("https://a.example/p?gclid=1"))
        assertNull(TrackingParams.strip("https://a.example/p?q=1"))
        assertNull(TrackingParams.strip("https://a.example/p?si=1"))
        assertEquals("https://www.youtube.com/watch?v=x", TrackingParams.strip("https://www.youtube.com/watch?v=x&si=abc"))
    }
}

class MoonTest {
    @Test
    fun knownPhases() {
        // 2024-04-08 18:21 UTC: a new moon (the eclipse); 2024-04-23 23:49 UTC: full.
        assertTrue(Moon.phase(1_712_600_460_000L).illumination < 0.02)
        assertTrue(Moon.phase(1_713_916_140_000L).illumination > 0.98)
        assertEquals("Full moon", Moon.phase(1_713_916_140_000L).name)
        assertEquals("Good morning", Moon.greeting(9))
    }
}

class StoresTest {
    @Test
    fun history() {
        val store = HistoryStore(null)
        store.record("https://a.example/", "A", now = 1)
        store.record("https://b.example/", "B", now = 2)
        store.record("https://a.example/", "", now = 3)
        store.record("about:blank", "x", now = 4)
        assertEquals(listOf("https://a.example/", "https://b.example/"), store.items.map { it.url })
        assertEquals(2, store.items[0].visitCount)
        assertEquals("A", store.items[0].title)
        assertEquals(listOf("https://b.example/"), store.search("b exa").map { it.url })
        store.clear(since = 3)
        assertEquals(listOf("https://b.example/"), store.items.map { it.url })
    }

    @Test
    fun searches() {
        val store = SearchHistoryStore(null)
        store.record(" luma ", "Perplexity", "https://www.perplexity.ai/search?q=luma", now = 0)
        store.record("luma", "Perplexity", "https://www.perplexity.ai/search?q=luma", now = 10_000)
        store.record("moon", "DuckDuckGo", "https://duckduckgo.com/?q=moon", now = 20_000)
        assertEquals(listOf("moon", "luma"), store.items.map { it.query })
        assertEquals(listOf("moon"), store.search("duck").map { it.query })
        store.clear(null)
        assertTrue(store.items.isEmpty())
    }

    @Test
    fun bookmarks() {
        val store = BookmarkStore(null)
        store.toggle("Café", "https://cafe.example/")
        assertTrue(store.isBookmarked("https://cafe.example/"))
        assertEquals(1, store.search("cafe").size)
        store.toggle("Café", "https://cafe.example/")
        assertFalse(store.isBookmarked("https://cafe.example/"))
    }
}
