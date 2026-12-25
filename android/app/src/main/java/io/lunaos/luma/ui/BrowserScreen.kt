package io.lunaos.luma.ui

import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Screenshot
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.outlined.Bookmarks
import androidx.compose.material.icons.outlined.FindInPage
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.lunaos.luma.LumaApp
import io.lunaos.luma.browser.PageTools
import io.lunaos.luma.browser.Reader
import io.lunaos.luma.browser.ReaderArticle
import io.lunaos.luma.browser.Tab
import io.lunaos.luma.browser.TabManager

/** The screens over the browser. */
enum class Overlay { NONE, TABS, BOOKMARKS, HISTORY, SETTINGS, READER, READING, PASSWORDS, TWO_FACTOR }

/** Transient state of the browser chrome. */
class ChromeState {
    var editing by mutableStateOf(false)
    var address by mutableStateOf(TextFieldValue(""))
    var overlay by mutableStateOf(Overlay.NONE)
    var findOpen by mutableStateOf(false)
    var findText by mutableStateOf("")
    var findResult by mutableStateOf("")
    var shieldOpen by mutableStateOf(false)
    /** Asking before a page goes through Google Translate (the first time). */
    var askTranslate by mutableStateOf(false)
    /** The article the reader view shows (Overlay.READER). */
    var article by mutableStateOf<ReaderArticle?>(null)
    /** The app is a small picture-in-picture window: only the page shows. */
    var pictureInPicture by mutableStateOf(false)
    /** Puts the app into picture-in-picture (set by the activity; null where it can't). */
    var enterPictureInPicture: (() -> Unit)? = null

    fun beginEditing(tab: Tab?) {
        findOpen = false
        val text = tab?.url ?: ""
        address = TextFieldValue(text, TextRange(0, text.length))
        editing = true
    }
}

