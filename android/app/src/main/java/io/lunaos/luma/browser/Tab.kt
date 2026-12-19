package io.lunaos.luma.browser

import android.graphics.Bitmap
import android.webkit.WebView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID

/** A set of tabs of its own (school, work, games); see TabManager. */
@kotlinx.serialization.Serializable
data class Workspace(val id: String, val name: String, val color: Long)

/** A tab closed lately, to open again. */
data class ClosedTab(val url: String, val title: String)

/** Why a page couldn't be shown. */
data class LoadError(val title: String, val message: String, val failedUrl: String, val canTryHttp: Boolean = false)

/**
 * One tab: its page's state as Compose state, and its WebView once it has
 * shown a page (made by [TabManager]).
 */
class Tab(
    val id: String = UUID.randomUUID().toString(),
    val isPrivate: Boolean,
    restoredUrl: String? = null,
    restoredTitle: String = "",
) {
    var url by mutableStateOf<String?>(restoredUrl)
        internal set
    var title by mutableStateOf(restoredTitle)
        internal set
    var progress by mutableIntStateOf(100)
        internal set
    var isLoading by mutableStateOf(false)
        internal set
    var canGoBack by mutableStateOf(false)
        internal set
    var canGoForward by mutableStateOf(false)
        internal set
    var favicon by mutableStateOf<Bitmap?>(null)
        internal set
    var thumbnail by mutableStateOf<Bitmap?>(null)
        internal set
    var loadError by mutableStateOf<LoadError?>(null)
        internal set
    var isDesktopSite by mutableStateOf(false)
        internal set
    /** Requests Luma Shield stopped on the current page. */
    var blockedCount by mutableIntStateOf(0)
        internal set

    var webView by mutableStateOf<WebView?>(null)
        internal set

    /** The workspace it belongs to ("" is the first one); private tabs have none. */
    var workspace by mutableStateOf("")
        internal set

    /** A restored tab loads its page only once it is shown. */
    internal var pendingUrl: String? = restoredUrl

    /** The host of the page in front, for Shield (read off the main thread). */
    @Volatile
    internal var pageHost: String = ""

    @Volatile
    internal var pageUrl: String? = null

    /** The page in front has a `@@||site^$document` exception in the lists. */
    @Volatile
    internal var pageExcepted: Boolean = false

    /** The http:// address a load was upgraded from (HTTPS-first). */
    internal var upgradedFrom: String? = null

    val showsNewTabPage: Boolean get() = url == null && !isLoading && pendingUrl == null

    val isPristine: Boolean get() = url == null && pendingUrl == null && webView?.url == null

    val isSecure: Boolean get() = url?.startsWith("https://") == true && loadError == null

    val host: String? get() = url?.let { hostOf(it) }

    val displayTitle: String
        get() {
            val t = title.trim()
            if (t.isNotEmpty()) return t
            host?.takeIf { it.isNotEmpty() }?.let { return it.removePrefix("www.") }
            return url ?: "New Tab"
        }

    companion object {
        fun hostOf(url: String): String? {
            val start = url.indexOf("://")
            if (start < 0) return null
            val authority = url.substring(start + 3).takeWhile { it != '/' && it != '?' && it != '#' }
            return authority.substringAfterLast('@').substringBefore(':').lowercase().ifEmpty { null }
        }
    }
}
