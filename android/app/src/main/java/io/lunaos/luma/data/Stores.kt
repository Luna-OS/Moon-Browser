package io.lunaos.luma.data

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.snapshots.SnapshotStateList
import io.lunaos.luma.core.HideElement
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.text.Normalizer
import java.util.UUID

@Serializable
data class Bookmark(val id: String = UUID.randomUUID().toString(), val title: String, val url: String, val addedAt: Long)

@Serializable
data class ReadingItem(
    val id: String = UUID.randomUUID().toString(),
    val url: String,
    val title: String,
    val excerpt: String = "",
    val addedAt: Long,
    val readAt: Long = 0,
)

@Serializable
data class HistoryEntry(val url: String, val title: String, val visitedAt: Long, val visitCount: Int = 1)

@Serializable
data class SearchEntry(
    val id: String = UUID.randomUUID().toString(),
    val query: String,
    val engine: String,
    val url: String,
    val searchedAt: Long,
)

internal val storeJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }

/** Lower-case words without accents, for searching titles and addresses. */
fun foldText(text: String): String =
    Normalizer.normalize(text.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "")

fun searchTokens(query: String): List<String> = foldText(query).split(Regex("\\s+")).filter { it.isNotEmpty() }

/**
 * A list kept as a JSON file. The list is Compose state on the main thread;
 * changes are written shortly after, off the main thread. `file` null keeps
 * it in memory (tests).
 */
open class JsonListStore<T>(
    private val file: File?,
    private val serializer: KSerializer<T>,
    /** Keeps the file encrypted (see Sealed.kt); null: plain, as in tests. */
    private val cipher: StoreCipher? = null,
) {
    val items: SnapshotStateList<T> = mutableStateListOf()
    /** In order: an older list never lands on a newer one. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private var pending: Job? = null

    init {
        val f = file
        val read = f?.let { SealedFile.read(it, cipher) }
        if (read != null) {
            runCatching { storeJson.decodeFromString(ListSerializer(serializer), read.first) }
                .onSuccess { items.addAll(it) }
            // Still the plain file of before: written encrypted now.
            if (read.second) changed()
        }
    }

    protected fun changed() {
        val f = file ?: return
        val snapshot = items.toList()
        pending?.cancel()
        pending = scope.launch {
            delay(400)
            writeNow(f, snapshot)
        }
    }

    /** Writes at once (when the app goes to the background). */
    fun flush() {
        val f = file ?: return
        pending?.cancel()
        val snapshot = items.toList()
        scope.launch { writeNow(f, snapshot) }
    }

    private fun writeNow(f: File, snapshot: List<T>) {
        runCatching { SealedFile.write(f, storeJson.encodeToString(ListSerializer(serializer), snapshot), cipher) }
    }
}

class BookmarkStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<Bookmark>(file, Bookmark.serializer(), cipher) {
    fun isBookmarked(url: String) = items.any { it.url == url }

    fun toggle(title: String, url: String, now: Long = System.currentTimeMillis()) {
        if (items.removeAll { it.url == url }) onRemoved?.invoke(url)
        else items.add(0, Bookmark(title = title.ifBlank { url }, url = url, addedAt = now))
        changed()
    }

    fun remove(id: String) {
        items.firstOrNull { it.id == id }?.let { onRemoved?.invoke(it.url) }
        items.removeAll { it.id == id }
        changed()
    }

    /** Adds a bookmark unless its address is there already (imports). */
    fun addIfMissing(title: String, url: String, now: Long = System.currentTimeMillis()): Boolean {
        if (items.any { it.url == url }) return false
        items.add(Bookmark(title = title.ifBlank { url }, url = url, addedAt = now))
        changed()
        return true
    }

    /** Told of every bookmark removed by hand (sync's tombstones). */
    var onRemoved: ((String) -> Unit)? = null

    /** The list as sync merged it: known addresses keep their id. */
    fun replaceAll(list: List<Bookmark>) {
        val ids = items.associate { it.url to it.id }
        items.clear()
        items.addAll(list.map { b -> ids[b.url]?.let { b.copy(id = it) } ?: b })
        changed()
    }

    fun rename(id: String, title: String) {
        val i = items.indexOfFirst { it.id == id }
        if (i >= 0) { items[i] = items[i].copy(title = title); changed() }
    }

    fun search(query: String): List<Bookmark> {
        val tokens = searchTokens(query)
        if (tokens.isEmpty()) return items.toList()
        return items.filter { b -> val h = foldText(b.title + " " + b.url); tokens.all { h.contains(it) } }
    }
}

class HistoryStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<HistoryEntry>(file, HistoryEntry.serializer(), cipher) {
    companion object { const val MAX_ENTRIES = 5000 }

    /** A visit: the page moves to the top and counts once more. */
    fun record(url: String, title: String, now: Long = System.currentTimeMillis()) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        val i = items.indexOfFirst { it.url == url }
        val entry = if (i >= 0) {
            val old = items.removeAt(i)
            old.copy(title = title.ifBlank { old.title }, visitedAt = now, visitCount = old.visitCount + 1)
        } else {
            HistoryEntry(url, title, now)
        }
        items.add(0, entry)
        while (items.size > MAX_ENTRIES) items.removeAt(items.size - 1)
        changed()
    }

    fun updateTitle(url: String, title: String) {
        val i = items.indexOfFirst { it.url == url }
        if (i >= 0 && title.isNotBlank() && items[i].title != title) { items[i] = items[i].copy(title = title); changed() }
    }

    fun remove(url: String) { items.removeAll { it.url == url }; changed() }

    /** Removes the visits since the time; null removes all. */
    fun clear(since: Long?) {
        if (since == null) items.clear() else items.removeAll { it.visitedAt >= since }
        changed()
        flush()
    }

    fun search(query: String): List<HistoryEntry> {
        val tokens = searchTokens(query)
        if (tokens.isEmpty()) return items.toList()
        return items.filter { e -> val h = foldText(e.title + " " + e.url); tokens.all { h.contains(it) } }
    }

    /** The most visited sites for the new tab page, one page per host. */
    fun topSites(limit: Int = 8): List<HistoryEntry> {
        val byHost = LinkedHashMap<String, HistoryEntry>()
        for (entry in items.sortedByDescending { it.visitCount }) {
            val host = entry.url.substringAfter("://").substringBefore('/').removePrefix("www.")
            if (host !in byHost) byHost[host] = entry
            if (byHost.size >= limit) break
        }
        return byHost.values.toList()
    }
}

class SearchHistoryStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<SearchEntry>(file, SearchEntry.serializer(), cipher) {
    companion object { const val MAX_ENTRIES = 2000 }

    /** Records a search. The same query again within a minute only moves up. */
    fun record(query: String, engine: String, url: String, now: Long = System.currentTimeMillis()) {
        val text = query.trim()
        if (text.isEmpty() || !url.lowercase().startsWith("http")) return
        val i = items.indexOfFirst { it.query == text }
        if (i >= 0 && now - items[i].searchedAt < 60_000) {
            val entry = items.removeAt(i).copy(searchedAt = now, url = url, engine = engine)
            items.add(0, entry)
        } else {
            items.add(0, SearchEntry(query = text, engine = engine, url = url, searchedAt = now))
            while (items.size > MAX_ENTRIES) items.removeAt(items.size - 1)
        }
        changed()
    }

    fun remove(id: String) { items.removeAll { it.id == id }; changed() }

    fun clear(since: Long?) {
        if (since == null) items.clear() else items.removeAll { it.searchedAt >= since }
        changed()
        flush()
    }

    fun search(query: String): List<SearchEntry> {
        val tokens = searchTokens(query)
        if (tokens.isEmpty()) return items.toList()
        return items.filter { e -> val h = foldText(e.query + " " + e.engine); tokens.all { h.contains(it) } }
    }
}

/** Pages saved for later, newest first. Encrypted like the history. */
class ReadingStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<ReadingItem>(file, ReadingItem.serializer(), cipher) {
    /** Saves a page; one already there moves to the top, unread again. */
    fun add(url: String, title: String, excerpt: String, now: Long = System.currentTimeMillis()) {
        items.removeAll { it.url == url }
        items.add(0, ReadingItem(url = url, title = title.ifBlank { url }.take(500), excerpt = excerpt.take(400), addedAt = now))
        while (items.size > 1000) items.removeAt(items.lastIndex)
        changed()
    }

    fun setRead(id: String, read: Boolean, now: Long = System.currentTimeMillis()) {
        val i = items.indexOfFirst { it.id == id }
        if (i < 0) return
        items[i] = items[i].copy(readAt = if (read) now else 0)
        changed()
    }

    fun remove(id: String) {
        items.firstOrNull { it.id == id }?.let { onRemoved?.invoke(it.url) }
        items.removeAll { it.id == id }
        changed()
    }

    /** Told of every entry removed by hand (sync's tombstones). */
    var onRemoved: ((String) -> Unit)? = null

    /** The list as sync merged it: known addresses keep their id. */
    fun replaceAll(list: List<ReadingItem>) {
        val ids = items.associate { it.url to it.id }
        items.clear()
        items.addAll(list.map { r -> ids[r.url]?.let { r.copy(id = it) } ?: r })
        changed()
    }

    fun contains(url: String) = items.any { it.url == url }
}

/** A part of a website hidden by hand (core/HideElement.kt). */
@Serializable
data class HiddenPart(val site: String, val selector: String)

/** What is hidden on each site; from private tabs only until they are closed. */
class HiddenPartStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<HiddenPart>(file, HiddenPart.serializer(), cipher) {
    private val fromPrivate: SnapshotStateList<HiddenPart> = mutableStateListOf()

    fun on(site: String, private: Boolean): List<String> =
        (if (private) items + fromPrivate else items).filter { it.site == site }.mapNotNull { HideElement.safeSelector(it.selector) }

    /** False when the selector can't be used. */
    fun add(site: String, selector: String?, private: Boolean): Boolean {
        val part = HiddenPart(site, HideElement.safeSelector(selector) ?: return false)
        if (part in items || (private && part in fromPrivate)) return true
        if (private) {
            fromPrivate.add(part)
        } else {
            items.add(part)
            while (items.size > 5000) items.removeAt(0)
            changed()
        }
        return true
    }

    fun clear(site: String, private: Boolean) {
        if (private) fromPrivate.removeAll { it.site == site }
        if (items.removeAll { it.site == site }) changed()
    }

    fun forgetPrivate() = fromPrivate.clear()
}

/** A bookmark or reading list entry removed here, for sync (it doesn't come back). */
@Serializable
data class SyncTombstone(val kind: String, val url: String, val at: Long)

class TombstoneStore(file: File?, cipher: StoreCipher? = null) : JsonListStore<SyncTombstone>(file, SyncTombstone.serializer(), cipher) {
    fun add(kind: String, url: String, now: Long = System.currentTimeMillis()) {
        items.add(SyncTombstone(kind, url, now))
        while (items.size > 5000) items.removeAt(0)
        changed()
    }

    fun of(kind: String) = items.filter { it.kind == kind }

    /** The merged removals from the computer replace these. */
    fun replaceAll(list: List<SyncTombstone>) {
        items.clear()
        items.addAll(list)
        changed()
    }
}
