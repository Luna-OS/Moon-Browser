import Foundation
import UIKit

/// A search made from the address bar.
struct SearchEntry: Identifiable, Codable, Hashable {
    var id: UUID
    var query: String
    /// The engine's (or bang's) name.
    var engine: String
    /// The results page, opened again from the history.
    var url: String
    var searchedAt: Date
}

/// The searches made from the address bar, newest first. Private tabs
/// never record any.
@MainActor
final class SearchHistoryStore: ObservableObject {
    static let shared = SearchHistoryStore(fileURL: CoreStorage.fileURL("searches.json"))

    static let maxEntries = 2000

    @Published private(set) var entries: [SearchEntry] = []

    private let fileURL: URL?
    private var backgroundObserver: NSObjectProtocol?
    private var needsSave = false

    /// `fileURL` nil keeps everything in memory (tests).
    init(fileURL: URL?) {
        self.fileURL = fileURL
        if let fileURL, let stored = CoreStorage.load([SearchEntry].self, from: fileURL) {
            entries = Array(stored.sorted { $0.searchedAt > $1.searchedAt }.prefix(Self.maxEntries))
        }
        if fileURL != nil {
            backgroundObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in self?.flush() }
            }
        }
    }

    /// Records a search. The same query again within a minute only moves up.
    func record(query: String, engine: String, url: String, now: Date = Date()) {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, url.lowercased().hasPrefix("http") else { return }
        if let i = entries.firstIndex(where: { $0.query == text }),
           now.timeIntervalSince(entries[i].searchedAt) < 60 {
            var entry = entries.remove(at: i)
            entry.searchedAt = now
            entry.url = url
            entry.engine = engine
            entries.insert(entry, at: 0)
        } else {
            entries.insert(SearchEntry(id: UUID(), query: text, engine: engine, url: url, searchedAt: now), at: 0)
            if entries.count > Self.maxEntries { entries.removeLast(entries.count - Self.maxEntries) }
        }
        save()
    }

    func remove(id: UUID) {
        entries.removeAll { $0.id == id }
        save()
    }

    /// Removes the searches since the date; nil removes all.
    func clear(since: Date?) {
        if let since { entries.removeAll { $0.searchedAt >= since } } else { entries.removeAll() }
        save()
        flush()
    }

    /// Searches whose text contains every word of the query.
    func search(_ query: String) -> [SearchEntry] {
        let tokens = CoreStorage.tokens(query)
        guard !tokens.isEmpty else { return entries }
        return entries.filter { entry in
            let haystack = CoreStorage.fold(entry.query + " " + entry.engine)
            return tokens.allSatisfy { haystack.contains($0) }
        }
    }

    func flush() {
        guard needsSave, let fileURL else { return }
        needsSave = false
        CoreStorage.save(entries, to: fileURL)
    }

    private func save() {
        needsSave = true
        guard fileURL != nil else { return }
        // Few and small: written right away, so a crash loses nothing.
        flush()
    }
}