@Composable
fun BrowserScreen(
    manager: TabManager,
    chrome: ChromeState,
    onShare: (String, String) -> Unit,
    onMakeDefault: () -> Unit,
    isDefaultBrowser: Boolean,
) {
    val app = LumaApp.instance
    val settings = app.settings
    val tab = manager.selectedTab ?: return
    val colors = Luma.colors
    val bottom = settings.addressBarAtBottom

    BackHandler(enabled = chrome.editing || chrome.findOpen) {
        if (chrome.editing) chrome.editing = false
        if (chrome.findOpen) { chrome.findOpen = false; tab.webView?.clearMatches() }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(colors.frame(tab.isPrivate))
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
    ) {
        if (chrome.pictureInPicture) {
            Box(Modifier.weight(1f).fillMaxWidth()) { PageArea(manager, tab, chrome, onMakeDefault, isDefaultBrowser) }
            return@Column
        }
        if (!bottom) {
            AddressBar(manager, tab, chrome)
            ProgressLine(tab)
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            PageArea(manager, tab, chrome, onMakeDefault, isDefaultBrowser)
            if (chrome.editing) Suggestions(manager, tab, chrome)
        }
        if (chrome.findOpen) FindBar(tab, chrome)
        if (bottom) {
            ProgressLine(tab)
            AddressBar(manager, tab, chrome)
        }
        if (!chrome.editing) Toolbar(manager, tab, chrome, onShare)
    }

    if (chrome.shieldOpen) ShieldDialog(manager, tab) { chrome.shieldOpen = false }
    if (chrome.askTranslate) {
        var remember by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { chrome.askTranslate = false },
            title = { Text("Translate with Google?") },
            text = {
                Column {
                    Text("Luma has no translator of its own: the page opens through Google Translate, so Google sees its address and content.")
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = remember, onCheckedChange = { remember = it })
                        Text("Don't ask again")
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    chrome.askTranslate = false
                    if (remember) app.settings.confirmTranslate()
                    tab.url?.let { manager.load(tab, PageTools.translateUrl(it)) }
                }) { Text("Translate", color = colors.accent) }
            },
            dismissButton = { TextButton(onClick = { chrome.askTranslate = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun ProgressLine(tab: Tab) {
    val colors = Luma.colors
    Box(Modifier.fillMaxWidth().height(2.dp)) {
        if (tab.isLoading && tab.progress < 100) {
            LinearProgressIndicator(
                progress = { tab.progress / 100f },
                modifier = Modifier.fillMaxWidth().height(2.dp),
                color = colors.accent,
                trackColor = colors.border,
                drawStopIndicator = {},
            )
        }
    }
}

@Composable
private fun AddressBar(manager: TabManager, tab: Tab, chrome: ChromeState) {
    val colors = Luma.colors
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    val shape = RoundedCornerShape(14.dp)

    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.toolbar(tab.isPrivate))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .weight(1f)
                .height(44.dp)
                .clip(shape)
                .background(colors.omnibox(tab.isPrivate))
                .border(1.dp, colors.border, shape)
                .clickable(enabled = !chrome.editing) { chrome.beginEditing(tab) }
                .padding(start = 12.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val icon = when {
                chrome.editing -> Icons.Filled.Search
                tab.isPrivate -> Icons.Filled.VisibilityOff
                tab.isSecure -> Icons.Filled.Lock
                else -> Icons.Filled.Public
            }
            Icon(icon, contentDescription = null, tint = colors.textMuted, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            if (chrome.editing) {
                LaunchedEffect(Unit) { focus.requestFocus(); keyboard?.show() }
                BasicTextField(
                    value = chrome.address,
                    onValueChange = { chrome.address = it },
                    singleLine = true,
                    textStyle = TextStyle(color = colors.text, fontSize = 16.sp),
                    cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Go,
                        autoCorrectEnabled = false,
                    ),
                    keyboardActions = KeyboardActions(onGo = {
                        val text = chrome.address.text
                        chrome.editing = false
                        focusManager.clearFocus()
                        if (text.isNotBlank()) manager.loadInput(tab, text)
                    }),
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(focus)
                        .onFocusChanged { if (!it.isFocused && chrome.editing) Unit },
                    decorationBox = { inner ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (chrome.address.text.isEmpty()) {
                                Text("Search or enter address", color = colors.textFaint, fontSize = 16.sp)
                            }
                            inner()
                        }
                    },
                )
                if (chrome.address.text.isNotEmpty()) {
                    IconButton(onClick = { chrome.address = TextFieldValue("") }, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Filled.Close, "Clear", tint = colors.textMuted, modifier = Modifier.size(18.dp))
                    }
                }
            } else {
                Text(
                    text = tab.host?.removePrefix("www.") ?: tab.url ?: "Search or enter address",
                    color = if (tab.url == null) colors.textFaint else colors.text,
                    fontSize = 16.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (tab.url != null) {
                    ShieldBadge(tab) { chrome.shieldOpen = true }
                    IconButton(
                        onClick = { if (tab.isLoading) manager.stop(tab) else manager.reload(tab) },
                        modifier = Modifier.size(36.dp),
                    ) {
                        Icon(
                            if (tab.isLoading) Icons.Filled.Close else Icons.Filled.Refresh,
                            if (tab.isLoading) "Stop loading" else "Reload",
                            tint = colors.textMuted, modifier = Modifier.size(20.dp),
                        )
                    }
                }
            }
        }
        if (chrome.editing) {
            TextButton(onClick = { chrome.editing = false; focusManager.clearFocus() }) {
                Text("Cancel", color = colors.accent)
            }
        }
    }
}

