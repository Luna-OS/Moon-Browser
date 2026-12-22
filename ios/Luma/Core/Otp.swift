import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto // The same API on Linux, where this file's tests can run too.
#endif

/// One account that makes two-factor codes. The names in JSON are the ones of
/// Luma on the computer and on Android (they share the encrypted backup).
struct OtpAccount: Identifiable, Codable, Hashable {
    enum Kind: String, Codable {
        case totp, hotp
    }

    enum Algorithm: String, Codable {
        case sha1 = "SHA1", sha256 = "SHA256", sha512 = "SHA512"
    }

    var id: String = UUID().uuidString.lowercased()
    var kind: Kind = .totp
    var issuer: String = ""
    var account: String = ""
    /// Base32, upper case, no padding.
    var secret: String
    var algorithm: Algorithm = .sha1
    var digits: Int = 6
    var period: Int = 30
    var counter: Int64 = 0
    /// The site it was set up on ("github.com"), when known.
    var site: String = ""

    /// What a list calls it.
    var displayName: String {
        if !issuer.isEmpty { return issuer }
        return account.isEmpty ? site : account
    }

    private enum CodingKeys: String, CodingKey {
        case id, kind = "type", issuer, account, secret, algorithm, digits, period, counter, site
    }
}

/// Two-factor codes (TOTP, RFC 6238; HOTP, RFC 4226) and the accounts other
/// apps hand over: otpauth:// links (any setup QR code), Google
/// Authenticator's export (otpauth-migration://, protobuf in a QR code) and
/// the JSON exports of Proton Authenticator and Aegis. The same rules as
/// src/shared/otp.ts and Android's core/Otp.kt.
enum Otp {
    // MARK: - Base32

