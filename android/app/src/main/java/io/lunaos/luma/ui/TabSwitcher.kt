package io.lunaos.luma.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import io.lunaos.luma.core.Moon
import io.lunaos.luma.data.foldText
import io.lunaos.luma.data.searchTokens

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
                TabCard(
                    tab = tab,
                    selected = tab === manager.selectedTab,
                    onOpen = { manager.select(tab); chrome.overlay = Overlay.NONE },
                    onClose = { manager.close(tab) },
                )
            }
            if (shown.isEmpty() && query.isNotBlank()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text("No open tab matches.", color = colors.textMuted, fontSize = 14.sp, modifier = Modifier.padding(8.dp))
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

@Composable
private fun TabCard(tab: Tab, selected: Boolean, onOpen: () -> Unit, onClose: () -> Unit) {
    val colors = Luma.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .clip(shape)
            .background(colors.solid)
            .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else colors.border, shape)
            .clickable(onClick = onOpen)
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
