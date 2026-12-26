import SwiftUI
import UIKit
import WebKit

/// Owns the normal and the private tab sets, the selection, and the session file.
@MainActor
final class TabManager: ObservableObject {
    @Published private(set) var tabs: [Tab] = []
    @Published private(set) var privateTabs: [Tab] = []
    @Published var isPrivateMode: Bool = false {
        didSet {
            if oldValue != isPrivateMode, !suppressModeChange {
                modeDidChange()
            }
        }
    }
    @Published private(set) var selectedTab: Tab?
    /// Tab groups, normal and private; a group goes when its last tab does.
    @Published private(set) var groups: [TabGroup] = []

    /// Workspaces, none until a second one is made. Every normal tab is in one.
    @Published private(set) var workspaces: [Workspace] = []
    @Published private(set) var activeWorkspace = Workspace.mainID
    /// Tabs closed lately, newest first; never private ones, and only until Luma quits.
    @Published private(set) var recentlyClosed: [ClosedTab] = []
    static let maxRecentlyClosed = 20

    private var suppressModeChange = false
    private var saveTask: Task<Void, Never>?
    /// The tabs of last time are back (or there were none). Nothing is saved
    /// before that: they would be written over.
    private(set) var sessionRestored = false
    /// The tab last shown of each workspace.
    private var lastSelected: [String: UUID] = [:]
    private var lastSelectedPrivate: UUID?
    /// One shared in-memory store for all private tabs; dropped with the last private tab.
    private var privateStore: WKWebsiteDataStore?
    private var popupTabIDs = Set<UUID>()

    init() {
        let first = Tab(isPrivate: false, manager: self)
        tabs = [first]
        selectedTab = first
        lastSelected[Workspace.mainID] = first.id
    }

    /// The tabs to show: the private ones, or those of the workspace.
    var visibleTabs: [Tab] { isPrivateMode ? privateTabs : workspaceTabs }
    private var workspaceTabs: [Tab] { tabs(in: activeWorkspace) }

    func tabs(in workspace: String) -> [Tab] {
        tabs.filter { $0.workspaceID == workspace }
    }

    // MARK: - Creating / selecting / closing

    @discardableResult
    func newTab(url: URL? = nil, isPrivate: Bool? = nil, select: Bool = true) -> Tab {
        let makePrivate = isPrivate ?? isPrivateMode
        let tab = makeTab(isPrivate: makePrivate)
        if makePrivate {
            privateTabs.append(tab)
        } else {
            tabs.append(tab)
        }
        if let url {
            tab.load(url)
        }
        if select {
            self.select(tab)
        }
        saveSessionSoon()
        return tab
    }

    func select(_ tab: Tab) {
        guard contains(tab) else { return }
        if let current = selectedTab, current !== tab {
            current.updateSnapshot()
        }
        if tab.isPrivate != isPrivateMode {
            let leavingPrivate = isPrivateMode
            suppressModeChange = true
            isPrivateMode = tab.isPrivate
            suppressModeChange = false
            if leavingPrivate { prunePristinePrivateTabs() }
        }
        if tab.isPrivate {
            lastSelectedPrivate = tab.id
        } else {
            lastSelected[tab.workspaceID] = tab.id
            if activeWorkspace != tab.workspaceID { activeWorkspace = tab.workspaceID }
        }
        if selectedTab !== tab {
            selectedTab = tab
        }
        tab.activate()
        saveSessionSoon()
    }

    func close(_ tab: Tab, remember: Bool = true) {
        let wasSelected = selectedTab === tab
        // Its place among its neighbours: the next tab is one of them.
        let neighbours = tab.isPrivate ? privateTabs : tabs(in: tab.workspaceID)
        guard let index = neighbours.firstIndex(where: { $0 === tab }) else { return }
        if remember { rememberClosed(tab) }
        if tab.isPrivate {
            privateTabs.removeAll { $0 === tab }
        } else {
            tabs.removeAll { $0 === tab }
        }
        popupTabIDs.remove(tab.id)
        if wasSelected { selectedTab = nil }
        tab.teardown()
        pruneGroups()
        saveSessionSoon()
        if tab.isPrivate, privateTabs.isEmpty {
            privateStore = nil
            SitePreferences.shared.clearPrivate()
        }
        guard wasSelected else { return }
        let remaining = tab.isPrivate ? privateTabs : tabs(in: tab.workspaceID)
        if remaining.isEmpty {
            newTab(isPrivate: tab.isPrivate, select: true)
        } else {
            select(remaining[min(index, remaining.count - 1)])
        }
    }

