package io.lunaos.luma.ui

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.BookmarkAdded
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.TextDecrease
import androidx.compose.material.icons.filled.TextIncrease
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.lunaos.luma.LumaApp
import io.lunaos.luma.browser.Reader
import io.lunaos.luma.browser.ReaderArticle
import io.lunaos.luma.browser.TabManager

/**
 * The reader view: the article alone, in a WebView of its own with
 * JavaScript, file access and content access off, so nothing of the page
 * can run here. Links open in a new tab.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ReaderScreen(manager: TabManager, article: ReaderArticle, private: Boolean, onClose: () -> Unit) {
    val app = LumaApp.instance
    val colors = Luma.colors
    val prefs = remember { app.getSharedPreferences("reader", android.content.Context.MODE_PRIVATE) }
    var size by remember { mutableIntStateOf(prefs.getInt("size", 18)) }
    var paper by remember { mutableStateOf(prefs.getBoolean("paper", false)) }
    var saved by remember { mutableStateOf(app.reading.contains(article.url)) }
    BackHandler(onBack = onClose)

    fun keep() = prefs.edit().putInt("size", size).putBoolean("paper", paper).apply()

    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose) { Icon(Icons.Filled.Close, "Close reader view", tint = colors.text) }
            Text(
                article.title.ifBlank { "Reader view" }, color = colors.text, fontSize = 15.sp, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { size = (size - 1).coerceAtLeast(14); keep() }) {
                Icon(Icons.Filled.TextDecrease, "Smaller text", tint = colors.text)
            }
            IconButton(onClick = { size = (size + 1).coerceAtMost(28); keep() }) {
                Icon(Icons.Filled.TextIncrease, "Larger text", tint = colors.text)
            }
            IconButton(onClick = { paper = !paper; keep() }) {
                Icon(if (paper) Icons.Filled.DarkMode else Icons.Filled.WbSunny, if (paper) "Night" else "Paper", tint = colors.text)
            }
            if (!private) {
                IconButton(onClick = {
                    app.reading.add(article.url, article.title, article.excerpt)
                    saved = true
                    app.notifyUser("Saved to your reading list.")
                }) {
                    Icon(if (saved) Icons.Filled.BookmarkAdded else Icons.Filled.BookmarkAdd, "Save for later", tint = colors.text)
                }
            }
        }
        Spacer(Modifier.height(1.dp).fillMaxWidth().background(colors.border))
        val html = Reader.html(article, size, paper)
        AndroidView(
            factory = { context ->
                WebView(context).apply {
                    settings.javaScriptEnabled = false
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.domStorageEnabled = false
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            val url = request.url.toString()
                            if (url.startsWith("http")) {
                                manager.newTab(url = url, private = private)
                                onClose()
                            }
                            return true
                        }
                    }
                }
            },
            update = { it.loadDataWithBaseURL(article.url, html, "text/html", "utf-8", null) },
            modifier = Modifier.fillMaxSize(),
        )
    }
}
