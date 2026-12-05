import SwiftUI
import UIKit

private struct HistoryDayGroup: Identifiable {
    let day: Date
    let entries: [HistoryEntry]
    var id: Date { day }

    var title: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(day) { return "Today" }
        if calendar.isDateInYesterday(day) { return "Yesterday" }
        return day.formatted(date: .complete, time: .omitted)
    }
}

@MainActor
struct HistoryView: View {
    @EnvironmentObject private var store: HistoryStore
    @Environment(\.dismiss) private var dismiss

    @ObservedObject private var searches = SearchHistoryStore.shared
    @State private var query: String = ""
    @State private var showsClearDialog: Bool = false
    @State private var mode: Mode = .pages

    /// Visited pages, or searches made from the address bar.
    enum Mode: String, CaseIterable, Identifiable {
        case pages = "Pages"
        case searches = "Searches"
        var id: String { rawValue }
    }

    private let onOpen: (URL) -> Void

    init(onOpen: @escaping (URL) -> Void) {
        self.onOpen = onOpen
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("Show", selection: $mode) {
                    ForEach(Mode.allCases) { mode in
                        Text(mode.rawValue).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                .padding(.vertical, 8)
                if mode == .pages {
                    content
                } else {
                    searchContent
                }
            }
                .pagesListBackground()
                .pagesNavigation(title: "History")
                .searchable(
                    text: $query,
                    placement: .navigationBarDrawer(displayMode: .always),
                    prompt: Text(mode == .pages ? "Search history" : "Search your searches")
                )
                .toolbar { toolbarContent }
        }
        .tint(Color.lumaAccent)
    }

    // MARK: Data

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isSearching: Bool {
        !trimmedQuery.isEmpty
    }

    private var groups: [HistoryDayGroup] {
        let calendar = Calendar.current
        let source: [HistoryEntry] = isSearching ? store.search(trimmedQuery, limit: 300) : store.entries
        var days: [Date] = []
        var buckets: [Date: [HistoryEntry]] = [:]
        for entry in source {
            let day = calendar.startOfDay(for: entry.visitedAt)
            if buckets[day] == nil {
                days.append(day)
                buckets[day] = [entry]
            } else {
                buckets[day]?.append(entry)
            }
        }
        days.sort { lhs, rhs in lhs > rhs }
        var result: [HistoryDayGroup] = []
        for day in days {
            let entries = (buckets[day] ?? []).sorted { lhs, rhs in lhs.visitedAt > rhs.visitedAt }
            result.append(HistoryDayGroup(day: day, entries: entries))
        }
        return result
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        let shown = groups
        if shown.isEmpty {
            emptyState
        } else {
            list(shown)
        }
    }

    @ViewBuilder
    private var emptyState: some View {
        if isSearching {
            PagesEmptyState(
                systemImage: "magnifyingglass",
                title: "No matches",
                message: "Nothing in your history matches “\(trimmedQuery)”."
            )
        } else {
            PagesEmptyState(
                systemImage: "clock",
                title: "No history yet",
                message: "Pages you visit show up here. Private tabs never leave a trace."
            )
        }
    }

    private func list(_ shown: [HistoryDayGroup]) -> some View {
        List {
            ForEach(shown) { group in
                Section {
                    ForEach(group.entries) { entry in
                        row(entry)
                    }
                    .listRowBackground(Color.lumaSolid)
                } header: {
                    Text(group.title)
                }
            }
        }
        .listStyle(.insetGrouped)
        .pagesListBackground()
    }

    private func row(_ entry: HistoryEntry) -> some View {
        Button {
            open(entry)
        } label: {
            PagesSiteRow(
                title: entry.title,
                url: entry.url,
                trailing: entry.visitedAt.formatted(date: .omitted, time: .shortened)
            )
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                store.remove(id: entry.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .contextMenu {
            Button {
                open(entry)
            } label: {
                Label("Open", systemImage: "arrow.up.right.square")
            }
            Button {
                UIPasteboard.general.string = entry.url
            } label: {
                Label("Copy Link", systemImage: "doc.on.doc")
            }
            Button(role: .destructive) {
                store.remove(id: entry.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button("Clear…") {
                showsClearDialog = true
            }
            .disabled(store.entries.isEmpty && searches.entries.isEmpty)
            .confirmationDialog(
                "Clear history",
                isPresented: $showsClearDialog,
                titleVisibility: .visible
            ) {
                Button("Last hour", role: .destructive) {
                    clear(since: Date().addingTimeInterval(-3600))
                }
                Button("Today", role: .destructive) {
                    clear(since: Calendar.current.startOfDay(for: Date()))
                }
                Button("All history", role: .destructive) {
                    clear(since: nil)
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This removes the visited pages and your searches from this device. It can't be undone.")
            }
        }
        ToolbarItem(placement: .confirmationAction) {
            Button("Done") {
                dismiss()
            }
        }
    }

    // MARK: Searches

    private struct SearchDayGroup: Identifiable {
        let day: Date
        let entries: [SearchEntry]
        var id: Date { day }
    }

    private var searchGroups: [SearchDayGroup] {
        let calendar = Calendar.current
        let source = isSearching ? searches.search(trimmedQuery) : searches.entries
        var order: [Date] = []
        var buckets: [Date: [SearchEntry]] = [:]
        for entry in source {
            let day = calendar.startOfDay(for: entry.searchedAt)
            if buckets[day] == nil { order.append(day) }
            buckets[day, default: []].append(entry)
        }
        return order.sorted(by: >).map { SearchDayGroup(day: $0, entries: buckets[$0] ?? []) }
    }

    @ViewBuilder
    private var searchContent: some View {
        let shown = searchGroups
        if shown.isEmpty {
            if isSearching {
                PagesEmptyState(
                    systemImage: "magnifyingglass",
                    title: "No matches",
                    message: "None of your searches matches “\(trimmedQuery)”."
                )
            } else {
                PagesEmptyState(
                    systemImage: "magnifyingglass",
                    title: "No searches yet",
                    message: "What you search for in the address bar shows up here. Private tabs never leave a trace."
                )
            }
        } else {
            List {
                ForEach(shown) { group in
                    Section {
                        ForEach(group.entries) { entry in
                            searchRow(entry)
                        }
                        .listRowBackground(Color.lumaSolid)
                    } header: {
                        Text(HistoryDayGroup(day: group.day, entries: []).title)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .pagesListBackground()
        }
    }

    private func searchRow(_ entry: SearchEntry) -> some View {
        Button {
            if let url = URL(string: entry.url) {
                onOpen(url)
                dismiss()
            }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(Color.lumaTextMuted)
                    .frame(width: 24)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.query)
                        .foregroundStyle(Color.lumaText)
                        .lineLimit(2)
                    Text(entry.engine)
                        .font(.footnote)
                        .foregroundStyle(Color.lumaTextMuted)
                }
                Spacer(minLength: 8)
                Text(entry.searchedAt.formatted(date: .omitted, time: .shortened))
                    .font(.footnote)
                    .foregroundStyle(Color.lumaTextMuted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                searches.remove(id: entry.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .contextMenu {
            Button {
                UIPasteboard.general.string = entry.query
            } label: {
                Label("Copy Search", systemImage: "doc.on.doc")
            }
            Button(role: .destructive) {
                searches.remove(id: entry.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    // MARK: Actions

    private func clear(since: Date?) {
        store.clear(since: since)
        searches.clear(since: since)
    }

    private func open(_ entry: HistoryEntry) {
        guard let url = URL(string: entry.url) else { return }
        onOpen(url)
        dismiss()
    }
}