    private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)

    static func base32Decode(_ text: String) -> Data? {
        var out = Data()
        var bits = 0
        var value: UInt32 = 0
        for scalar in text.uppercased().unicodeScalars {
            if scalar == "=" || scalar == "-" || scalar.properties.isWhitespace { continue }
            guard scalar.isASCII, let digit = alphabet.firstIndex(of: UInt8(scalar.value)) else { return nil }
            value = ((value << 5) | UInt32(digit)) & 0xFFFF
            bits += 5
            if bits >= 8 {
                out.append(UInt8((value >> UInt32(bits - 8)) & 0xFF))
                bits -= 8
            }
        }
        return out.isEmpty ? nil : out
    }

    static func base32Encode(_ data: Data) -> String {
        var out: [UInt8] = []
        var bits = 0
        var value: UInt32 = 0
        for byte in data {
            value = ((value << 8) | UInt32(byte)) & 0xFFFF
            bits += 8
            while bits >= 5 {
                out.append(alphabet[Int((value >> UInt32(bits - 5)) & 31)])
                bits -= 5
            }
        }
        if bits > 0 { out.append(alphabet[Int((value << UInt32(5 - bits)) & 31)]) }
        return String(decoding: out, as: UTF8.self)
    }

    // MARK: - Codes

    static func hotp(secret: Data, counter: Int64, algorithm: OtpAccount.Algorithm, digits: Int) -> String {
        let key = SymmetricKey(data: secret)
        let message = withUnsafeBytes(of: UInt64(bitPattern: counter).bigEndian) { Data($0) }
        let hash: [UInt8]
        switch algorithm {
        case .sha1: hash = Array(HMAC<Insecure.SHA1>.authenticationCode(for: message, using: key))
        case .sha256: hash = Array(HMAC<SHA256>.authenticationCode(for: message, using: key))
        case .sha512: hash = Array(HMAC<SHA512>.authenticationCode(for: message, using: key))
        }
        let offset = Int(hash[hash.count - 1] & 0x0F)
        let bin = (UInt32(hash[offset] & 0x7F) << 24) | (UInt32(hash[offset + 1]) << 16)
            | (UInt32(hash[offset + 2]) << 8) | UInt32(hash[offset + 3])
        var mod: UInt32 = 1
        for _ in 0..<digits { mod *= 10 }
        let code = String(bin % mod)
        return String(repeating: "0", count: max(0, digits - code.count)) + code
    }

    static func totp(_ account: OtpAccount, at date: Date) -> String {
        hotp(secret: base32Decode(account.secret) ?? Data(),
             counter: Int64(date.timeIntervalSince1970.rounded(.down)) / Int64(account.period),
             algorithm: account.algorithm, digits: account.digits)
    }

    /// The seconds the current code still works.
    static func secondsLeft(_ account: OtpAccount, at date: Date) -> Int {
        account.period - Int(Int64(date.timeIntervalSince1970.rounded(.down)) % Int64(account.period))
    }

    /// The code to fill in now: the next one when this one is about to end.
    static func codeToFill(_ account: OtpAccount, at date: Date) -> String {
        totp(account, at: secondsLeft(account, at: date) < 3 ? date.addingTimeInterval(3) : date)
    }

    /// "123456" → "123 456".
    static func spaced(_ code: String) -> String {
        let half = (code.count + 1) / 2
        return code.prefix(half) + " " + code.dropFirst(half)
    }

    // MARK: - Checking

    private static func label(_ text: String?) -> String {
        let clean = String((text ?? "").unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) })
        return String(clean.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
    }

    /// Checks and tidies an account; nil when it can't make codes.
    static func make(type: String? = nil, issuer: String? = nil, account: String? = nil, secret: String?,
                     algorithm: String? = nil, digits: Int? = nil, period: Int? = nil,
                     counter: Int64? = nil) -> OtpAccount? {
        guard let kind = OtpAccount.Kind(rawValue: (type ?? "totp").lowercased()),
              let bytes = secret.flatMap(base32Decode), (10...128).contains(bytes.count),
              let algorithm = OtpAccount.Algorithm(
                rawValue: (algorithm ?? "SHA1").uppercased().replacingOccurrences(of: "-", with: "")) else { return nil }
        let digits = digits ?? 6
        let period = period ?? 30
        let counter = counter ?? 0
        guard (6...8).contains(digits), (5...3600).contains(period), counter >= 0 else { return nil }
        return OtpAccount(kind: kind, issuer: label(issuer), account: label(account), secret: base32Encode(bytes),
                          algorithm: algorithm, digits: digits, period: period, counter: counter)
    }

    // MARK: - Links

    /// scheme://host/path?query, decoded (otpauth links aren't always valid URLs: spaces).
    private struct Link {
        var scheme: String
        var host: String
        var path: String
        var query: [String: String]

        init?(_ text: String) {
            let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let separator = text.range(of: "://"), separator.lowerBound > text.startIndex else { return nil }
            let rest = text[separator.upperBound...]
            let mark = rest.firstIndex(of: "?")
            let head = rest[..<(mark ?? rest.endIndex)]
            let slash = head.firstIndex(of: "/")
            guard let path = String(slash.map { head[head.index(after: $0)...] } ?? "").removingPercentEncoding else { return nil }
            var query: [String: String] = [:]
            if let mark {
                for pair in rest[rest.index(after: mark)...].split(separator: "&") {
                    let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                    guard let key = String(parts[0]).removingPercentEncoding,
                          let value = String(parts.count > 1 ? parts[1] : "").removingPercentEncoding else { return nil }
                    if query[key] == nil { query[key] = value }
                }
            }
            scheme = text[..<separator.lowerBound].lowercased()
            host = head[..<(slash ?? head.endIndex)].lowercased()
            self.path = path
            self.query = query
        }
    }

    /// One otpauth://totp/Issuer:name?secret=…&issuer=… link.
    static func parseOtpauth(_ uri: String) -> OtpAccount? {
        guard let link = Link(uri), link.scheme == "otpauth" else { return nil }
        let colon = link.path.firstIndex(of: ":")
        let fromLabel = colon.map { String(link.path[..<$0]) } ?? ""
        let account = colon.map { String(link.path[link.path.index(after: $0)...]) } ?? link.path
        let issuer = link.query["issuer"] ?? ""
        return make(type: link.host, issuer: issuer.isEmpty ? fromLabel : issuer, account: account,
                    secret: link.query["secret"], algorithm: link.query["algorithm"],
                    digits: link.query["digits"].map { Int($0) ?? -1 },
                    period: link.query["period"].map { Int($0) ?? -1 },
                    counter: link.query["counter"].map { Int64($0) ?? -1 })
    }

    static func isSetupLink(_ text: String) -> Bool {
        let lower = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return lower.hasPrefix("otpauth:") || lower.hasPrefix("otpauth-migration:")
    }

    // MARK: - Google Authenticator's export

    private enum Field {
        case number(UInt64)
        case bytes([UInt8])
    }

    /// The fields of one protobuf message, by number.
    private static func proto(_ data: [UInt8]) -> [UInt64: [Field]]? {
        var fields: [UInt64: [Field]] = [:]
        var i = 0
        func varint() -> UInt64? {
            var result: UInt64 = 0
            var shift: UInt64 = 0
            while shift < 64 {
                guard i < data.count else { return nil }
                let byte = data[i]
                i += 1
                result |= UInt64(byte & 0x7F) << shift
                if byte & 0x80 == 0 { return result }
                shift += 7
            }
            return nil
        }
        while i < data.count {
            guard let key = varint() else { return nil }
            switch key & 7 {
            case 0:
                guard let value = varint() else { return nil }
                fields[key >> 3, default: []].append(.number(value))
            case 2:
                guard let length = varint(), length <= UInt64(data.count - i) else { return nil }
                fields[key >> 3, default: []].append(.bytes(Array(data[i..<(i + Int(length))])))
                i += Int(length)
            case 1: i += 8
            case 5: i += 4
            default: return nil
            }
            if i > data.count { return nil }
        }
        return fields
    }

    /// otpauth-migration://offline?data=… — every account in it.
    static func parseMigration(_ uri: String) -> [OtpAccount]? {
        guard let link = Link(uri), link.scheme == "otpauth-migration", let text = link.query["data"] else { return nil }
        let base64 = text.replacingOccurrences(of: " ", with: "+")
            .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padded = base64 + String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let data = Data(base64Encoded: padded), let payload = proto(Array(data)) else { return nil }
        return (payload[1] ?? []).compactMap { raw in
            guard case .bytes(let bytes) = raw, let fields = proto(bytes),
                  case .bytes(let secret)? = fields[1]?.first else { return nil }
            func text(_ number: UInt64) -> String {
                if case .bytes(let bytes)? = fields[number]?.first { return String(decoding: bytes, as: UTF8.self) }
                return ""
            }
            func value(_ number: UInt64) -> UInt64? {
                if case .number(let value)? = fields[number]?.first { return value }
                return nil
            }
            let issuer = text(3)
            var name = text(2)
            if !issuer.isEmpty, name.hasPrefix(issuer + ":") { name.removeFirst(issuer.count + 1) }
            return make(type: value(6) == 1 ? "hotp" : "totp", issuer: issuer, account: name,
                        secret: base32Encode(Data(secret)),
                        algorithm: value(4) == 2 ? "SHA256" : value(4) == 3 ? "SHA512" : "SHA1",
                        digits: value(5) == 2 ? 8 : 6, counter: Int64(clamping: value(7) ?? 0))
        }
    }

    // MARK: - Which site an account is for

    /// "GitHub, Inc." → "github".
    static func issuerKey(_ issuer: String) -> String {
        let plain = issuer.lowercased().decomposedStringWithCompatibilityMapping
        return plain
            .replacingOccurrences(of: "[,.]?\\s*(inc|llc|ltd|gmbh|ag|corp|corporation|co)\\.?$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\\.(com|net|org|io|de|app)$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[^a-z0-9]", with: "", options: .regularExpression)
    }

    private static let twoPart: Set<String> = ["co", "com", "org", "net", "ac", "gov", "edu", "ne", "or", "gv"]

    /// The site ("github.com", "bbc.co.uk") and its name ("github") of a host.
    static func pageKeys(_ host: String) -> (site: String, name: String)? {
        let labels = host.lowercased().split(separator: ".").map(String.init)
        guard let last = labels.last else { return nil }
        if labels.count == 1 { return (last, issuerKey(last)) }
        let isTwoPart = labels.count >= 3 && last.count == 2 && twoPart.contains(labels[labels.count - 2])
        let take = isTwoPart ? 3 : 2
        return (labels.suffix(take).joined(separator: "."), issuerKey(labels[labels.count - take]))
    }

    /// Whether an account is for the page at `host`: its site, or exactly its issuer's name.
    static func matches(_ account: OtpAccount, host: String) -> Bool {
        guard let page = pageKeys(host) else { return false }
        if !account.site.isEmpty { return account.site == page.site }
        let issuer = issuerKey(account.issuer)
        return !issuer.isEmpty && issuer == page.name
    }

    /// What tells, while the codes are locked, whether a page may have one.
    static func indexKeys(_ account: OtpAccount) -> [String] {
        if !account.site.isEmpty { return ["site:" + account.site] }
        let name = issuerKey(account.issuer)
        return name.isEmpty ? [] : ["name:" + name]
    }

    static func pageIndexKeys(_ host: String) -> [String] {
        guard let page = pageKeys(host) else { return [] }
        return ["site:" + page.site, "name:" + page.name]
    }

    // MARK: - Importing

    struct Imported {
        var accounts: [OtpAccount]
        var error: String?
    }

    static let encryptedExport = "This export is encrypted with a password. Export again without a password, import it, then delete the file."

    private static func text(_ value: Any?) -> String? {
        if let string = value as? String { return string }
        return (value as? NSNumber)?.stringValue
    }

    private static func links(_ value: Any, into out: inout [String], depth: Int = 0) {
        guard depth <= 8, out.count <= 5000 else { return }
        if let string = value as? String {
            if string.hasPrefix("otpauth://") { out.append(string) }
        } else if let list = value as? [Any] {
            for item in list { links(item, into: &out, depth: depth + 1) }
        } else if let object = value as? [String: Any] {
            for key in object.keys.sorted() { links(object[key]!, into: &out, depth: depth + 1) }
        }
    }

    private static func importJSON(_ text: String) -> Imported {
        guard let data = text.data(using: .utf8), let json = try? JSONSerialization.jsonObject(with: data) else {
            return Imported(accounts: [], error: "This file isn't readable JSON.")
        }
        let object = json as? [String: Any]
        if object?["db"] is String { return Imported(accounts: [], error: encryptedExport) }
        let entries = (object?["db"] as? [String: Any])?["entries"] as? [Any] ?? []
        let aegis = entries.compactMap { entry -> OtpAccount? in
            guard let entry = entry as? [String: Any], let info = entry["info"] as? [String: Any] else { return nil }
            return make(type: Otp.text(entry["type"]), issuer: Otp.text(entry["issuer"]), account: Otp.text(entry["name"]),
                        secret: Otp.text(info["secret"]), algorithm: Otp.text(info["algo"]),
                        digits: Otp.text(info["digits"]).flatMap { Int($0) }, period: Otp.text(info["period"]).flatMap { Int($0) },
                        counter: Otp.text(info["counter"]).flatMap { Int64($0) })
        }
        if !aegis.isEmpty { return Imported(accounts: aegis) }
        var found: [String] = []
        links(json, into: &found)
        let accounts = found.compactMap(parseOtpauth)
        if !accounts.isEmpty { return Imported(accounts: accounts) }
        if let object, (object["encrypted"] as? Bool) == true || (object["salt"] != nil && object["content"] != nil) {
            return Imported(accounts: [], error: encryptedExport)
        }
        return Imported(accounts: [], error: "No two-factor accounts found in this file.")
    }

    /// A pasted, scanned or picked text: link(s), Google's export, or a Proton / Aegis JSON export.
    static func importText(_ input: String) -> Imported {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        if text.isEmpty { return Imported(accounts: [], error: "Nothing to import.") }
        if text.hasPrefix("{") || text.hasPrefix("[") { return importJSON(text) }
        let accounts = text.split(whereSeparator: \.isWhitespace).flatMap { word -> [OtpAccount] in
            let lower = word.lowercased()
            if lower.hasPrefix("otpauth-migration:") { return parseMigration(String(word)) ?? [] }
            if lower.hasPrefix("otpauth:") { return parseOtpauth(String(word)).map { [$0] } ?? [] }
            return []
        }
        // A single link may have real spaces in its label.
        if accounts.isEmpty, let one = parseOtpauth(text) { return Imported(accounts: [one]) }
        return accounts.isEmpty
            ? Imported(accounts: [], error: "No two-factor account found — expected an otpauth:// link.")
            : Imported(accounts: accounts)
    }

    /// The accounts of `found` that aren't in `current` yet (by their secret).
    static func fresh(_ found: [OtpAccount], in current: [OtpAccount]) -> [OtpAccount] {
        var known = Set(current.map(\.secret))
        return found.filter { known.insert($0.secret).inserted }
    }
}
