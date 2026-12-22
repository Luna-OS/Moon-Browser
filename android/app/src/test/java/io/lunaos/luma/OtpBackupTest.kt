package io.lunaos.luma

import io.lunaos.luma.core.OtpAccount
import io.lunaos.luma.core.OtpBackup
import io.lunaos.luma.core.Scrypt
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class OtpBackupTest {
    private val heap = { bytes: Int -> ByteBuffer.allocateDirect(bytes) }
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test
    fun matchesTheRfcValues() {
        assertEquals(
            "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906",
            hex(Scrypt.derive(ByteArray(0), ByteArray(0), 16, 1, 1, 64, heap)),
        )
        assertEquals(
            "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640",
            hex(Scrypt.derive("password".toByteArray(), "NaCl".toByteArray(), 1024, 8, 16, 64, heap)),
        )
    }

    /** Sealed by Node's crypto the way the computer does it. */
    private val fromComputer = """{"format":"luma-two-factor-backup","version":1,"salt":"BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=","kdf":{"N":16384,"r":8,"p":1},"check":"a4eRu7gNYTkNYPh4xxdC3aITY7gsCqVHZGswrNzVwRgAhN6NrhhGz0lOWLVpmtL/yQ==","data":"U+Kq0a6keoaKhHnJ6zMAYwB/yiXRf04rpi+Zqbl5h6dsZK+sH8L9PN5JF2KVv0l/jo+rSH7zaxzs6A21zgh1bXHT20u5I4C5XlVTyO/EvD9m26LUj2NsZgWq2itc9weTkdn7d2ZEWIgCaZJWpv25AngTWfL/ZMtcuYmTlDmBjI5y7Dx27tuAx7gSzD37MBrHnvUd41Xo4sLdX8KPDYRd1jDI+2PP2T0BBw9x20dCXRidxlUDdUrGk5Z6NApFNjUQ2s1wi0Z891ZolS4piJJRy7wqoqXYPRXehVAHZtIORTpiLud5dfOWbhxsiW4+SvBeykVu/A=="}"""

    @Test
    fun opensABackupFromTheComputer() {
        val o = OtpBackup.read(fromComputer, "mond über dem see", heap)
        val a = o.accounts.single()
        assertEquals(listOf("totp", "Mondbank", "luna", "JBSWY3DPEHPK3PXP", "SHA256", 8, 60, "bank.example"), listOf(a.type, a.issuer, a.account, a.secret, a.algorithm, a.digits, a.period, a.site))
        assertEquals(1, o.passkeys)
        assertEquals("Wrong passphrase for this backup.", assertThrows(OtpBackup.Failed::class.java) { OtpBackup.read(fromComputer, "falsch", heap) }.message)
        for (text in listOf("", "{}", "[1]", fromComputer.replace("16384", "1073741824")))
            assertEquals("This isn't a Luma backup.", assertThrows(OtpBackup.Failed::class.java) { OtpBackup.read(text, "x", heap) }.message)
    }

    @Test
    fun writesWhatItCanOpenAgain() {
        val account = OtpAccount(issuer = "GitHub", account = "luna", secret = "JBSWY3DPEHPK3PXP", type = "hotp", counter = 7, site = "github.com")
        val text = OtpBackup.write(listOf(account), "moon over the lake", heap)
        assertFalse(text.contains("JBSWY3DP") || text.contains("GitHub"))
        val back = OtpBackup.read(text, "moon over the lake", heap).accounts.single()
        assertEquals(account, back.copy(id = account.id))
        assertTrue(OtpBackup.looksLikeOne(text) && OtpBackup.looksLikeOne(fromComputer))
        assertFalse(OtpBackup.looksLikeOne("otpauth://totp/x?secret=a"))
    }
}
