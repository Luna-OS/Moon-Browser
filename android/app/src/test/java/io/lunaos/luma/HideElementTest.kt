package io.lunaos.luma

import io.lunaos.luma.core.HideElement
import io.lunaos.luma.data.HiddenPartStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HideElementTest {
    @Test
    fun aSelectorCanOnlySelect() {
        for (ok in listOf("#ad", "div.promo > p:nth-of-type(2)", """a[title="{ x; }"]""", """#\31 23""", """.a\{b""")) {
            assertEquals(ok, HideElement.safeSelector(ok))
        }
        for (bad in listOf("", "*", "html", "BODY", "a, b", "a { } body", "a{}", "a/*", "a\nb", "a'b", """a[x="]""", "</style>", "x".repeat(1001))) {
            assertNull(bad, HideElement.safeSelector(bad))
        }
        assertNull(HideElement.safeSelector(null))
    }

    @Test
    fun thePickersAnswer() {
        assertNull(HideElement.parseAnswer("null"))
        assertNull(HideElement.parseAnswer(null))
        assertEquals("#ad", HideElement.parseAnswer(""""{\"selector\":\"#ad\"}"""")?.selector)
        assertEquals(HideElement.Picked(null), HideElement.parseAnswer(""""{\"selector\":null}""""))
        assertEquals(HideElement.Picked(null), HideElement.parseAnswer("17"))
    }

    @Test
    fun theStyleIsWrittenAsText() {
        val script = HideElement.apply("a.example", listOf("""a[title="</script>"]"""))
        assertTrue(script.contains("""["a[title=\"</script>\"] { display: none !important; }"]"""))
        assertTrue(script.contains("""!== "a.example""""))
    }

    @Test
    fun partsBelongToTheirSiteAndPrivateOnesAreForgotten() {
        val store = HiddenPartStore(null)
        assertTrue(store.add("a.example", "#ad", false))
        assertTrue(store.add("a.example", "#ad", false))
        assertFalse(store.add("a.example", "a, body", false))
        assertTrue(store.add("a.example", "#secret", true))
        assertEquals(listOf("#ad"), store.on("a.example", false))
        assertEquals(listOf("#ad", "#secret"), store.on("a.example", true))
        assertEquals(emptyList<String>(), store.on("b.example", true))
        assertEquals(1, store.items.size)
        store.forgetPrivate()
        assertEquals(listOf("#ad"), store.on("a.example", true))
        store.clear("a.example", false)
        assertEquals(emptyList<String>(), store.on("a.example", false))
    }
}
