package io.lunaos.luma.browser

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.net.http.SslError
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.ContextThemeWrapper
import android.view.View
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.ProfileStore
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.lunaos.luma.LumaApp
import io.lunaos.luma.R
import io.lunaos.luma.core.FieldContrast
import io.lunaos.luma.core.HideElement
import io.lunaos.luma.core.Omnibox
import io.lunaos.luma.core.OmniboxResult
import io.lunaos.luma.core.TrackingParams
import io.lunaos.luma.data.SealedFile
import io.lunaos.luma.shield.FilterRequest
import io.lunaos.luma.shield.ResourceType
import java.io.ByteArrayInputStream
import java.io.File
import java.util.UUID
import kotlinx.serialization.Serializable

/** A website asks for the camera, the microphone or the location. */
class SitePrompt(
    val host: String,
    /** "camera", "microphone", "location". */
    val kinds: List<String>,
    val answer: (Boolean) -> Unit,
)

/** A long press on a link or a picture. */
data class LinkMenu(val linkUrl: String?, val imageUrl: String?, val fromPrivate: Boolean)

/** What tabs need from the activity. */
interface BrowserHost {
    val activity: Activity
    fun showCustomView(view: View, callback: WebChromeClient.CustomViewCallback)
    fun hideCustomView()
    fun askSitePermission(prompt: SitePrompt)
    fun chooseFiles(params: WebChromeClient.FileChooserParams, callback: ValueCallback<Array<Uri>>): Boolean
    /** A sign-in to offer saving (PasswordBridge). */
    fun offerPassword(offer: PasswordOffer)

    /** A page asks for its two-factor code: the code, or null (OtpBridge). */
    fun otpFor(host: String, done: (String?) -> Unit)

    /**
     * A site's two-factor setup (an otpauth link tapped, or its QR code on
     * the page): offered to add; the first code back for the page, or null.
     */
    fun offerOtpSetup(text: String, host: String, done: (String?) -> Unit)
    fun showLinkMenu(menu: LinkMenu)
    fun notify(message: String)
}

@Serializable
private data class SessionFile(
    val tabs: List<SessionTab>,
    val selected: Int,
    val workspaces: List<Workspace> = emptyList(),
    val activeWorkspace: String = "",
)

@Serializable
private data class SessionTab(val id: String, val url: String, val title: String, val workspace: String = "")

/** Workspace colours: a dot each in the tab switcher. */
val WORKSPACE_COLORS = listOf(0xFF8AB4FF, 0xFF82D9A6, 0xFFF6B073, 0xFFF7A2CF, 0xFFB9AEFB, 0xFF7FDBE6, 0xFFF3D36B, 0xFFFF8F8F)

/** The normal and the private tabs, the selection, and the session file. */
class TabManager(private val host: BrowserHost) {
    private val app = LumaApp.instance
    private val settings = app.settings
    private val main = Handler(Looper.getMainLooper())

    val tabs = mutableStateListOf<Tab>()
    val privateTabs = mutableStateListOf<Tab>()
    var isPrivateMode by mutableStateOf(false)
        private set
    var selectedTab by mutableStateOf<Tab?>(null)
        private set

    private var lastNormal: String? = null
    private var lastPrivate: String? = null
    /** Tabs opened by another app's link or a page's popup: Back closes them. */
    private val openedFromElsewhere = HashSet<String>()
    /** Hosts where HTTPS failed and the person chose HTTP. */
    private val httpExceptions = HashSet<String>()

