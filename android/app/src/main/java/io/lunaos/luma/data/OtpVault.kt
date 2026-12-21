package io.lunaos.luma.data

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.lunaos.luma.core.OtpAccount
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * The two-factor accounts, sealed with a Keystore key of their own that
 * only works for a few minutes after the person has unlocked with their
 * fingerprint, face or screen lock: unlike the rest of Luma's data, not even
 * Luma itself can read them without that. The key lives in the phone's
 * secure hardware and never leaves it; AES-256-GCM, a fresh nonce per write.
 *
 * Removing the screen lock destroys the key (Android does that), and the
 * accounts with it — the page says so before anything is added.
 */
object OtpVault {
    private const val ALIAS = "luma-otp"
    private const val UNLOCKED_SECONDS = 300
    private val json = Json { ignoreUnknownKeys = true }
    private val serializer = ListSerializer(OtpAccount.serializer())
    private lateinit var file: File

    /** The accounts while unlocked, null while locked. */
    var accounts by mutableStateOf<List<OtpAccount>?>(null)
        private set

    /** Why the accounts can't be opened any more, if so. */
    var broken by mutableStateOf<String?>(null)
        private set

    private lateinit var indexFile: File
    private var indexCipher: StoreCipher? = null

    fun init(dataDir: File, cipher: StoreCipher?) {
        file = File(dataDir, "otp.bin")
        indexFile = File(dataDir, "otp-index.json")
        indexCipher = cipher
    }

    private fun hash(s: String) = java.security.MessageDigest.getInstance("SHA-256")
        .digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    /**
     * Whether an account may be for the page at `host`, without unlocking:
     * hashes of the accounts' sites and names, sealed with Luma's data key
     * (not the codes' own, which needs the person). Without that key there
     * is no index, and a code field asks every time.
     */
    fun mayHave(host: String): Boolean {
        if (!exists()) return false
        val cipher = indexCipher ?: return true
        val text = SealedFile.read(indexFile, cipher)?.first ?: return true
        val known = text.split('\n').toSet()
        return io.lunaos.luma.core.Otp.pageIndexKeys(host).any { hash(it) in known }
    }

    private fun writeIndex(list: List<OtpAccount>) {
        val cipher = indexCipher ?: return
        val keys = list.flatMap { io.lunaos.luma.core.Otp.indexKeys(it) }.map(::hash).toSet()
        runCatching { SealedFile.write(indexFile, keys.joinToString("\n"), cipher) }
    }

    fun exists() = file.exists()

    private fun key(create: Boolean): SecretKey? {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        if (!create) return null
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            // A new fingerprint mustn't lose the codes; the screen lock still guards them.
            .setInvalidatedByBiometricEnrollment(false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            spec.setUserAuthenticationParameters(
                UNLOCKED_SECONDS,
                KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            )
        } else {
            @Suppress("DEPRECATION")
            spec.setUserAuthenticationValidityDurationSeconds(UNLOCKED_SECONDS)
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(spec.build())
        return generator.generateKey()
    }

    sealed interface Result {
        data object Ok : Result
        /** The person has to unlock first (then try again). */
        data object NeedsUnlock : Result
        data class Failed(val message: String) : Result
    }

    /**
     * Opens the accounts (right after the person unlocked). A vault that
     * doesn't exist yet opens empty; its key is made on the first save.
     */
    fun open(): Result = guarded {
        if (!file.exists()) {
            accounts = emptyList()
            return@guarded Result.Ok
        }
        val data = file.readBytes()
        val k = key(create = false) ?: run {
            broken = "The key of the two-factor codes is gone (the screen lock was removed). They can't be opened any more."
            return@guarded Result.Failed(broken!!)
        }
        val ivSize = data[0].toInt()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, k, GCMParameterSpec(128, data, 1, ivSize))
        val text = String(cipher.doFinal(data, 1 + ivSize, data.size - 1 - ivSize), Charsets.UTF_8)
        accounts = json.decodeFromString(serializer, text)
        if (!indexFile.exists() && !SealedFile.sealed(indexFile).exists()) writeIndex(accounts!!)
        Result.Ok
    }

    /** Replaces the accounts and writes them sealed (needs a recent unlock). */
    fun save(list: List<OtpAccount>): Result = guarded {
        val k = key(create = true)!!
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, k)
        val iv = cipher.iv
        val sealed = byteArrayOf(iv.size.toByte()) + iv + cipher.doFinal(json.encodeToString(serializer, list).toByteArray(Charsets.UTF_8))
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeBytes(sealed)
        if (!tmp.renameTo(file)) return@guarded Result.Failed("The two-factor codes couldn't be saved.")
        accounts = list
        writeIndex(list)
        Result.Ok
    }

    fun lock() {
        accounts = null
    }

    private inline fun guarded(block: () -> Result): Result = try {
        block()
    } catch (_: UserNotAuthenticatedException) {
        Result.NeedsUnlock
    } catch (e: android.security.keystore.KeyPermanentlyInvalidatedException) {
        broken = "The key of the two-factor codes is gone (the screen lock was removed). They can't be opened any more."
        Result.Failed(broken!!)
    } catch (e: IllegalStateException) {
        // No secure screen lock: Android makes no key that needs one.
        Result.Failed("Set a screen lock on this phone first: it is what keeps the codes locked.")
    } catch (e: Exception) {
        Result.Failed(e.message ?: e.javaClass.simpleName)
    }
}
