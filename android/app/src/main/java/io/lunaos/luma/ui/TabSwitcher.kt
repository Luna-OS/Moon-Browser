package io.lunaos.luma.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.lunaos.luma.browser.Tab
import io.lunaos.luma.browser.TabManager
import io.lunaos.luma.browser.Workspace
import io.lunaos.luma.core.Moon
import io.lunaos.luma.data.foldText
import io.lunaos.luma.data.searchTokens
import io.lunaos.luma.sync.Sync

/** All tabs as cards, with a Tabs / Private switch. */
@Composable
fun TabSwitcher(manager: TabManager, chrome: ChromeState) {
    val colors = Luma.colors
    var confirmCloseAll by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val private = manager.isPrivateMode
    BackHandler { chrome.overlay = Overlay.NONE }

    Column(Modifier.fillMaxSize().background(colors.frame(private)).statusBarsPadding().navigationBarsPadding()) {
        if (manager.privateTabsSupported) {
            SingleChoiceSegmentedButtonRow(
                Modifier.align(Alignment.CenterHorizontally).padding(vertical = 10.dp).width(300.dp)
            ) {
                SegmentedButton(
                    selected = !private, onClick = { manager.showPrivate(false) },
                    shape = SegmentedButtonDefaults.itemShape(0, 2),
                ) { Text("Tabs") }
                SegmentedButton(
                    selected = private, onClick = { manager.showPrivate(true) },
                    shape = SegmentedButtonDefaults.itemShape(1, 2),
                ) { Text("Private") }
            }
        } else {
            Spacer(Modifier.height(12.dp))
        }
        if (!private) WorkspaceRow(manager)
        TabSearchField(query, onChange = { query = it })
        val tokens = searchTokens(query)
        fun matches(vararg texts: String?) = tokens.all { token -> texts.any { it != null && foldText(it).contains(token) } }
        val shown = manager.visibleTabs.filter { matches(it.displayTitle, it.url) }
        val closed = if (private) emptyList() else manager.recentlyClosed.filter { matches(it.title, it.url) }
        LazyVerticalGrid(
            columns = GridCells.Adaptive(150.dp),
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(shown, key = { it.id }) { tab ->
                Box {
                    var moveOpen by remember { mutableStateOf(false) }
                    TabCard(
                        tab = tab,
                        selected = tab === manager.selectedTab,
                        onOpen = { manager.select(tab); chrome.overlay = Overlay.NONE },
                        onClose = { manager.close(tab) },
                        onLongPress = { if (!private && manager.workspaces.size > 1) moveOpen = true },
                    )
                    DropdownMenu(expanded = moveOpen, onDismissRequest = { moveOpen = false }) {
                        manager.workspaces.filter { it.id != manager.activeWorkspace }.forEach { w ->
                            DropdownMenuItem(
                                text = { Text("Move to ${w.name}") },
                                onClick = { moveOpen = false; manager.moveToWorkspace(tab, w.id) },
                            )
                        }
                    }
                }
            }
            if (shown.isEmpty() && query.isNotBlank()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text("No open tab matches.", color = colors.textMuted, fontSize = 14.sp, modifier = Modifier.padding(8.dp))
                }
            }
            val remote = if (private) emptyList() else Sync.remoteTabs.filter { matches(it.title, it.url) }
            if (remote.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        "Tabs on ${Sync.computer?.name ?: "your computer"}", color = colors.textMuted, fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp),
                    )
                }
                items(remote.take(30), key = { "remote:${it.url}" }, span = { GridItemSpan(maxLineSpan) }) { r ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.solid)
                            .clickable { manager.newTab(url = r.url, private = false); chrome.overlay = Overlay.NONE }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Filled.Computer, null, tint = colors.textMuted, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(r.title.ifBlank { r.url }, color = colors.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(r.url, color = colors.textFaint, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            if (closed.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        "Recently closed", color = colors.textMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
                items(closed.take(8), key = { "closed:${it.url}:${it.title}" }, span = { GridItemSpan(maxLineSpan) }) { c ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.solid)
                            .clickable { manager.reopen(c); chrome.overlay = Overlay.NONE }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Filled.History, null, tint = colors.textMuted, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(c.title, color = colors.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(c.url, color = colors.textFaint, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().background(colors.toolbar(private)).padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = { confirmCloseAll = true }, enabled = manager.visibleTabs.isNotEmpty()) {
                Text("Close All", color = colors.accent)
            }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = {
                manager.newTab(private = private)
                chrome.overlay = Overlay.NONE
                chrome.beginEditing(manager.selectedTab)
            }) {
                Icon(Icons.Filled.Add, if (private) "New private tab" else "New tab", tint = colors.text)
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { chrome.overlay = Overlay.NONE }) {
                Text("Done", color = colors.accent, fontWeight = FontWeight.SemiBold)
            }
        }
    }

    if (confirmCloseAll) {
        AlertDialog(
            onDismissRequest = { confirmCloseAll = false },
            title = { Text(if (private) "Close all private tabs?" else "Close all tabs?") },
            confirmButton = {
                TextButton(onClick = {
                    confirmCloseAll = false
                    manager.closeAll(private)
                    chrome.overlay = Overlay.NONE
                }) { Text("Close All", color = colors.danger) }
            },
            dismissButton = { TextButton(onClick = { confirmCloseAll = false }) { Text("Cancel") } },
        )
    }
}