    /// Closes the private tabs, or the workspace's (the other workspaces keep theirs).
    func closeAll(isPrivate: Bool) {
        let closing = isPrivate ? privateTabs : workspaceTabs
        let selectionAffected = selectedTab.map { $0.isPrivate == isPrivate } ?? true
        if selectionAffected { selectedTab = nil }
        if isPrivate {
            privateTabs = []
            lastSelectedPrivate = nil
        } else {
            for tab in closing.reversed() { rememberClosed(tab) }
            tabs.removeAll { $0.workspaceID == activeWorkspace }
            lastSelected[activeWorkspace] = nil
        }
        for tab in closing {
            popupTabIDs.remove(tab.id)
            tab.teardown()
        }
        pruneGroups()
        saveSessionSoon()
        if isPrivate {
            privateStore = nil
            SitePreferences.shared.clearPrivate()
        }
        if isPrivate == isPrivateMode {
            newTab(isPrivate: isPrivate, select: true)
        }
    }

    // MARK: - Recently closed

    private func rememberClosed(_ tab: Tab) {
        guard !tab.isPrivate, let url = tab.url, TabManager.isRestorable(url) else { return }
        recentlyClosed.insert(ClosedTab(url: url, title: tab.displayTitle), at: 0)
        if recentlyClosed.count > TabManager.maxRecentlyClosed { recentlyClosed.removeLast() }
    }

    /// Opens a closed tab again, in front; without one, the last one closed.
    func reopen(_ closed: ClosedTab? = nil) {
        guard let closed = closed ?? recentlyClosed.first else { return }
        recentlyClosed.removeAll { $0.id == closed.id }
        newTab(url: closed.url, isPrivate: false, select: true)
    }

    // MARK: - Workspaces

    /// Shows another workspace, with the tab last shown there.
    func switchWorkspace(to id: String) {
        guard id != activeWorkspace, workspaces.contains(where: { $0.id == id }) else { return }
        activeWorkspace = id
        guard !isPrivateMode else { return }
        let set = workspaceTabs
        if let tab = set.first(where: { $0.id == lastSelected[id] }) ?? set.last {
            select(tab)
        } else {
            newTab(isPrivate: false, select: true)
        }
    }

    /// A new workspace, shown at once; the first one also names the tabs there were.
    @discardableResult
    func newWorkspace(name: String) -> Workspace {
        if workspaces.isEmpty {
            workspaces.append(Workspace(id: Workspace.mainID, name: "Main", color: .purple))
        }
        let name = TabManager.cleanWorkspaceName(name)
        let workspace = Workspace(id: UUID().uuidString, name: name.isEmpty ? "Workspace \(workspaces.count + 1)" : name,
                                  color: .next(after: [.grey] + workspaces.map(\.color)))
        workspaces.append(workspace)
        switchWorkspace(to: workspace.id)
        return workspace
    }

    func renameWorkspace(_ id: String, to name: String) {
        let name = TabManager.cleanWorkspaceName(name)
        guard !name.isEmpty, let index = workspaces.firstIndex(where: { $0.id == id }) else { return }
        workspaces[index].name = name
    }

    /// Removes a workspace and closes its tabs (the first one stays).
    func deleteWorkspace(_ id: String) {
        guard id != Workspace.mainID, workspaces.contains(where: { $0.id == id }) else { return }
        if activeWorkspace == id { switchWorkspace(to: Workspace.mainID) }
        let closing = tabs(in: id)
        tabs.removeAll { $0.workspaceID == id }
        for tab in closing {
            rememberClosed(tab)
            popupTabIDs.remove(tab.id)
            tab.teardown()
        }
        lastSelected[id] = nil
        workspaces.removeAll { $0.id == id }
        if workspaces.count == 1 { workspaces = [] }
        pruneGroups()
    }

    /// Moves a tab into another workspace (and out of its group).
    func move(_ tab: Tab, toWorkspace id: String) {
        guard !tab.isPrivate, tab.workspaceID != id, contains(tab), workspaces.contains(where: { $0.id == id }) else { return }
        objectWillChange.send()
        let left = tab.workspaceID
        tab.groupID = nil
        tab.workspaceID = id
        pruneGroups()
        if lastSelected[left] == tab.id { lastSelected[left] = nil }
        guard selectedTab === tab else { return }
        if let next = tabs(in: left).last {
            select(next)
        } else {
            newTab(isPrivate: false, select: true)
        }
    }

