package io.lunaos.luma.core

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.IntBuffer
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * scrypt (RFC 7914), which turns the passphrase of a two-factor backup into
 * its key. It needs 128 · N · r bytes of memory on purpose (128 MB for
 * Luma's backups), so the caller says where that lives: more than an app's
 * Java heap may hold (OtpBackup keeps it in shared memory).
 */
object Scrypt {
    fun derive(password: ByteArray, salt: ByteArray, n: Int, r: Int, p: Int, length: Int, memory: (bytes: Int) -> ByteBuffer): ByteArray {
        require(n > 1 && n and (n - 1) == 0 && r in 1..32 && p in 1..16)
        val block = 128 * r
        val b = pbkdf2(password, salt, p * block)
        val v = memory(n * block).order(ByteOrder.nativeOrder()).asIntBuffer()
        for (i in 0 until p) mix(b, i * block, n, r, v)
        return pbkdf2(password, b, length)
    }

    /** PBKDF2-HMAC-SHA256 with one round, all scrypt asks for. */
    private fun pbkdf2(password: ByteArray, salt: ByteArray, length: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        // An empty key isn't allowed; HMAC pads it with zeros anyway.
        mac.init(SecretKeySpec(if (password.isEmpty()) ByteArray(1) else password, "HmacSHA256"))
        val out = ByteArray(length)
        var at = 0
        var i = 1
        while (at < length) {
            mac.update(salt)
            val t = mac.doFinal(ByteBuffer.allocate(4).putInt(i++).array())
            val take = minOf(t.size, length - at)
            t.copyInto(out, at, 0, take)
            at += take
        }
        return out
    }

    private fun mix(bytes: ByteArray, offset: Int, n: Int, r: Int, v: IntBuffer) {
        val words = 32 * r
        val le = ByteBuffer.wrap(bytes, offset, words * 4).slice().order(ByteOrder.LITTLE_ENDIAN).asIntBuffer()
        var x = IntArray(words)
        var y = IntArray(words)
        val row = IntArray(words)
        val s = IntArray(16)
        le.get(x)
        for (i in 0 until n) {
            v.position(i * words)
            v.put(x)
            blockMix(x, y, r, s)
            val t = x; x = y; y = t
        }
        for (i in 0 until n) {
            val j = x[words - 16] and (n - 1)
            v.position(j * words)
            v.get(row)
            for (k in 0 until words) x[k] = x[k] xor row[k]
            blockMix(x, y, r, s)
            val t = x; x = y; y = t
        }
        le.position(0)
        le.put(x)
    }

    private fun blockMix(b: IntArray, y: IntArray, r: Int, x: IntArray) {
        b.copyInto(x, 0, (2 * r - 1) * 16, 2 * r * 16)
        for (i in 0 until 2 * r) {
            val from = i * 16
            for (k in 0 until 16) x[k] = x[k] xor b[from + k]
            salsa8(x)
            x.copyInto(y, (if (i and 1 == 0) i / 2 else r + i / 2) * 16)
        }
    }

    private fun salsa8(b: IntArray) {
        var x0 = b[0]; var x1 = b[1]; var x2 = b[2]; var x3 = b[3]
        var x4 = b[4]; var x5 = b[5]; var x6 = b[6]; var x7 = b[7]
        var x8 = b[8]; var x9 = b[9]; var x10 = b[10]; var x11 = b[11]
        var x12 = b[12]; var x13 = b[13]; var x14 = b[14]; var x15 = b[15]
        repeat(4) {
            x4 = x4 xor (x0 + x12).rotateLeft(7); x8 = x8 xor (x4 + x0).rotateLeft(9)
            x12 = x12 xor (x8 + x4).rotateLeft(13); x0 = x0 xor (x12 + x8).rotateLeft(18)
            x9 = x9 xor (x5 + x1).rotateLeft(7); x13 = x13 xor (x9 + x5).rotateLeft(9)
            x1 = x1 xor (x13 + x9).rotateLeft(13); x5 = x5 xor (x1 + x13).rotateLeft(18)
            x14 = x14 xor (x10 + x6).rotateLeft(7); x2 = x2 xor (x14 + x10).rotateLeft(9)
            x6 = x6 xor (x2 + x14).rotateLeft(13); x10 = x10 xor (x6 + x2).rotateLeft(18)
            x3 = x3 xor (x15 + x11).rotateLeft(7); x7 = x7 xor (x3 + x15).rotateLeft(9)
            x11 = x11 xor (x7 + x3).rotateLeft(13); x15 = x15 xor (x11 + x7).rotateLeft(18)
            x1 = x1 xor (x0 + x3).rotateLeft(7); x2 = x2 xor (x1 + x0).rotateLeft(9)
            x3 = x3 xor (x2 + x1).rotateLeft(13); x0 = x0 xor (x3 + x2).rotateLeft(18)
            x6 = x6 xor (x5 + x4).rotateLeft(7); x7 = x7 xor (x6 + x5).rotateLeft(9)
            x4 = x4 xor (x7 + x6).rotateLeft(13); x5 = x5 xor (x4 + x7).rotateLeft(18)
            x11 = x11 xor (x10 + x9).rotateLeft(7); x8 = x8 xor (x11 + x10).rotateLeft(9)
            x9 = x9 xor (x8 + x11).rotateLeft(13); x10 = x10 xor (x9 + x8).rotateLeft(18)
            x12 = x12 xor (x15 + x14).rotateLeft(7); x13 = x13 xor (x12 + x15).rotateLeft(9)
            x14 = x14 xor (x13 + x12).rotateLeft(13); x15 = x15 xor (x14 + x13).rotateLeft(18)
        }
        b[0] += x0; b[1] += x1; b[2] += x2; b[3] += x3
        b[4] += x4; b[5] += x5; b[6] += x6; b[7] += x7
        b[8] += x8; b[9] += x9; b[10] += x10; b[11] += x11
        b[12] += x12; b[13] += x13; b[14] += x14; b[15] += x15
    }
}