    /** Private tabs keep their cookies apart (WebView profiles). */
    val privateTabsSupported: Boolean = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)

    val visibleTabs: List<Tab> get() = if (isPrivateMode) privateTabs else tabs.filter { it.workspace == activeWorkspace }

    /** Workspaces (none until a second one is made); "" is the first one's id. */
    val workspaces = mutableStateListOf<Workspace>()
    var activeWorkspace by mutableStateOf("")
        private set

    init {
        val first = Tab(isPrivate = false)
        tabs.add(first)
        selectedTab = first
        lastNormal = first.id
    }

    // region Creating, selecting, closing

    fun newTab(url: String? = null, private: Boolean = isPrivateMode, select: Boolean = true, after: Tab? = null): Tab {
        val makePrivate = private && privateTabsSupported
        val tab = Tab(isPrivate = makePrivate)
        if (!makePrivate) tab.workspace = activeWorkspace
        val list = if (makePrivate) privateTabs else tabs
        val index = after?.let { list.indexOf(it) }?.takeIf { it >= 0 }?.plus(1) ?: list.size
        list.add(index, tab)
        if (select) select(tab)
        if (url != null) load(tab, url)
        saveSessionSoon()
        return tab
    }

    fun select(tab: Tab) {
        if (tab !in tabs && tab !in privateTabs) return
        selectedTab?.let { if (it !== tab) captureThumbnail(it) }
        isPrivateMode = tab.isPrivate
        if (tab.isPrivate) lastPrivate = tab.id else lastNormal = tab.id
        selectedTab = tab
        tab.pendingUrl?.let { pending ->
            tab.pendingUrl = null
            load(tab, pending)
        }
        saveSessionSoon()
    }

    /** Tabs closed lately, newest first; never private ones. */
    val recentlyClosed = mutableStateListOf<ClosedTab>()

    private fun rememberClosed(tab: Tab) {
        val url = tab.url ?: tab.pendingUrl ?: return
        if (tab.isPrivate) return
        recentlyClosed.add(0, ClosedTab(url, tab.displayTitle))
        while (recentlyClosed.size > 10) recentlyClosed.removeAt(recentlyClosed.lastIndex)
    }

    /** Opens a closed tab again, in front. */
    fun reopen(closed: ClosedTab) {
        recentlyClosed.remove(closed)
        newTab(closed.url, private = false)
    }

    fun close(tab: Tab) {
        val list = if (tab.isPrivate) privateTabs else tabs
        val index = list.indexOf(tab)
        if (index < 0) return
        rememberClosed(tab)
        val wasSelected = selectedTab === tab
        list.removeAt(index)
        openedFromElsewhere.remove(tab.id)
        destroyWebView(tab)
        if (tab.isPrivate && privateTabs.isEmpty()) forgetPrivateData()
        saveSessionSoon()
        if (!wasSelected) return
        // The next tab in the same workspace.
        val left = if (tab.isPrivate) list.toList() else list.filter { it.workspace == tab.workspace }
        if (left.isEmpty()) {
            if (tab.isPrivate) {
                showPrivate(false)
            } else {
                newTab(private = false, select = true)
            }
        } else {
            select(left.lastOrNull { list.indexOf(it) < index } ?: left.first())
        }
    }

    fun closeAll(private: Boolean) {
        val list = if (private) privateTabs else tabs
        // The tabs of this workspace; the other workspaces keep theirs.
        val closing = if (private) list.toList() else list.filter { it.workspace == activeWorkspace }
        closing.asReversed().forEach(::rememberClosed)
        list.removeAll(closing.toSet())
        closing.forEach { openedFromElsewhere.remove(it.id); destroyWebView(it) }
        if (private) {
            lastPrivate = null
            forgetPrivateData()
            if (isPrivateMode) showPrivate(false)
        } else {
            lastNormal = null
            if (!isPrivateMode) newTab(private = false, select = true)
            else tabs.add(Tab(isPrivate = false).also { it.workspace = activeWorkspace })
        }
    }

    /** Shows the normal or the private tabs (a fresh tab when there are none). */
    fun showPrivate(on: Boolean) {
        if (on && !privateTabsSupported) {
            host.notify("Private tabs need a newer Android System WebView.")
            return
        }
        val list = if (on) privateTabs.toList() else tabs.filter { it.workspace == activeWorkspace }
        val remembered = (if (on) lastPrivate else lastNormal)?.let { id -> list.firstOrNull { it.id == id } }
        val target = remembered ?: list.lastOrNull()
        if (target != null) select(target) else newTab(private = on, select = true)
    }

    // region Workspaces

    /**
     * Shows another workspace. The tabs of the one left give their memory
     * back (their pages load again when they are shown).
     */
    fun switchWorkspace(id: String) {
        if (id == activeWorkspace || (id != "" && workspaces.none { it.id == id })) return
        for (tab in tabs.filter { it.workspace == activeWorkspace }) {
            val url = tab.webView?.url ?: tab.url
            if (tab.webView != null && url != null) {
                destroyWebView(tab)
                tab.pendingUrl = url
            }
        }
        activeWorkspace = id
        lastNormal = null
        if (isPrivateMode) return
        val target = tabs.lastOrNull { it.workspace == id }
        if (target != null) select(target) else newTab(private = false, select = true)
        saveSession()
    }

    /** A new workspace, shown at once; the first one also names the tabs there were. */
    fun newWorkspace(name: String) {
        if (workspaces.isEmpty()) workspaces.add(Workspace("", "Main", WORKSPACE_COLORS[0]))
        val color = WORKSPACE_COLORS.firstOrNull { c -> workspaces.none { it.color == c } } ?: WORKSPACE_COLORS.last()
        val workspace = Workspace(UUID.randomUUID().toString(), name.trim().take(40).ifEmpty { "Workspace ${workspaces.size + 1}" }, color)
        workspaces.add(workspace)
        switchWorkspace(workspace.id)
    }

    fun renameWorkspace(id: String, name: String) {
        val i = workspaces.indexOfFirst { it.id == id }
        val clean = name.trim().take(40)
        if (i < 0 || clean.isEmpty()) return
        workspaces[i] = workspaces[i].copy(name = clean)
        saveSession()
    }

    /** Removes a workspace and its tabs (the first one stays). */
    fun deleteWorkspace(id: String) {
        if (id == "" || workspaces.none { it.id == id }) return
        if (activeWorkspace == id) switchWorkspace("")
        tabs.filter { it.workspace == id }.forEach { tabs.remove(it); destroyWebView(it) }
        workspaces.removeAll { it.id == id }
        if (workspaces.size == 1) workspaces.clear()
        saveSession()
    }

    /** Moves a tab into another workspace, where it waits asleep. */
    fun moveToWorkspace(tab: Tab, id: String) {
        if (tab.isPrivate || id == tab.workspace) return
        val url = tab.webView?.url ?: tab.url
        val wasSelected = selectedTab === tab
        val others = tabs.filter { it.workspace == tab.workspace && it !== tab }
        if (tab.webView != null && url != null) {
            destroyWebView(tab)
            tab.pendingUrl = url
        }
        tab.workspace = id
        if (wasSelected) {
            if (others.isNotEmpty()) select(others.last()) else newTab(private = false, select = true)
        }
        saveSession()
    }

    // endregion

    fun isFromElsewhere(tab: Tab) = tab.id in openedFromElsewhere

    /** A link from another app. */
    fun openExternal(url: String) {
        val current = selectedTab
        val tab = if (current != null && !current.isPrivate && current.isPristine) {
            select(current); current
        } else {
            newTab(private = false, select = true).also { openedFromElsewhere.add(it.id) }
        }
        load(tab, url)
    }

    // endregion

    // region Loading

    fun loadInput(tab: Tab, text: String) {
        val result = Omnibox.resolve(text, settings.searchEngine, settings.bangs) ?: return
        if (!tab.isPrivate) {
            when (result) {
                is OmniboxResult.Search -> app.searches.record(result.query, settings.searchEngine.name, result.destination)
                is OmniboxResult.BangSearch -> if (result.query.isNotEmpty()) {
                    app.searches.record(result.query, result.name, result.destination)
                }
                is OmniboxResult.Url -> Unit
            }
        }
        load(tab, result.destination)
    }

    fun load(tab: Tab, address: String) {
        var target = address
        tab.upgradedFrom = null
        if (settings.httpsFirst) {
            httpsUpgrade(target)?.let { tab.upgradedFrom = target; target = it }
        }
        if (settings.stripTrackingParams) TrackingParams.strip(target)?.let { target = it }
        tab.loadError = null
        tab.url = target
        tab.isLoading = true
        tab.pageHost = Tab.hostOf(target).orEmpty()
        tab.pageUrl = target
        ensureWebView(tab).loadUrl(target, extraHeaders())
    }

    fun reload(tab: Tab) {
        val error = tab.loadError
        if (error != null) {
            load(tab, error.failedUrl)
            return
        }
        val wv = tab.webView
        if (wv == null || wv.url == null) tab.url?.let { load(tab, it) } else wv.reload()
    }

    fun stop(tab: Tab) { tab.webView?.stopLoading(); tab.isLoading = false }

    fun goBack(tab: Tab) {
        if (tab.loadError != null && tab.webView?.url != null && tab.webView?.url != tab.loadError?.failedUrl) {
            // The failed page never made it into the history: back to what is shown.
            tab.loadError = null
            tab.url = tab.webView?.url
            return
        }
        tab.webView?.takeIf { it.canGoBack() }?.goBack()
    }

    fun goForward(tab: Tab) { tab.webView?.takeIf { it.canGoForward() }?.goForward() }

    /** After an HTTPS failure: the site over plain HTTP, as the person asked. */
    fun retryOverHttp(tab: Tab) {
        val failed = tab.loadError?.failedUrl ?: return
        val http = tab.upgradedFrom ?: failed.replaceFirst("https://", "http://")
        Tab.hostOf(http)?.let { httpExceptions.add(it) }
        load(tab, http)
    }

    fun setDesktopSite(tab: Tab, on: Boolean) {
        tab.isDesktopSite = on
        val wv = tab.webView ?: return
        applyUserAgent(wv, on)
        wv.reload()
    }

    private fun extraHeaders(): Map<String, String> =
        if (settings.globalPrivacyControl) mapOf("Sec-GPC" to "1") else emptyMap()

    private fun httpsUpgrade(url: String): String? {
        if (!url.startsWith("http://", ignoreCase = true)) return null
        val host = Tab.hostOf(url) ?: return null
        val authority = url.substring(7).takeWhile { it != '/' && it != '?' && it != '#' }
        if (authority.contains(':') && !authority.endsWith(":80")) return null
        if (isLocalHost(host) || host in httpExceptions) return null
        val rest = url.substring(7 + authority.length)
        return "https://" + authority.removeSuffix(":80") + rest
    }

    private fun isLocalHost(host: String): Boolean {
        if (host == "localhost" || !host.contains('.')) return true
        if (listOf(".localhost", ".local", ".lan", ".home", ".internal", ".home.arpa", ".test").any { host.endsWith(it) }) {
            return true
        }
        return Omnibox.isIpAddress(host) || host.contains(':')
    }

    // endregion

    // region Web views

    @SuppressLint("SetJavaScriptEnabled")
    fun ensureWebView(tab: Tab): WebView {
        tab.webView?.let { return it }
        // Pages see a light theme unless "Dark websites" is on (themes.xml).
        val dark = settings.forceDarkPages
        val wv = WebView(ContextThemeWrapper(host.activity, if (dark) R.style.Theme_Luma_WebDark else R.style.Theme_Luma_WebLight))
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(wv.settings, dark)
        }
        // Passkeys: sign-ins with a passkey (WebAuthn) go to Android's
        // Credential Manager, which asks the passkey provider (Google
        // Password Manager, 1Password, Bitwarden, …) for the site's own
        // origin. As a browser, Luma vouches for every site, not just its own
        // (CREDENTIAL_MANAGER_SET_ORIGIN in the manifest). Older WebViews
        // don't know it; there sites fall back to their password sign-in.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(wv.settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_BROWSER)
        }
        if (tab.isPrivate && privateTabsSupported) {
            WebViewCompat.setProfile(wv, PRIVATE_PROFILE)
        }
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = !settings.blockPopups
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            mediaPlaybackRequiresUserGesture = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            safeBrowsingEnabled = true
            setGeolocationEnabled(true)
        }
        applyUserAgent(wv, tab.isDesktopSite)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, !tab.isPrivate)
        if (settings.globalPrivacyControl && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(wv, GPC_SCRIPT, setOf("*"))
        }
        // The password manager's script and channel (PasswordBridge.kt).
        PasswordBridge.install(wv, tab.isPrivate) { host.offerPassword(it) }
        // Two-factor codes, filled in where a site asks (OtpBridge.kt).
        OtpBridge.install(
            wv, tab.isPrivate,
            ask = { site, done -> host.otpFor(site, done) },
            setup = { text, site, done -> host.offerOtpSetup(text, site, done) },
        )
        // Typing is always readable, in every frame (FieldContrast.kt).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(wv, FieldContrast.SCRIPT, setOf("*"))
        }
        wv.webViewClient = Client(tab)
        wv.webChromeClient = ChromeClient(tab)
        wv.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            download(url, userAgent, contentDisposition, mimeType, tab)
        }
        wv.setOnLongClickListener { view -> onLongPress(view as WebView, tab) }
        tab.webView = wv
        return wv
    }

    private fun applyUserAgent(wv: WebView, desktop: Boolean) {
        val base = WebSettings.getDefaultUserAgent(host.activity)
        // Sites treat a WebView ("; wv", "Version/4.0") as an in-app browser
        // and some refuse to sign in there: Luma is a full browser.
        val mobile = base.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
        wv.settings.userAgentString = if (desktop) {
            val chrome = Regex("Chrome/[\\d.]+").find(mobile)?.value ?: "Chrome/131.0.0.0"
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) $chrome Safari/537.36"
        } else {
            mobile
        }
    }

    private fun destroyWebView(tab: Tab) {
        val wv = tab.webView ?: return
        tab.webView = null
        wv.stopLoading()
        (wv.parent as? android.view.ViewGroup)?.removeView(wv)
        wv.webChromeClient = null
        wv.destroy()
    }

    /** The private cookies, storage and cache go with the last private tab. */
    private fun forgetPrivateData() {
        app.hidden.forgetPrivate()
        if (!privateTabsSupported) return
        main.post {
            runCatching { ProfileStore.getInstance().deleteProfile(PRIVATE_PROFILE) }
        }
    }

    fun captureThumbnail(tab: Tab) {
        val wv = tab.webView ?: return
        if (wv.width == 0 || wv.height == 0 || wv.parent == null || tab.url == null) return
        runCatching {
            val scale = 0.35f
            val bitmap = Bitmap.createBitmap((wv.width * scale).toInt(), (wv.height * scale).toInt(), Bitmap.Config.RGB_565)
            val canvas = Canvas(bitmap)
            canvas.scale(scale, scale)
            canvas.translate(-wv.scrollX.toFloat(), -wv.scrollY.toFloat())
            wv.draw(canvas)
            tab.thumbnail = bitmap
        }
    }

    private fun onLongPress(wv: WebView, tab: Tab): Boolean {
        val result = wv.hitTestResult
        when (result.type) {
            WebView.HitTestResult.SRC_ANCHOR_TYPE -> {
                val link = result.extra ?: return false
                host.showLinkMenu(LinkMenu(link, null, tab.isPrivate))
            }
            WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE -> {
                val image = result.extra
                val message = Handler(Looper.getMainLooper()) { msg ->
                    val link = msg.data.getString("url")
                    host.showLinkMenu(LinkMenu(link, image, tab.isPrivate))
                    true
                }.obtainMessage()
                wv.requestFocusNodeHref(message)
            }
            WebView.HitTestResult.IMAGE_TYPE -> host.showLinkMenu(LinkMenu(null, result.extra, tab.isPrivate))
            else -> return false
        }
        return true
    }

    fun download(url: String, userAgent: String?, contentDisposition: String?, mimeType: String?, tab: Tab? = null) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            host.notify("This download can't be saved by Luma yet.")
            return
        }
        runCatching {
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType)
                if (tab?.isPrivate != true) CookieManager.getInstance().getCookie(url)?.let { addRequestHeader("Cookie", it) }
                addRequestHeader("User-Agent", userAgent ?: tab?.webView?.settings?.userAgentString.orEmpty())
                setTitle(name)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            }
            val manager = host.activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            host.notify("Downloading $name")
        }.onFailure { host.notify("The download couldn't start.") }
    }

    // endregion

    // region Hidden parts of websites

    private fun siteOf(tab: Tab): String? = tab.url?.takeIf { it.startsWith("http") }?.let { Tab.hostOf(it) }?.removePrefix("www.")

    /** What is hidden on the tab's site. */
    fun hiddenOn(tab: Tab): List<String> = siteOf(tab)?.let { app.hidden.on(it, tab.isPrivate) }.orEmpty()

    private fun applyHidden(tab: Tab, view: WebView, always: Boolean = false) {
        val site = siteOf(tab) ?: return
        val parts = app.hidden.on(site, tab.isPrivate)
        if (parts.isNotEmpty() || always) view.evaluateJavascript(HideElement.apply(site, parts), null)
    }

    private fun hiddenChanged(site: String) {
        for (tab in tabs + privateTabs) if (siteOf(tab) == site) tab.webView?.let { applyHidden(tab, it, always = true) }
    }

    /** Lets the person tap a part of the page, and hides it from now on. */
    fun hidePart(tab: Tab) {
        val wv = tab.webView ?: return
        val site = siteOf(tab) ?: return
        wv.evaluateJavascript(HideElement.START, null)
        fun ask() {
            main.postDelayed({
                // Another tab, or closed: the picker goes.
                if (tab.webView !== wv) return@postDelayed
                if (selectedTab !== tab) {
                    wv.evaluateJavascript(HideElement.STOP, null)
                    return@postDelayed
                }
                wv.evaluateJavascript(HideElement.ANSWER) { result ->
                    val picked = HideElement.parseAnswer(result)
                    when {
                        picked == null -> ask()
                        picked.selector == null || siteOf(tab) != site -> Unit
                        app.hidden.add(site, picked.selector, tab.isPrivate) -> {
                            hiddenChanged(site)
                            host.notify("Hidden. Luma Shield shows it again.")
                        }
                        else -> host.notify("This part of the page can't be hidden.")
                    }
                }
            }, 250)
        }
        ask()
    }

    /** Shows again what was hidden on the tab's site. */
    fun showHidden(tab: Tab) {
        val site = siteOf(tab) ?: return
        app.hidden.clear(site, tab.isPrivate)
        hiddenChanged(site)
    }

    // endregion

    // region Clients

    private inner class Client(private val tab: Tab) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            val scheme = request.url.scheme?.lowercase().orEmpty()
            // A site's two-factor setup link: offered to Luma's codes (after a tap only).
            if (scheme == "otpauth" || scheme == "otpauth-migration") {
                val site = runCatching { android.net.Uri.parse(view.url).host }.getOrNull()
                if (request.hasGesture() && !tab.isPrivate && site != null) host.offerOtpSetup(url, site) {}
                return true
            }
            if (scheme !in WEB_SCHEMES) {
                // tel:, mailto:, intent:, market: … only after a tap, never from a script on its own.
                if (request.hasGesture() || !request.isRedirect) openOutside(url, view)
                return true
            }
            if (request.isForMainFrame && request.method == "GET" && (scheme == "http" || scheme == "https")) {
                if (settings.stripTrackingParams) {
                    TrackingParams.strip(url)?.let { stripped ->
                        view.loadUrl(stripped, extraHeaders())
                        return true
                    }
                }
                tab.pageHost = Tab.hostOf(url).orEmpty()
                tab.pageUrl = url
            }
            return false
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url.toString()
            if (!url.startsWith("http://") && !url.startsWith("https://")) return null
            if (request.isForMainFrame) {
                tab.pageHost = Tab.hostOf(url).orEmpty()
                tab.pageUrl = url
                tab.pageExcepted = app.shield.engine.isPageExcepted(url)
                main.post { tab.blockedCount = 0 }
                return null
            }
            if (!settings.adblock || settings.isAllowlisted(tab.pageHost)) return null
            val type = ResourceType.guess(url, request.requestHeaders["Accept"], false)
            val blocked = app.shield.engine.shouldBlock(FilterRequest(url, tab.pageHost, type), tab.pageExcepted)
            if (!blocked) return null
            main.post { tab.blockedCount++ }
            return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            tab.isLoading = true
            if (tab.loadError?.failedUrl != url) tab.loadError = null
            tab.url = url
            tab.favicon = favicon
            updateNavigation(view)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            applyHidden(tab, view)
        }

        override fun onPageFinished(view: WebView, url: String) {
            applyHidden(tab, view)
            tab.isLoading = false
            tab.progress = 100
            // Where WebView can't add scripts at the start, once loaded (main frame).
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                view.evaluateJavascript(FieldContrast.SCRIPT, null)
            }
            updateNavigation(view)
            if (tab.loadError == null) {
                tab.upgradedFrom = null
                if (!tab.isPrivate) app.history.record(url, view.title.orEmpty())
            }
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            if (tab.loadError == null) tab.url = url
            updateNavigation(view)
            saveSessionSoon()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val failed = request.url.toString()
            val host = Tab.hostOf(failed) ?: "the site"
            val (title, message) = when (error.errorCode) {
                ERROR_HOST_LOOKUP -> "Site not found" to "Luma can't find the server at $host."
                ERROR_TIMEOUT -> "The connection timed out" to "$host took too long to respond."
                ERROR_CONNECT -> "Can't connect to the site" to "Luma can't establish a connection to $host."
                ERROR_FAILED_SSL_HANDSHAKE -> "This connection isn't secure" to "Luma can't establish a secure connection to $host."
                else -> "This page can't be loaded" to error.description.toString()
            }
            val canTryHttp = tab.upgradedFrom?.let { Tab.hostOf(it) == Tab.hostOf(failed) } == true &&
                error.errorCode in setOf(ERROR_CONNECT, ERROR_TIMEOUT, ERROR_FAILED_SSL_HANDSHAKE)
            showError(LoadError(title, message, failed, canTryHttp))
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            val failed = error.url
            if (Tab.hostOf(failed) != tab.pageHost) return
            val host = Tab.hostOf(failed) ?: "the site"
            val canTryHttp = tab.upgradedFrom?.let { Tab.hostOf(it) == Tab.hostOf(failed) } == true
            showError(
                LoadError(
                    "This connection isn't secure",
                    "The certificate of $host isn't valid. Someone may be trying to read what you send." +
                        if (canTryHttp) " The site may not support HTTPS. Continuing with HTTP is not private." else "",
                    failed, canTryHttp,
                )
            )
        }

        override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
            // The page's process crashed or was reclaimed: the tab gets a new web view.
            val url = tab.url
            if (tab.webView === view) {
                tab.webView = null
                (view.parent as? android.view.ViewGroup)?.removeView(view)
                view.destroy()
            }
            tab.isLoading = false
            if (url != null) {
                tab.loadError = LoadError("This page stopped", "The page used too much memory or crashed.", url)
            }
            return true
        }

        private fun showError(error: LoadError) {
            tab.loadError = error
            tab.url = error.failedUrl
            tab.isLoading = false
        }

        private fun updateNavigation(view: WebView) {
            tab.canGoBack = view.canGoBack()
            tab.canGoForward = view.canGoForward()
        }
    }

    private inner class ChromeClient(private val tab: Tab) : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) {
            tab.progress = newProgress
        }

        override fun onReceivedTitle(view: WebView, title: String?) {
            tab.title = title.orEmpty()
            val url = view.url
            if (!tab.isPrivate && url != null && !title.isNullOrBlank()) app.history.updateTitle(url, title)
        }

        override fun onReceivedIcon(view: WebView, icon: Bitmap?) {
            tab.favicon = icon
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isUserGesture && settings.blockPopups) return false
            val popup = newTab(private = tab.isPrivate, select = selectedTab === tab, after = tab)
            openedFromElsewhere.add(popup.id)
            val wv = ensureWebView(popup)
            popup.isLoading = true
            (resultMsg.obj as WebView.WebViewTransport).webView = wv
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView) {
            (tabs + privateTabs).firstOrNull { it.webView === window }?.let { close(it) }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            host.showCustomView(view, callback)
        }

        override fun onHideCustomView() {
            host.hideCustomView()
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            val kinds = request.resources.mapNotNull {
                when (it) {
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> "camera"
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> "microphone"
                    else -> null
                }
            }
            val wanted = request.resources.filter {
                it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
            }
            if (kinds.isEmpty()) {
                request.deny()
                return
            }
            val site = request.origin.host ?: "This site"
            host.askSitePermission(SitePrompt(site, kinds) { allowed ->
                if (allowed) request.grant(wanted.toTypedArray()) else request.deny()
            })
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            val site = Tab.hostOf(origin) ?: origin
            host.askSitePermission(SitePrompt(site, listOf("location")) { allowed ->
                callback.invoke(origin, allowed, false)
            })
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean = host.chooseFiles(fileChooserParams, filePathCallback)
    }

    private fun openOutside(url: String, view: WebView) {
        val activity = host.activity
        runCatching {
            val intent = if (url.startsWith("intent:")) {
                Intent.parseUri(url, Intent.URI_INTENT_SCHEME).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                }
            } else {
                Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
            }
            try {
                activity.startActivity(intent)
            } catch (_: android.content.ActivityNotFoundException) {
                // An app that isn't installed: its web address, if the link has one.
                intent.getStringExtra("browser_fallback_url")?.takeIf { it.startsWith("http") }?.let { view.loadUrl(it) }
                    ?: host.notify("No app on this device opens this link.")
            }
        }
    }

    // endregion

    // region Session

    private val sessionFile = File(host.activity.filesDir, "session.json")
    private val saveLater = Runnable { saveSession() }
    private var saveWaiting = false

    /**
     * The tabs as they are now, a moment later: a phone may end Luma at any
     * time (an update being installed, a crash) without letting it know.
     */
    private fun saveSessionSoon() {
        if (saveWaiting) return
        saveWaiting = true
        main.postDelayed(saveLater, 2_000)
    }

    fun saveSession() {
        saveWaiting = false
        main.removeCallbacks(saveLater)
        if (!settings.restoreTabs) {
            SealedFile.delete(sessionFile)
            return
        }
        val entries = ArrayList<SessionTab>()
        var selected = 0
        for (tab in tabs) {
            val url = (tab.url ?: tab.pendingUrl)?.takeIf { it.startsWith("http") } ?: continue
            if (tab.id == lastNormal) selected = entries.size
            entries.add(SessionTab(tab.id, url, tab.title, tab.workspace))
        }
        if (entries.isEmpty()) {
            SealedFile.delete(sessionFile)
            return
        }
        runCatching {
            val text = io.lunaos.luma.data.storeJson.encodeToString(
                SessionFile.serializer(),
                SessionFile(entries, selected, workspaces.toList(), activeWorkspace),
            )
            SealedFile.write(sessionFile, text, LumaApp.instance.cipher)
        }
    }

    fun restoreSession() {
        if (!settings.restoreTabs) return
        val text = SealedFile.read(sessionFile, LumaApp.instance.cipher)?.first ?: return
        val session = runCatching {
            io.lunaos.luma.data.storeJson.decodeFromString(SessionFile.serializer(), text)
        }.getOrNull() ?: return
        workspaces.clear()
        workspaces.addAll(session.workspaces)
        activeWorkspace = session.activeWorkspace.takeIf { id -> id == "" || workspaces.any { it.id == id } } ?: ""
        val known = workspaces.map { it.id }.toSet() + ""
        val restored = session.tabs.map {
            Tab(id = it.id, isPrivate = false, restoredUrl = it.url, restoredTitle = it.title).apply {
                workspace = if (it.workspace in known) it.workspace else ""
            }
        }
        if (restored.isEmpty()) return
        val keep = tabs.filter { !it.isPristine }
        tabs.filter { it.isPristine }.forEach { destroyWebView(it) }
        tabs.clear()
        tabs.addAll(restored + keep)
        keep.forEach { it.workspace = activeWorkspace }
        val selection = keep.lastOrNull()
            ?: restored.getOrNull(session.selected)?.takeIf { it.workspace == activeWorkspace }
            ?: restored.lastOrNull { it.workspace == activeWorkspace }
            ?: Tab(isPrivate = false).also { it.workspace = activeWorkspace; tabs.add(it) }
        select(selection)
    }

    /** "Dark websites" changed: every page is made again with the new theme, where it was. */
    fun refreshPageThemes() {
        for (tab in tabs + privateTabs) {
            val wv = tab.webView ?: continue
            val url = wv.url ?: tab.url ?: continue
            destroyWebView(tab)
            if (tab === selectedTab) load(tab, url) else tab.pendingUrl = url
        }
    }

    fun destroy() {
        // Saved when Luma left the screen; from here on the tabs only go.
        main.removeCallbacks(saveLater)
        saveWaiting = true
        (tabs + privateTabs).forEach { destroyWebView(it) }
        if (privateTabs.isNotEmpty()) forgetPrivateData()
    }

    // endregion

    companion object {
        private const val PRIVATE_PROFILE = "luma-private"
        private val WEB_SCHEMES = setOf("http", "https", "about", "blob", "data", "javascript")

        private const val GPC_SCRIPT = """
            (function () {
              try {
                Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', {
                  get: function () { return true; }, configurable: true, enumerable: true
                });
              } catch (e) {}
            })();
        """
    }
}