    nonisolated static func cleanWorkspaceName(_ name: String) -> String {
        String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
    }

    func open(externalURL: URL) {
        guard let target = TabManager.resolveExternal(externalURL) else { return }
        if let current = selectedTab, !current.isPrivate, current.isPristine {
            current.load(target)
        } else if !isPrivateMode, let reusable = workspaceTabs.last, reusable.isPristine {
            reusable.load(target)
            select(reusable)
        } else {
            newTab(url: target, isPrivate: false, select: true)
        }
    }

    // MARK: - Tab groups

    func group(_ id: UUID?) -> TabGroup? {
        guard let id else { return nil }
        return groups.first { $0.id == id }
    }

    /// Puts a tab into a new group (coloured unlike the others) and returns it.
    @discardableResult
    func newGroup(with tab: Tab, title: String = "") -> TabGroup {
        let group = TabGroup(title: TabManager.cleanGroupTitle(title),
                             color: .next(after: groups.map(\.color)))
        groups.append(group)
        add(tab, to: group.id)
        return group
    }

    /// Moves a tab into a group, next to the group's other tabs.
    func add(_ tab: Tab, to groupID: UUID) {
        guard group(groupID) != nil, contains(tab), tab.groupID != groupID else { return }
        objectWillChange.send()
        tab.groupID = groupID
        var set = tab.isPrivate ? privateTabs : tabs
        if let from = set.firstIndex(where: { $0 === tab }) {
            set.remove(at: from)
            let at = set.lastIndex(where: { $0.groupID == groupID }).map { $0 + 1 } ?? min(from, set.count)
            set.insert(tab, at: at)
            if tab.isPrivate { privateTabs = set } else { tabs = set }
        }
        pruneGroups()
    }

    func removeFromGroup(_ tab: Tab) {
        guard tab.groupID != nil else { return }
        objectWillChange.send()
        tab.groupID = nil
        pruneGroups()
    }

    func updateGroup(_ id: UUID, title: String? = nil, color: TabGroupColor? = nil, collapsed: Bool? = nil) {
        guard let index = groups.firstIndex(where: { $0.id == id }) else { return }
        if let title { groups[index].title = TabManager.cleanGroupTitle(title) }
        if let color { groups[index].color = color }
        if let collapsed { groups[index].collapsed = collapsed }
    }

    /// The group goes; its tabs stay open.
    func ungroup(_ id: UUID) {
        objectWillChange.send()
        for tab in tabs + privateTabs where tab.groupID == id {
            tab.groupID = nil
        }
        pruneGroups()
    }

    /// Closes all of a group's tabs.
    func closeGroup(_ id: UUID) {
        for tab in (tabs + privateTabs).filter({ $0.groupID == id }) {
            close(tab)
        }
        pruneGroups()
    }

    private func pruneGroups() {
        let used = Set((tabs + privateTabs).compactMap(\.groupID))
        if groups.contains(where: { !used.contains($0.id) }) {
            groups.removeAll { !used.contains($0.id) }
        }
    }

    nonisolated static func cleanGroupTitle(_ title: String) -> String {
        String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
    }

    // MARK: - Popups (used by Tab)

    func openPopup(from opener: Tab, configuration: WKWebViewConfiguration, url: URL?) -> Tab {
        let popup = makeTab(isPrivate: opener.isPrivate)
        popup.workspaceID = opener.workspaceID
        popup.adoptPopup(configuration: configuration, initialURL: url)
        opener.markSharesContentController()
        popupTabIDs.insert(popup.id)
        if opener.isPrivate {
            let index = privateTabs.firstIndex(where: { $0 === opener }).map { $0 + 1 } ?? privateTabs.count
            privateTabs.insert(popup, at: index)
        } else {
            let index = tabs.firstIndex(where: { $0 === opener }).map { $0 + 1 } ?? tabs.count
            tabs.insert(popup, at: index)
        }
        // Only steal the selection when the opener is what the person is looking at.
        if selectedTab === opener {
            select(popup)
        }
        return popup
    }

