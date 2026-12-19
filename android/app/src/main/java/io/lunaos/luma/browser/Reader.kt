package io.lunaos.luma.browser

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The article the reader view shows (Readability's result, already cleaned in the page). */
@Serializable
data class ReaderArticle(
    val url: String,
    val title: String = "",
    val byline: String = "",
    val siteName: String = "",
    val content: String,
    val length: Int = 0,
    val excerpt: String = "",
    val lang: String = "",
    val dir: String = "ltr",
)

/**
 * The reader view, as on the desktop: Mozilla's Readability (assets/reader,
 * Apache-2.0) finds the article in the page. The article's HTML is cleaned
 * there (no scripts, handlers, frames or forms), and the reader shows it in
 * a WebView with JavaScript off, so nothing of the page can run in it.
 */
object Reader {
    private var readability: String? = null
    private val json = Json { ignoreUnknownKeys = true }

    fun script(context: Context): String {
        val source = readability ?: context.assets.open("reader/Readability.js").bufferedReader().use { it.readText() }
            .also { readability = it }
        return """
(function () {
  try {
    if (!/^https?:/.test(location.protocol)) return null;
    $source
    var article = new Readability(document.cloneNode(true), { charThreshold: 400 }).parse();
    if (!article || !article.content) return null;
    var box = document.implementation.createHTMLDocument("").createElement("div");
    box.innerHTML = article.content;
    box.querySelectorAll("script,style,iframe,frame,object,embed,form,input,button,textarea,select,link,meta,base,svg,math")
      .forEach(function (n) { n.remove(); });
    box.querySelectorAll("*").forEach(function (n) {
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        var name = a.name.toLowerCase();
        if (name.indexOf("on") === 0 || name === "style" || name === "srcset" || name === "class" || name === "id") n.removeAttribute(a.name);
        if ((name === "href" || name === "src") && !/^https?:/i.test(a.value)) n.removeAttribute(a.name);
      });
    });
    box.querySelectorAll("img:not([src])").forEach(function (n) { n.remove(); });
    return JSON.stringify({
      url: location.href, title: article.title || document.title || "", byline: article.byline || "",
      siteName: article.siteName || "", content: box.innerHTML, length: article.length || 0,
      excerpt: article.excerpt || "", lang: article.lang || document.documentElement.lang || "",
      dir: article.dir === "rtl" ? "rtl" : "ltr"
    });
  } catch (e) { return null; }
})()
"""
    }

    /** evaluateJavascript's result: the JSON of a string of JSON, or "null". */
    fun parse(result: String?): ReaderArticle? {
        if (result == null || result == "null") return null
        return runCatching {
            val inner = json.decodeFromString<String>(result)
            json.decodeFromString<ReaderArticle>(inner)
        }.getOrNull()?.takeIf { it.content.isNotBlank() && it.url.startsWith("http") }
    }

    /** The page the reader WebView shows: the article in Luma's night, or on paper. */
    fun html(article: ReaderArticle, textSize: Int, paper: Boolean): String {
        val bg = if (paper) "#f6efe1" else "#0e0b1f"
        val text = if (paper) "#2f2a22" else "#ece9f6"
        val muted = if (paper) "#6f6656" else "#a9a3c4"
        val link = if (paper) "#7a4fd1" else "#b9aefb"
        val minutes = maxOf(1, article.length / 1200)
        val meta = listOf(article.byline.escape(), "$minutes min").filter { it.isNotBlank() }.joinToString(" · ")
        return """<!doctype html><html lang="${article.lang.escape()}" dir="${article.dir.escape()}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http:; style-src 'unsafe-inline'">
<style>
body{margin:0;background:$bg;color:$text;font:${textSize}px/1.7 Georgia,'Noto Serif',serif;}
main{max-width:40rem;margin:0 auto;padding:1.5rem 1.1rem 4rem;}
.site{color:$link;font:0.8em system-ui,sans-serif;text-decoration:none}
h1{font-size:1.7em;line-height:1.2;margin:.3em 0}
.meta{color:$muted;font:0.75em system-ui,sans-serif;margin:0 0 1.5em}
img{max-width:100%;height:auto;border-radius:8px;display:block;margin:0 auto}
a{color:$link} figcaption{color:$muted;font-size:.8em;text-align:center}
blockquote{margin-left:0;padding-left:1em;border-left:3px solid $muted;color:$muted}
pre{overflow-x:auto;font-size:.8em} table{display:block;overflow-x:auto}
</style></head><body><main>
<a class="site" href="${article.url.escape()}">${(article.siteName.ifBlank { Tab.hostOf(article.url) ?: "" }).escape()}</a>
<h1>${article.title.escape()}</h1><p class="meta">$meta</p>
${article.content}
</main></body></html>"""
    }

    private fun String.escape(): String =
        replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
}
