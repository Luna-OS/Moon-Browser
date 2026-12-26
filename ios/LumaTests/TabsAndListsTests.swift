import CryptoKit
import XCTest
@testable import Luma

@MainActor
final class ClosedTabsAndWorkspacesTests: XCTestCase {
    private func manager(_ paths: [String]) -> TabManager {
        let manager = TabManager()
        for path in paths {
            manager.newTab(url: URL(string: "https://example.com/\(path)")!, select: true)
        }
        return manager
    }

    func testClosedTabsComeBackLastOneFirst() throws {
        let manager = manager(["a", "b"])
        manager.close(manager.tabs[1])
        manager.close(manager.tabs[1])
        XCTAssertEqual(manager.recentlyClosed.map(\.url.path), ["/b", "/a"])
        manager.reopen()
        XCTAssertEqual(manager.selectedTab?.url?.path, "/b")
        XCTAssertEqual(manager.recentlyClosed.map(\.url.path), ["/a"])
        manager.reopen(manager.recentlyClosed.first)
        XCTAssertTrue(manager.recentlyClosed.isEmpty)
        manager.reopen()
        XCTAssertEqual(manager.tabs.count, 3)
    }

    func testPrivateEmptyAndSelfClosingTabsAreNotRemembered() {
        let manager = manager(["popup"])
        manager.close(manager.tabs[1], remember: false)
        manager.close(manager.tabs[0])
        let secret = manager.newTab(url: URL(string: "https://example.com/secret")!, isPrivate: true)
        manager.close(secret)
        XCTAssertTrue(manager.recentlyClosed.isEmpty)
    }

    func testClosedTabsAreCappedAndClearedWithTheHistory() async {
        let manager = TabManager()
        for number in 0..<(TabManager.maxRecentlyClosed + 5) {
            manager.close(manager.newTab(url: URL(string: "https://example.com/\(number)")!, select: false))
        }
        XCTAssertEqual(manager.recentlyClosed.count, TabManager.maxRecentlyClosed)
        XCTAssertEqual(manager.recentlyClosed.first?.url.path, "/\(TabManager.maxRecentlyClosed + 4)")
        await manager.clearBrowsingData(history: true, websiteData: false)
        XCTAssertTrue(manager.recentlyClosed.isEmpty)
    }

    func testAWorkspaceHasItsOwnTabs() {
        let manager = manager(["a"])
        XCTAssertTrue(manager.workspaces.isEmpty)
        let work = manager.newWorkspace(name: "  Work ")
        XCTAssertEqual(manager.workspaces.map(\.name), ["Main", "Work"])
        XCTAssertNotEqual(manager.workspaces[0].color, manager.workspaces[1].color)
        XCTAssertEqual(manager.activeWorkspace, work.id)
        XCTAssertEqual(manager.visibleTabs.count, 1)
        let workTab = manager.selectedTab
        XCTAssertNil(workTab?.url)

        manager.switchWorkspace(to: Workspace.mainID)
        XCTAssertEqual(manager.visibleTabs.count, 2)
        XCTAssertEqual(manager.selectedTab?.url?.path, "/a")
        manager.switchWorkspace(to: work.id)
        XCTAssertTrue(manager.selectedTab === workTab)
        // Another workspace's tab brings its workspace along.
        manager.select(manager.tabs[1])
        XCTAssertEqual(manager.activeWorkspace, Workspace.mainID)
        // Closing all closes this workspace's only.
        manager.closeAll(isPrivate: false)
        XCTAssertEqual(manager.tabs(in: work.id).count, 1)
        XCTAssertEqual(manager.visibleTabs.count, 1)
    }

    func testMovingATabToAnotherWorkspace() {
        let manager = manager(["a", "b"])
        let work = manager.newWorkspace(name: "Work")
        manager.switchWorkspace(to: Workspace.mainID)
        let moved = manager.selectedTab!
        manager.newGroup(with: moved, title: "Group")
        manager.move(moved, toWorkspace: work.id)
        XCTAssertNil(moved.groupID)
        XCTAssertTrue(manager.groups.isEmpty)
        XCTAssertEqual(manager.activeWorkspace, Workspace.mainID)
        XCTAssertFalse(manager.selectedTab === moved)
        XCTAssertTrue(manager.tabs(in: work.id).contains { $0 === moved })
        // Nowhere to go.
        manager.move(moved, toWorkspace: "gone")
        XCTAssertEqual(moved.workspaceID, work.id)
    }

