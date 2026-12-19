package io.lunaos.luma.data

import java.io.File
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer

/** A saved sign-in: the site (scheme and host) and what was typed there. */
@Serializable
data class SavedLogin(
    val id: String = UUID.randomUUID().toString(),
    /** "https://host" (port included where not the usual one). */
    val origin: String,
    val username: String,
    val password: String,
    val createdAt: Long,
    val usedAt: Long = 0,
)

/**
 * Saved passwords, kept encrypted with the Keystore key (Sealed.kt) like
 * the rest; there is no store at all without it (LumaApp). Sites the person
 * said "Never" to are kept apart.
 */
class PasswordStore(file: File, cipher: StoreCipher) : JsonListStore<SavedLogin>(file, SavedLogin.serializer(), cipher) {
    fun forOrigin(origin: String) = items.filter { it.origin == origin }.sortedByDescending { maxOf(it.usedAt, it.createdAt) }

    /** Saves a sign-in; the same username on the same site gets the new password. */
    fun save(origin: String, username: String, password: String, now: Long = System.currentTimeMillis()) {
        val i = items.indexOfFirst { it.origin == origin && it.username == username }
        if (i >= 0) items[i] = items[i].copy(password = password, createdAt = now)
        else items.add(SavedLogin(origin = origin, username = username, password = password, createdAt = now))
        changed()
    }

    fun has(origin: String, username: String, password: String) =
        items.any { it.origin == origin && it.username == username && it.password == password }

    fun used(id: String, now: Long = System.currentTimeMillis()) {
        val i = items.indexOfFirst { it.id == id }
        if (i >= 0) { items[i] = items[i].copy(usedAt = now); changed() }
    }

    fun remove(id: String) {
        items.removeAll { it.id == id }
        changed()
    }

    /** Imported sign-ins: new ones added, known ones left as they are. Returns how many were added. */
    fun import(logins: List<Triple<String, String, String>>, now: Long = System.currentTimeMillis()): Int {
        var added = 0
        for ((origin, username, password) in logins) {
            if (items.any { it.origin == origin && it.username == username }) continue
            items.add(SavedLogin(origin = origin, username = username, password = password, createdAt = now))
            added++
        }
        if (added > 0) changed()
        return added
    }

    fun search(query: String): List<SavedLogin> {
        val tokens = searchTokens(query)
        return items.filter { l -> tokens.all { foldText(l.origin).contains(it) || foldText(l.username).contains(it) } }
            .sortedBy { it.origin }
    }
}

/** Sites the person said "Never save" for. Encrypted too: the list tells where they have accounts. */
class NeverSaveStore(file: File, cipher: StoreCipher) : JsonListStore<String>(file, String.serializer(), cipher) {
    fun has(origin: String) = origin in items
    fun add(origin: String) { if (origin !in items) { items.add(origin); changed() } }
}

/** "https://host[:port]" for an address, or null for anything that isn't the web. */
fun originOf(url: String): String? {
    val u = runCatching { java.net.URI(url) }.getOrNull() ?: return null
    val scheme = u.scheme?.lowercase() ?: return null
    if (scheme != "https" && scheme != "http") return null
    val host = u.host?.lowercase() ?: return null
    val port = if (u.port == -1 || (scheme == "https" && u.port == 443) || (scheme == "http" && u.port == 80)) "" else ":${u.port}"
    return "$scheme://$host$port"
}
