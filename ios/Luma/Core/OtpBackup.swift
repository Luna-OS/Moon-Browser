import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// The encrypted two-factor backup (.luma2fa), the same file as on the
/// computer (src/main/authenticator.ts) and on Android: the accounts sealed
/// with AES-256-GCM under a key that scrypt makes from the passphrase.
/// Passkeys in a backup from the computer stay on computers: the iPhone
/// keeps its own.
enum OtpBackup {
    static let minimumPassphrase = 8
    private static let format = "luma-two-factor-backup"
    private static let check = "luma-authenticator-v1"

    struct Opened {
        var accounts: [OtpAccount]
        /// How many passkeys the backup has besides (not taken over).
        var passkeys: Int
    }

    /// With words for the person.
    struct Failure: LocalizedError, Equatable {
        var message: String
        var errorDescription: String? { message }
    }

    static func looksLikeOne(_ text: String) -> Bool {
        text.utf8.count < 16 << 20 && text.drop(while: \.isWhitespace).hasPrefix("{") && text.contains("\"\(format)\"")
    }

    private static func key(_ passphrase: String, salt: Data, cost: Int) throws -> SymmetricKey {
        let password = Data(passphrase.precomposedStringWithCanonicalMapping.utf8)
        guard let key = Scrypt.derive(password: password, salt: salt, n: cost, r: 8, p: 1, length: 32) else {
            throw Failure(message: "There isn't enough free memory for this. Close some apps and try again.")
        }
        return SymmetricKey(data: key)
    }

    /// nonce (12) ‖ tag (16) ‖ ciphertext, as the computer writes it.
    private static func open(_ sealed: Any?, key: SymmetricKey) -> Data? {
        guard let text = sealed as? String, let raw = Data(base64Encoded: text), raw.count >= 28,
              let nonce = try? AES.GCM.Nonce(data: raw.prefix(12)),
              let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: raw.dropFirst(28), tag: raw.dropFirst(12).prefix(16))
        else { return nil }
        return try? AES.GCM.open(box, using: key)
    }

    private static func seal(_ data: Data, key: SymmetricKey) throws -> String {
        let box = try AES.GCM.seal(data, using: key)
        return (Data(box.nonce) + box.tag + box.ciphertext).base64EncodedString()
    }

    /// Opens a backup. Slow on purpose: not on the main thread.
    static func read(_ text: String, passphrase: String) throws -> Opened {
        let notOne = Failure(message: "This isn't a Luma backup.")
        guard let file = text.data(using: .utf8).flatMap({ try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any],
              file["format"] as? String == format,
              let kdf = file["kdf"] as? [String: Any],
              let cost = kdf["N"] as? Int, (1 << 14...1 << 18).contains(cost), cost & (cost - 1) == 0,
              kdf["r"] as? Int == 8, kdf["p"] as? Int == 1,
              let salt = (file["salt"] as? String).flatMap({ Data(base64Encoded: $0) }) else { throw notOne }
        let key = try key(passphrase, salt: salt, cost: cost)
        guard open(file["check"], key: key) == Data(check.utf8), let data = open(file["data"], key: key),
              let payload = try? JSONSerialization.jsonObject(with: data) else {
            throw Failure(message: "Wrong passphrase for this backup.")
        }
        let object = payload as? [String: Any]
        let list = (object?["accounts"] ?? payload) as? [Any] ?? []
        let accounts = list.compactMap { entry -> OtpAccount? in
            guard let entry = entry as? [String: Any] else { return nil }
            var account = Otp.make(type: entry["type"] as? String, issuer: entry["issuer"] as? String,
                                   account: entry["account"] as? String, secret: entry["secret"] as? String,
                                   algorithm: entry["algorithm"] as? String, digits: entry["digits"] as? Int,
                                   period: entry["period"] as? Int, counter: (entry["counter"] as? NSNumber)?.int64Value)
            account?.site = entry["site"] as? String ?? ""
            return account
        }
        return Opened(accounts: accounts, passkeys: (object?["passkeys"] as? [Any])?.count ?? 0)
    }

    private struct Payload: Encodable {
        var accounts: [OtpAccount]
        var passkeys: [String] = []
    }

    private struct File: Encodable {
        struct KDF: Encodable {
            var N: Int
            var r = 8
            var p = 1
        }

        var format: String
        var version = 1
        var created: String
        var salt: String
        var kdf: KDF
        var check: String
        var data: String
    }

    /// Slow on purpose: not on the main thread. A lower `cost` is for tests.
    static func write(_ accounts: [OtpAccount], passphrase: String, cost: Int = 1 << 17) throws -> String {
        guard passphrase.count >= minimumPassphrase else {
            throw Failure(message: "The passphrase needs at least \(minimumPassphrase) characters.")
        }
        // CryptoKit's random numbers, as for its keys.
        let salt = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        let key = try key(passphrase, salt: salt, cost: cost)
        let payload = try JSONEncoder().encode(Payload(accounts: accounts))
        let file = File(format: format, created: ISO8601DateFormatter().string(from: Date()),
                        salt: salt.base64EncodedString(), kdf: File.KDF(N: cost),
                        check: try seal(Data(check.utf8), key: key), data: try seal(payload, key: key))
        return String(decoding: try JSONEncoder().encode(file), as: UTF8.self)
    }
}