    func testDeletingAWorkspace() {
        let manager = manager(["a"])
        let work = manager.newWorkspace(name: "")
        XCTAssertEqual(manager.workspaces.last?.name, "Workspace 2")
        manager.newTab(url: URL(string: "https://example.com/work")!, select: true)
        manager.renameWorkspace(work.id, to: "Job")
        manager.renameWorkspace(work.id, to: "   ")
        XCTAssertEqual(manager.workspaces.last?.name, "Job")
        manager.deleteWorkspace(Workspace.mainID)
        XCTAssertEqual(manager.workspaces.count, 2)
        manager.deleteWorkspace(work.id)
        XCTAssertTrue(manager.workspaces.isEmpty)
        XCTAssertEqual(manager.activeWorkspace, Workspace.mainID)
        XCTAssertEqual(manager.selectedTab?.url?.path, "/a")
        XCTAssertEqual(manager.recentlyClosed.map(\.url.path), ["/work"])
    }

    func testPrivateTabsAreInNoWorkspace() {
        let manager = manager(["a"])
        let work = manager.newWorkspace(name: "Work")
        manager.isPrivateMode = true
        XCTAssertEqual(manager.visibleTabs.count, 1)
        manager.isPrivateMode = false
        XCTAssertEqual(manager.activeWorkspace, work.id)
        XCTAssertEqual(manager.selectedTab?.workspaceID, work.id)
    }

    func testTheSessionKeepsWorkspaces() {
        let settings = AppSettings.shared
        let (restores, clears) = (settings.restoreTabs, settings.clearOnExit)
        defer { (settings.restoreTabs, settings.clearOnExit) = (restores, clears) }
        (settings.restoreTabs, settings.clearOnExit) = (true, false)

        let manager = manager(["a", "b"])
        let work = manager.newWorkspace(name: "Work")
        manager.newTab(url: URL(string: "https://example.com/work")!, select: true)
        manager.saveSession()

        let restored = TabManager()
        restored.restoreSession()
        XCTAssertEqual(restored.workspaces, manager.workspaces)
        XCTAssertEqual(restored.activeWorkspace, work.id)
        XCTAssertEqual(restored.selectedTab?.url?.path, "/work")
        XCTAssertEqual(restored.tabs(in: Workspace.mainID).map(\.url?.path), ["/a", "/b"])

        // Without the tabs, the workspaces stay.
        settings.restoreTabs = false
        manager.saveSession()
        let empty = TabManager()
        empty.restoreSession()
        XCTAssertEqual(empty.workspaces, manager.workspaces)
        XCTAssertEqual(empty.tabs.count, 1)
        XCTAssertEqual(empty.selectedTab?.workspaceID, work.id)

        settings.clearOnExit = true
        manager.saveSession()
        let fresh = TabManager()
        fresh.restoreSession()
        XCTAssertTrue(fresh.workspaces.isEmpty)
    }

    func testNothingIsWrittenOverTheTabsBeforeTheyAreBack() async throws {
        let settings = AppSettings.shared
        let (restores, clears) = (settings.restoreTabs, settings.clearOnExit)
        defer { (settings.restoreTabs, settings.clearOnExit) = (restores, clears) }
        (settings.restoreTabs, settings.clearOnExit) = (true, false)
        manager(["kept"]).saveSession()

        // Opened by a link: its tab is there before those of last time.
        let early = manager(["link"])
        XCTAssertFalse(early.sessionRestored)
        early.saveSessionSoon()
        try await Task.sleep(nanoseconds: 2_500_000_000)
        early.restoreSession()
        XCTAssertTrue(early.sessionRestored)
        XCTAssertEqual(early.tabs.compactMap(\.url?.path), ["/kept", "/link"])

        // From here on every change is saved by itself.
        early.newTab(url: URL(string: "https://example.com/later")!, select: false)
        try await Task.sleep(nanoseconds: 2_500_000_000)
        let next = TabManager()
        next.restoreSession()
        XCTAssertEqual(next.tabs.compactMap(\.url?.path), ["/kept", "/link", "/later"])
    }
}

