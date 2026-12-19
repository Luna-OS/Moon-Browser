package io.lunaos.luma.sync

import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.lunaos.luma.LumaApp
import io.lunaos.luma.browser.TabManager
import io.lunaos.luma.data.Bookmark
import io.lunaos.luma.data.ReadingItem
import io.lunaos.luma.data.SealedFile
import io.lunaos.luma.data.SyncTombstone
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The computer this phone syncs with (kept encrypted with the Keystore key). */
@Serializable
data class PairedComputer(
    val computerId: String,
    val name: String,
    val hosts: List<String>,
    val port: Int,
    /** The pair's key, base64url. */
    val key: String,
    /** This phone's id in the pair. */
    val deviceId: String,
    val lastSync: Long = 0,
)

@Serializable
data class SyncTab(val url: String, val title: String = "")

@Serializable
private data class PairingCode(val v: Int, val hosts: List<String>, val port: Int, val secret: String, val key: String, val name: String = "")

@Serializable
private data class WireBookmark(val url: String, val title: String = "", val addedAt: Long = 0)

@Serializable
private data class WireReading(val url: String, val title: String = "", val excerpt: String = "", val addedAt: Long = 0, val readAt: Long = 0)

@Serializable
private data class WireTomb(val url: String, val at: Long)

@Serializable
private data class WireRemoved(val bookmarks: List<WireTomb> = emptyList(), val reading: List<WireTomb> = emptyList())

@Serializable
private data class WireFrom(val id: String, val name: String = "")

@Serializable
private data class WireMessage(
    val v: Int,
    val from: WireFrom,
    val time: Long,
    val bookmarks: List<WireBookmark> = emptyList(),
    val reading: List<WireReading> = emptyList(),
    val removed: WireRemoved = WireRemoved(),
    val tabs: List<SyncTab> = emptyList(),
)

@Serializable
private data class PairReply(val computer: String, val proof: String)

/**
 * Sync with Luma on a computer in the same Wi-Fi: pairing from its QR code,
 * then a sync whenever Luma comes to the front (and on "Sync now"). The
 * computer merges; this side sends its lists and takes the merged ones back.
 * See src/main/sync.ts for the other side and the security notes.
 */
object Sync {
    private const val VERSION = 1
    private const val WINDOW_MS = 2 * 60_000L
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    var computer by mutableStateOf<PairedComputer?>(null)
        private set
    val remoteTabs = mutableStateListOf<SyncTab>()
    var busy by mutableStateOf(false)
        private set
    var lastError by mutableStateOf<String?>(null)
        private set

    private val file get() = File(LumaApp.instance.filesDir, "sync.json")

    @Serializable
    private data class Stored(val computer: PairedComputer? = null, val tabs: List<SyncTab> = emptyList())

    fun load() {
        val cipher = LumaApp.instance.cipher ?: return
        val text = SealedFile.read(file, cipher)?.first ?: return
        val stored = runCatching { json.decodeFromString<Stored>(text) }.getOrNull() ?: return
        computer = stored.computer
        remoteTabs.clear()
        remoteTabs.addAll(stored.tabs)
    }

    private fun save() {
        val cipher = LumaApp.instance.cipher ?: return
        SealedFile.write(file, json.encodeToString(Stored.serializer(), Stored(computer, remoteTabs.toList())), cipher)
    }

    /** Can pair only where the Keystore keeps the key encrypted. */
    val canPair: Boolean get() = LumaApp.instance.cipher != null

    fun unpair() {
        computer = null
        remoteTabs.clear()
        SealedFile.delete(file)
    }

    /** Pairs with the computer whose QR code was scanned. Returns an error text, or null. */
    suspend fun pair(scanned: String): String? = withContext(Dispatchers.IO) {
        if (!canPair) return@withContext "This phone can't keep the sync key encrypted."
        val code = runCatching {
            json.decodeFromString<PairingCode>(scanned.removePrefix("luma-sync:"))
        }.getOrNull() ?: return@withContext "That isn't a Luma sync code."
        val deviceId = "phone-" + UUID.randomUUID()
        val own = SyncCrypto.newKeyPair()
        val ownKey = SyncCrypto.b64u(SyncCrypto.publicBytes(own))
        val secret = runCatching { SyncCrypto.unb64u(code.secret) }.getOrNull() ?: return@withContext "That isn't a Luma sync code."
        val proof = SyncCrypto.b64u(SyncCrypto.hmac(secret, "luma-pair|$deviceId|$ownKey"))
        val name = (Build.MODEL ?: "Android phone").take(60)
        val body = """{"id":${json.encodeToString(deviceId)},"name":${json.encodeToString(name)},"key":${json.encodeToString(ownKey)},"proof":${json.encodeToString(proof)}}"""
        // The computer asks its person: give them time.
        val (host, answer) = post(code.hosts, code.port, "/luma-sync/pair", body, emptyMap(), readTimeout = 70_000)
            ?: return@withContext "The computer didn't answer. Is it in the same Wi-Fi, with sync on?"
        if (answer.first != 200) return@withContext "The computer refused. Show a new code and try again."
        val reply = runCatching { json.decodeFromString<PairReply>(answer.second) }.getOrNull()
            ?: return@withContext "The computer's answer wasn't understood."
        val expected = SyncCrypto.hmac(secret, "luma-paired|$deviceId")
        if (!SyncCrypto.sameBytes(expected, runCatching { SyncCrypto.unb64u(reply.proof) }.getOrDefault(ByteArray(0))))
            return@withContext "The computer couldn't prove it showed the code."
        val key = runCatching { SyncCrypto.pairKey(own, SyncCrypto.unb64u(code.key), secret) }.getOrNull()
            ?: return@withContext "The computer's key wasn't valid."
        computer = PairedComputer(
            computerId = reply.computer,
            name = code.name.ifBlank { "Computer" }.take(60),
            hosts = listOf(host) + code.hosts.filter { it != host },
            port = code.port,
            key = SyncCrypto.b64u(key),
            deviceId = deviceId,
        )
        save()
        null
    }

