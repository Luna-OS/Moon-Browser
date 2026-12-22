package io.lunaos.luma.core

import java.nio.ByteBuffer
import java.security.SecureRandom
import java.text.Normalizer
import java.time.Instant
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * The encrypted two-factor backup (.luma2fa), the same file as on the
 * computer (src/main/authenticator.ts): the accounts sealed with
 * AES-256-GCM under a key that scrypt makes from the passphrase. Passkeys in
 * a backup from the computer stay on computers: Android keeps its own.
 */
object OtpBackup {
    const val MIN_PASSPHRASE = 8
    private const val FORMAT = "luma-two-factor-backup"
    private const val CHECK = "luma-authenticator-v1"
    private const val N = 1 shl 17

    class Opened(val accounts: List<OtpAccount>, val passkeys: Int)

    class Failed(message: String) : Exception(message)

    fun looksLikeOne(text: String) = text.length < 16 shl 20 && text.trimStart().startsWith("{") && "\"$FORMAT\"" in text

    private val json = Json { ignoreUnknownKeys = true }

    private fun JsonObject.text(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.number(k: String) = text(k)?.toIntOrNull()

    private fun key(passphrase: String, salt: ByteArray, n: Int, memory: (Int) -> ByteBuffer) = SecretKeySpec(
        Scrypt.derive(Normalizer.normalize(passphrase, Normalizer.Form.NFC).toByteArray(), salt, n, 8, 1, 32, memory),
        "AES",
    )

    /** nonce (12) ‖ tag (16) ‖ ciphertext, as the computer writes it. */
    private fun open(key: SecretKeySpec, sealed: String): String {
        val raw = Base64.getDecoder().decode(sealed)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, raw, 0, 12))
        cipher.update(raw, 28, raw.size - 28)
        return String(cipher.doFinal(raw, 12, 16), Charsets.UTF_8)
    }

    private fun seal(key: SecretKeySpec, text: String): String {
        val nonce = ByteArray(12).also(SecureRandom()::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, nonce))
        val out = cipher.doFinal(text.toByteArray(Charsets.UTF_8))
        val body = out.size - 16
        return Base64.getEncoder().encodeToString(nonce + out.copyOfRange(body, out.size) + out.copyOf(body))
    }

    /** Opens a backup; throws Failed with words for the person. Slow on purpose: not on the main thread. */
    fun read(text: String, passphrase: String, memory: (Int) -> ByteBuffer): Opened {
        val notOne = Failed("This isn't a Luma backup.")
        val o = runCatching { json.parseToJsonElement(text) as JsonObject }.getOrNull() ?: throw notOne
        val kdf = o["kdf"] as? JsonObject
        val n = kdf?.number("N") ?: 0
        val sane = n in (1 shl 14)..(1 shl 18) && n and (n - 1) == 0 && kdf?.number("r") == 8 && kdf.number("p") == 1
        if (o.text("format") != FORMAT || !sane) throw notOne
        val salt = runCatching { Base64.getDecoder().decode(o.text("salt")) }.getOrNull() ?: throw notOne
        val key = key(passphrase, salt, n, memory)
        val data = runCatching {
            check(open(key, o.text("check")!!) == CHECK)
            json.parseToJsonElement(open(key, o.text("data")!!))
        }.getOrNull() ?: throw Failed("Wrong passphrase for this backup.")
        val list: JsonElement = (data as? JsonObject)?.get("accounts") ?: data
        val accounts = (list as? JsonArray).orEmpty().mapNotNull { e ->
            val a = e as? JsonObject ?: return@mapNotNull null
            Otp.make(
                a.text("type"), a.text("issuer"), a.text("account"), a.text("secret"), a.text("algorithm"),
                a.number("digits"), a.number("period"), a.text("counter")?.toLongOrNull(),
            )?.copy(site = a.text("site").orEmpty())
        }
        return Opened(accounts, ((data as? JsonObject)?.get("passkeys") as? JsonArray)?.size ?: 0)
    }

    fun write(accounts: List<OtpAccount>, passphrase: String, memory: (Int) -> ByteBuffer): String {
        require(passphrase.length >= MIN_PASSPHRASE)
        val salt = ByteArray(32).also(SecureRandom()::nextBytes)
        val key = key(passphrase, salt, N, memory)
        val payload = buildJsonObject {
            put("accounts", buildJsonArray {
                for (a in accounts) add(buildJsonObject {
                    put("id", a.id); put("type", a.type); put("issuer", a.issuer); put("account", a.account)
                    put("secret", a.secret); put("algorithm", a.algorithm); put("digits", a.digits)
                    put("period", a.period); put("counter", a.counter)
                    if (a.site.isNotEmpty()) put("site", a.site)
                })
            })
            put("passkeys", JsonArray(emptyList()))
        }
        return buildJsonObject {
            put("format", FORMAT); put("version", 1); put("created", Instant.now().toString())
            put("salt", Base64.getEncoder().encodeToString(salt))
            put("kdf", buildJsonObject { put("N", N); put("r", 8); put("p", 1) })
            put("check", seal(key, CHECK)); put("data", seal(key, payload.toString()))
        }.toString()
    }
}
