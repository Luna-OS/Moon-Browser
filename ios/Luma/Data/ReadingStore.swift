import Foundation

/// A page saved for later.
struct ReadingItem: Identifiable, Codable, Hashable {
    var id = UUID()
    var url: String
    var title: String
    var excerpt: String = ""
    var addedAt = Date()
    /// When it was read; nil while it waits.
    var readAt: Date?
}

/// The reading list, newest first.
@MainActor
final class ReadingStore: ObservableObject {
    static let shared = ReadingStore(fileURL: CoreStorage.fileURL("reading.json"))
    static let maxEntries = 1000

    @Published private(set) var items: [ReadingItem] = []

    /// Told of every entry removed by hand (sync remembers it).
    var onRemoved: ((String) -> Void)?

    private let fileURL: URL?

    /// `fileURL` nil keeps everything in memory (tests, previews).
    init(fileURL: URL?) {
        self.fileURL = fileURL
        if let fileURL, let stored = CoreStorage.load([ReadingItem].self, from: fileURL) {
            items = stored
        }
    }

    var unread: [ReadingItem] { items.filter { $0.readAt == nil } }

    func contains(_ url: String) -> Bool {
        items.contains { $0.url == url }
    }

    /// Saves a page; one already there moves to the top, unread again.
    func add(url: String, title: String, excerpt: String = "") {
        guard url.hasPrefix("https://") || url.hasPrefix("http://") else { return }
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        items.removeAll { $0.url == url }
        items.insert(ReadingItem(url: url, title: String((title.isEmpty ? Display.shortHost(url) : title).prefix(500)),
                                 excerpt: String(excerpt.prefix(400))), at: 0)
        if items.count > ReadingStore.maxEntries { items.removeLast(items.count - ReadingStore.maxEntries) }
        save()
    }

    func setRead(_ read: Bool, id: UUID) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        items[index].readAt = read ? Date() : nil
        save()
    }

    func remove(id: UUID) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        let url = items.remove(at: index).url
        save()
        onRemoved?(url)
    }

    /// The list as sync merged it: known addresses keep their id.
    func replaceAll(_ list: [ReadingItem]) {
        let ids = Dictionary(items.map { ($0.url, $0.id) }, uniquingKeysWith: { first, _ in first })
        let merged = list.map { item -> ReadingItem in
            var item = item
            item.id = ids[item.url] ?? item.id
            return item
        }
        guard merged != items else { return }
        items = merged
        save()
    }

    private func save() {
        guard let fileURL else { return }
        CoreStorage.save(items, to: fileURL)
    }
}
