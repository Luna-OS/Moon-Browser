import SwiftUI
import XCTest
@testable import Luma

/// Lays the pages out in a window, as the app does. With `LUMA_SHOTS` set (CI:
/// `TEST_RUNNER_LUMA_SHOTS`), a picture of each goes into that folder.
@MainActor
final class LookTests: XCTestCase {
    private func show<Page: View>(_ name: String, _ page: Page, tabs: TabManager? = nil, isDark: Bool = true) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert
        let tabs = tabs ?? TabManager()
        let chrome = BrowserChromeModel()
        window.rootViewController = UIHostingController(rootView: page
            .environmentObject(AppSettings.shared)
            .environmentObject(tabs)
            .environmentObject(chrome)
            .environmentObject(BookmarkStore.shared)
            .environmentObject(HistoryStore.shared)
            .environmentObject(DownloadManager.shared)
            .environmentObject(ContentBlocker.shared)
            .environment(\.scenePhase, .active)
            .preferredColorScheme(isDark ? .dark : .light)
            .tint(Color.lumaAccent))
        window.overrideUserInterfaceStyle = isDark ? .dark : .light
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(nanoseconds: 800_000_000)
        XCTAssertGreaterThan(window.bounds.width, 100)
        guard let folder = ProcessInfo.processInfo.environment["LUMA_SHOTS"], !folder.isEmpty else { return }
        let picture = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        try picture.pngData()?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
    }

    func testTwoFactorCodes() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("look-\(UUID().uuidString).bin")
        defer { try? FileManager.default.removeItem(at: file) }
        let vault = OtpVault(keys: MemoryOtpKeys(), file: file)
        try await vault.open(reason: "")
        try await show("codes-empty", NavigationStack { TwoFactorPage(vault: vault) })
        try await vault.open(reason: "")
        try await show("codes-empty-day", NavigationStack { TwoFactorPage(vault: vault) }, isDark: false)
        // The page locks when it goes.
        try await vault.open(reason: "")
        let accounts = ["GitHub": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", "Discord": "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU",
                        "Proton": "MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK", "Bank": "NBSWY3DPO5XXE3DENBSWY3DPO5XXE3DE"]
        try vault.add(accounts.compactMap { Otp.make(issuer: $0.key, account: "luna@example.com", secret: $0.value) })
        XCTAssertEqual(vault.accounts?.count, 4)
        try await show("codes", NavigationStack { TwoFactorPage(vault: vault) })
    }

    func testTabSwitcher() async throws {
        let tabs = TabManager()
        for address in ["https://example.com/moon", "https://example.org/tides"] {
            tabs.newTab(url: URL(string: address)!, select: false)
        }
        tabs.newWorkspace(name: "Work")
        tabs.switchWorkspace(to: Workspace.mainID)
        try await show("switcher", TabSwitcherView(), tabs: tabs)
    }

    func testReadingList() async throws {
        let store = ReadingStore.shared
        let before = store.items
        defer { store.replaceAll(before) }
        store.replaceAll([
            ReadingItem(url: "https://example.com/moon", title: "How the Moon got its craters", excerpt: "Four billion years of impacts, and what they tell us about the Earth."),
            ReadingItem(url: "https://example.org/tides", title: "Tides, explained")
        ])
        try await show("reading", ReadingListView(onOpen: { _ in }))
    }

    func testSettingsAndSync() async throws {
        try await show("settings", SettingsView())
        try await show("sync", NavigationStack { SyncView() })
        try await show("passwords", NavigationStack { PasswordsView() })
        try await show("bookmarks", BookmarksView(onOpen: { _ in }))
    }
}