/** Finds a tab among many by its title or address. */
@Composable
private fun TabSearchField(value: String, onChange: (String) -> Unit) {
    val colors = Luma.colors
    Row(
        Modifier
            .padding(horizontal = 16.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.solid)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Search, null, tint = colors.textMuted, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text("Search tabs", color = colors.textFaint, fontSize = 15.sp)
            BasicTextField(
                value = value,
                onValueChange = onChange,
                singleLine = true,
                textStyle = TextStyle(color = colors.text, fontSize = 15.sp),
                cursorBrush = SolidColor(colors.accent),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) {
            IconButton(onClick = { onChange("") }, modifier = Modifier.size(24.dp)) {
                Icon(Icons.Filled.Close, "Clear", tint = colors.textMuted, modifier = Modifier.size(16.dp))
            }
        }
    }
}

/** The workspaces as chips: tap to switch, hold to rename or delete, + for a new one. */
@Composable
private fun WorkspaceRow(manager: TabManager) {
    val colors = Luma.colors
    var naming by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<Workspace?>(null) }
    LazyRow(
        Modifier.fillMaxWidth().padding(bottom = 8.dp),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(manager.workspaces.toList(), key = { it.id }) { w ->
            val active = w.id == manager.activeWorkspace
            Row(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (active) colors.accent.copy(alpha = 0.18f) else colors.solid)
                    .border(1.dp, if (active) colors.accent else colors.border, RoundedCornerShape(50))
                    .combinedClickable(onClick = { manager.switchWorkspace(w.id) }, onLongClick = { editing = w })
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(9.dp).clip(CircleShape).background(Color(w.color)))
                Spacer(Modifier.width(6.dp))
                Text(w.name, color = colors.text, fontSize = 13.sp, maxLines = 1)
                Spacer(Modifier.width(4.dp))
                Text("${manager.tabs.count { it.workspace == w.id }}", color = colors.textFaint, fontSize = 11.sp)
            }
        }
        item(key = "new") {
            Row(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .border(1.dp, colors.border, RoundedCornerShape(50))
                    .clickable { naming = "" }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Add, null, tint = colors.textMuted, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(4.dp))
                Text(if (manager.workspaces.isEmpty()) "Workspace" else "New", color = colors.textMuted, fontSize = 13.sp)
            }
        }
    }
    naming?.let { draft ->
        NameDialog("New workspace", draft, onDismiss = { naming = null }) {
            naming = null
            manager.newWorkspace(it)
        }
    }
    editing?.let { w ->
        var renaming by remember(w.id) { mutableStateOf(false) }
        if (renaming) {
            NameDialog("Rename workspace", w.name, onDismiss = { editing = null }) {
                editing = null
                manager.renameWorkspace(w.id, it)
            }
        } else {
            AlertDialog(
                onDismissRequest = { editing = null },
                title = { Text(w.name) },
                text = { Text("Deleting a workspace closes its tabs.") },
                confirmButton = { TextButton(onClick = { renaming = true }) { Text("Rename", color = colors.accent) } },
                dismissButton = {
                    if (w.id != "") {
                        TextButton(onClick = { editing = null; manager.deleteWorkspace(w.id) }) {
                            Text("Delete", color = colors.danger)
                        }
                    }
                },
            )
        }
    }
}

@Composable
private fun NameDialog(title: String, initial: String, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    var text by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(value = text, onValueChange = { text = it.take(40) }, singleLine = true, placeholder = { Text("School, work, games…") })
        },
        confirmButton = { TextButton(onClick = { onDone(text) }) { Text("Done", color = Luma.colors.accent) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun TabCard(tab: Tab, selected: Boolean, onOpen: () -> Unit, onClose: () -> Unit, onLongPress: () -> Unit = {}) {
    val colors = Luma.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .clip(shape)
            .background(colors.solid)
            .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else colors.border, shape)
            .combinedClickable(onClick = onOpen, onLongClick = onLongPress)
    ) {
        Row(Modifier.fillMaxWidth().height(36.dp).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (tab.url != null) SiteIcon(tab.url!!, tab.displayTitle, tab.favicon, size = 16)
            Spacer(Modifier.width(6.dp))
            Text(
                tab.displayTitle, color = colors.text, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            IconButton(onClick = onClose, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Filled.Close, "Close ${tab.displayTitle}", tint = colors.textMuted, modifier = Modifier.size(16.dp))
            }
        }
        Box(Modifier.fillMaxWidth().aspectRatio(0.8f).background(colors.bg), contentAlignment = Alignment.Center) {
            val thumbnail = tab.thumbnail
            when {
                thumbnail != null && tab.url != null -> Image(
                    thumbnail.asImageBitmap(), null,
                    contentScale = ContentScale.Crop, alignment = Alignment.TopCenter,
                    modifier = Modifier.fillMaxSize(),
                )
                tab.url != null -> SiteIcon(tab.url!!, tab.displayTitle, tab.favicon, size = 40)
                else -> SkyBackground(Modifier.fillMaxSize()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        MoonPhase(Moon.phase(System.currentTimeMillis()).phase, 48.dp)
                    }
                }
            }
        }
    }
}
