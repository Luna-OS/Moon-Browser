import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// Where the key of the two-factor codes lives (the keychain; memory in tests).
protocol OtpKeyStore: Sendable {
    /// The key, after Face ID, Touch ID or the passcode; nil when there is none.
    func read(reason: String) async throws -> SymmetricKey?
    /// Makes and keeps a new key, in place of an old one.
    func create() throws -> SymmetricKey
    func delete()
    /// What tells, while the codes are locked, which sites have one.
    func readIndex() -> Set<String>?
    func writeIndex(_ index: Set<String>)
}

enum OtpVaultError: Error {
    /// The person cancelled Face ID, or it didn't work.
    case notUnlocked
    case failed(String)
}

/// The two-factor accounts, sealed (AES-256-GCM) with a key of their own that
/// iOS gives out only after Face ID, Touch ID or the passcode: not even Luma
/// can read them without that. The key never leaves this iPhone — no backup,
/// no iCloud. Turning the passcode off deletes it (iOS does that), and the
/// accounts with it; the encrypted backup is for that and for a new iPhone.
@MainActor
final class OtpVault: ObservableObject {
    static let shared = OtpVault(keys: KeychainOtpKeys(), file: CoreStorage.fileURL("two-factor.bin"))

    /// The accounts while unlocked, nil while locked.
    @Published private(set) var accounts: [OtpAccount]?
    /// The accounts are there, but their key is gone.
    @Published private(set) var isBroken = false

    /// A setup link another app opened, for the page to offer.
    @Published private(set) var pendingLink: String?

    private let keys: OtpKeyStore
    private let file: URL
    private var key: SymmetricKey?

    init(keys: OtpKeyStore, file: URL) {
        self.keys = keys
        self.file = file
    }

    var exists: Bool { FileManager.default.fileExists(atPath: file.path) }

    /// Opens the accounts. One that doesn't exist yet opens empty, without asking.
    func open(reason: String) async throws {
        guard accounts == nil else { return }
        guard exists else {
            accounts = []
            return
        }
        guard let key = try await keys.read(reason: reason) else {
            isBroken = true
            throw OtpVaultError.failed("The key of the two-factor codes is gone: iOS deletes it when the passcode is turned off. They can't be opened any more.")
        }
        guard let sealed = try? Data(contentsOf: file), let box = try? AES.GCM.SealedBox(combined: sealed),
              let data = try? AES.GCM.open(box, using: key),
              let list = try? JSONDecoder().decode([OtpAccount].self, from: data) else {
            throw OtpVaultError.failed("The two-factor codes can't be read.")
        }
        self.key = key
        accounts = list
        isBroken = false
        if keys.readIndex() == nil { writeIndex(list) }
    }

    /// Replaces the accounts and writes them sealed. Only while unlocked.
    func save(_ list: [OtpAccount]) throws {
        guard accounts != nil else { throw OtpVaultError.notUnlocked }
        if key == nil {
            // Never a new key over accounts that an old one sealed.
            guard !exists else { throw OtpVaultError.notUnlocked }
            key = try keys.create()
        }
        guard let key, let data = try? JSONEncoder().encode(list),
              let sealed = try? AES.GCM.seal(data, using: key).combined else {
            throw OtpVaultError.failed("The two-factor codes couldn't be saved.")
        }
        do {
            try sealed.write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            throw OtpVaultError.failed("The two-factor codes couldn't be saved. \(error.localizedDescription)")
        }
        // Without its key, which stays on this iPhone, a backup's copy is no use.
        var url = file
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        accounts = list
        writeIndex(list)
    }

    /// Adds the accounts that aren't there yet; returns how many were new.
    @discardableResult
    func add(_ found: [OtpAccount]) throws -> Int {
        guard let current = accounts else { throw OtpVaultError.notUnlocked }
        let fresh = Otp.fresh(found, in: current)
        if !fresh.isEmpty { try save(current + fresh) }
        return fresh.count
    }

    /// The code to use now; a counter-based one moves on.
    func useCode(of account: OtpAccount) throws -> String {
        guard account.kind == .hotp else { return Otp.codeToFill(account, at: Date()) }
        let code = Otp.hotp(secret: Otp.base32Decode(account.secret) ?? Data(), counter: account.counter,
                            algorithm: account.algorithm, digits: account.digits)
        try save((accounts ?? []).map { other in
            var other = other
            if other.id == account.id { other.counter += 1 }
            return other
        })
        return code
    }

    func lock() {
        key = nil
        if accounts != nil { accounts = nil }
    }

    func receive(link: String) {
        pendingLink = link
    }

    func takePendingLink() -> String? {
        defer { if pendingLink != nil { pendingLink = nil } }
        return pendingLink
    }

    /// Forgets the accounts (after their key is gone, or when asked to).
    func deleteAll() {
        lock()
        try? FileManager.default.removeItem(at: file)
        keys.delete()
        isBroken = false
    }

    // MARK: - Which pages have a code

    /// Whether an account may be for the page at `host`, without unlocking:
    /// hashes of the accounts' sites and names, kept in the keychain.
    func mayHave(host: String) -> Bool {
        guard exists, !isBroken else { return false }
        guard let index = keys.readIndex() else { return true }
        return Otp.pageIndexKeys(host).contains { index.contains(OtpVault.hash($0)) }
    }

    private func writeIndex(_ list: [OtpAccount]) {
        keys.writeIndex(Set(list.flatMap(Otp.indexKeys).map(OtpVault.hash)))
    }

    private static func hash(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// The key in the keychain, behind Face ID, Touch ID or the passcode.
struct KeychainOtpKeys: OtpKeyStore {
    private static let service = "Luma two-factor codes"

    private func query(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: KeychainOtpKeys.service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false
        ]
    }

    func read(reason: String) async throws -> SymmetricKey? {
        // The keychain asks by itself, and waits: not on the main thread.
        let (status, data): (OSStatus, Data?) = await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let context = LAContext()
                context.localizedReason = reason
                var query = query("key")
                query[kSecReturnData as String] = true
                query[kSecMatchLimit as String] = kSecMatchLimitOne
                query[kSecUseAuthenticationContext as String] = context
                var result: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &result)
                continuation.resume(returning: (status, result as? Data))
            }
        }
        switch status {
        case errSecSuccess:
            return data.map { SymmetricKey(data: $0) }
        case errSecItemNotFound:
            return nil
        case errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed:
            throw OtpVaultError.notUnlocked
        default:
            throw OtpVaultError.failed("The keychain couldn't be read (\(status)).")
        }
    }

    func create() throws -> SymmetricKey {
        var error: NSError?
        if !LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error),
           error?.code == LAError.passcodeNotSet.rawValue {
            throw OtpVaultError.failed("Set a passcode for this device first (Settings → Face ID & Passcode): it is what keeps the codes locked.")
        }
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                           .userPresence, nil) else {
            throw OtpVaultError.failed("The keychain can't keep a key for the codes.")
        }
        let key = SymmetricKey(size: .bits256)
        SecItemDelete(query("key") as CFDictionary)
        var item = query("key")
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw OtpVaultError.failed("The keychain couldn't keep a key for the codes (\(status)).")
        }
        return key
    }

    func delete() {
        SecItemDelete(query("key") as CFDictionary)
        SecItemDelete(query("index") as CFDictionary)
    }

    func readIndex() -> Set<String>? {
        var query = query("index")
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Set<String>.self, from: data)
    }

    func writeIndex(_ index: Set<String>) {
        guard let data = try? JSONEncoder().encode(index) else { return }
        SecItemDelete(query("index") as CFDictionary)
        var item = query("index")
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}
