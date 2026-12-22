import CryptoKit
import Foundation
import Network
import Security
import UIKit

/// The computer this device syncs with; kept in the keychain (it holds the pair's key).
struct PairedComputer: Codable, Equatable {
    var computerID: String
    var name: String
    var hosts: [String]
    var port: Int
    /// The pair's key, 32 bytes.
    var key: Data
    /// This device's id in the pair.
    var deviceID: String
    var lastSync: Date?
}

/// Sync with Luma on a computer in the same Wi-Fi: pairing from its QR code,
/// then a sync whenever Luma comes to the front (and on "Sync Now"). This side
/// sends its bookmarks, reading list and open tabs, the computer merges, and
/// the merged lists come back. Nothing goes through a server. See
/// src/main/sync.ts for the other side and the security notes.
@MainActor
final class SyncService: ObservableObject {
    static let shared = SyncService(bookmarks: .shared, reading: .shared)

    @Published private(set) var computer: PairedComputer?
    /// The computer's open tabs, as of the last sync.
    @Published private(set) var remoteTabs: [SyncTab] = []
    @Published private(set) var isBusy = false
    @Published private(set) var lastError: String?

    /// What was removed here and there; the computer forgets old ones.
    private struct Removed: Codable {
        var bookmarks: [SyncTombstone] = []
        var reading: [SyncTombstone] = []
    }

    private let bookmarks: BookmarkStore
    private let reading: ReadingStore
    private let removedURL = CoreStorage.fileURL("sync-removed.json")
    private let tabsURL = CoreStorage.fileURL("sync-tabs.json")
    private var removed = Removed()
    private var lastTry = Date.distantPast

    private init(bookmarks: BookmarkStore, reading: ReadingStore) {
        self.bookmarks = bookmarks
        self.reading = reading
        computer = SyncKeychain.load()
        if computer != nil {
            removed = CoreStorage.load(Removed.self, from: removedURL) ?? Removed()
            remoteTabs = CoreStorage.load([SyncTab].self, from: tabsURL) ?? []
        }
        bookmarks.onRemoved = { [weak self] url in self?.remember(url, in: \.bookmarks) }
        reading.onRemoved = { [weak self] url in self?.remember(url, in: \.reading) }
    }

    private func remember(_ url: String, in list: WritableKeyPath<Removed, [SyncTombstone]>) {
        // Without a computer there is nobody to tell.
        guard computer != nil else { return }
        removed[keyPath: list].append(SyncTombstone(url: url, at: Date().milliseconds))
        if removed[keyPath: list].count > 5000 { removed[keyPath: list].removeFirst() }
        CoreStorage.save(removed, to: removedURL)
    }

    /// This device forgets the computer and its key.
    func unpair() {
        SyncKeychain.delete()
        computer = nil
        lastError = nil
        remoteTabs = []
        removed = Removed()
        try? FileManager.default.removeItem(at: removedURL)
        try? FileManager.default.removeItem(at: tabsURL)
    }

    // MARK: - Pairing

