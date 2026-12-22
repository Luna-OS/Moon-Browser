import SwiftUI

/// Icon-only toolbar button with a VoiceOver label and a comfortable hit area.
struct ChromeIconButton: View {
    let systemName: String
    let label: String
    var isEnabled: Bool = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.body.weight(.medium))
                .imageScale(.large)
                .frame(width: 44, height: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(isEnabled ? Color.lumaText : Color.lumaTextFaint)
        .disabled(!isEnabled)
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
    }
}

/// The "tabs" button: a rounded square with the number of open tabs.
struct TabCountButton: View {
    @EnvironmentObject private var tabs: TabManager
    @EnvironmentObject private var chrome: BrowserChromeModel

    private var count: Int { tabs.visibleTabs.count }

    var body: some View {
        Button {
            chrome.openTabSwitcher(tabs: tabs)
        } label: {
            ZStack {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .stroke(Color.lumaText, lineWidth: 1.6)
                    .frame(width: 22, height: 22)
                Text(count > 99 ? "∞" : "\(count)")
                    .font(.system(size: 12, weight: .bold, design: .rounded))
                    .foregroundStyle(Color.lumaText)
            }
            .frame(width: 44, height: 40)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityLabel(tabs.isPrivateMode ? "Private tabs" : "Tabs")
        .accessibilityValue("\(count) open")
    }
}

/// The `…` menu.
struct ChromeMenuButton: View {
    @ObservedObject var tab: Tab
    @EnvironmentObject private var tabs: TabManager
    @EnvironmentObject private var bookmarks: BookmarkStore
    @EnvironmentObject private var chrome: BrowserChromeModel
    @ObservedObject private var reading = ReadingStore.shared

    private var pageURL: String? { tab.url?.absoluteString }

    private var isBookmarked: Bool {
        guard let pageURL else { return false }
        return bookmarks.isBookmarked(pageURL)
    }

    var body: some View {
        Menu {
            tabSection
            librarySection
            pageSection
            Section {
                Button {
                    chrome.present(.settings)
                } label: {
                    Label("Settings", systemImage: "gearshape")
                }
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.body.weight(.medium))
                .imageScale(.large)
                .frame(width: 44, height: 40)
                .contentShape(Rectangle())
                .foregroundStyle(Color.lumaText)
        }
        .hoverEffect(.highlight)
        .accessibilityLabel("Menu")
    }

    private var tabSection: some View {
        Section {
            Button {
                chrome.openNewTab(in: tabs, isPrivate: false)
            } label: {
                Label("New Tab", systemImage: "plus.square")
            }
            Button {
                chrome.openNewTab(in: tabs, isPrivate: true)
            } label: {
                Label("New Private Tab", systemImage: "eyeglasses")
            }
            if !tabs.recentlyClosed.isEmpty {
                Button {
                    tabs.reopen()
                } label: {
                    Label("Reopen Closed Tab", systemImage: "arrow.uturn.backward.square")
                }
            }
        }
    }

    private var librarySection: some View {
        Section {
            Button {
                chrome.present(.bookmarks)
            } label: {
                Label("Bookmarks", systemImage: "book")
            }
            Button {
                chrome.present(.reading)
            } label: {
                Label(reading.unread.isEmpty ? "Reading List" : "Reading List (\(reading.unread.count))",
                      systemImage: "books.vertical")
            }
            Button {
                chrome.present(.history)
            } label: {
                Label("History", systemImage: "clock")
            }
            Button {
                chrome.present(.downloads)
            } label: {
                Label("Downloads", systemImage: "arrow.down.circle")
            }
            Button {
                chrome.present(.codes)
            } label: {
                Label("Two-Factor Codes", systemImage: "lock.shield")
            }
        }
    }

    private var pageSection: some View {
        Section {
            Button {
                toggleBookmark()
            } label: {
                Label(isBookmarked ? "Remove Bookmark" : "Add Bookmark",
                      systemImage: isBookmarked ? "star.slash" : "star")
            }
            .disabled(pageURL == nil)
            Button {
                chrome.addToReadingList(tab: tab)
            } label: {
                Label("Add to Reading List", systemImage: "text.badge.plus")
            }
            .disabled(pageURL == nil)
            Button {
                chrome.openFind()
            } label: {
                Label("Find on Page", systemImage: "magnifyingglass")
            }
            .disabled(pageURL == nil)
            Button {
                chrome.openReader(tab: tab)
            } label: {
                Label("Reader View", systemImage: "doc.plaintext")
            }
            .disabled(pageURL == nil)
            if #available(iOS 18.0, *) {
                if tab.isTranslated {
                    Button {
                        tab.showOriginal()
                    } label: {
                        Label("Show Original", systemImage: "character.bubble")
                    }
                } else {
                    Button {
                        chrome.translate(tab: tab)
                    } label: {
                        Label("Translate Page", systemImage: "character.bubble")
                    }
                    .disabled(pageURL == nil)
                }
            }
            ControlGroup {
                Button {
                    tab.zoomOut()
                } label: {
                    Label("Smaller", systemImage: "textformat.size.smaller")
                }
                .disabled(tab.zoom <= SitePreferences.zoomSteps.first! + 0.001)
                Button {
                    tab.resetZoom()
                } label: {
                    Text("\(Int((tab.zoom * 100).rounded())) %")
                }
                Button {
                    tab.zoomIn()
                } label: {
                    Label("Larger", systemImage: "textformat.size.larger")
                }
                .disabled(tab.zoom >= SitePreferences.zoomSteps.last! - 0.001)
            } label: {
                Text("Text Size")
            }
            .menuActionDismissBehavior(.disabled)
            .disabled(pageURL == nil)
            Button {
                chrome.present(.site)
            } label: {
                Label("Website Settings", systemImage: "slider.horizontal.3")
            }
            .disabled(pageURL == nil)
            Button {
                tab.setDesktopSite(!tab.isDesktopSite)
            } label: {
                Label(tab.isDesktopSite ? "Request Mobile Site" : "Request Desktop Site",
                      systemImage: tab.isDesktopSite ? "iphone" : "desktopcomputer")
            }
            .disabled(pageURL == nil)
            Button {
                chrome.present(.share)
            } label: {
                Label("Share", systemImage: "square.and.arrow.up")
            }
            .disabled(pageURL == nil)
        }
    }

    private func toggleBookmark() {
        guard let pageURL else { return }
        bookmarks.toggle(title: tab.displayTitle, url: pageURL)
        ChromeHaptics.success()
    }
}
