package io.lunaos.luma.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileOutputStream
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypts what Luma writes about the person (history, bookmarks, open tabs). */
interface StoreCipher {
    fun encrypt(plain: ByteArray): ByteArray
    fun decrypt(data: ByteArray): ByteArray
}

/**
 * AES-256-GCM with a key that lives in the Android Keystore (in the secure
 * hardware where the phone has it): the key never leaves it, so a copy of
 * Luma's files, a backup or another app can't read them. Each write gets a
 * fresh nonce, stored in front of the ciphertext; GCM's tag notices any
 * change to the file.
 */
class KeystoreCipher(private val alias: String = "luma-data") : StoreCipher {
    private val key: SecretKey = loadOrCreate()

    private fun loadOrCreate(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    override fun encrypt(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        return byteArrayOf(iv.size.toByte()) + iv + cipher.doFinal(plain)
    }

    override fun decrypt(data: ByteArray): ByteArray {
        val ivSize = data[0].toInt()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, data, 1, ivSize))
        return cipher.doFinal(data, 1 + ivSize, data.size - 1 - ivSize)
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}

/**
 * A file kept encrypted next to where its plain version was: `name.enc`.
 * A plain file from before is read once and replaced by the encrypted one
 * at the next write. Without a cipher (a phone whose Keystore fails) it
 * stays plain, as before.
 */
object SealedFile {
    private const val TRIES = 4
    private const val WAIT = 150L

    fun sealed(file: File) = File(file.path + ".enc")

    /** The text, and whether it still came from the plain file (to be encrypted). */
    fun read(file: File, cipher: StoreCipher?): Pair<String, Boolean>? {
        val enc = sealed(file)
        if (cipher != null && enc.exists()) {
            // The Keystore may be busy for a moment, right after an update or
            // a restart of the phone: asked again before giving up.
            repeat(TRIES) { attempt ->
                val text = runCatching { String(cipher.decrypt(enc.readBytes()), Charsets.UTF_8) }
                text.onSuccess { return it to false }
                if (text.exceptionOrNull() is AEADBadTagException) return@repeat
                if (attempt < TRIES - 1) Thread.sleep(WAIT)
            }
            // Another key wrote it (the app's data was moved): kept aside, never overwritten.
            enc.renameTo(File(enc.path + ".unreadable-" + System.currentTimeMillis()))
        }
        if (file.exists()) return runCatching { file.readText() }.getOrNull()?.let { it to (cipher != null) }
        return null
    }

    /** One write at a time: two at once would share the temporary file and spoil it. */
    @Synchronized
    fun write(file: File, text: String, cipher: StoreCipher?) {
        file.parentFile?.mkdirs()
        val plain = text.toByteArray(Charsets.UTF_8)
        if (cipher == null) {
            replace(file, plain)
            return
        }
        if (replace(sealed(file), cipher.encrypt(plain))) file.delete()
    }

    /** Puts `bytes` in place of the file once they are on the disk for good (a phone may run out of power). */
    private fun replace(file: File, bytes: ByteArray): Boolean {
        val tmp = File(file.parentFile, file.name + ".tmp")
        FileOutputStream(tmp).use {
            it.write(bytes)
            it.fd.sync()
        }
        return tmp.renameTo(file)
    }

    @Synchronized
    fun delete(file: File) {
        file.delete()
        sealed(file).delete()
    }
}
