package io.lunaos.luma

import io.lunaos.luma.data.SealedFile
import io.lunaos.luma.data.StoreCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class SealedFileTest {
    /** AES-GCM with a key of its own, standing in for the Keystore's. */
    private class TestCipher(private val key: ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }) : StoreCipher {
        override fun encrypt(plain: ByteArray): ByteArray {
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            return iv + c.doFinal(plain)
        }

        override fun decrypt(data: ByteArray): ByteArray {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, data, 0, 12))
            return c.doFinal(data, 12, data.size - 12)
        }
    }

    private fun dir(): File = Files.createTempDirectory("luma-sealed").toFile()

    @Test
    fun keptEncryptedNeverPlain() {
        val file = File(dir(), "history.json")
        val cipher = TestCipher()
        SealedFile.write(file, """["https://secret.example/diary"]""", cipher)
        assertFalse(file.exists())
        val bytes = SealedFile.sealed(file).readBytes()
        assertFalse(String(bytes, Charsets.ISO_8859_1).contains("secret.example"))
        assertEquals("""["https://secret.example/diary"]""" to false, SealedFile.read(file, cipher))
    }

    @Test
    fun plainFileOfBeforeIsTakenOverThenRemoved() {
        val file = File(dir(), "bookmarks.json")
        file.writeText("""["kept"]""")
        val cipher = TestCipher()
        // Read from the plain file, marked to be written encrypted.
        assertEquals("""["kept"]""" to true, SealedFile.read(file, cipher))
        SealedFile.write(file, """["kept"]""", cipher)
        assertFalse(file.exists())
        assertEquals("""["kept"]""" to false, SealedFile.read(file, cipher))
    }

    @Test
    fun anotherKeysFileIsSetAsideNotLost() {
        val folder = dir()
        val file = File(folder, "session.json")
        SealedFile.write(file, "{}", TestCipher())
        assertNull(SealedFile.read(file, TestCipher()))
        assertTrue(folder.listFiles()!!.any { it.name.contains(".unreadable-") })
    }

    @Test
    fun aBusyKeystoreIsAskedAgain() {
        val file = File(dir(), "session.json")
        val real = TestCipher()
        SealedFile.write(file, "tabs", real)
        var busy = 2
        val slow = object : StoreCipher by real {
            override fun decrypt(data: ByteArray): ByteArray {
                if (busy-- > 0) throw java.security.ProviderException("Keystore busy")
                return real.decrypt(data)
            }
        }
        assertEquals("tabs" to false, SealedFile.read(file, slow))
        assertTrue(SealedFile.sealed(file).exists())
    }

    @Test
    fun writesAtTheSameTimeDontSpoilTheFile() {
        val file = File(dir(), "session.json")
        val cipher = TestCipher()
        val texts = (0 until 8).map { it.toString().repeat(200_000) }
        val threads = texts.map { text -> Thread { repeat(5) { SealedFile.write(file, text, cipher) } } }
        threads.forEach { it.start() }
        threads.forEach { it.join() }
        assertTrue(SealedFile.read(file, cipher)!!.first in texts)
    }

    @Test
    fun withoutCipherItStaysPlain() {
        val file = File(dir(), "searches.json")
        SealedFile.write(file, "[]", null)
        assertTrue(file.exists())
        assertFalse(SealedFile.sealed(file).exists())
        assertEquals("[]" to false, SealedFile.read(file, null))
    }
}
