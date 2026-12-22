import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// Sync's cryptography, the same as on the computer (src/main/sync-crypto.ts)
/// and on Android: the pair's key from ECDH P-256 and HKDF-SHA256 salted with
/// the QR code's one-time secret; messages in AES-256-GCM with a fresh 96-bit
/// nonce, the device and direction as associated data; "nonce · tag ·
/// ciphertext" as base64url.
enum SyncCrypto {
    private static let info = "luma-sync-v1"

    enum Direction: String {
        case toComputer = "to-computer"
        case toPhone = "to-phone"
    }

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func data(base64url text: String) -> Data? {
        let base64 = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: base64 + String(repeating: "=", count: (4 - base64.count % 4) % 4))
    }

    /// The pair's key: ECDH with the computer's public key (0x04 · x · y), then HKDF with the secret.
    static func pairKey(own: P256.KeyAgreement.PrivateKey, other: Data, secret: Data) throws -> SymmetricKey {
        let other = try P256.KeyAgreement.PublicKey(x963Representation: other)
        return try own.sharedSecretFromKeyAgreement(with: other)
            .hkdfDerivedSymmetricKey(using: SHA256.self, salt: secret, sharedInfo: Data(info.utf8), outputByteCount: 32)
    }

    static func proof(_ text: String, secret: Data) -> Data {
        Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: secret)))
    }

    /// Compares in the same time wherever the first difference is.
    static func isValid(_ proof: Data, for text: String, secret: Data) -> Bool {
        HMAC<SHA256>.isValidAuthenticationCode(proof, authenticating: Data(text.utf8), using: SymmetricKey(data: secret))
    }

    private static func context(_ device: String, _ direction: Direction) -> Data {
        Data("\(info)|\(device)|\(direction.rawValue)".utf8)
    }

    static func seal(_ data: Data, key: SymmetricKey, device: String, direction: Direction) throws -> String {
        let box = try AES.GCM.seal(data, using: key, authenticating: context(device, direction))
        return base64url(Data(box.nonce) + box.tag + box.ciphertext)
    }

    /// The plain data, or nil for anything this pair didn't seal for this direction.
    static func open(_ sealed: String, key: SymmetricKey, device: String, direction: Direction) -> Data? {
        guard let raw = data(base64url: sealed), raw.count >= 28,
              let nonce = try? AES.GCM.Nonce(data: raw.prefix(12)),
              let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: raw.dropFirst(28), tag: raw.dropFirst(12).prefix(16))
        else { return nil }
        return try? AES.GCM.open(box, using: key, authenticating: context(device, direction))
    }
}
