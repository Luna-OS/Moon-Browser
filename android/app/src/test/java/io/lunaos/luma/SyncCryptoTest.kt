package io.lunaos.luma

import io.lunaos.luma.sync.SyncCrypto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same results as the computer's Node code (vectors made with node:crypto). */
class SyncCryptoTest {
    @Test
    fun hkdfAsOnTheComputer() {
        val key = SyncCrypto.hkdf(ByteArray(32) { 1 }, ByteArray(32) { 2 }, "luma-sync-v1".toByteArray(), 32)
        assertEquals("LhSFlv_qb6Bb9vzfMvjTB0ofFQRkxTJpRgoul9JC0VI", SyncCrypto.b64u(key))
    }

    @Test
    fun opensWhatTheComputerSealed() {
        val sealed = "CQkJCQkJCQkJCQkJPCcIIQYqbMNnNm3Ci0b7zVyn7PHSnK5DmkCmV4mEgaI"
        val key = ByteArray(32) { 7 }
        assertEquals("{\"hello\":\"moon\"}", SyncCrypto.open(key, "phone-12345678", "to-phone", sealed))
        // Another direction, device or key: refused.
        assertNull(SyncCrypto.open(key, "phone-12345678", "to-computer", sealed))
        assertNull(SyncCrypto.open(key, "phone-99999999", "to-phone", sealed))
        assertNull(SyncCrypto.open(ByteArray(32) { 8 }, "phone-12345678", "to-phone", sealed))
    }

    @Test
    fun sealsSoThatOnlyThePairOpens() {
        val key = ByteArray(32) { 3 }
        val sealed = SyncCrypto.seal(key, "phone-12345678", "to-computer", "secret bookmarks")
        assertFalse(String(SyncCrypto.unb64u(sealed), Charsets.ISO_8859_1).contains("secret"))
        assertEquals("secret bookmarks", SyncCrypto.open(key, "phone-12345678", "to-computer", sealed))
        val bytes = SyncCrypto.unb64u(sealed)
        bytes[bytes.size - 1] = (bytes[bytes.size - 1].toInt() xor 1).toByte()
        assertNull(SyncCrypto.open(key, "phone-12345678", "to-computer", SyncCrypto.b64u(bytes)))
    }

    @Test
    fun bothSidesWorkOutTheSameKey() {
        val a = SyncCrypto.newKeyPair()
        val b = SyncCrypto.newKeyPair()
        val secret = ByteArray(32) { 5 }
        val ab = SyncCrypto.pairKey(a, SyncCrypto.publicBytes(b), secret)
        val ba = SyncCrypto.pairKey(b, SyncCrypto.publicBytes(a), secret)
        assertTrue(SyncCrypto.sameBytes(ab, ba))
        assertEquals(65, SyncCrypto.publicBytes(a).size)
    }
}
