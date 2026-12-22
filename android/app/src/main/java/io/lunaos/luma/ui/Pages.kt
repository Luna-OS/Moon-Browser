package io.lunaos.luma.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.lunaos.luma.BuildConfig
import io.lunaos.luma.LumaApp
import io.lunaos.luma.browser.TabManager
import io.lunaos.luma.core.SearchEngines
import io.lunaos.luma.data.ThemeChoice
import io.lunaos.luma.sync.Sync
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.launch

@Composable
private fun PageScaffold(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    val colors = Luma.colors
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = colors.text) }
            Text(title, color = colors.text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            actions()
        }
        content()
    }
}

@Composable
private fun SearchField(value: String, onChange: (String) -> Unit, placeholder: String) {
    val colors = Luma.colors
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        leadingIcon = { Icon(Icons.Filled.Search, null, tint = colors.textMuted) },
        trailingIcon = {
            if (value.isNotEmpty()) IconButton(onClick = { onChange("") }) { Icon(Icons.Filled.Close, "Clear") }
        },
        placeholder = { Text(placeholder) },
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
    )
}

@Composable
private fun EmptyNote(text: String) {
    Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) {
        Text(text, color = Luma.colors.textMuted, fontSize = 15.sp)
    }
}

@Composable
private fun EntryRow(title: String, subtitle: String, url: String, onOpen: () -> Unit, onDelete: () -> Unit) {
    val colors = Luma.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SiteIcon(url, title, size = 24)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = colors.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, color = colors.textFaint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        IconButton(onClick = onDelete) { Icon(Icons.Filled.Delete, "Remove", tint = colors.textFaint) }
    }
}

@Composable
fun BookmarksPage(manager: TabManager, onClose: () -> Unit) {
    val app = LumaApp.instance
    var query by remember { mutableStateOf("") }
    PageScaffold("Bookmarks", onClose) {
        SearchField(query, { query = it }, "Search bookmarks")
        val list = app.bookmarks.search(query)
        LazyColumn(Modifier.fillMaxSize()) {
            if (list.isEmpty()) item { EmptyNote(if (query.isEmpty()) "Pages you bookmark show up here." else "No bookmarks found.") }
            items(list, key = { it.id }) { b ->
                EntryRow(b.title, b.url, b.url, onOpen = { open(manager, b.url); onClose() }, onDelete = { app.bookmarks.remove(b.id) })
            }
        }
    }
}

/** Pages saved for later: unread first, or the ones read. */
@Composable
fun ReadingListPage(manager: TabManager, onClose: () -> Unit) {
    val app = LumaApp.instance
    val colors = Luma.colors
    var showRead by remember { mutableStateOf(false) }
    PageScaffold("Reading List", onClose) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
            val unread = app.reading.items.count { it.readAt == 0L }
            TextButton(onClick = { showRead = false }) {
                Text(if (unread > 0) "Unread ($unread)" else "Unread", color = if (!showRead) colors.accent else colors.textMuted)
            }
            TextButton(onClick = { showRead = true }) {
                Text("Read", color = if (showRead) colors.accent else colors.textMuted)
            }
        }
        val list = app.reading.items.filter { (it.readAt != 0L) == showRead }
        LazyColumn(Modifier.fillMaxSize()) {
            if (list.isEmpty()) {
                item {
                    EmptyNote(if (showRead) "Pages you open from the list show up here." else "Save a page from the menu and it waits for you here.")
                }
            }
            items(list, key = { it.id }) { r ->
                EntryRow(
                    r.title, r.excerpt.ifBlank { r.url }, r.url,
                    onOpen = {
                        if (r.readAt == 0L) app.reading.setRead(r.id, true)
                        open(manager, r.url)
                        onClose()
                    },
                    onDelete = { app.reading.remove(r.id) },
                )
            }
        }
    }
}

private fun open(manager: TabManager, url: String) {
    val tab = manager.selectedTab
    if (tab != null && tab.isPristine) manager.load(tab, url) else manager.newTab(url = url)
}

