import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// scrypt (RFC 7914), which turns the passphrase of a two-factor backup into
/// its key. It needs 128 · N · r bytes of memory on purpose (128 MB for
/// Luma's backups): that is what makes guessing passphrases expensive.
enum Scrypt {
    /// nil when there isn't enough memory. Slow on purpose: not on the main thread.
    static func derive(password: Data, salt: Data, n: Int, r: Int, p: Int, length: Int) -> Data? {
        precondition(n > 1 && n & (n - 1) == 0 && (1...32).contains(r) && (1...16).contains(p))
        let words = 32 * r
        guard let memory = malloc(n * words * 4) else { return nil }
        let table = memory.bindMemory(to: UInt32.self, capacity: n * words)
        defer {
            // The table holds what the key is made from.
            memset(memory, 0, n * words * 4)
            free(memory)
        }
        var blocks = [UInt8](pbkdf2(password: password, salt: salt, length: p * words * 4))
        for i in 0..<p {
            mix(&blocks, offset: i * words * 4, n: n, r: r, table: table)
        }
        return pbkdf2(password: password, salt: Data(blocks), length: length)
    }

    /// PBKDF2-HMAC-SHA256 with one round, all scrypt asks for.
    private static func pbkdf2(password: Data, salt: Data, length: Int) -> Data {
        let key = SymmetricKey(data: password)
        var out = Data()
        var index: UInt32 = 1
        while out.count < length {
            var mac = HMAC<SHA256>(key: key)
            mac.update(data: salt)
            withUnsafeBytes(of: index.bigEndian) { mac.update(data: $0) }
            out.append(contentsOf: mac.finalize())
            index += 1
        }
        return Data(out.prefix(length))
    }

    private static func mix(_ bytes: inout [UInt8], offset: Int, n: Int, r: Int, table: UnsafeMutablePointer<UInt32>) {
        let words = 32 * r
        let work = UnsafeMutablePointer<UInt32>.allocate(capacity: 2 * words + 16)
        defer { work.deallocate() }
        var x = work
        var y = work + words
        let scratch = work + 2 * words
        bytes.withUnsafeBytes { raw in
            for k in 0..<words {
                x[k] = UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: offset + k * 4, as: UInt32.self))
            }
        }
        for i in 0..<n {
            (table + i * words).update(from: x, count: words)
            blockMix(x, y, r, scratch)
            swap(&x, &y)
        }
        for _ in 0..<n {
            let row = table + Int(x[words - 16] & UInt32(n - 1)) * words
            for k in 0..<words { x[k] ^= row[k] }
            blockMix(x, y, r, scratch)
            swap(&x, &y)
        }
        bytes.withUnsafeMutableBytes { raw in
            for k in 0..<words {
                raw.storeBytes(of: x[k].littleEndian, toByteOffset: offset + k * 4, as: UInt32.self)
            }
        }
    }

    @inline(__always)
    private static func blockMix(_ b: UnsafeMutablePointer<UInt32>, _ y: UnsafeMutablePointer<UInt32>, _ r: Int,
                                 _ x: UnsafeMutablePointer<UInt32>) {
        x.update(from: b + (2 * r - 1) * 16, count: 16)
        for i in 0..<(2 * r) {
            let from = b + i * 16
            for k in 0..<16 { x[k] ^= from[k] }
            salsa8(x)
            (y + (i & 1 == 0 ? i / 2 : r + i / 2) * 16).update(from: x, count: 16)
        }
    }

    @inline(__always)
    private static func rotl(_ value: UInt32, _ by: UInt32) -> UInt32 {
        (value << by) | (value >> (32 - by))
    }

    private static func salsa8(_ b: UnsafeMutablePointer<UInt32>) {
        var x0 = b[0], x1 = b[1], x2 = b[2], x3 = b[3]
        var x4 = b[4], x5 = b[5], x6 = b[6], x7 = b[7]
        var x8 = b[8], x9 = b[9], x10 = b[10], x11 = b[11]
        var x12 = b[12], x13 = b[13], x14 = b[14], x15 = b[15]
        for _ in 0..<4 {
            x4 ^= rotl(x0 &+ x12, 7); x8 ^= rotl(x4 &+ x0, 9)
            x12 ^= rotl(x8 &+ x4, 13); x0 ^= rotl(x12 &+ x8, 18)
            x9 ^= rotl(x5 &+ x1, 7); x13 ^= rotl(x9 &+ x5, 9)
            x1 ^= rotl(x13 &+ x9, 13); x5 ^= rotl(x1 &+ x13, 18)
            x14 ^= rotl(x10 &+ x6, 7); x2 ^= rotl(x14 &+ x10, 9)
            x6 ^= rotl(x2 &+ x14, 13); x10 ^= rotl(x6 &+ x2, 18)
            x3 ^= rotl(x15 &+ x11, 7); x7 ^= rotl(x3 &+ x15, 9)
            x11 ^= rotl(x7 &+ x3, 13); x15 ^= rotl(x11 &+ x7, 18)
            x1 ^= rotl(x0 &+ x3, 7); x2 ^= rotl(x1 &+ x0, 9)
            x3 ^= rotl(x2 &+ x1, 13); x0 ^= rotl(x3 &+ x2, 18)
            x6 ^= rotl(x5 &+ x4, 7); x7 ^= rotl(x6 &+ x5, 9)
            x4 ^= rotl(x7 &+ x6, 13); x5 ^= rotl(x4 &+ x7, 18)
            x11 ^= rotl(x10 &+ x9, 7); x8 ^= rotl(x11 &+ x10, 9)
            x9 ^= rotl(x8 &+ x11, 13); x10 ^= rotl(x9 &+ x8, 18)
            x12 ^= rotl(x15 &+ x14, 7); x13 ^= rotl(x12 &+ x15, 9)
            x14 ^= rotl(x13 &+ x12, 13); x15 ^= rotl(x14 &+ x13, 18)
        }
        b[0] &+= x0; b[1] &+= x1; b[2] &+= x2; b[3] &+= x3
        b[4] &+= x4; b[5] &+= x5; b[6] &+= x6; b[7] &+= x7
        b[8] &+= x8; b[9] &+= x9; b[10] &+= x10; b[11] &+= x11
        b[12] &+= x12; b[13] &+= x13; b[14] &+= x14; b[15] &+= x15
    }
}
