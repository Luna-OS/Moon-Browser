package io.lunaos.luma

import io.lunaos.luma.core.Otp
import io.lunaos.luma.core.OtpAccount
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OtpTest {
    private val hello = "JBSWY3DPEHPK3PXP"

    @Test
    fun matchesTheRfcValues() {
        val key = "12345678901234567890".toByteArray()
        assertEquals(listOf("755224", "287082", "520489"), listOf(0L, 1L, 9L).map { Otp.hotp(key, it, "SHA1", 6) })
        val sha1 = OtpAccount(secret = Otp.base32Encode(key), digits = 8)
        val sha256 = OtpAccount(secret = Otp.base32Encode("12345678901234567890123456789012".toByteArray()), algorithm = "SHA256", digits = 8)
        val sha512 = OtpAccount(
            secret = Otp.base32Encode("1234567890123456789012345678901234567890123456789012345678901234".toByteArray()),
            algorithm = "SHA512", digits = 8,
        )
        assertEquals("94287082", Otp.totp(sha1, 59_000))
        assertEquals("46119246", Otp.totp(sha256, 59_000))
        assertEquals("90693936", Otp.totp(sha512, 59_000))
        assertEquals("07081804", Otp.totp(sha1, 1_111_111_109_000))
        assertEquals("47863826", Otp.totp(sha512, 20_000_000_000_000))
    }

    @Test
    fun readsOtpauthLinks() {
        val a = Otp.parseOtpauth("otpauth://totp/Example:alice@google.com?secret=$hello&issuer=Example")!!
        assertEquals(listOf("totp", "Example", "alice@google.com", hello, "SHA1", 6, 30), listOf(a.type, a.issuer, a.account, a.secret, a.algorithm, a.digits, a.period))
        val h = Otp.parseOtpauth("otpauth://hotp/ACME%20Co:john?secret=$hello&algorithm=SHA256&digits=8&counter=7")!!
        assertEquals(listOf("hotp", "ACME Co", "SHA256", 8, 7L), listOf(h.type, h.issuer, h.algorithm, h.digits, h.counter))
        assertNull(Otp.parseOtpauth("otpauth://totp/x?secret=AAAA"))
        assertNull(Otp.parseOtpauth("otpauth://totp/x?secret=$hello&digits=5"))
        assertNull(Otp.parseOtpauth("https://example.com/?secret=$hello"))
    }

    @Test
    fun readsGoogleAuthenticatorsExport() {
        // The same export as the computer's test (src/shared/otp.test.ts).
        val list = Otp.parseMigration(
            "otpauth-migration://offline?data=CjYKCkhlbGxvId6tvu8SGUV4YW1wbGU6YWxpY2VAZXhhbXBsZS5jb20aB0V4YW1wbGUgASgBMAIKJQoUAAECAwQFBgcICQoLDA0ODxAREhMSA2JvYhoAIAIoAjABOAUQARgBIAA%3D",
        )!!
        assertEquals(2, list.size)
        assertEquals(listOf("totp", "Example", "alice@example.com", hello, 6), listOf(list[0].type, list[0].issuer, list[0].account, list[0].secret, list[0].digits))
        assertEquals(listOf("hotp", "bob", "SHA256", 8, 5L), listOf(list[1].type, list[1].account, list[1].algorithm, list[1].digits, list[1].counter))
        assertNull(Otp.parseMigration("otpauth-migration://offline?data=CgQKAg"))
    }

    @Test
    fun importsProtonAndAegisExports() {
        val proton = """{"version":1,"entries":[{"id":"1","content":{"uri":"otpauth://totp/Proton:me@proton.me?secret=$hello&issuer=Proton","entry_type":"Totp","name":"me@proton.me"},"note":""}]}"""
        assertEquals("Proton", Otp.import(proton).accounts.single().issuer)
        val aegis = """{"version":1,"db":{"entries":[{"type":"totp","name":"me","issuer":"Aegis","info":{"secret":"$hello","algo":"SHA512","digits":8,"period":60}}]}}"""
        val a = Otp.import(aegis).accounts.single()
        assertEquals(listOf("Aegis", "SHA512", 8, 60), listOf(a.issuer, a.algorithm, a.digits, a.period))
        assertEquals(Otp.ENCRYPTED, Otp.import("""{"version":1,"db":"c2VjcmV0"}""").error)
        assertNotNull(Otp.import("hello").error)
        assertTrue(Otp.import("{not json").error!!.contains("JSON"))
    }

    @Test
    fun matchesOnlyTheSiteOrTheExactName() {
        assertEquals("github.com" to "github", Otp.pageKeys("login.github.com"))
        assertEquals("bbc.co.uk" to "bbc", Otp.pageKeys("www.bbc.co.uk"))
        val gh = OtpAccount(issuer = "GitHub", secret = hello)
        assertTrue(Otp.matches(gh, "github.com"))
        assertTrue(Otp.matches(OtpAccount(issuer = "GitHub, Inc.", secret = hello), "github.com"))
        assertTrue(!Otp.matches(gh, "githubb.com"))
        assertTrue(!Otp.matches(OtpAccount(issuer = "Microsoft", secret = hello), "micro.com"))
        val set = OtpAccount(issuer = "github", site = "github.com", secret = hello)
        assertTrue(Otp.matches(set, "github.com"))
        assertTrue(!Otp.matches(set, "github.evil.com"))
    }
}