    func isPopupTab(_ tab: Tab) -> Bool {
        popupTabIDs.contains(tab.id)
    }

    // MARK: - Session

    /// Saves a moment later: iOS may end Luma without a word (an update, a
    /// swipe in the app switcher, too little memory).
    func saveSessionSoon() {
        guard sessionRestored, saveTask == nil else { return }
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard let self, !Task.isCancelled else { return }
            self.saveSession(snapshot: false)
        }
    }

    /// `snapshot`: with a new picture of the page in front, for the tab overview.
    func saveSession(snapshot: Bool = true) {
        saveTask?.cancel()
        saveTask = nil
        let settings = AppSettings.shared
        guard let file = TabManager.sessionFileURL() else { return }
        // Without its tabs, the file still keeps the workspaces.
        guard !settings.clearOnExit, settings.restoreTabs || !workspaces.isEmpty else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        if snapshot { selectedTab?.updateSnapshot() }
        var entries: [BrowserSessionFile.Entry] = []
        var selectedIndex = 0
        for tab in settings.restoreTabs ? tabs : [] {
            guard let url = tab.url, TabManager.isRestorable(url) else { continue }
            if lastSelected[activeWorkspace] == tab.id { selectedIndex = entries.count }
            entries.append(BrowserSessionFile.Entry(id: tab.id, url: url.absoluteString, title: tab.title,
                                                    group: tab.groupID,
                                                    workspace: workspaces.isEmpty ? nil : tab.workspaceID))
        }
        if entries.isEmpty, workspaces.isEmpty {
            try? FileManager.default.removeItem(at: file)
            return
        }
        let usedGroups = Set(entries.compactMap(\.group))
        let session = BrowserSessionFile(tabs: entries, selected: selectedIndex,
                                         groups: groups.filter { usedGroups.contains($0.id) },
                                         workspaces: workspaces.isEmpty ? nil : workspaces,
                                         activeWorkspace: workspaces.isEmpty ? nil : activeWorkspace)
        do {
            let data = try JSONEncoder().encode(session)
            try data.write(to: file, options: [.atomic])
        } catch {
            // Losing the session is not fatal.
        }
    }

    func restoreSession() {
        defer { sessionRestored = true }
        let settings = AppSettings.shared
        guard let file = TabManager.sessionFileURL() else { return }
        guard !settings.clearOnExit else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        guard let data = try? Data(contentsOf: file),
              let session = try? JSONDecoder().decode(BrowserSessionFile.self, from: data) else { return }

        if workspaces.isEmpty, let saved = session.workspaces, saved.count > 1,
           saved.contains(where: { $0.id == Workspace.mainID }) {
            workspaces = saved
            if let active = session.activeWorkspace, saved.contains(where: { $0.id == active }) {
                // What is open already (a link from another app) comes along.
                activeWorkspace = active
                for tab in tabs { tab.workspaceID = active }
                lastSelected = [active: selectedTab?.id].compactMapValues { $0 }
            }
        }
        let existingIDs = Set(tabs.map { $0.id })
        var restored: [Tab] = []
        var restoredSelection: Tab?
        for (offset, entry) in (settings.restoreTabs ? session.tabs : []).enumerated() {
            guard let string = entry.url, let url = URL(string: string), TabManager.isRestorable(url),
                  !existingIDs.contains(entry.id) else { continue }
            let tab = Tab(id: entry.id, isPrivate: false, manager: self, restoredURL: url, restoredTitle: entry.title)
            tab.groupID = entry.group
            if let workspace = entry.workspace, workspaces.contains(where: { $0.id == workspace }) {
                tab.workspaceID = workspace
            }
            restored.append(tab)
            if offset == session.selected { restoredSelection = tab }
        }
        guard !restored.isEmpty else { return }

        // Keep anything already in use (e.g. a link opened before restore); drop the untouched launch tab.
        let keep = tabs.filter { !$0.isPristine }
        let dropped = tabs.filter { $0.isPristine }
        let selectionDropped = dropped.contains(where: { $0 === selectedTab })
        if selectionDropped { selectedTab = nil }
        for tab in dropped { tab.teardown() }
        tabs = restored + keep
        let restoredGroups = (session.groups ?? []).filter { group in !groups.contains { $0.id == group.id } }
        groups.append(contentsOf: restoredGroups)
        for tab in restored where group(tab.groupID) == nil {
            tab.groupID = nil
        }
        pruneGroups()

        // The one shown last, or another of the workspace that was active.
        let here = restored.filter { $0.workspaceID == activeWorkspace }
        let target = here.first { $0 === restoredSelection } ?? here.last
        if isPrivateMode {
            lastSelected[activeWorkspace] = target?.id
        } else if selectionDropped || selectedTab == nil {
            if let target {
                select(target)
            } else {
                newTab(isPrivate: false, select: true)
            }
        }
    }

    // MARK: - Clearing data

    func clearBrowsingData(history: Bool, websiteData: Bool) async {
        if history {
            HistoryStore.shared.clear(since: nil)
            SearchHistoryStore.shared.clear(since: nil)
            recentlyClosed = []
        }
        if websiteData {
            let types = WKWebsiteDataStore.allWebsiteDataTypes()
            await WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: Date.distantPast)
            if let store = privateStore {
                await store.removeData(ofTypes: types, modifiedSince: Date.distantPast)
            }
            URLCache.shared.removeAllCachedResponses()
            BrowserFaviconCache.shared.clear()
        }
    }

    // MARK: - Internals

    private func makeTab(isPrivate: Bool) -> Tab {
        var store: WKWebsiteDataStore?
        if isPrivate {
            if privateStore == nil {
                privateStore = WKWebsiteDataStore.nonPersistent()
            }
            store = privateStore
        }
        let tab = Tab(isPrivate: isPrivate, dataStore: store, manager: self)
        if !isPrivate { tab.workspaceID = activeWorkspace }
        return tab
    }

    private func contains(_ tab: Tab) -> Bool {
        if tab.isPrivate {
            return privateTabs.contains(where: { $0 === tab })
        }
        return tabs.contains(where: { $0 === tab })
    }

    /// The UI flipped `isPrivateMode`: show that set's tab (creating one when the set is empty).
    private func modeDidChange() {
        if let current = selectedTab {
            current.updateSnapshot()
        }
        if !isPrivateMode {
            prunePristinePrivateTabs()
        }
        let set = visibleTabs
        let rememberedID = isPrivateMode ? lastSelectedPrivate : lastSelected[activeWorkspace]
        if let rememberedID, let remembered = set.first(where: { $0.id == rememberedID }) {
            select(remembered)
        } else if let last = set.last {
            select(last)
        } else {
            newTab(isPrivate: isPrivateMode, select: true)
        }
    }

    /// Leaving private mode with nothing but untouched private tabs: forget them (and the private store).
    private func prunePristinePrivateTabs() {
        guard !privateTabs.isEmpty, privateTabs.allSatisfy({ $0.isPristine }) else { return }
        let dropped = privateTabs
        privateTabs = []
        lastSelectedPrivate = nil
        for tab in dropped {
            popupTabIDs.remove(tab.id)
            tab.teardown()
        }
        privateStore = nil
        SitePreferences.shared.clearPrivate()
    }

    private static func isRestorable(_ url: URL) -> Bool {
        let scheme = (url.scheme ?? "").lowercased()
        return scheme == "http" || scheme == "https"
    }

    /// http(s) URLs as they are; `luma://open?url=…` unwrapped.
    private static func resolveExternal(_ url: URL) -> URL? {
        let scheme = (url.scheme ?? "").lowercased()
        if scheme == "http" || scheme == "https" {
            return url
        }
        guard scheme == "luma",
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let value = components.queryItems?.first(where: { $0.name == "url" })?.value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if let inner = URL(string: trimmed), let innerScheme = inner.scheme?.lowercased() {
            return (innerScheme == "http" || innerScheme == "https") ? inner : nil
        }
        // Scheme-less ("example.com/page"): https-first applies when the tab loads it.
        return URL(string: "http://" + trimmed)
    }

    private static func sessionFileURL() -> URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let directory = base.appendingPathComponent("Luma", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory.appendingPathComponent("session.json")
    }
}

private struct BrowserSessionFile: Codable {
    struct Entry: Codable {
        var id: UUID
        var url: String?
        var title: String
        /// Added in 0.1.2; older sessions have none.
        var group: UUID?
        /// Added in 0.1.3, as are the workspaces below.
        var workspace: String?
    }
    var tabs: [Entry]
    var selected: Int
    var groups: [TabGroup]?
    var workspaces: [Workspace]?
    var activeWorkspace: String?
}
