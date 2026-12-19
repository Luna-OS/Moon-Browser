package io.lunaos.luma.sync

import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Sync's cryptography, the same as on the computer (src/main/sync-crypto.ts):
 * the pair's key from ECDH P-256 and HKDF-SHA256 salted with the QR code's
 * one-time secret; messages in AES-256-GCM with a fresh 96-bit nonce, the
 * device and direction as associated data; "nonce · tag · ciphertext" as
 * base64url.
 */
object SyncCrypto {
    private const val INFO = "luma-sync-v1"
    private val random = SecureRandom()

    fun b64u(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    fun unb64u(text: String): ByteArray = Base64.getUrlDecoder().decode(text)

    fun newKeyPair(): KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()

    /** The public key as an uncompressed point (0x04 · x · y), as Node writes it. */
    fun publicBytes(pair: KeyPair): ByteArray {
        val w = (pair.public as ECPublicKey).w
        return byteArrayOf(4) + fixed(w.affineX) + fixed(w.affineY)
    }

    private fun fixed(n: BigInteger): ByteArray {
        val raw = n.toByteArray()
        return when {
            raw.size == 32 -> raw
            raw.size > 32 -> raw.copyOfRange(raw.size - 32, raw.size)
            else -> ByteArray(32 - raw.size) + raw
        }
    }

    /** The pair's key: ECDH with the computer's public key, then HKDF with the secret. */
    fun pairKey(own: KeyPair, otherPublic: ByteArray, secret: ByteArray): ByteArray {
        require(otherPublic.size == 65 && otherPublic[0] == 4.toByte()) { "not a P-256 point" }
        val params = (own.public as ECPublicKey).params
        val point = ECPoint(BigInteger(1, otherPublic.copyOfRange(1, 33)), BigInteger(1, otherPublic.copyOfRange(33, 65)))
        val other = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, params))
        val agreement = KeyAgreement.getInstance("ECDH").apply { init(own.private); doPhase(other, true) }
        return hkdf(agreement.generateSecret(), secret, INFO.toByteArray(), 32)
    }

    fun hmac(key: ByteArray, text: String): ByteArray =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(text.toByteArray())

    /** HKDF-SHA256 (RFC 5869), as Node's hkdfSync. */
    fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        val prk = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(salt, "HmacSHA256")) }.doFinal(ikm)
        val out = ArrayList<Byte>()
        var block = ByteArray(0)
        var counter = 1
        while (out.size < length) {
            val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(prk, "HmacSHA256")) }
            block = mac.doFinal(block + info + byteArrayOf(counter.toByte()))
            out.addAll(block.toList())
            counter++
        }
        return out.take(length).toByteArray()
    }

    fun sameBytes(a: ByteArray, b: ByteArray) = MessageDigest.isEqual(a, b)

    private fun aad(deviceId: String, direction: String) = "$INFO|$deviceId|$direction".toByteArray()

    fun seal(key: ByteArray, deviceId: String, direction: String, text: String): String {
        val nonce = ByteArray(12).also { random.nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad(deviceId, direction))
        val out = cipher.doFinal(text.toByteArray(Charsets.UTF_8))
        // Java gives ciphertext · tag; the wire has nonce · tag · ciphertext.
        val body = out.copyOfRange(0, out.size - 16)
        val tag = out.copyOfRange(out.size - 16, out.size)
        return b64u(nonce + tag + body)
    }

    /** The plain text, or null for anything this pair didn't seal for this direction. */
    fun open(key: ByteArray, deviceId: String, direction: String, sealed: String): String? = runCatching {
        val data = unb64u(sealed.trim())
        if (data.size < 28) return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, data, 0, 12))
        cipher.updateAAD(aad(deviceId, direction))
        String(cipher.doFinal(data.copyOfRange(28, data.size) + data.copyOfRange(12, 28)), Charsets.UTF_8)
    }.getOrNull()
}