@Composable
fun HistoryPage(manager: TabManager, onClose: () -> Unit) {
    val app = LumaApp.instance
    var query by remember { mutableStateOf("") }
    var searches by remember { mutableStateOf(false) }
    var clearMenu by remember { mutableStateOf(false) }
    val format = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }

    PageScaffold("History", onClose, actions = {
        Box {
            TextButton(onClick = { clearMenu = true }) { Text("Clear", color = Luma.colors.accent) }
            DropdownMenu(expanded = clearMenu, onDismissRequest = { clearMenu = false }) {
                listOf("Last hour" to 3_600_000L, "Today" to 86_400_000L, "All time" to null).forEach { (label, span) ->
                    DropdownMenuItem(text = { Text(label) }, onClick = {
                        clearMenu = false
                        val since = span?.let { System.currentTimeMillis() - it }
                        app.history.clear(since)
                        app.searches.clear(since)
                    })
                }
            }
        }
    }) {
        SingleChoiceSegmentedButtonRow(Modifier.align(Alignment.CenterHorizontally).padding(vertical = 6.dp).width(280.dp)) {
            SegmentedButton(selected = !searches, onClick = { searches = false }, shape = SegmentedButtonDefaults.itemShape(0, 2)) {
                Text("Pages")
            }
            SegmentedButton(selected = searches, onClick = { searches = true }, shape = SegmentedButtonDefaults.itemShape(1, 2)) {
                Text("Searches")
            }
        }
        SearchField(query, { query = it }, if (searches) "Search your searches" else "Search history")
        LazyColumn(Modifier.fillMaxSize()) {
            if (searches) {
                val list = app.searches.search(query)
                if (list.isEmpty()) item { EmptyNote("Searches from the address bar show up here.") }
                items(list, key = { it.id }) { s ->
                    EntryRow(s.query, "${s.engine} · ${format.format(Date(s.searchedAt))}", s.url,
                        onOpen = { open(manager, s.url); onClose() }, onDelete = { app.searches.remove(s.id) })
                }
            } else {
                val list = app.history.search(query)
                if (list.isEmpty()) item { EmptyNote("Pages you visit show up here.") }
                items(list, key = { it.url }) { h ->
                    EntryRow(h.title.ifBlank { h.url }, format.format(Date(h.visitedAt)) + " · " + h.url, h.url,
                        onOpen = { open(manager, h.url); onClose() }, onDelete = { app.history.remove(h.url) })
                }
            }
        }
    }
}