@Composable
private fun ShieldBadge(tab: Tab, onClick: () -> Unit) {
    val colors = Luma.colors
    val settings = LumaApp.instance.settings
    val on = settings.adblock && !settings.isAllowlisted(tab.host)
    Row(
        Modifier
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (on) Icons.Filled.Shield else Icons.Outlined.Shield,
            contentDescription = "Luma Shield",
            tint = if (on) colors.accent else colors.textFaint,
            modifier = Modifier.size(18.dp),
        )
        if (on && tab.blockedCount > 0) {
            Spacer(Modifier.width(3.dp))
            Text("${tab.blockedCount}", color = colors.textMuted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun ShieldDialog(manager: TabManager, tab: Tab, onDismiss: () -> Unit) {
    val app = LumaApp.instance
    val settings = app.settings
    val host = tab.host ?: return
    val site = host.removePrefix("www.")
    val on = !settings.isAllowlisted(host)
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Filled.Shield, null, tint = Luma.colors.accent) },
        title = { Text("Luma Shield") },
        text = {
            Column {
                if (!settings.adblock) {
                    Text("Luma Shield is off in Settings.")
                } else {
                    Text("${tab.blockedCount} ads and trackers blocked on this page.")
                    Spacer(Modifier.height(16.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Block on $site", Modifier.weight(1f))
                        Switch(checked = on, onCheckedChange = { checked ->
                            settings.setAllowlisted(host, !checked)
                            onDismiss()
                            tab.webView?.reload()
                        })
                    }
                    if (app.shield.ruleCount == 0) {
                        Spacer(Modifier.height(8.dp))
                        Text("The filter lists are still loading.", color = Luma.colors.textMuted, fontSize = 13.sp)
                    }
                }
                val hidden = manager.hiddenOn(tab).size
                if (hidden > 0) {
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (hidden == 1) "1 part of this site is hidden." else "$hidden parts of this site are hidden.",
                            Modifier.weight(1f),
                        )
                        TextButton(onClick = { manager.showHidden(tab); onDismiss() }) { Text("Show Again") }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}

@Composable
private fun PageArea(manager: TabManager, tab: Tab, chrome: ChromeState, onMakeDefault: () -> Unit, isDefaultBrowser: Boolean) {
    val webView = tab.webView
    Box(Modifier.fillMaxSize()) {
        if (webView != null) {
            AndroidView(
                factory = { context -> FrameLayout(context) },
                update = { container ->
                    if (container.childCount != 1 || container.getChildAt(0) !== webView) {
                        container.removeAllViews()
                        (webView.parent as? ViewGroup)?.removeView(webView)
                        container.addView(
                            webView,
                            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
                        )
                    }
                },
                onRelease = { container -> container.removeAllViews() },
                modifier = Modifier.fillMaxSize(),
            )
        }
        val error = tab.loadError
        when {
            error != null -> ErrorPage(manager, tab, error)
            tab.showsNewTabPage -> NewTabPage(manager, tab, chrome, onMakeDefault, isDefaultBrowser)
        }
    }
}

@Composable
private fun ErrorPage(manager: TabManager, tab: Tab, error: io.lunaos.luma.browser.LoadError) {
    val colors = Luma.colors
    Column(
        Modifier.fillMaxSize().background(colors.bg).padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        MoonPhase(phase = 0.12, size = 72.dp)
        Spacer(Modifier.height(20.dp))
        Text(error.title, color = colors.text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        Text(error.message, color = colors.textMuted, fontSize = 15.sp)
        Spacer(Modifier.height(24.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            TextButton(onClick = { manager.reload(tab) }) { Text("Try Again", color = colors.accent) }
            if (error.canTryHttp) {
                TextButton(onClick = { manager.retryOverHttp(tab) }) { Text("Continue with HTTP", color = colors.warning) }
            }
        }
    }
}

@Composable
private fun Toolbar(manager: TabManager, tab: Tab, chrome: ChromeState, onShare: (String, String) -> Unit) {
    val colors = Luma.colors
    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.toolbar(tab.isPrivate))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceAround,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ToolbarButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", tab.canGoBack || tab.loadError != null) { manager.goBack(tab) }
        ToolbarButton(Icons.AutoMirrored.Filled.ArrowForward, "Forward", tab.canGoForward) { manager.goForward(tab) }
        ToolbarButton(Icons.Filled.Add, "New tab", true) {
            manager.newTab(private = tab.isPrivate)
            chrome.beginEditing(manager.selectedTab)
        }
        TabCountButton(manager.visibleTabs.size) {
            manager.selectedTab?.let { manager.captureThumbnail(it) }
            chrome.overlay = Overlay.TABS
        }
        MainMenu(manager, tab, chrome, onShare)
    }
}

@Composable
private fun ToolbarButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = Luma.colors
    IconButton(onClick = onClick, enabled = enabled) {
        Icon(icon, label, tint = if (enabled) colors.text else colors.textFaint.copy(alpha = 0.35f))
    }
}

@Composable
private fun TabCountButton(count: Int, onClick: () -> Unit) {
    val colors = Luma.colors
    IconButton(onClick = onClick) {
        Box(
            Modifier.size(24.dp).border(1.6.dp, colors.text, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (count > 99) ":D" else "$count", color = colors.text, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun MainMenu(manager: TabManager, tab: Tab, chrome: ChromeState, onShare: (String, String) -> Unit) {
    val app = LumaApp.instance
    val colors = Luma.colors
    var open by remember { mutableStateOf(false) }
    val url = tab.url
    Box {
        IconButton(onClick = { open = true }) { Icon(Icons.Filled.MoreVert, "Menu", tint = colors.text) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            fun item(text: String, icon: ImageVector, enabled: Boolean = true, action: () -> Unit) = @Composable {
                DropdownMenuItem(
                    text = { Text(text) },
                    leadingIcon = { Icon(icon, null) },
                    enabled = enabled,
                    onClick = { open = false; action() },
                )
            }
            item("New Tab", Icons.Filled.Add) { manager.newTab(private = false); chrome.beginEditing(manager.selectedTab) }()
            if (manager.privateTabsSupported) {
                item("New Private Tab", Icons.Filled.VisibilityOff) {
                    manager.newTab(private = true); chrome.beginEditing(manager.selectedTab)
                }()
            }
            HorizontalDivider()
            item("Bookmarks", Icons.Outlined.Bookmarks) { chrome.overlay = Overlay.BOOKMARKS }()
            item("History", Icons.Filled.History) { chrome.overlay = Overlay.HISTORY }()
            item("Downloads", Icons.Filled.Download) {
                runCatching {
                    app.startActivity(
                        android.content.Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS)
                            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                }
            }()
            HorizontalDivider()
            val bookmarked = url != null && app.bookmarks.isBookmarked(url)
            item(if (bookmarked) "Remove Bookmark" else "Add Bookmark",
                if (bookmarked) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder, url != null) {
                url?.let { app.bookmarks.toggle(tab.displayTitle, it) }
            }()
            item("Find on Page", Icons.Outlined.FindInPage, tab.webView != null && url != null) {
                chrome.findText = ""
                chrome.findResult = ""
                chrome.findOpen = true
            }()
            item(if (tab.isDesktopSite) "Request Mobile Site" else "Request Desktop Site",
                if (tab.isDesktopSite) Icons.Filled.Smartphone else Icons.Filled.Computer, url != null) {
                manager.setDesktopSite(tab, !tab.isDesktopSite)
            }()
            chrome.enterPictureInPicture?.let { enter ->
                item("Picture in Picture", Icons.Filled.PictureInPictureAlt, url != null) { enter() }()
            }
            item("Reader View", Icons.AutoMirrored.Filled.MenuBook, url != null && tab.webView != null) {
                openReader(tab, chrome)
            }()
            if (!tab.isPrivate) {
                item("Add to Reading List", Icons.Filled.BookmarkAdd, url?.startsWith("http") == true) {
                    url?.let { app.reading.add(it, tab.displayTitle, "") }
                    app.notifyUser("Saved to your reading list.")
                }()
            }
            item("Reading List", Icons.AutoMirrored.Filled.List) { chrome.overlay = Overlay.READING }()
            item("Screenshot", Icons.Filled.Screenshot, url != null && tab.webView != null) {
                val wv = tab.webView
                val ok = wv != null && PageTools.screenshot(app, wv)
                app.notifyUser(if (ok) "Screenshot saved to Pictures/Luma." else "The screenshot could not be taken.")
            }()
            item("Hide Part of Page", Icons.Filled.VisibilityOff, url?.startsWith("http") == true && tab.webView != null) {
                manager.hidePart(tab)
            }()
            item("Translate Page", Icons.Filled.Translate, url?.startsWith("http") == true) {
                if (app.settings.translateConfirmed) url?.let { manager.load(tab, PageTools.translateUrl(it)) }
                else chrome.askTranslate = true
            }()
            item("Share", Icons.Filled.Share, url != null) { url?.let { onShare(it, tab.displayTitle) } }()
            HorizontalDivider()
            item("Settings", Icons.Filled.Settings) { chrome.overlay = Overlay.SETTINGS }()
        }
    }
}

@Composable
private fun FindBar(tab: Tab, chrome: ChromeState) {
    val colors = Luma.colors
    val focus = remember { FocusRequester() }
    val wv = tab.webView
    LaunchedEffect(wv) {
        wv?.setFindListener { active, count, done ->
            if (done) chrome.findResult = if (count == 0) "0/0" else "${active + 1}/$count"
        }
        focus.requestFocus()
    }
    Row(
        Modifier.fillMaxWidth().background(colors.toolbar(tab.isPrivate)).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicTextField(
            value = chrome.findText,
            onValueChange = { chrome.findText = it; wv?.findAllAsync(it) },
            singleLine = true,
            textStyle = TextStyle(color = colors.text, fontSize = 16.sp),
            cursorBrush = SolidColor(colors.accent),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { wv?.findNext(true) }),
            modifier = Modifier.weight(1f).focusRequester(focus),
            decorationBox = { inner ->
                Box {
                    if (chrome.findText.isEmpty()) Text("Find on page", color = colors.textFaint, fontSize = 16.sp)
                    inner()
                }
            },
        )
        Text(chrome.findResult, color = colors.textMuted, fontSize = 13.sp)
        IconButton(onClick = { wv?.findNext(false) }) { Icon(Icons.Filled.KeyboardArrowUp, "Previous", tint = colors.text) }
        IconButton(onClick = { wv?.findNext(true) }) { Icon(Icons.Filled.KeyboardArrowDown, "Next", tint = colors.text) }
        IconButton(onClick = { chrome.findOpen = false; wv?.clearMatches() }) {
            Icon(Icons.Filled.Close, "Close", tint = colors.text)
        }
    }
}

/** While typing: the search, then bookmarks and pages from the history that match. */
@Composable
private fun Suggestions(manager: TabManager, tab: Tab, chrome: ChromeState) {
    val app = LumaApp.instance
    val colors = Luma.colors
    val focusManager = LocalFocusManager.current
    val text = chrome.address.text.trim()
    val isUrlText = text == tab.url
    val query = if (isUrlText) "" else text

    data class Row(val title: String, val subtitle: String, val icon: ImageVector, val action: () -> Unit)

    fun go(input: String) {
        chrome.editing = false
        focusManager.clearFocus()
        manager.loadInput(tab, input)
    }

    val rows = buildList {
        if (query.isNotEmpty()) {
            add(Row(query, "Search with ${app.settings.searchEngine.name}", Icons.Filled.Search) { go(query) })
            app.bookmarks.search(query).take(3).forEach { b ->
                add(Row(b.title, b.url, Icons.Filled.Bookmark) { go(b.url) })
            }
            app.history.search(query).filter { h -> none { it.subtitle == h.url } }.take(6).forEach { h ->
                add(Row(h.title.ifBlank { h.url }, h.url, Icons.Filled.History) { go(h.url) })
            }
        } else if (!tab.isPrivate) {
            app.searches.items.take(6).forEach { s ->
                add(Row(s.query, s.engine, Icons.Filled.History) { go(s.query) })
            }
        }
    }
    LazyColumn(Modifier.fillMaxSize().background(colors.bg)) {
        items(rows) { row ->
            Row(
                Modifier.fillMaxWidth().clickable(onClick = row.action).padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(row.icon, null, tint = colors.textMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(row.title, color = colors.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(row.subtitle, color = colors.textFaint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** A site's icon, or its first letter in a circle. */
@Composable
fun SiteIcon(url: String, title: String, favicon: android.graphics.Bitmap? = null, size: Int = 20) {
    val colors = Luma.colors
    if (favicon != null) {
        Image(favicon.asImageBitmap(), null, Modifier.size(size.dp).clip(RoundedCornerShape(4.dp)))
        return
    }
    val letter = (Tab.hostOf(url)?.removePrefix("www.") ?: title).firstOrNull()?.uppercaseChar() ?: '•'
    Box(
        Modifier.size(size.dp).clip(CircleShape).background(colors.selected),
        contentAlignment = Alignment.Center,
    ) {
        Text(letter.toString(), color = colors.accent, fontSize = (size * 0.5).sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun AnimatedOverlay(visible: Boolean, content: @Composable () -> Unit) {
    AnimatedVisibility(visible = visible) { content() }
}

/** Finds the page's article and shows it in the reader view, or says there is none. */
fun openReader(tab: Tab, chrome: ChromeState) {
    val wv = tab.webView ?: return
    wv.evaluateJavascript(Reader.script(wv.context)) { result ->
        val article = Reader.parse(result)
        if (article == null) {
            LumaApp.instance.notifyUser("This page has no article to show in the reader view.")
        } else {
            chrome.article = article
            chrome.overlay = Overlay.READER
        }
    }
}
