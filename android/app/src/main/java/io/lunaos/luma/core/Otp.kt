package io.lunaos.luma.core

import java.nio.ByteBuffer
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * Two-factor codes (TOTP, RFC 6238; HOTP, RFC 4226) and the accounts other
 * apps hand over: otpauth:// links (any setup QR code), Google
 * Authenticator's export (otpauth-migration://, protobuf in a QR code) and
 * the JSON exports of Proton Authenticator and Aegis. The same rules as the
 * computer's src/shared/otp.ts.
 */
@Serializable
data class OtpAccount(
    val id: String = java.util.UUID.randomUUID().toString(),
    val type: String = "totp",
    val issuer: String = "",
    val account: String = "",
    /** Base32, upper case, no padding. */
    val secret: String,
    val algorithm: String = "SHA1",
    val digits: Int = 6,
    val period: Int = 30,
    val counter: Long = 0,
    /** The site it was set up on ("github.com"), when known. */
    val site: String = "",
)

object Otp {
    private const val BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    fun base32Decode(text: String): ByteArray? {
        val clean = text.uppercase().replace(Regex("[\\s=-]"), "")
        if (clean.isEmpty() || clean.any { it !in BASE32 }) return null
        val out = java.io.ByteArrayOutputStream()
        var bits = 0
        var value = 0
        for (c in clean) {
            value = (value shl 5) or BASE32.indexOf(c)
            bits += 5
            if (bits >= 8) {
                out.write((value ushr (bits - 8)) and 0xff)
                bits -= 8
            }
        }
        return out.toByteArray()
    }

    fun base32Encode(bytes: ByteArray): String {
        val sb = StringBuilder()
        var bits = 0
        var value = 0
        for (b in bytes) {
            value = (value shl 8) or (b.toInt() and 0xff)
            bits += 8
            while (bits >= 5) {
                sb.append(BASE32[(value ushr (bits - 5)) and 31])
                bits -= 5
            }
        }
        if (bits > 0) sb.append(BASE32[(value shl (5 - bits)) and 31])
        return sb.toString()
    }

    fun hotp(secret: ByteArray, counter: Long, algorithm: String, digits: Int): String {
        val name = "Hmac" + algorithm.uppercase()
        val mac = Mac.getInstance(name).apply { init(SecretKeySpec(secret, name)) }
        val hash = mac.doFinal(ByteBuffer.allocate(8).putLong(counter).array())
        val offset = hash.last().toInt() and 0x0f
        val bin = ((hash[offset].toInt() and 0x7f) shl 24) or
            ((hash[offset + 1].toInt() and 0xff) shl 16) or
            ((hash[offset + 2].toInt() and 0xff) shl 8) or
            (hash[offset + 3].toInt() and 0xff)
        var mod = 1L
        repeat(digits) { mod *= 10 }
        return (bin % mod).toString().padStart(digits, '0')
    }

    fun totp(a: OtpAccount, timeMillis: Long): String =
        hotp(base32Decode(a.secret) ?: ByteArray(0), timeMillis / 1000 / a.period, a.algorithm, a.digits)

    private fun label(s: String?) = (s ?: "").filter { !it.isISOControl() }.trim().take(200)

    /** Checks and tidies an account; null when it can't make codes. */
    fun make(
        type: String? = "totp", issuer: String? = "", account: String? = "", secret: String?,
        algorithm: String? = "SHA1", digits: Int? = 6, period: Int? = 30, counter: Long? = 0,
    ): OtpAccount? {
        val t = (type ?: "totp").lowercase()
        if (t != "totp" && t != "hotp") return null
        val bytes = secret?.let(::base32Decode) ?: return null
        if (bytes.size < 10 || bytes.size > 128) return null
        val alg = (algorithm ?: "SHA1").uppercase().replace("-", "")
        if (alg !in setOf("SHA1", "SHA256", "SHA512")) return null
        val d = digits ?: 6
        val p = period ?: 30
        val c = counter ?: 0
        if (d !in 6..8 || p !in 5..3600 || c < 0) return null
        return OtpAccount(type = t, issuer = label(issuer), account = label(account), secret = base32Encode(bytes), algorithm = alg, digits = d, period = p, counter = c)
    }

    /** scheme://host/path?query, decoded (otpauth links aren't always valid URIs: spaces). */
    private class Link(val scheme: String, val host: String, val path: String, val query: Map<String, String>) {
        fun getQueryParameter(k: String) = query[k]
    }