@Composable
fun SettingsPage(
    manager: TabManager,
    isDefaultBrowser: Boolean,
    onMakeDefault: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onPairSync: () -> Unit,
    onSyncNow: () -> Unit,
    onPasswords: () -> Unit,
    onImportPasswords: () -> Unit,
    onImportBookmarks: () -> Unit,
    onTwoFactor: () -> Unit,
    onClose: () -> Unit,
) {
    val app = LumaApp.instance
    val settings = app.settings
    val colors = Luma.colors
    val scope = rememberCoroutineScope()
    var confirmClear by remember { mutableStateOf(false) }

    PageScaffold("Settings", onClose) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            Section("Default browser") {
                if (isDefaultBrowser) {
                    Note("Luma is your default browser. Links from other apps open here.")
                } else {
                    ActionRow("Set Luma as default browser", "Links from other apps then open in Luma.", onMakeDefault)
                }
            }
            Section("Passwords") {
                val store = LumaApp.instance.passwords
                if (store == null) {
                    Note("This phone can't keep passwords encrypted, so Luma doesn't save any.")
                } else {
                    ToggleRow("Offer to save passwords", "After you sign in. Never in private tabs.", settings.savePasswords, settings::updateSavePasswords)
                    ActionRow("Saved passwords (${store.items.size})", "Unlock with your fingerprint, face or screen lock to see them.", onPasswords)
                }
            }
            Section("Two-factor codes") {
                val vault = io.lunaos.luma.data.OtpVault
                vault.broken?.let { Note(it) }
                ActionRow(
                    "Two-factor codes",
                    "Sign-in codes for your accounts, all in one place. Locked with your fingerprint, face or screen lock; Android keeps the key in its secure hardware. Removing the screen lock deletes them, so keep the sites' backup codes.",
                    onTwoFactor,
                )
            }
            Section("Import from Chrome") {
                Note("Chrome on Android keeps its data to itself, but it can export your passwords. History can't be taken over.")
                if (LumaApp.instance.passwords != null) {
                    ActionRow("Passwords (CSV file)", "In Chrome: Settings → Password Manager → Settings → Export passwords. Then pick the file here and delete it afterwards.", onImportPasswords)
                }
                ActionRow("Bookmarks (HTML file)", "From Chrome on a computer: Bookmarks → Bookmark manager → Export. Or sync with Luma on your computer, which takes over Chrome there.", onImportBookmarks)
            }
            Section("Sync") {
                val pc = Sync.computer
                if (pc == null) {
                    Note("Bookmarks, reading list and open tabs with Luma on your computer, whenever both are in the same Wi-Fi. End-to-end encrypted: no server, no account.")
                    if (Sync.canPair) {
                        ActionRow("Pair with computer", "On the computer: Settings → Sync → Show code, then scan it here.", onPairSync)
                    } else {
                        Note("This phone can't keep the sync key encrypted, so Luma doesn't pair.")
                    }
                } else {
                    val last = if (pc.lastSync > 0) DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(pc.lastSync)) else "not yet"
                    Note("Paired with ${pc.name}. Last sync: $last.${Sync.lastError?.let { "\n$it" } ?: ""}")
                    ActionRow(if (Sync.busy) "Syncing…" else "Sync now", null, onSyncNow)
                    ActionRow("Unpair", "This phone forgets the computer and its key.") { Sync.unpair() }
                }
            }
            Section("Appearance") {
                ChoiceRow("Theme", ThemeChoice.entries.map { it.label }, settings.theme.ordinal) {
                    settings.updateTheme(ThemeChoice.entries[it])
                }
                ChoiceRow("Address bar", listOf("Bottom", "Top"), if (settings.addressBarAtBottom) 0 else 1) {
                    settings.updateAddressBarAtBottom(it == 0)
                }
                ToggleRow(
                    "Dark websites",
                    "Shows websites dark, also those without a dark look of their own. Off: websites are light, as in Chrome.",
                    settings.forceDarkPages,
                ) {
                    settings.updateForceDarkPages(it)
                    manager.refreshPageThemes()
                }
            }
            Section("Search") {
                val engines = SearchEngines.all
                val ids = engines.map { it.id } + "custom"
                ChoiceRow("Search engine", engines.map { it.name } + "Custom", ids.indexOf(settings.searchEngineId).coerceAtLeast(0)) {
                    settings.updateSearchEngine(ids[it])
                }
                if (settings.searchEngineId == "custom") {
                    var draft by remember { mutableStateOf(settings.customSearchUrl) }
                    OutlinedTextField(
                        value = draft,
                        onValueChange = {
                            draft = it
                            if (SearchEngines.isValidCustomSearchUrl(it)) settings.updateCustomSearchUrl(it.trim())
                        },
                        label = { Text("Search URL with %s for the query") },
                        isError = draft.isNotEmpty() && !SearchEngines.isValidCustomSearchUrl(draft),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
                ToggleRow("Bangs", "Type !w, !yt, !gh and friends to search a site directly.", settings.bangs, settings::updateBangs)
            }
            Section("Luma Shield") {
                ToggleRow("Block ads and trackers", "With the same lists as uBlock Origin.", settings.adblock, settings::updateAdblock)
                ToggleRow("Block cookie notices and annoyances", null, settings.annoyances) {
                    settings.updateAnnoyances(it)
                    app.shield.annoyancesChanged(it)
                }
                val status = when {
                    app.shield.isUpdating -> "Updating the filter lists…"
                    app.shield.ruleCount == 0 -> "The filter lists are loading."
                    else -> "${"%,d".format(app.shield.ruleCount)} rules" + if (app.shield.updatedAt > 0) {
                        " · updated " + DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(app.shield.updatedAt))
                    } else ""
                }
                ActionRow("Update filter lists", status) { app.shield.update(settings.annoyances) }
                if (settings.allowlist.isNotEmpty()) {
                    Note("Off on: " + settings.allowlist.sorted().joinToString(", "))
                }
            }
            Section("Privacy") {
                ToggleRow("HTTPS-first", "Opens sites over a secure connection when they offer one.", settings.httpsFirst, settings::updateHttpsFirst)
                ToggleRow("Remove tracking from links", "Takes utm_, fbclid and the like out of addresses.", settings.stripTrackingParams, settings::updateStripTrackingParams)
                ToggleRow("Tell sites not to sell my data", "Global Privacy Control.", settings.globalPrivacyControl, settings::updateGlobalPrivacyControl)
                ToggleRow("Block pop-ups", null, settings.blockPopups, settings::updateBlockPopups)
                ActionRow("Clear browsing data", "History, searches, cookies and cache.") { confirmClear = true }
            }
            Section("Tabs") {
                ToggleRow("Restore tabs on launch", "Private tabs are never restored.", settings.restoreTabs, settings::updateRestoreTabs)
            }
            Section("About") {
                Note("Luma ${BuildConfig.VERSION_NAME} for Android")
                ActionRow("Source code and downloads", "github.com/Luna-OS/Moon-Browser") {
                    onOpenUrl("https://github.com/Luna-OS/Moon-Browser")
                    onClose()
                }
            }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear browsing data?") },
            text = { Text("History, searches, cookies, site data and the cache are removed. Bookmarks stay.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmClear = false
                    app.history.clear(null)
                    app.searches.clear(null)
                    android.webkit.CookieManager.getInstance().removeAllCookies(null)
                    android.webkit.WebStorage.getInstance().deleteAllData()
                    scope.launch { manager.selectedTab?.webView?.clearCache(true) }
                }) { Text("Clear", color = colors.danger) }
            },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    val colors = Luma.colors
    Text(
        title.uppercase(), color = colors.textMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(start = 20.dp, top = 22.dp, bottom = 6.dp),
    )
    Column(
        Modifier.padding(horizontal = 12.dp).clip(RoundedCornerShape(16.dp)).background(colors.solid).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(0.dp),
    ) { content() }
}