@MainActor
final class ReadingStoreTests: XCTestCase {
    func testSavingReadingAndRemoving() {
        let store = ReadingStore(fileURL: nil)
        var removed: [String] = []
        store.onRemoved = { removed.append($0) }
        store.add(url: "https://a.example/1", title: " One ", excerpt: "About one")
        store.add(url: "https://b.example/2", title: "")
        store.add(url: "luma://nothing", title: "No")
        XCTAssertEqual(store.items.map(\.title), ["b.example", "One"])
        store.setRead(true, id: store.items[1].id)
        XCTAssertEqual(store.unread.map(\.url), ["https://b.example/2"])
        // Saved again: on top, and unread.
        store.add(url: "https://a.example/1", title: "One")
        XCTAssertEqual(store.items.map(\.url), ["https://a.example/1", "https://b.example/2"])
        XCTAssertEqual(store.unread.count, 2)
        store.remove(id: store.items[0].id)
        XCTAssertEqual(removed, ["https://a.example/1"])
    }

    func testSyncKeepsKnownEntries() {
        let store = ReadingStore(fileURL: nil)
        store.add(url: "https://a.example/1", title: "One")
        let id = store.items[0].id
        store.onRemoved = { _ in XCTFail("sync isn't a removal") }
        store.replaceAll([ReadingItem(url: "https://c.example/3", title: "Three"),
                          ReadingItem(url: "https://a.example/1", title: "One", readAt: Date())])
        XCTAssertEqual(store.items.map(\.title), ["Three", "One"])
        XCTAssertEqual(store.items[1].id, id)
        XCTAssertEqual(store.unread.count, 1)
        store.replaceAll([])
        XCTAssertTrue(store.items.isEmpty)
    }
}

@MainActor
final class BookmarkSyncTests: XCTestCase {
    func testRemovedAddressesAreReported() {
        let store = BookmarkStore(fileURL: nil)
        var removed: [String] = []
        store.onRemoved = { removed.append($0) }
        XCTAssertEqual(store.add([(title: "One", url: "https://a.example/1"), (title: "Two", url: "https://b.example/2"),
                                  (title: "One again", url: "https://a.example/1"), (title: "Three", url: "https://c.example/3")]), 3)
        XCTAssertEqual(store.add([(title: "Two", url: "https://b.example/2")]), 0)
        var first = store.bookmarks[0]
        first.title = "Renamed"
        store.update(first)
        XCTAssertTrue(removed.isEmpty)
        first.url = "https://a.example/new"
        store.update(first)
        store.remove(id: store.bookmarks[1].id)
        store.toggle(title: "Three", url: "https://c.example/3")
        XCTAssertEqual(removed, ["https://a.example/1", "https://b.example/2", "https://c.example/3"])
    }

    func testMergedListKeepsTheOrderHere() {
        let store = BookmarkStore(fileURL: nil)
        store.add([(title: "One", url: "https://a.example/1"), (title: "Two", url: "https://b.example/2"),
                   (title: "Three", url: "https://c.example/3")])
        let ids = store.bookmarks.map(\.id)
        store.onRemoved = { _ in XCTFail("sync isn't a removal") }
        store.replaceAll([Bookmark(title: "New", url: "https://d.example/4"), Bookmark(title: "Three", url: "https://c.example/3"),
                          Bookmark(title: "Number one", url: "https://a.example/1")])
        XCTAssertEqual(store.bookmarks.map(\.title), ["Number one", "Three", "New"])
        XCTAssertEqual(Array(store.bookmarks.map(\.id).prefix(2)), [ids[0], ids[2]])
    }
}

/// Keys in memory: the keychain needs a signed app and someone to unlock it.
final class MemoryOtpKeys: OtpKeyStore, @unchecked Sendable {
    var key: SymmetricKey?
    var index: Set<String>?
    var isCancelled = false
    var reads = 0

    func read(reason: String) async throws -> SymmetricKey? {
        reads += 1
        if isCancelled { throw OtpVaultError.notUnlocked }
        return key
    }

    func create() throws -> SymmetricKey {
        let new = SymmetricKey(size: .bits256)
        key = new
        return new
    }

    func delete() { (key, index) = (nil, nil) }
    func readIndex() -> Set<String>? { index }
    func writeIndex(_ index: Set<String>) { self.index = index }
}

@MainActor
final class OtpVaultTests: XCTestCase {
    private var file = URL(fileURLWithPath: "/")
    private let keys = MemoryOtpKeys()