    private fun decode(s: String) = runCatching { java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrNull()

    private fun link(text: String): Link? {
        val t = text.trim()
        val sep = t.indexOf("://")
        if (sep <= 0) return null
        val rest = t.substring(sep + 3)
        val q = rest.indexOf('?')
        val head = if (q >= 0) rest.substring(0, q) else rest
        val slash = head.indexOf('/')
        val query = HashMap<String, String>()
        if (q >= 0) for (pair in rest.substring(q + 1).split('&')) {
            val eq = pair.indexOf('=')
            val k = decode(if (eq >= 0) pair.substring(0, eq) else pair) ?: return null
            val v = decode(if (eq >= 0) pair.substring(eq + 1) else "") ?: return null
            query.putIfAbsent(k, v)
        }
        return Link(
            t.substring(0, sep).lowercase(),
            (if (slash >= 0) head.substring(0, slash) else head).lowercase(),
            decode(if (slash >= 0) head.substring(slash + 1) else "") ?: return null,
            query,
        )
    }

    /** One otpauth://totp/Issuer:name?secret=…&issuer=… link. */
    fun parseOtpauth(uri: String): OtpAccount? {
        val u = link(uri) ?: return null
        if (u.scheme != "otpauth") return null
        val name = u.path
        val colon = name.indexOf(':')
        val fromLabel = if (colon >= 0) name.substring(0, colon) else ""
        val account = if (colon >= 0) name.substring(colon + 1) else name
        return make(
            type = u.host,
            issuer = u.getQueryParameter("issuer")?.ifEmpty { null } ?: fromLabel,
            account = account,
            secret = u.getQueryParameter("secret"),
            algorithm = u.getQueryParameter("algorithm") ?: "SHA1",
            digits = u.getQueryParameter("digits")?.let { it.toIntOrNull() ?: -1 } ?: 6,
            period = u.getQueryParameter("period")?.let { it.toIntOrNull() ?: -1 } ?: 30,
            counter = u.getQueryParameter("counter")?.let { it.toLongOrNull() ?: -1 } ?: 0,
        )
    }

    /** The fields of one protobuf message: number → values (Long or ByteArray). */
    private fun proto(buf: ByteArray): Map<Int, List<Any>>? {
        val fields = HashMap<Int, MutableList<Any>>()
        var i = 0
        fun varint(): Long? {
            var result = 0L
            var shift = 0
            while (shift < 64) {
                if (i >= buf.size) return null
                val b = buf[i++].toInt() and 0xff
                result = result or ((b and 0x7f).toLong() shl shift)
                if (b and 0x80 == 0) return result
                shift += 7
            }
            return null
        }
        while (i < buf.size) {
            val key = varint() ?: return null
            val field = (key ushr 3).toInt()
            when ((key and 7).toInt()) {
                0 -> fields.getOrPut(field) { mutableListOf() }.add(varint() ?: return null)
                2 -> {
                    val len = varint() ?: return null
                    if (len < 0 || i + len > buf.size) return null
                    fields.getOrPut(field) { mutableListOf() }.add(buf.copyOfRange(i, i + len.toInt()))
                    i += len.toInt()
                }
                1 -> i += 8
                5 -> i += 4
                else -> return null
            }
            if (i > buf.size) return null
        }
        return fields
    }

    /** otpauth-migration://offline?data=… — every account in it. */
    fun parseMigration(uri: String): List<OtpAccount>? {
        val u = link(uri) ?: return null
        if (u.scheme != "otpauth-migration") return null
        val data = u.getQueryParameter("data")?.replace(" ", "+") ?: return null
        val bytes = runCatching { Base64.getDecoder().decode(data.replace('-', '+').replace('_', '/')) }.getOrNull() ?: return null
        val payload = proto(bytes) ?: return null
        return (payload[1] ?: emptyList()).mapNotNull { raw ->
            val p = proto(raw as? ByteArray ?: return@mapNotNull null) ?: return@mapNotNull null
            val secret = p[1]?.firstOrNull() as? ByteArray ?: return@mapNotNull null
            val text = { n: Int -> (p[n]?.firstOrNull() as? ByteArray)?.toString(Charsets.UTF_8) ?: "" }
            val issuer = text(3)
            var name = text(2)
            if (issuer.isNotEmpty() && name.startsWith("$issuer:")) name = name.substring(issuer.length + 1)
            val alg = when ((p[4]?.firstOrNull() as? Long) ?: 1L) { 2L -> "SHA256"; 3L -> "SHA512"; else -> "SHA1" }
            make(
                type = if ((p[6]?.firstOrNull() as? Long) == 1L) "hotp" else "totp",
                issuer = issuer,
                account = name,
                secret = base32Encode(secret),
                algorithm = alg,
                digits = if ((p[5]?.firstOrNull() as? Long) == 2L) 8 else 6,
                counter = (p[7]?.firstOrNull() as? Long) ?: 0,
            )
        }
    }

    private fun links(e: JsonElement, out: MutableList<String>, depth: Int = 0) {
        if (depth > 8 || out.size > 5000) return
        when (e) {
            is JsonPrimitive -> e.contentOrNull?.takeIf { e.isString && it.startsWith("otpauth://") }?.let(out::add)
            is JsonArray -> e.forEach { links(it, out, depth + 1) }
            is JsonObject -> e.values.forEach { links(it, out, depth + 1) }
        }
    }

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.int(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull?.toIntOrNull()

    // ── Which site an account is for (as src/shared/otp.ts) ──

    /** "GitHub, Inc." → "github". */
    fun issuerKey(issuer: String): String =
        java.text.Normalizer.normalize(issuer.lowercase(), java.text.Normalizer.Form.NFKD)
            .replace(Regex("[,.]?\\s*(inc|llc|ltd|gmbh|ag|corp|corporation|co)\\.?$"), "")
            .replace(Regex("\\.(com|net|org|io|de|app)$"), "")
            .replace(Regex("[^a-z0-9]"), "")

    private val TWO_PART = setOf("co", "com", "org", "net", "ac", "gov", "edu", "ne", "or", "gv")

    /** The site ("github.com", "bbc.co.uk") and its name ("github") of a host. */
    fun pageKeys(host: String): Pair<String, String>? {
        val labels = host.lowercase().trimEnd('.').split('.').filter { it.isNotEmpty() }
        if (labels.isEmpty()) return null
        if (labels.size == 1) return labels[0] to issuerKey(labels[0])
        val twoPart = labels.size >= 3 && labels[labels.size - 1].length == 2 && labels[labels.size - 2] in TWO_PART
        val take = if (twoPart) 3 else 2
        val site = labels.takeLast(take).joinToString(".")
        return site to issuerKey(labels[labels.size - take])
    }

    /** Whether an account is for the page at `host`: its site, or exactly its issuer's name. */
    fun matches(a: OtpAccount, host: String): Boolean {
        val (site, name) = pageKeys(host) ?: return false
        if (a.site.isNotEmpty()) return a.site == site
        val issuer = issuerKey(a.issuer)
        return issuer.isNotEmpty() && issuer == name
    }

    /** The keys an index keeps for an account (hashed), to tell a page while locked. */
    fun indexKeys(a: OtpAccount): List<String> = buildList {
        if (a.site.isNotEmpty()) add("site:${a.site}")
        issuerKey(a.issuer).takeIf { it.isNotEmpty() }?.let { add("name:$it") }
    }

    fun pageIndexKeys(host: String): List<String> {
        val (site, name) = pageKeys(host) ?: return emptyList()
        return listOf("site:$site", "name:$name")
    }

    class Imported(val accounts: List<OtpAccount>, val error: String? = null)

    const val ENCRYPTED = "This export is encrypted with a password. Export again without a password, import it, then delete the file."

    /** A pasted, scanned or picked text: link(s), Google's export, or a Proton / Aegis JSON export. */
    fun import(input: String): Imported {
        val s = input.trim().removePrefix("\uFEFF")
        if (s.isEmpty()) return Imported(emptyList(), "Nothing to import.")
        if (s.startsWith("{") || s.startsWith("[")) {
            val json = runCatching { Json.parseToJsonElement(s) }.getOrNull()
                ?: return Imported(emptyList(), "This file isn't readable JSON.")
            val obj = json as? JsonObject
            val db = obj?.get("db")
            if (db is JsonPrimitive) return Imported(emptyList(), ENCRYPTED)
            val aegis = ((db as? JsonObject)?.get("entries") as? JsonArray)?.mapNotNull { e ->
                val o = e as? JsonObject ?: return@mapNotNull null
                val info = o["info"] as? JsonObject ?: return@mapNotNull null
                make(o.str("type"), o.str("issuer"), o.str("name"), info.str("secret"), info.str("algo"), info.int("digits"), info.int("period"), info.str("counter")?.toLongOrNull())
            }
            if (!aegis.isNullOrEmpty()) return Imported(aegis)
            val found = mutableListOf<String>()
            links(json, found)
            val accounts = found.mapNotNull(::parseOtpauth)
            if (accounts.isNotEmpty()) return Imported(accounts)
            if (obj?.get("encrypted")?.jsonPrimitive?.contentOrNull == "true" || (obj?.containsKey("salt") == true && obj.containsKey("content")))
                return Imported(emptyList(), ENCRYPTED)
            return Imported(emptyList(), "No two-factor accounts found in this file.")
        }
        val accounts = s.split(Regex("\\s+")).flatMap { line ->
            when {
                line.startsWith("otpauth-migration:") -> parseMigration(line) ?: emptyList()
                line.startsWith("otpauth:") -> listOfNotNull(parseOtpauth(line))
                else -> emptyList()
            }
        }
        return if (accounts.isNotEmpty()) Imported(accounts)
        else Imported(emptyList(), "No two-factor account found — expected an otpauth:// link.")
    }
}
