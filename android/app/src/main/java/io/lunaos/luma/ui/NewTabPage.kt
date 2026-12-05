package io.lunaos.luma.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.lunaos.luma.LumaApp
import io.lunaos.luma.browser.Tab
import io.lunaos.luma.browser.TabManager
import io.lunaos.luma.core.Moon
import java.util.Calendar

/** The new tab page: tonight's moon, a greeting, the search and your sites. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NewTabPage(manager: TabManager, tab: Tab, chrome: ChromeState, onMakeDefault: () -> Unit, isDefaultBrowser: Boolean) {
    val app = LumaApp.instance
    val moon = remember { Moon.phase(System.currentTimeMillis()) }
    val hour = remember { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) }
    val cream = LumaPalette.cream100
    val glass = Color(0x9E1D1742)
    val glassBorder = Color(0x2EB9AEFB)

    SkyBackground(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(48.dp))
            MoonPhase(phase = moon.phase, size = 112.dp)
            Spacer(Modifier.height(18.dp))
            Text(
                if (tab.isPrivate) "Private tab" else Moon.greeting(hour),
                color = cream, fontSize = 26.sp, fontWeight = FontWeight.SemiBold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                if (tab.isPrivate) "No history, and the cookies go when the last private tab closes."
                else "${moon.name} · ${(moon.illumination * 100).toInt()} % lit",
                color = cream.copy(alpha = 0.62f), fontSize = 14.sp, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(28.dp))
            Row(
                Modifier
                    .widthIn(max = 560.dp)
                    .fillMaxWidth()
                    .height(52.dp)
                    .clip(RoundedCornerShape(26.dp))
                    .background(glass)
                    .border(1.dp, glassBorder, RoundedCornerShape(26.dp))
                    .clickable { chrome.beginEditing(tab) }
                    .padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    if (tab.isPrivate) Icons.Filled.VisibilityOff else Icons.Filled.Search,
                    null, tint = cream.copy(alpha = 0.7f), modifier = Modifier.size(20.dp),
                )
                Spacer(Modifier.width(12.dp))
                Text("Search with ${app.settings.searchEngine.name} or enter address", color = cream.copy(alpha = 0.6f), fontSize = 15.sp)
            }

            if (!tab.isPrivate && !isDefaultBrowser && !app.settings.defaultBrowserHintDismissed) {
                Spacer(Modifier.height(20.dp))
                Column(
                    Modifier
                        .widthIn(max = 560.dp)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(glass)
                        .border(1.dp, glassBorder, RoundedCornerShape(20.dp))
                        .padding(18.dp),
                ) {
                    Text("Make Luma your browser", color = cream, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text("Links from other apps then open here, with Luma Shield.", color = cream.copy(alpha = 0.7f), fontSize = 14.sp)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = { app.settings.dismissDefaultBrowserHint() }) {
                            Text("Not Now", color = cream.copy(alpha = 0.7f))
                        }
                        TextButton(onClick = onMakeDefault) { Text("Set as Default", color = LumaPalette.lavender300) }
                    }
                }
            }

            val top = if (tab.isPrivate) emptyList() else app.history.topSites(8)
            if (top.isNotEmpty()) {
                Spacer(Modifier.height(28.dp))
                FlowRow(
                    Modifier.widthIn(max = 560.dp).fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    maxItemsInEachRow = 4,
                ) {
                    for (site in top) {
                        Column(
                            Modifier
                                .width(76.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .clickable { manager.load(tab, site.url) }
                                .padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Box(
                                Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).background(glass)
                                    .border(1.dp, glassBorder, RoundedCornerShape(14.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                SiteIcon(site.url, site.title, size = 28)
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                site.title.ifBlank { Tab.hostOf(site.url).orEmpty() },
                                color = cream.copy(alpha = 0.8f), fontSize = 12.sp,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(48.dp))
        }
    }
}
