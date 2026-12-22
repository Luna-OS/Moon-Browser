import SwiftUI
import UIKit

/// Pages saved for later: the ones waiting, or the ones read.
@MainActor
struct ReadingListView: View {
    @ObservedObject private var store = ReadingStore.shared
    @Environment(\.dismiss) private var dismiss
    @State private var showsRead = false

    private let onOpen: (URL) -> Void

    init(onOpen: @escaping (URL) -> Void) {
        self.onOpen = onOpen
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("Show", selection: $showsRead) {
                    Text(store.unread.isEmpty ? "Unread" : "Unread (\(store.unread.count))").tag(false)
                    Text("Read").tag(true)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                .padding(.vertical, 8)
                content
            }
            .pagesListBackground()
            .pagesNavigation(title: "Reading List")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .tint(Color.lumaAccent)
    }

    @ViewBuilder
    private var content: some View {
        let shown = store.items.filter { ($0.readAt != nil) == showsRead }
        if shown.isEmpty {
            PagesEmptyState(systemImage: "books.vertical",
                            title: showsRead ? "Nothing read yet" : "Nothing to read yet",
                            message: showsRead ? "Pages you open from the list show up here."
                                : "Save a page from the menu, or a link by holding it, and it waits for you here.")
        } else {
            List {
                ForEach(shown) { item in
                    row(item)
                }
                .listRowBackground(Color.lumaSolid)
            }
            .listStyle(.insetGrouped)
            .pagesListBackground()
        }
    }

    private func row(_ item: ReadingItem) -> some View {
        Button {
            open(item)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                PagesSiteRow(title: item.title, url: item.url)
                if !item.excerpt.isEmpty {
                    Text(item.excerpt)
                        .font(.footnote)
                        .foregroundStyle(Color.lumaTextMuted)
                        .lineLimit(2)
                }
            }
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .leading) {
            Button {
                store.setRead(item.readAt == nil, id: item.id)
            } label: {
                Label(item.readAt == nil ? "Read" : "Unread", systemImage: item.readAt == nil ? "checkmark" : "circle")
            }
            .tint(Color.lumaAccent)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                store.remove(id: item.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .contextMenu {
            Button {
                store.setRead(item.readAt == nil, id: item.id)
            } label: {
                Label(item.readAt == nil ? "Mark as Read" : "Mark as Unread",
                      systemImage: item.readAt == nil ? "checkmark.circle" : "circle")
            }
            Button {
                UIPasteboard.general.string = item.url
            } label: {
                Label("Copy Link", systemImage: "doc.on.doc")
            }
            Button(role: .destructive) {
                store.remove(id: item.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    private func open(_ item: ReadingItem) {
        guard let url = URL(string: item.url) else { return }
        if item.readAt == nil { store.setRead(true, id: item.id) }
        onOpen(url)
        dismiss()
    }
}