    /// Pairs with the computer whose QR code was scanned. Returns an error text, or nil.
    func pair(scanned: String) async -> String? {
        let notACode = "That isn't a Luma sync code."
        guard let code = SyncPairingCode.parse(scanned), let secret = SyncCrypto.data(base64url: code.secret),
              secret.count >= 16, let otherKey = SyncCrypto.data(base64url: code.key) else { return notACode }
        isBusy = true
        defer { isBusy = false }
        let device = "phone-" + UUID().uuidString.lowercased()
        let own = P256.KeyAgreement.PrivateKey()
        guard let key = try? SyncCrypto.pairKey(own: own, other: otherKey, secret: secret) else { return notACode }
        let ownKey = SyncCrypto.base64url(own.publicKey.x963Representation)
        let request = SyncPairRequest(id: device, name: SyncService.deviceName, key: ownKey,
                                      proof: SyncCrypto.base64url(SyncCrypto.proof("luma-pair|\(device)|\(ownKey)", secret: secret)))
        guard let body = try? JSONEncoder().encode(request) else { return notACode }
        // iOS may ask for the local network first: give the person time for that…
        guard let host = await SyncService.reachableHost(code.hosts, port: code.port, timeout: 25) else {
            return "The computer didn't answer. Is it in the same Wi-Fi, with sync on? Luma also needs “Local Network” in the iPhone's settings."
        }
        // …and for the question on the computer.
        guard let answer = await SyncService.post(host: host, port: code.port, path: "/luma-sync/pair", body: body, timeout: 70) else {
            return "The computer didn't answer. Show a new code and try again."
        }
        guard answer.status == 200 else { return "The computer refused. Show a new code and try again." }
        guard let reply = try? JSONDecoder().decode(SyncPairReply.self, from: answer.body) else {
            return "The computer's answer wasn't understood."
        }
        guard let proof = SyncCrypto.data(base64url: reply.proof),
              SyncCrypto.isValid(proof, for: "luma-paired|\(device)", secret: secret) else {
            return "The computer couldn't prove it showed the code."
        }
        let name = (code.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let paired = PairedComputer(computerID: reply.computer, name: String((name.isEmpty ? "Computer" : name).prefix(60)),
                                    hosts: [host] + code.hosts.filter { $0 != host }, port: code.port,
                                    key: key.withUnsafeBytes { Data($0) }, deviceID: device, lastSync: nil)
        guard SyncKeychain.save(paired) else { return "The keychain couldn't keep the sync key." }
        removed = Removed()
        lastError = nil
        computer = paired
        return nil
    }

    // MARK: - Syncing

    /// When Luma comes to the front: at most once a minute.
    func syncSoon(tabs: TabManager) {
        guard computer != nil, Date().timeIntervalSince(lastTry) > 60 else { return }
        Task { await syncNow(tabs: tabs) }
    }

    /// Sends this device's lists and takes the merged ones back.
    func syncNow(tabs: TabManager) async {
        guard let paired = computer, !isBusy else { return }
        isBusy = true
        lastTry = Date()
        lastError = await sync(paired, tabs: tabs)
        isBusy = false
    }

    private func sync(_ paired: PairedComputer, tabs: TabManager) async -> String? {
        let key = SymmetricKey(data: paired.key)
        let message = SyncMessage(
            from: .init(id: paired.deviceID, name: SyncService.deviceName), time: Date().milliseconds,
            bookmarks: bookmarks.bookmarks.map { .init(url: $0.url, title: $0.title, addedAt: $0.addedAt.milliseconds) },
            reading: reading.items.map {
                .init(url: $0.url, title: $0.title, excerpt: $0.excerpt, addedAt: $0.addedAt.milliseconds, readAt: $0.readAt?.milliseconds ?? 0)
            },
            removed: .init(bookmarks: removed.bookmarks, reading: removed.reading),
            tabs: tabs.tabs.compactMap { tab in
                guard let url = tab.url, ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
                return SyncTab(url: url.absoluteString, title: tab.displayTitle)
            })
        guard let data = try? JSONEncoder().encode(message),
              let sealed = try? SyncCrypto.seal(data, key: key, device: paired.deviceID, direction: .toComputer) else {
            return "The sync couldn't be prepared."
        }
        guard let host = await SyncService.reachableHost(paired.hosts, port: paired.port, timeout: 5),
              let answer = await SyncService.post(host: host, port: paired.port, path: "/luma-sync", body: Data(sealed.utf8),
                                                  headers: ["x-luma-device": paired.deviceID], timeout: 15) else {
            return "The computer isn't reachable. Same Wi-Fi, Luma open, sync on?"
        }
        guard answer.status == 200 else { return "The computer refused. Pair again." }
        guard let opened = SyncCrypto.open(String(decoding: answer.body, as: UTF8.self), key: key,
                                           device: paired.deviceID, direction: .toPhone),
              let reply = SyncMessage.reply(opened, from: paired.computerID) else {
            return "The computer's answer couldn't be opened."
        }
        // Unpaired while the answer was on its way.
        guard computer?.deviceID == paired.deviceID else { return nil }
        // What was removed here meanwhile stays in the list for next time.
        let sent = (Set(removed.bookmarks), Set(removed.reading))
        bookmarks.replaceAll(reply.bookmarks.map { Bookmark(title: $0.title, url: $0.url, addedAt: Date(milliseconds: $0.addedAt)) })
        reading.replaceAll(reply.reading.map {
            ReadingItem(url: $0.url, title: $0.title.isEmpty ? Display.shortHost($0.url) : $0.title, excerpt: $0.excerpt,
                        addedAt: Date(milliseconds: $0.addedAt), readAt: $0.readAt > 0 ? Date(milliseconds: $0.readAt) : nil)
        })
        removed = Removed(bookmarks: reply.removed.bookmarks + removed.bookmarks.filter { !sent.0.contains($0) },
                          reading: reply.removed.reading + removed.reading.filter { !sent.1.contains($0) })
        CoreStorage.save(removed, to: removedURL)
        remoteTabs = reply.tabs
        CoreStorage.save(remoteTabs, to: tabsURL)
        var updated = paired
        // The address that answered comes first next time.
        updated.hosts = [host] + paired.hosts.filter { $0 != host }
        updated.lastSync = Date()
        SyncKeychain.save(updated)
        computer = updated
        return nil
    }

    // MARK: - Network

    private static var deviceName: String { String(UIDevice.current.name.prefix(60)) }

    /// The first address of the private network that takes a connection.
    private nonisolated static func reachableHost(_ hosts: [String], port: Int, timeout: TimeInterval) async -> String? {
        let candidates = hosts.filter(SyncMessage.isPrivateAddress).prefix(6)
        return await withTaskGroup(of: String?.self) { group in
            for host in candidates {
                group.addTask { await connects(to: host, port: port, timeout: timeout) ? host : nil }
            }
            for await host in group {
                if let host {
                    group.cancelAll()
                    return host
                }
            }
            return nil
        }
    }

    private nonisolated static func connects(to host: String, port: Int, timeout: TimeInterval) async -> Bool {
        guard let port = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return false }
        let connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: .tcp)
        let queue = DispatchQueue(label: "io.lunaos.luma.sync")
        return await withTaskCancellationHandler {
            if Task.isCancelled { return false }
            return await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
                // Only on `queue`, so the answer is given once.
                let answer = SyncOnce { continuation.resume(returning: $0) }
                connection.stateUpdateHandler = { state in
                    switch state {
                    case .ready:
                        answer.give(true)
                        connection.cancel()
                    case .failed, .cancelled:
                        answer.give(false)
                        connection.stateUpdateHandler = nil
                    default:
                        break // Waiting: iOS may still be asking for the local network.
                    }
                }
                queue.asyncAfter(deadline: .now() + timeout) {
                    connection.cancel()
                    answer.give(false)
                }
                connection.start(queue: queue)
            }
        } onCancel: {
            connection.cancel()
        }
    }

    private nonisolated static func post(host: String, port: Int, path: String, body: Data, headers: [String: String] = [:],
                                         timeout: TimeInterval) async -> (status: Int, body: Data)? {
        guard SyncMessage.isPrivateAddress(host), let url = URL(string: "http://\(host):\(port)\(path)") else { return nil }
        let configuration = URLSessionConfiguration.ephemeral
        // Straight to the computer, never through a proxy.
        configuration.connectionProxyDictionary = [:]
        configuration.allowsCellularAccess = false
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout + 15
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "content-type")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        do {
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse else { return nil }
            var data = Data()
            // Never more than any real answer.
            for try await byte in bytes {
                guard data.count < 8 << 20 else { return nil }
                data.append(byte)
            }
            return (http.statusCode, data)
        } catch {
            return nil
        }
    }
}

/// Gives an answer once (used on one queue only).
private final class SyncOnce: @unchecked Sendable {
    private var handler: ((Bool) -> Void)?

    init(_ handler: @escaping (Bool) -> Void) { self.handler = handler }

    func give(_ value: Bool) {
        handler?(value)
        handler = nil
    }
}

/// The paired computer in the keychain: only on this device, only while it is unlocked.
private enum SyncKeychain {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Luma sync",
        kSecAttrAccount as String: "computer",
        kSecAttrSynchronizable as String: false
    ]

    static func load() -> PairedComputer? {
        var search = query
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(PairedComputer.self, from: data)
    }

    @discardableResult
    static func save(_ computer: PairedComputer) -> Bool {
        guard let data = try? JSONEncoder().encode(computer) else { return false }
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecSuccess { return true }
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
