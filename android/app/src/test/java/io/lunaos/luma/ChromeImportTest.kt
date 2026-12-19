package io.lunaos.luma

import io.lunaos.luma.core.ChromeImport
import org.junit.Assert.assertEquals
import org.junit.Test

class ChromeImportTest {
    @Test
    fun readsChromesPasswordCsv() {
        val csv = "\uFEFFname,url,username,password,note\r\n" +
            "moon.example,https://moon.example/login,luna,\"pa,ss\"\"word\",\r\n" +
            "app,android://abc@com.app/,x,y,\r\n" +
            "evil,javascript:alert(1),x,y,\r\n" +
            "empty,https://e.example/,x,,\r\n" +
            "multi,https://m.example/,\"two\nlines\",z,\n"
        val logins = ChromeImport.passwords(csv)
        assertEquals(
            listOf(
                ChromeImport.Login("https://moon.example/login", "luna", "pa,ss\"word"),
                ChromeImport.Login("https://m.example/", "two\nlines", "z"),
            ),
            logins,
        )
    }

    @Test
    fun noHeaderNoPasswords() {
        assertEquals(emptyList<ChromeImport.Login>(), ChromeImport.passwords("a,b,c\n1,2,3"))
        assertEquals(emptyList<ChromeImport.Login>(), ChromeImport.passwords(""))
    }

    @Test
    fun readsABookmarkFile() {
        val html = """
            <!DOCTYPE NETSCAPE-Bookmark-file-1>
            <DL><p>
            <DT><H3>Folder</H3>
            <DL><p>
            <DT><A HREF="https://moon.example/" ADD_DATE="1">Moon &amp; stars</A>
            <DT><A HREF="javascript:alert(1)">Evil</A>
            <DT><A HREF="https://moon.example/">Twice</A>
            <DT><A HREF="http://old.example/a?b=1&amp;c=2"></A>
            </DL><p>
            </DL><p>
        """.trimIndent()
        assertEquals(
            listOf(
                ChromeImport.Link("Moon & stars", "https://moon.example/"),
                ChromeImport.Link("http://old.example/a?b=1&c=2", "http://old.example/a?b=1&c=2"),
            ),
            ChromeImport.bookmarks(html),
        )
    }
}