    override func setUp() async throws {
        file = FileManager.default.temporaryDirectory.appendingPathComponent("vault-\(UUID().uuidString).bin")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: file)
    }

    private func account(_ issuer: String, kind: OtpAccount.Kind = .totp) throws -> OtpAccount {
        var account = try XCTUnwrap(Otp.make(issuer: issuer, account: "luna@example.com", secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"))
        account.kind = kind
        return account
    }

    func testAccountsAreSealedAndOpenAgain() async throws {
        let vault = OtpVault(keys: keys, file: file)
        XCTAssertFalse(vault.mayHave(host: "github.com"))
        XCTAssertThrowsError(try vault.add([account("GitHub")]))
        // Nothing there yet: nothing to unlock.
        try await vault.open(reason: "")
        XCTAssertEqual(keys.reads, 0)
        XCTAssertEqual(try vault.add([account("GitHub")]), 1)
        XCTAssertEqual(try vault.add([account("GitHub")]), 0)

        let sealed = try Data(contentsOf: file)
        XCTAssertNil(sealed.range(of: Data("GitHub".utf8)))
        XCTAssertNil(sealed.range(of: Data("JBSWY3DP".utf8)))
        XCTAssertTrue(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup ?? false)

        vault.lock()
        XCTAssertNil(vault.accounts)
        XCTAssertThrowsError(try vault.save([]))
        XCTAssertTrue(vault.mayHave(host: "github.com"))
        XCTAssertFalse(vault.mayHave(host: "example.com"))
        XCTAssertFalse(keys.index?.contains { $0.contains("github") } ?? true)

        let again = OtpVault(keys: keys, file: file)
        try await again.open(reason: "")
        XCTAssertEqual(again.accounts?.map(\.issuer), ["GitHub"])
    }

    func testCancellingChangesNothing() async throws {
        let vault = OtpVault(keys: keys, file: file)
        try await vault.open(reason: "")
        try vault.add([account("GitHub")])
        vault.lock()
        keys.isCancelled = true
        do {
            try await vault.open(reason: "")
            XCTFail("opened")
        } catch OtpVaultError.notUnlocked {}
        XCTAssertNil(vault.accounts)
        XCTAssertFalse(vault.isBroken)
        keys.isCancelled = false
        try await vault.open(reason: "")
        XCTAssertEqual(vault.accounts?.count, 1)
    }

    func testALostKeyIsSaidAndNotPaintedOver() async throws {
        let vault = OtpVault(keys: keys, file: file)
        try await vault.open(reason: "")
        try vault.add([account("GitHub")])
        vault.lock()
        keys.key = nil
        do {
            try await vault.open(reason: "")
            XCTFail("opened")
        } catch OtpVaultError.failed {}
        XCTAssertTrue(vault.isBroken)
        XCTAssertTrue(vault.exists)
        vault.deleteAll()
        XCTAssertFalse(vault.exists)
        try await vault.open(reason: "")
        XCTAssertEqual(vault.accounts, [])
    }

    func testCounterCodesMoveOn() async throws {
        let vault = OtpVault(keys: keys, file: file)
        try await vault.open(reason: "")
        try vault.add([account("Bank", kind: .hotp)])
        let first = try vault.useCode(of: XCTUnwrap(vault.accounts?.first))
        let second = try vault.useCode(of: XCTUnwrap(vault.accounts?.first))
        XCTAssertNotEqual(first, second)
        XCTAssertEqual(vault.accounts?.first?.counter, 2)
    }
}

final class SettingsSearchTests: XCTestCase {
    func testFindsSectionsByTheStartsOfWords() {
        XCTAssertTrue(SettingsSearch.matches("", SettingsSearch.codes))
        XCTAssertTrue(SettingsSearch.matches("2fa", SettingsSearch.codes))
        XCTAssertTrue(SettingsSearch.matches("Two-Fac", SettingsSearch.codes))
        XCTAssertTrue(SettingsSearch.matches("  AD track ", SettingsSearch.shield))
        XCTAssertFalse(SettingsSearch.matches("2fa", SettingsSearch.shield))
        XCTAssertFalse(SettingsSearch.matches("ad nothing", SettingsSearch.shield))
        XCTAssertEqual(SettingsSearch.all.filter { SettingsSearch.matches("qr", $0) }, [SettingsSearch.codes, SettingsSearch.sync])
    }
}