@Composable
private fun Note(text: String) {
    Text(text, color = Luma.colors.textMuted, fontSize = 14.sp, modifier = Modifier.padding(16.dp))
}

@Composable
private fun ToggleRow(title: String, hint: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = Luma.colors
    Row(
        Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = colors.text, fontSize = 15.sp)
            if (hint != null) Text(hint, color = colors.textMuted, fontSize = 13.sp)
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

@Composable
private fun ActionRow(title: String, hint: String?, onClick: () -> Unit) {
    val colors = Luma.colors
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)) {
        Text(title, color = colors.accent, fontSize = 15.sp)
        if (hint != null) Text(hint, color = colors.textMuted, fontSize = 13.sp)
    }
}

@Composable
private fun ChoiceRow(title: String, choices: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    val colors = Luma.colors
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().clickable { open = true }.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(title, color = colors.text, fontSize = 15.sp, modifier = Modifier.weight(1f))
            Text(choices.getOrElse(selected) { "" }, color = colors.accent, fontSize = 15.sp)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEachIndexed { index, label ->
                DropdownMenuItem(text = { Text(label) }, onClick = { open = false; onSelect(index) })
            }
        }
    }
    HorizontalDivider(color = colors.border.copy(alpha = 0.5f))
}

@Suppress("unused")
private fun LazyListScope.spacer() = item { Spacer(Modifier.size(8.dp)) }

