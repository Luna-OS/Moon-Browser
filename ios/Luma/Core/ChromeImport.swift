import Foundation

/// Reading what Chrome and other browsers hand out: passwords as CSV
/// (Chrome: Google Password Manager → Settings → Export passwords) and
/// bookmarks as an HTML file. Only web addresses are taken. The same rules
/// as Android's core/ChromeImport.kt.
enum ChromeImport {
    struct Login: Equatable {
        var url: String
        var username: String
        var password: String
    }

    struct Link: Equatable {
        var title: String
        var url: String
    }

    private static func isWeb(_ url: String) -> Bool {
        url.hasPrefix("https://") || url.hasPrefix("http://")
    }

    /// name,url,username,password(,note), quoted where needed.
    static func passwords(_ csv: String) -> [Login] {
        let rows = parseCSV(csv)
        guard let header = rows.first?.map({ $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }),
              let url = header.firstIndex(of: "url"), let password = header.firstIndex(of: "password") else { return [] }
        let user = header.firstIndex(of: "username")
        return rows.dropFirst().compactMap { row in
            func field(_ index: Int?) -> String {
                guard let index, index < row.count else { return "" }
                return row[index]
            }
            let address = field(url).trimmingCharacters(in: .whitespacesAndNewlines)
            guard isWeb(address), !field(password).isEmpty else { return nil }
            return Login(url: address, username: field(user), password: field(password))
        }
    }

    /// RFC 4180: commas, quotes doubled inside quotes, line breaks inside quotes.
    static func parseCSV(_ text: String) -> [[String]] {
        var rows: [[String]] = []
        var row: [String] = []
        var field = String.UnicodeScalarView()
        var quoted = false
        let scalars = Array(text.unicodeScalars)
        var i = scalars.first == "\u{FEFF}" ? 1 : 0
        func endField() {
            row.append(String(field))
            field = String.UnicodeScalarView()
        }
        func endRow() {
            endField()
            if row.contains(where: { !$0.isEmpty }) { rows.append(row) }
            row = []
        }
        while i < scalars.count {
            let c = scalars[i]
            let next = i + 1 < scalars.count ? scalars[i + 1] : nil
            if quoted, c == "\"", next == "\"" {
                field.append("\"")
                i += 1
            } else if c == "\"" {
                quoted.toggle()
            } else if !quoted, c == "," {
                endField()
            } else if !quoted, c == "\n" || c == "\r" {
                if c == "\r", next == "\n" { i += 1 }
                endRow()
            } else {
                field.append(c)
            }
            i += 1
        }
        endRow()
        return rows
    }

    private static let link = try! NSRegularExpression(
        pattern: "<A\\s[^>]*?HREF\\s*=\\s*\"([^\"]*)\"[^>]*>(.*?)</A>",
        options: [.caseInsensitive, .dotMatchesLineSeparators])

    /// A Netscape bookmark file (what every browser exports): its links, in order.
    static func bookmarks(_ html: String) -> [Link] {
        let text = html as NSString
        var seen = Set<String>()
        return link.matches(in: html, range: NSRange(location: 0, length: text.length)).compactMap { match in
            let url = String(unescape(text.substring(with: match.range(at: 1)))
                .trimmingCharacters(in: .whitespacesAndNewlines).prefix(4096))
            guard isWeb(url), seen.insert(url).inserted else { return nil }
            let inner = text.substring(with: match.range(at: 2))
                .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            let title = unescape(inner).trimmingCharacters(in: .whitespacesAndNewlines)
            return Link(title: String((title.isEmpty ? url : title).prefix(500)), url: url)
        }
    }

    private static func unescape(_ text: String) -> String {
        text.replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&amp;", with: "&")
    }
}
