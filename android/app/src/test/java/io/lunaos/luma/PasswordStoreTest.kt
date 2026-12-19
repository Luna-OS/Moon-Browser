package io.lunaos.luma

import io.lunaos.luma.data.PasswordStore
import io.lunaos.luma.data.StoreCipher
import io.lunaos.luma.data.originOf
import java.io.File
import java.nio.file.Files
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PasswordStoreTest {
    private val cipher = object : StoreCipher {
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        override fun encrypt(plain: ByteArray): ByteArray {
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv)) }
            return iv + c.doFinal(plain)
        }
        override fun decrypt(data: ByteArray): ByteArray {
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, data, 0, 12)) }
            return c.doFinal(data, 12, data.size - 12)
        }
    }

    private fun store(dir: File = Files.createTempDirectory("luma-pw").toFile()) = PasswordStore(File(dir, "passwords.json"), cipher)

    @Test
    fun savesPerSiteAndUsername() {
        val s = store()
        s.save("https://moon.example", "luna", "one", now = 1)
        s.save("https://moon.example", "luna", "two", now = 2)
        s.save("https://moon.example", "sol", "three", now = 3)
        assertEquals(2, s.forOrigin("https://moon.example").size)
        assertTrue(s.has("https://moon.example", "luna", "two"))
        assertFalse(s.has("https://moon.example", "luna", "one"))
        // Another site never gets them.
        assertTrue(s.forOrigin("https://evil.example").isEmpty())
        assertTrue(s.forOrigin("https://moon.example.evil.example").isEmpty())
    }

    @Test
    fun importsOnlyNewOnes() {
        val s = store()
        s.save("https://a.example", "x", "old")
        val added = s.import(listOf(Triple("https://a.example", "x", "new"), Triple("https://b.example", "y", "pw")))
        assertEquals(1, added)
        assertTrue(s.has("https://a.example", "x", "old"))
    }

    @Test
    fun writesNothingReadableToDisk() {
        val dir = Files.createTempDirectory("luma-pw").toFile()
        val s = store(dir)
        s.save("https://moon.example", "luna", "very-secret-password")
        s.flush()
        Thread.sleep(800)
        val files = dir.listFiles()!!.filter { it.isFile }
        assertTrue(files.isNotEmpty())
        for (f in files) assertFalse(String(f.readBytes(), Charsets.ISO_8859_1).contains("very-secret-password"))
    }

    @Test
    fun originsAreSchemeAndHost() {
        assertEquals("https://moon.example", originOf("https://moon.example/login?next=/"))
        assertEquals("https://moon.example:8443", originOf("https://Moon.Example:8443/a"))
        assertEquals("https://moon.example", originOf("https://moon.example:443/"))
        assertNull(originOf("javascript:alert(1)"))
        assertNull(originOf("android://com.app/"))
    }
}
