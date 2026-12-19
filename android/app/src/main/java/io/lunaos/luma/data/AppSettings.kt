package io.lunaos.luma.data

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.lunaos.luma.core.SearchEngine
import io.lunaos.luma.core.SearchEngines

enum class ThemeChoice(val label: String) { DARK("Night"), LIGHT("Day"), SYSTEM("System") }

/**
 * Luma's settings, as on iOS and the desktop. Each one is Compose state, so
 * the screens follow changes, and is written to the preferences at once.
 */
class AppSettings(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    private fun bool(key: String, fallback: Boolean) = prefs.getBoolean(key, fallback)
    private fun put(key: String, value: Boolean) = prefs.edit().putBoolean(key, value).apply()
    private fun put(key: String, value: String) = prefs.edit().putString(key, value).apply()

    var theme by mutableStateOf(
        runCatching { ThemeChoice.valueOf(prefs.getString("theme", null) ?: "") }.getOrDefault(ThemeChoice.DARK)
    )
        private set
    fun updateTheme(value: ThemeChoice) { theme = value; put("theme", value.name) }

    var searchEngineId by mutableStateOf(prefs.getString("searchEngine", null) ?: SearchEngines.default.id)
        private set
    fun updateSearchEngine(id: String) { searchEngineId = id; put("searchEngine", id) }

    var customSearchUrl by mutableStateOf(prefs.getString("customSearchUrl", null) ?: "")
        private set
    fun updateCustomSearchUrl(value: String) { customSearchUrl = value; put("customSearchUrl", value) }

    var bangs by mutableStateOf(bool("bangs", true)); private set
    fun updateBangs(v: Boolean) { bangs = v; put("bangs", v) }

    var restoreTabs by mutableStateOf(bool("restoreTabs", true)); private set
    fun updateRestoreTabs(v: Boolean) { restoreTabs = v; put("restoreTabs", v) }

    var httpsFirst by mutableStateOf(bool("httpsFirst", true)); private set
    fun updateHttpsFirst(v: Boolean) { httpsFirst = v; put("httpsFirst", v) }

    var adblock by mutableStateOf(bool("adblock", true)); private set
    fun updateAdblock(v: Boolean) { adblock = v; put("adblock", v) }

    var annoyances by mutableStateOf(bool("adblockAnnoyances", false)); private set
    fun updateAnnoyances(v: Boolean) { annoyances = v; put("adblockAnnoyances", v) }

    var globalPrivacyControl by mutableStateOf(bool("globalPrivacyControl", true)); private set
    fun updateGlobalPrivacyControl(v: Boolean) { globalPrivacyControl = v; put("globalPrivacyControl", v) }

    var stripTrackingParams by mutableStateOf(bool("stripTrackingParams", true)); private set
    fun updateStripTrackingParams(v: Boolean) { stripTrackingParams = v; put("stripTrackingParams", v) }

    /** Websites shown dark (Android's darkening); off: they see a light theme, as in Chrome. */
    var forceDarkPages by mutableStateOf(bool("forceDarkPages", false)); private set
    fun updateForceDarkPages(v: Boolean) { forceDarkPages = v; put("forceDarkPages", v) }

    /** Offer to save passwords after signing in (never in private tabs). */
    var savePasswords by mutableStateOf(bool("savePasswords", true)); private set
    fun updateSavePasswords(v: Boolean) { savePasswords = v; put("savePasswords", v) }

    /** Translating through Google was explained once. */
    var translateConfirmed by mutableStateOf(bool("translateConfirmed", false)); private set
    fun confirmTranslate() { translateConfirmed = true; put("translateConfirmed", true) }

    var blockPopups by mutableStateOf(bool("blockPopups", true)); private set
    fun updateBlockPopups(v: Boolean) { blockPopups = v; put("blockPopups", v) }

    var addressBarAtBottom by mutableStateOf(bool("addressBarAtBottom", true)); private set
    fun updateAddressBarAtBottom(v: Boolean) { addressBarAtBottom = v; put("addressBarAtBottom", v) }

    var defaultBrowserHintDismissed by mutableStateOf(bool("defaultBrowserHintDismissed", false)); private set
    fun dismissDefaultBrowserHint() { defaultBrowserHintDismissed = true; put("defaultBrowserHintDismissed", true) }

    /** Sites where Luma Shield is off (lower-case hosts). */
    var allowlist by mutableStateOf(prefs.getStringSet("protectionAllowlist", emptySet())!!.toSet())
        private set

    fun isAllowlisted(host: String?): Boolean {
        val h = host?.lowercase()?.removePrefix("www.") ?: return false
        return allowlist.any { h == it || h.endsWith(".$it") }
    }

    fun setAllowlisted(host: String, allowed: Boolean) {
        val site = host.lowercase().removePrefix("www.")
        allowlist = if (allowed) allowlist + site else allowlist.filterNot { site == it || site.endsWith(".$it") }.toSet()
        prefs.edit().putStringSet("protectionAllowlist", allowlist).apply()
    }

    /** The engine searches go to; a custom engine without a valid URL is the default one. */
    val searchEngine: SearchEngine get() = SearchEngines.resolve(searchEngineId, customSearchUrl)
}