/** Saved passwords: shown only after unlocking (MainActivity.unlock). */
@Composable
fun PasswordsPage(onClose: () -> Unit) {
    val store = LumaApp.instance.passwords ?: return
    val colors = Luma.colors
    val context = androidx.compose.ui.platform.LocalContext.current
    var query by remember { mutableStateOf("") }
    var open by remember { mutableStateOf<String?>(null) }
    PageScaffold("Passwords", onClose) {
        SearchField(query, { query = it }, "Search passwords")
        val list = store.search(query)
        LazyColumn(Modifier.fillMaxSize()) {
            if (list.isEmpty()) item { EmptyNote(if (query.isEmpty()) "Passwords you save show up here." else "No password found.") }
            items(list, key = { it.id }) { login ->
                val shown = open == login.id
                Column(
                    Modifier.fillMaxWidth().clickable { open = if (shown) null else login.id }.padding(horizontal = 16.dp, vertical = 10.dp),
                ) {
                    Text(login.origin.substringAfter("://"), color = colors.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(login.username.ifEmpty { "(no username)" }, color = colors.textFaint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (shown) {
                        Text(login.password, color = colors.text, fontSize = 14.sp, modifier = Modifier.padding(top = 6.dp))
                        Row {
                            TextButton(onClick = {
                                val clipboard = context.getSystemService(android.content.ClipboardManager::class.java)
                                val clip = android.content.ClipData.newPlainText("Password", login.password)
                                // Marked sensitive: Android doesn't show it in its copy preview.
                                clip.description.extras = android.os.PersistableBundle().apply {
                                    putBoolean("android.content.extra.IS_SENSITIVE", true)
                                }
                                clipboard.setPrimaryClip(clip)
                                android.widget.Toast.makeText(context, "Password copied", android.widget.Toast.LENGTH_SHORT).show()
                            }) { Text("Copy", color = colors.accent) }
                            TextButton(onClick = { store.remove(login.id); open = null }) { Text("Delete", color = colors.danger) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Two-factor codes: shown after unlocking (MainActivity.openTwoFactor), the
 * screen protected from screenshots and recordings while open. The actions
 * that add accounts come from the activity (camera, files).
 */
@Composable
fun TwoFactorPage(
    onScan: () -> Unit,
    onImportFile: () -> Unit,
    onBackup: () -> Unit,
    onAdd: (String) -> Unit,
    onSave: (List<io.lunaos.luma.core.OtpAccount>) -> Unit,
    onClose: () -> Unit,
) {
    val accounts = io.lunaos.luma.data.OtpVault.accounts ?: return
    val colors = Luma.colors
    val context = androidx.compose.ui.platform.LocalContext.current
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            kotlinx.coroutines.delay(1000 - now % 1000)
        }
    }
    var pasting by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf<io.lunaos.luma.core.OtpAccount?>(null) }
    var shownHotp by remember { mutableStateOf(mapOf<String, String>()) }
    PageScaffold("Two-factor codes", onClose) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
            ActionRow("Scan a QR code", "A site's setup code, or Google Authenticator's export (Transfer accounts → Export) shown on another phone.", onScan)
            ActionRow("Import a file or picture", "A Luma backup (.luma2fa, from your computer too), a Proton Authenticator or Aegis export (JSON, without password), or a picture of a QR code.", onImportFile)
            ActionRow("Paste a link", "otpauth://… or otpauth-migration://…") { pasting = true }
            ActionRow("Save an encrypted backup", "Opens only with its passphrase, on another phone or in Luma on your computer.", onBackup)
        }
        HorizontalDivider(color = colors.border.copy(alpha = 0.5f))
        val sorted = accounts.sortedWith(compareBy({ it.issuer.ifEmpty { it.account }.lowercase() }, { it.account.lowercase() }))
        LazyColumn(Modifier.fillMaxSize()) {
            if (sorted.isEmpty()) item { EmptyNote("No two-factor accounts yet.") }
            items(sorted, key = { it.id }) { a ->
                val code = if (a.type == "totp") io.lunaos.luma.core.Otp.totp(a, now) else shownHotp[a.id] ?: ""
                val left = a.period - ((now / 1000) % a.period).toInt()
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = code.isNotEmpty()) {
                        val clipboard = context.getSystemService(android.content.ClipboardManager::class.java)
                        val clip = android.content.ClipData.newPlainText("Code", code)
                        clip.description.extras = android.os.PersistableBundle().apply {
                            putBoolean("android.content.extra.IS_SENSITIVE", true)
                        }
                        clipboard.setPrimaryClip(clip)
                        // Gone again in 30 seconds, unless something else was copied since.
                        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                            val now2 = clipboard.primaryClip?.getItemAt(0)?.text?.toString()
                            if (now2 == code) clipboard.clearPrimaryClip()
                        }, 30_000)
                        android.widget.Toast.makeText(context, "Code copied", android.widget.Toast.LENGTH_SHORT).show()
                    }.padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(a.issuer.ifEmpty { a.account }, color = colors.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (a.issuer.isNotEmpty()) Text(a.account, color = colors.textFaint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val half = (a.digits + 1) / 2
                        Text(
                            if (code.isEmpty()) "––– –––" else code.substring(0, half) + " " + code.substring(half),
                            color = colors.accent, fontSize = 26.sp, fontWeight = FontWeight.SemiBold,
                        )
                    }
                    if (a.type == "totp") {
                        Text("${left}s", color = if (left <= 5) colors.danger else colors.textMuted, fontSize = 13.sp, modifier = Modifier.width(36.dp))
                    } else {
                        TextButton(onClick = {
                            val c = io.lunaos.luma.core.Otp.hotp(io.lunaos.luma.core.Otp.base32Decode(a.secret)!!, a.counter, a.algorithm, a.digits)
                            onSave(accounts.map { if (it.id == a.id) it.copy(counter = it.counter + 1) else it })
                            shownHotp = shownHotp + (a.id to c)
                        }) { Text("Next", color = colors.accent) }
                    }
                    IconButton(onClick = { deleting = a }) { Icon(Icons.Filled.Delete, "Delete", tint = colors.textMuted) }
                }
                HorizontalDivider(color = colors.border.copy(alpha = 0.3f))
            }
        }
    }
    if (pasting) {
        AlertDialog(
            onDismissRequest = { pasting = false },
            title = { Text("Paste a link") },
            text = { OutlinedTextField(value = link, onValueChange = { link = it }, placeholder = { Text("otpauth://…") }) },
            confirmButton = { TextButton(onClick = { onAdd(link); link = ""; pasting = false }) { Text("Add") } },
            dismissButton = { TextButton(onClick = { pasting = false }) { Text("Cancel") } },
        )
    }
    deleting?.let { a ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete ${a.issuer.ifEmpty { a.account }}?") },
            text = { Text("Without it, you may not be able to sign in there.") },
            confirmButton = { TextButton(onClick = { onSave(accounts.filter { it.id != a.id }); deleting = null }) { Text("Delete", color = colors.danger) } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
        )
    }
}
