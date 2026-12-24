import SwiftUI
import UIKit

/// The sheets the browser chrome can present (Area D pages + the share sheet).
enum ChromeSheet: String, Identifiable {
    case bookmarks, reading, history, downloads, codes, settings, share, site, reader
    var id: String { rawValue }
}

/// Transient UI state of the browser chrome, shared by the iPhone and iPad layouts.
@MainActor
final class BrowserChromeModel: ObservableObject {
    @Published var isEditingAddress = false
    @Published var addressText = ""
    @Published var sheet: ChromeSheet?
    @Published var showsTabSwitcher = false
    @Published var showsFindBar = false
    /// The article the reader view shows.
    @Published var readerArticle: ReaderArticle?
    /// A short message for the person (an alert), e.g. "no article here".
    @Published var notice: String?
    /// Counts up for each "Translate Page" (the translation host reacts to it).
    @Published var translateRequest = 0

    // MARK: Address bar

    /// The single entry point for focusing the address field.
    func beginAddressEditing(tab: Tab?) {
        if showsFindBar {
            tab?.clearFind()
            showsFindBar = false
        }
        addressText = tab?.url?.absoluteString ?? ""
        isEditingAddress = true
    }

    func endAddressEditing() {
        isEditingAddress = false
    }

    func submitAddress(tab: Tab) {
        let text = addressText.trimmingCharacters(in: .whitespacesAndNewlines)
        isEditingAddress = false
        guard !text.isEmpty else { return }
        tab.loadInput(text)
    }

    func navigate(tab: Tab, to url: URL) {
        isEditingAddress = false
        tab.load(url)
    }

    // MARK: Tabs

    func openNewTab(in tabs: TabManager, isPrivate: Bool, focusAddress: Bool = false) {
        isEditingAddress = false
        showsFindBar = false
        let tab = tabs.newTab(url: nil, isPrivate: isPrivate, select: true)
        if tabs.isPrivateMode != isPrivate {
            tabs.isPrivateMode = isPrivate
        }
        if tabs.selectedTab?.id != tab.id {
            tabs.select(tab)
        }
        ChromeHaptics.tap()
        if focusAddress {
            beginAddressEditing(tab: tab)
        }
    }

    func select(_ tab: Tab, in tabs: TabManager) {
        isEditingAddress = false
        guard tabs.selectedTab?.id != tab.id else { return }
        tabs.select(tab)
    }

    func close(_ tab: Tab, in tabs: TabManager) {
        isEditingAddress = false
        tabs.close(tab)
        ChromeHaptics.tap()
    }

    func openTabSwitcher(tabs: TabManager) {
        isEditingAddress = false
        tabs.selectedTab?.updateSnapshot()
        showsTabSwitcher = true
    }

    // MARK: Find on page

    func openFind() {
        isEditingAddress = false
        showsFindBar = true
    }

    func closeFind(tab: Tab?) {
        tab?.clearFind()
        showsFindBar = false
    }

    // MARK: Reader view and translation

    func openReader(tab: Tab) {
        isEditingAddress = false
        Task { @MainActor in
            if let article = await tab.readerArticle() {
                readerArticle = article
                sheet = .reader
            } else {
                notice = "There is no article on this page to show in the reader view."
            }
        }
    }

    func translate(tab: Tab) {
        isEditingAddress = false
        translateRequest += 1
    }

    // MARK: Reading list

    func addToReadingList(tab: Tab) {
        guard let url = tab.url?.absoluteString else { return }
        let title = tab.displayTitle
        ChromeHaptics.success()
        Task { @MainActor in
            ReadingStore.shared.add(url: url, title: title, excerpt: await tab.pageExcerpt())
        }
    }

    // MARK: Sheets

    func present(_ sheet: ChromeSheet) {
        isEditingAddress = false
        self.sheet = sheet
    }
}

@MainActor
enum ChromeHaptics {
    static func tap() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    static func success() {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }
}
