import Foundation

/// What sync exchanges with the computer (src/shared/sync.ts is the other
/// side; times are in milliseconds). Everything here travels encrypted.

/// The computer's pairing QR code.
struct SyncPairingCode: Decodable {
    var v: Int
    var hosts: [String]
    var port: Int
    var secret: String
    var key: String
    var name: String?

    static func parse(_ text: String) -> SyncPairingCode? {
        let prefix = "luma-sync:"
        guard text.hasPrefix(prefix), let data = text.dropFirst(prefix.count).data(using: .utf8),
              let code = try? JSONDecoder().decode(SyncPairingCode.self, from: data),
              code.v == SyncMessage.version, (1...65535).contains(code.port) else { return nil }
        return code
    }
}

struct SyncPairRequest: Encodable {
    var id: String
    var name: String
    var key: String
    var proof: String
}

struct SyncPairReply: Decodable {
    var computer: String
    var proof: String
}

/// An open tab of the other device.
struct SyncTab: Codable, Hashable {
    var url: String
    var title: String
}

/// A bookmark or reading list entry that was removed: it doesn't come back.
struct SyncTombstone: Codable, Hashable {
    var url: String
    var at: Int64
}

struct SyncMessage: Codable {
    static let version = 1
    /// Answers older (or newer) than this are refused: no replaying old ones.
    static let window: Int64 = 2 * 60_000

    struct From: Codable {
        var id: String
        var name: String
    }

    struct Bookmark: Codable {
        var url: String
        var title: String
        var addedAt: Int64
    }

    struct Reading: Codable {
        var url: String
        var title: String
        var excerpt: String
        var addedAt: Int64
        var readAt: Int64
    }

    struct Removed: Codable {
        var bookmarks: [SyncTombstone]
        var reading: [SyncTombstone]
    }

    var v = SyncMessage.version
    var from: From
    var time: Int64
    var bookmarks: [Bookmark]
    var reading: [Reading]
    var removed: Removed
    var tabs: [SyncTab]

    /// The computer's answer: only from this computer, only a fresh one, only web addresses.
    static func reply(_ data: Data, from computer: String, now: Date = Date()) -> SyncMessage? {
        guard var message = try? JSONDecoder().decode(SyncMessage.self, from: data),
              message.v == version, message.from.id == computer,
              abs(now.milliseconds - message.time) <= window else { return nil }
        func isWeb(_ url: String) -> Bool { url.hasPrefix("https://") || url.hasPrefix("http://") }
        message.bookmarks.removeAll { !isWeb($0.url) }
        message.reading.removeAll { !isWeb($0.url) }
        message.tabs = Array(message.tabs.filter { isWeb($0.url) }.prefix(500))
        return message
    }

    /// The computer is only ever looked for in the private network.
    static func isPrivateAddress(_ host: String) -> Bool {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        let numbers = parts.compactMap { part in part.allSatisfy(\.isNumber) ? UInt8(part) : nil }
        guard parts.count == 4, numbers.count == 4 else { return false }
        switch (numbers[0], numbers[1]) {
        case (10, _), (192, 168), (169, 254): return true
        case (172, let second): return (16...31).contains(second)
        default: return false
        }
    }
}

extension Date {
    var milliseconds: Int64 { Int64((timeIntervalSince1970 * 1000).rounded()) }

    init(milliseconds: Int64) {
        self.init(timeIntervalSince1970: Double(milliseconds) / 1000)
    }
}
