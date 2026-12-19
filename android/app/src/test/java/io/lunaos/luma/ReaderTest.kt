package io.lunaos.luma

import io.lunaos.luma.browser.Reader
import io.lunaos.luma.browser.ReaderArticle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReaderTest {
    @Test
    fun readsWhatThePageGaveBack() {
        // evaluateJavascript hands over the JSON of the returned string.
        val inner = """{"url":"https://moon.example/a","title":"Moon","content":"<p>Full</p>","length":1200}"""
        val result = "\"" + inner.replace("\"", "\\\"") + "\""
        val article = Reader.parse(result)!!
        assertEquals("Moon", article.title)
        assertEquals("<p>Full</p>", article.content)
    }

    @Test
    fun nothingOrNotTheWebIsNoArticle() {
        assertNull(Reader.parse(null))
        assertNull(Reader.parse("null"))
        assertNull(Reader.parse("\"{\\\"url\\\":\\\"file:///x\\\",\\\"content\\\":\\\"<p>x</p>\\\"}\""))
        assertNull(Reader.parse("not json"))
    }

    @Test
    fun titlesAndNamesAreEscapedAndScriptsCantRun() {
        val html = Reader.html(
            ReaderArticle(url = "https://moon.example/a", title = "<script>x()</script>", siteName = "\"><img>", content = "<p>Body</p>"),
            textSize = 18, paper = false,
        )
        assertFalse(html.contains("<script>x()"))
        assertTrue(html.contains("&lt;script&gt;"))
        assertTrue(html.contains("default-src 'none'"))
        assertTrue(html.contains("<p>Body</p>"))
    }
}
