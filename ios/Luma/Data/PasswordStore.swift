import Foundation
import Security

/// A login Luma saved for a site: which site and which account. The password
/// itself stays in the keychain until it is filled in or shown.
struct SavedLogin: Identifiable, Hashable {
    /// The site, as `SitePreferences.site(for:)` writes it ("example.com").
    var site: String
    var account: String
    var id: String { "\(site)\u{1F}\(account)" }
}

/// Passwords in the iPhone's keychain, one internet-password item per site
/// and account. They are encrypted by iOS, available only while the device is
/// unlocked, and go along with iCloud Keychain to the person's other devices.
struct PasswordStore {
    static let shared = PasswordStore()

    /// The keychain items are tagged with this, so Luma only ever sees its own.
    private let label: String

    init(label: String = "Luma") {
        self.label = label
    }

    // MARK: - Reading

    /// The accounts saved for a site (no passwords), newest first.
    func logins(forSite site: String) -> [SavedLogin] {
        all().filter { $0.site == site }
    }

    /// Every saved login, sorted by site and account.
    func all() -> [SavedLogin] {
        var query = baseQuery()
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        query[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let items = result as? [[String: Any]] else { return [] }
        let logins = items.compactMap { item -> SavedLogin? in
            guard let site = item[kSecAttrServer as String] as? String,
                  let account = item[kSecAttrAccount as String] as? String else { return nil }
            return SavedLogin(site: site, account: account)
        }
        return Array(Set(logins)).sorted {
            $0.site == $1.site ? $0.account.localizedCaseInsensitiveCompare($1.account) == .orderedAscending
                : $0.site < $1.site
        }
    }

    /// The password of a saved login.
    func password(for login: SavedLogin) -> String? {
        var query = itemQuery(login)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    // MARK: - Writing

    /// Saves a login, or changes the password of one saved before.
    @discardableResult
    func save(_ login: SavedLogin, password: String) -> Bool {
        guard !login.site.isEmpty, !password.isEmpty, let data = password.data(using: .utf8) else { return false }
        let update: [String: Any] = [kSecValueData as String: data]
        let status = SecItemUpdate(itemQuery(login) as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else { return false }
        var item = itemQuery(login)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    @discardableResult
    func delete(_ login: SavedLogin) -> Bool {
        let status = SecItemDelete(itemQuery(login) as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    /// Removes every login Luma saved.
    func deleteAll() {
        SecItemDelete(baseQuery() as CFDictionary)
    }

    // MARK: - Queries

    private func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassInternetPassword,
            kSecAttrLabel as String: label,
            kSecAttrSynchronizable as String: kSecAttrSynchronizableAny
        ]
    }

    private func itemQuery(_ login: SavedLogin) -> [String: Any] {
        [
            kSecClass as String: kSecClassInternetPassword,
            kSecAttrLabel as String: label,
            kSecAttrServer as String: login.site,
            kSecAttrAccount as String: login.account,
            kSecAttrSynchronizable as String: true
        ]
    }
}

/// What a page's login form sent when it was submitted: checked before Luma
/// offers to save anything.
struct SubmittedLogin: Equatable {
    var account: String
    var password: String

    /// From the page script's message; nil for anything that isn't a plausible login.
    init?(message body: Any) {
        guard let dict = body as? [String: Any],
              let password = dict["password"] as? String,
              !password.isEmpty, password.count <= 512 else { return nil }
        let account = (dict["username"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard account.count <= 256 else { return nil }
        self.account = account
        self.password = password
    }

    init(account: String, password: String) {
        self.account = account
        self.password = password
    }
}

/// Sites the person said never to save passwords for.
@MainActor
final class PasswordNeverSites {
    static let shared = PasswordNeverSites()

    private let defaults: UserDefaults
    private let key = "passwordNeverSites"

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var sites: [String] { defaults.stringArray(forKey: key) ?? [] }

    func contains(_ site: String) -> Bool { sites.contains(site) }

    func add(_ site: String) {
        guard !contains(site) else { return }
        defaults.set((sites + [site]).sorted(), forKey: key)
    }

    func remove(_ site: String) {
        defaults.set(sites.filter { $0 != site }, forKey: key)
    }
}
