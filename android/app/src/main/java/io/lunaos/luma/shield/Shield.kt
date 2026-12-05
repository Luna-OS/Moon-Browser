package io.lunaos.luma.shield

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Luma Shield on Android: the same filter lists as the desktop app and iOS
 * (uBlock Origin's own, EasyList, EasyPrivacy, Peter Lowe's), fetched from
 * the Ghostery adblocker's mirror, kept on the device and refreshed every
 * few days. Requests are checked in [FilterEngine].
 */
class Shield(context: Context) {
    private val directory = File(context.filesDir, "shield")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()

    @Volatile
    var engine: FilterEngine = FilterEngine.EMPTY
        private set

    /** Rules in use (0 while the lists are loading). */
    var ruleCount by mutableStateOf(0); private set
    var isUpdating by mutableStateOf(false); private set
    /** When the lists were last downloaded (0: never). */
    var updatedAt by mutableStateOf(0L); private set

    /** Loads the lists kept on the device and refreshes them when they're old. */
    fun start(annoyances: Boolean) {
        scope.launch {
            mutex.withLock { rebuild(annoyances) }
            val age = System.currentTimeMillis() - updatedAt
            if (updatedAt == 0L || age > REFRESH_AFTER) update(annoyances, force = false)
        }
    }

    /** Downloads the lists again and starts using them. */
    fun update(annoyances: Boolean, force: Boolean = true) {
        scope.launch {
            mutex.withLock {
                if (!force && updatedAt != 0L && System.currentTimeMillis() - updatedAt < REFRESH_AFTER) return@withLock
                withContext(Dispatchers.Main) { isUpdating = true }
                val paths = MAIN_PATHS + if (annoyances) ANNOYANCE_PATHS else emptyList()
                val downloaded = paths.map { path -> async { path to fetch("$MIRROR/$path") } }.awaitAll()
                directory.mkdirs()
                var any = false
                for ((path, text) in downloaded) {
                    if (text == null) continue
                    File(directory, fileName(path)).writeText(text)
                    any = true
                }
                if (any) File(directory, STAMP).writeText(System.currentTimeMillis().toString())
                rebuild(annoyances)
                withContext(Dispatchers.Main) { isUpdating = false }
            }
        }
    }

    /** The annoyance lists were switched on or off. */
    fun annoyancesChanged(annoyances: Boolean) {
        scope.launch {
            mutex.withLock { rebuild(annoyances) }
            if (annoyances && ANNOYANCE_PATHS.any { !File(directory, fileName(it)).exists() }) update(true)
        }
    }

    private suspend fun rebuild(annoyances: Boolean) {
        val paths = MAIN_PATHS + if (annoyances) ANNOYANCE_PATHS else emptyList()
        val files = paths.map { File(directory, fileName(it)) }.filter { it.exists() }
        val lines = files.asSequence().flatMap { it.readLines().asSequence() } + LUMA_FIXES.asSequence()
        val built = if (files.isEmpty()) FilterEngine.EMPTY else FilterEngine.build(lines)
        engine = built
        val stamp = File(directory, STAMP).takeIf { it.exists() }?.readText()?.trim()?.toLongOrNull() ?: 0L
        withContext(Dispatchers.Main) {
            ruleCount = built.ruleCount
            updatedAt = stamp
        }
    }

    private fun fetch(address: String): String? = runCatching {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.connectTimeout = 20_000
        connection.readTimeout = 45_000
        connection.useCaches = false
        try {
            if (connection.responseCode != 200) null else connection.inputStream.bufferedReader().readText()
        } finally {
            connection.disconnect()
        }
    }.getOrNull()

    private fun fileName(path: String) = path.replace('/', '_')

    companion object {
        private const val MIRROR = "https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets"
        private const val STAMP = "updated"
        private const val REFRESH_AFTER = 4L * 24 * 60 * 60 * 1000

        private val MAIN_PATHS = listOf(
            "ublock-origin/filters.txt",
            "ublock-origin/filters-2020.txt",
            "ublock-origin/filters-2021.txt",
            "ublock-origin/filters-2022.txt",
            "ublock-origin/filters-2023.txt",
            "ublock-origin/filters-2024.txt",
            "ublock-origin/privacy.txt",
            "ublock-origin/badware.txt",
            "ublock-origin/resource-abuse.txt",
            "ublock-origin/quick-fixes.txt",
            "ublock-origin/unbreak.txt",
            "easylist/easylist.txt",
            "easylist/easyprivacy.txt",
            "peter-lowe/serverlist.txt",
        )

        /** Cookie notices and other annoyances; only with the setting on. */
        private val ANNOYANCE_PATHS = listOf(
            "easylist/easylist-cookie.txt",
            "ublock-origin/annoyances-cookies.txt",
            "ublock-origin/annoyances-others.txt",
        )

        /** Luma's own fixes, after the lists (as on the desktop). */
        private val LUMA_FIXES = listOf(
            // Netflix's player stops with an error when its own logging requests fail.
            "@@||netflix.com/log/\$xhr,ping,other",
            "@@||logs.netflix.com^\$xhr,ping,other",
            "@@||netflix.com/ichnaea/log\$xhr,ping,other",
            "@@||netflix.com/msl/playapi/cadmium/logblob/\$xhr,ping,other",
        )
    }
}