    /** Sends this phone's lists, takes back the merged ones. Returns an error text, or null. */
    suspend fun syncNow(manager: TabManager): String? {
        val pc = computer ?: return "Not paired."
        if (busy) return null
        busy = true
        val app = LumaApp.instance
        try {
            val message = WireMessage(
                v = VERSION,
                from = WireFrom(pc.deviceId, (Build.MODEL ?: "Android phone").take(60)),
                time = System.currentTimeMillis(),
                bookmarks = app.bookmarks.items.map { WireBookmark(it.url, it.title, it.addedAt) },
                reading = app.reading.items.map { WireReading(it.url, it.title, it.excerpt, it.addedAt, it.readAt) },
                removed = WireRemoved(
                    app.syncRemoved.of("bookmark").map { WireTomb(it.url, it.at) },
                    app.syncRemoved.of("reading").map { WireTomb(it.url, it.at) },
                ),
                tabs = manager.tabs.mapNotNull { t -> (t.url ?: t.pendingUrl)?.takeIf { it.startsWith("http") }?.let { SyncTab(it, t.title) } },
            )
            val key = SyncCrypto.unb64u(pc.key)
            val sealed = SyncCrypto.seal(key, pc.deviceId, "to-computer", json.encodeToString(WireMessage.serializer(), message))
            val result = withContext(Dispatchers.IO) {
                post(pc.hosts, pc.port, "/luma-sync", sealed, mapOf("x-luma-device" to pc.deviceId), readTimeout = 15_000)
            } ?: return "The computer isn't reachable. Same Wi-Fi, Luma open, sync on?".also { lastError = it }
            val (host, answer) = result
            if (answer.first != 200) return "The computer refused. Pair again in Settings → Sync.".also { lastError = it }
            val text = SyncCrypto.open(key, pc.deviceId, "to-phone", answer.second)
                ?: return "The computer's answer couldn't be opened.".also { lastError = it }
            val reply = runCatching { json.decodeFromString<WireMessage>(text) }.getOrNull()
                ?: return "The computer's answer wasn't understood.".also { lastError = it }
            if (reply.from.id != pc.computerId || kotlin.math.abs(System.currentTimeMillis() - reply.time) > WINDOW_MS)
                return "The answer didn't come from your computer.".also { lastError = it }
            val web = { url: String -> url.startsWith("https://") || url.startsWith("http://") }
            app.bookmarks.replaceAll(reply.bookmarks.filter { web(it.url) }.map { Bookmark(title = it.title.ifBlank { it.url }, url = it.url, addedAt = it.addedAt) })
            app.reading.replaceAll(reply.reading.filter { web(it.url) }.map { ReadingItem(url = it.url, title = it.title.ifBlank { it.url }, excerpt = it.excerpt, addedAt = it.addedAt, readAt = it.readAt) })
            app.syncRemoved.replaceAll(
                reply.removed.bookmarks.map { SyncTombstone("bookmark", it.url, it.at) } +
                    reply.removed.reading.map { SyncTombstone("reading", it.url, it.at) },
            )
            remoteTabs.clear()
            remoteTabs.addAll(reply.tabs.filter { web(it.url) }.take(500))
            // The address that answered first next time.
            computer = pc.copy(hosts = listOf(host) + pc.hosts.filter { it != host }, lastSync = System.currentTimeMillis())
            lastError = null
            save()
            return null
        } finally {
            busy = false
        }
    }

    /** POSTs to the first host that answers: (host, (status, body)), or null. */
    private fun post(
        hosts: List<String>,
        port: Int,
        path: String,
        body: String,
        headers: Map<String, String>,
        readTimeout: Int,
    ): Pair<String, Pair<Int, String>>? {
        for (host in hosts.take(6)) {
            if (!isPrivate(host)) continue
            val answer = runCatching {
                val connection = URL("http://$host:$port$path").openConnection() as HttpURLConnection
                connection.requestMethod = "POST"
                connection.connectTimeout = 3000
                connection.readTimeout = readTimeout
                connection.doOutput = true
                connection.setRequestProperty("content-type", "text/plain; charset=utf-8")
                headers.forEach { (k, v) -> connection.setRequestProperty(k, v) }
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val status = connection.responseCode
                val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                    ?.use { it.readBytes().take(8 * 1024 * 1024).toByteArray().toString(Charsets.UTF_8) } ?: ""
                connection.disconnect()
                status to text
            }.getOrNull() ?: continue
            return host to answer
        }
        return null
    }

    /** The computer is only ever looked for in the private network. */
    fun isPrivate(host: String): Boolean {
        val parts = host.split(".").mapNotNull { it.toIntOrNull() }
        if (parts.size != 4) return false
        val (a, b) = parts
        return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
    }
}
