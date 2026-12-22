import SwiftUI

/// Full-screen grid of tab cards with a Normal / Private switch. Tab groups
/// are folders above the other tabs: tap one to fold it, its menu to rename,
/// recolour, ungroup or close it; a card's menu puts its tab into a group.
/// Workspaces are the row above, and the paired computer's tabs come last.
struct TabSwitcherView: View {
    @EnvironmentObject private var tabs: TabManager
    @EnvironmentObject private var chrome: BrowserChromeModel
    @State private var confirmsCloseAll = false
    /// Naming a group: a new one for this tab, or this group renamed.
    @State private var groupingTab: Tab?
    @State private var renaming: TabGroup?
    @State private var nameDraft = ""
    /// Naming a workspace: a new one (nil) or this one.
    @State private var namesWorkspace = false
    @State private var renamingWorkspace: Workspace?
    @State private var deletingWorkspace: Workspace?

    private let columns = [GridItem(.adaptive(minimum: 150, maximum: 240), spacing: 16)]

    var body: some View {
        VStack(spacing: 0) {
            header
            if !tabs.isPrivateMode, !tabs.workspaces.isEmpty {
                workspaceBar
            }
            if tabs.visibleTabs.isEmpty {
                emptyState
            } else {
                grid
            }
            footer
        }
        .background(LumaTheme.frame(isPrivate: tabs.isPrivateMode).ignoresSafeArea())
        .animation(.easeInOut(duration: 0.2), value: tabs.isPrivateMode)
        .confirmationDialog(closeAllQuestion,
                            isPresented: $confirmsCloseAll, titleVisibility: .visible) {
            Button("Close All", role: .destructive) {
                tabs.closeAll(isPrivate: tabs.isPrivateMode)
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert(groupingTab != nil ? "New tab group" : "Rename group", isPresented: namingGroup) {
            TextField("Group name", text: $nameDraft)
            Button("Done") { commitGroupName() }
            Button("Cancel", role: .cancel) {}
        }
        .alert(renamingWorkspace == nil ? "New workspace" : "Rename workspace", isPresented: $namesWorkspace) {
            TextField("Workspace name", text: $nameDraft)
            Button("Done") { commitWorkspaceName() }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Delete \(deletingWorkspace?.name ?? "")?",
                            isPresented: Binding(get: { deletingWorkspace != nil }, set: { if !$0 { deletingWorkspace = nil } }),
                            titleVisibility: .visible, presenting: deletingWorkspace) { workspace in
            Button("Delete Workspace", role: .destructive) { tabs.deleteWorkspace(workspace.id) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Its tabs close.")
        }
    }

    private var closeAllQuestion: String {
        if tabs.isPrivateMode { return "Close all private tabs?" }
        return tabs.workspaces.isEmpty ? "Close all tabs?" : "Close all tabs in this workspace?"
    }

    private func nameWorkspace(_ workspace: Workspace?) {
        renamingWorkspace = workspace
        nameDraft = workspace?.name ?? ""
        namesWorkspace = true
    }

    private func commitWorkspaceName() {
        if let workspace = renamingWorkspace {
            tabs.renameWorkspace(workspace.id, to: nameDraft)
        } else {
            tabs.newWorkspace(name: nameDraft)
        }
    }

    private var namingGroup: Binding<Bool> {
        Binding(get: { groupingTab != nil || renaming != nil },
                set: { shown in
                    if !shown {
                        groupingTab = nil
                        renaming = nil
                    }
                })
    }

    private func commitGroupName() {
        if let tab = groupingTab {
            tabs.newGroup(with: tab, title: nameDraft)
        } else if let group = renaming {
            tabs.updateGroup(group.id, title: nameDraft)
        }
        groupingTab = nil
        renaming = nil
    }

    private var header: some View {
        Picker("Tab group", selection: $tabs.isPrivateMode) {
            Text("Tabs").tag(false)
            Text("Private").tag(true)
        }
        .pickerStyle(.segmented)
        .frame(maxWidth: 320)
        .padding(.horizontal, 48)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .trailing) {
            if !tabs.isPrivateMode { moreMenu }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var moreMenu: some View {
        Menu {
            Button { nameWorkspace(nil) } label: {
                Label("New Workspace…", systemImage: "square.stack.3d.up")
            }
            closedTabs
        } label: {
            Image(systemName: "ellipsis.circle")
                .font(.title3)
                .foregroundStyle(Color.lumaTextMuted)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Workspaces and closed tabs")
    }

    @ViewBuilder
    private var closedTabs: some View {
        if !tabs.recentlyClosed.isEmpty {
            Section("Recently closed") {
                ForEach(tabs.recentlyClosed.prefix(10)) { closed in
                    Button {
                        tabs.reopen(closed)
                        chrome.showsTabSwitcher = false
                    } label: {
                        Text(closed.title)
                        Text(Display.shortHost(closed.url.absoluteString))
                    }
                }
            }
        }
    }

    private var workspaceBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(tabs.workspaces) { workspace in
                    workspaceChip(workspace)
                }
                Button { nameWorkspace(nil) } label: {
                    Image(systemName: "plus")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.lumaTextMuted)
                        .frame(width: 34, height: 34)
                        .background(Color.lumaInset, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("New workspace")
            }
            .padding(.horizontal, 16)
        }
        .padding(.bottom, 8)
    }

    private func workspaceChip(_ workspace: Workspace) -> some View {
        let isActive = workspace.id == tabs.activeWorkspace
        return Button {
            withAnimation(.easeInOut(duration: 0.2)) { tabs.switchWorkspace(to: workspace.id) }
        } label: {
            HStack(spacing: 7) {
                Circle()
                    .fill(workspace.color.swatch)
                    .frame(width: 9, height: 9)
                Text(workspace.name)
                    .lineLimit(1)
                Text("\(tabs.tabs(in: workspace.id).count)")
                    .foregroundStyle(Color.lumaTextMuted)
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color.lumaText)
            .padding(.horizontal, 12)
            .frame(height: 34)
            .background(isActive ? workspace.color.swatch.opacity(0.22) : Color.lumaInset, in: Capsule())
            .overlay(Capsule().stroke(isActive ? workspace.color.swatch : Color.clear, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isActive ? [.isSelected] : [])
        .contextMenu {
            Button { nameWorkspace(workspace) } label: {
                Label("Rename", systemImage: "pencil")
            }
            if workspace.id != Workspace.mainID {
                Button(role: .destructive) { deletingWorkspace = workspace } label: {
                    Label("Delete Workspace", systemImage: "trash")
                }
            }
        }
    }

    private var grid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                ForEach(groupSections) { section in
                    VStack(alignment: .leading, spacing: 12) {
                        groupHeader(section.group, count: section.tabs.count)
                        if !section.group.collapsed {
                            cards(section.tabs)
                        }
                    }
                    .padding(12)
                    .background(section.group.color.swatch.opacity(0.08),
                                in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(section.group.color.swatch.opacity(0.35), lineWidth: 1))
                }
                if !looseTabs.isEmpty {
                    if !groupSections.isEmpty {
                        Text("Other tabs")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lumaTextMuted)
                            .padding(.leading, 4)
                    }
                    cards(looseTabs)
                }
                if !tabs.isPrivateMode {
                    ComputerTabsView { url in
                        tabs.newTab(url: url, isPrivate: false, select: true)
                        chrome.showsTabSwitcher = false
                    }
                }
            }
            .padding(16)
            .animation(.easeInOut(duration: 0.2), value: tabs.groups)
        }
    }

    private func cards(_ list: [Tab]) -> some View {
        LazyVGrid(columns: columns, spacing: 16) {
            ForEach(list) { tab in
                TabCardView(tab: tab,
                            isSelected: tab.id == tabs.selectedTab?.id,
                            groups: groupSections.map(\.group),
                            workspaces: tab.isPrivate ? [] : tabs.workspaces.filter { $0.id != tab.workspaceID },
                            onSelect: { open(tab) },
                            onClose: { close(tab) },
                            onNewGroup: {
                                nameDraft = ""
                                groupingTab = tab
                            },
                            onMove: { groupID in tabs.add(tab, to: groupID) },
                            onRemoveFromGroup: { tabs.removeFromGroup(tab) },
                            onMoveToWorkspace: { id in
                                withAnimation(.easeOut(duration: 0.2)) { tabs.move(tab, toWorkspace: id) }
                            })
            }
        }
    }

    /// The groups with tabs in the set on show, in the order of their first tab.
    private var groupSections: [GroupSection] {
        var order: [UUID] = []
        var members: [UUID: [Tab]] = [:]
        for tab in tabs.visibleTabs {
            guard let id = tab.groupID, tabs.group(id) != nil else { continue }
            if members[id] == nil { order.append(id) }
            members[id, default: []].append(tab)
        }
        return order.compactMap { id in
            tabs.group(id).map { GroupSection(group: $0, tabs: members[id] ?? []) }
        }
    }

    private var looseTabs: [Tab] {
        tabs.visibleTabs.filter { tabs.group($0.groupID) == nil }
    }

    private func groupHeader(_ group: TabGroup, count: Int) -> some View {
        HStack(spacing: 8) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) {
                    tabs.updateGroup(group.id, collapsed: !group.collapsed)
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "folder.fill")
                        .foregroundStyle(group.color.swatch)
                    Text(group.displayTitle)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.lumaText)
                        .lineLimit(1)
                    Text("\(count)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lumaTextMuted)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Color.lumaInset, in: Capsule())
                    Image(systemName: group.collapsed ? "chevron.right" : "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lumaTextMuted)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(group.displayTitle), \(count) \(count == 1 ? "tab" : "tabs")")
            .accessibilityHint(group.collapsed ? "Shows the group's tabs" : "Hides the group's tabs")

            Spacer(minLength: 0)

            Menu {
                Button {
                    nameDraft = group.title
                    renaming = group
                } label: {
                    Label("Rename", systemImage: "pencil")
                }
                Menu {
                    ForEach(TabGroupColor.allCases) { color in
                        Button {
                            tabs.updateGroup(group.id, color: color)
                        } label: {
                            Label(color.name, systemImage: color == group.color ? "checkmark.circle.fill" : "circle")
                        }
                    }
                } label: {
                    Label("Colour", systemImage: "paintpalette")
                }
                Button {
                    chrome.openNewTab(in: tabs, isPrivate: tabs.isPrivateMode)
                    if let tab = tabs.selectedTab {
                        tabs.add(tab, to: group.id)
                    }
                    chrome.showsTabSwitcher = false
                } label: {
                    Label("New Tab in Group", systemImage: "plus")
                }
                Button {
                    tabs.ungroup(group.id)
                } label: {
                    Label("Ungroup", systemImage: "folder.badge.minus")
                }
                Button(role: .destructive) {
                    withAnimation(.easeOut(duration: 0.2)) {
                        tabs.closeGroup(group.id)
                    }
                } label: {
                    Label("Close Group", systemImage: "xmark")
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.title3)
                    .foregroundStyle(Color.lumaTextMuted)
                    .frame(width: 36, height: 36)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Options for \(group.displayTitle)")
        }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Spacer()
            Image(systemName: tabs.isPrivateMode ? "eyeglasses" : "square.on.square")
                .font(.largeTitle)
                .foregroundStyle(Color.lumaAccent)
                .accessibilityHidden(true)
            Text(tabs.isPrivateMode ? "No private tabs" : "No open tabs")
                .font(.headline)
                .foregroundStyle(Color.lumaText)
            if tabs.isPrivateMode {
                Text("Private tabs keep no history, and their cookies disappear when the last one closes.")
                    .font(.footnote)
                    .foregroundStyle(Color.lumaTextMuted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 40)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    private var footer: some View {
        HStack {
            Button("Close All") {
                confirmsCloseAll = true
            }
            .disabled(tabs.visibleTabs.isEmpty)
            .frame(maxWidth: .infinity, alignment: .leading)

            // Holding it brings closed tabs back, as in other browsers.
            Menu {
                if !tabs.isPrivateMode { closedTabs }
            } label: {
                Image(systemName: "plus")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Color.lumaText)
                    .frame(width: 52, height: 40)
                    .background(LumaTheme.tabActive(isPrivate: tabs.isPrivateMode), in: Capsule())
                    .overlay(Capsule().stroke(Color.lumaBorder, lineWidth: 1))
            } primaryAction: {
                chrome.openNewTab(in: tabs, isPrivate: tabs.isPrivateMode)
                chrome.showsTabSwitcher = false
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tabs.isPrivateMode ? "New private tab" : "New tab")

            Button("Done") {
                chrome.showsTabSwitcher = false
            }
            .font(.body.weight(.semibold))
            .keyboardShortcut(.cancelAction)
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(LumaTheme.toolbar(isPrivate: tabs.isPrivateMode))
    }

    private func open(_ tab: Tab) {
        chrome.select(tab, in: tabs)
        chrome.showsTabSwitcher = false
    }

    private func close(_ tab: Tab) {
        withAnimation(.easeOut(duration: 0.2)) {
            chrome.close(tab, in: tabs)
        }
    }
}

/// One card in the tab switcher: title bar with close button above the page snapshot.
private struct TabCardView: View {
    @ObservedObject var tab: Tab
    let isSelected: Bool
    let groups: [TabGroup]
    let workspaces: [Workspace]
    let onSelect: () -> Void
    let onClose: () -> Void
    let onNewGroup: () -> Void
    let onMove: (UUID) -> Void
    let onRemoveFromGroup: () -> Void
    let onMoveToWorkspace: (String) -> Void

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: 14, style: .continuous)
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Button(action: onSelect) {
                VStack(spacing: 0) {
                    titleBar
                    preview
                }
                .background(Color.lumaSolid)
                .clipShape(shape)
                .overlay(shape.stroke(isSelected ? Color.lumaAccent : Color.lumaBorder, lineWidth: isSelected ? 2 : 1))
                .shadow(color: Color.black.opacity(0.18), radius: 8, y: 4)
                .contentShape(shape)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tab.displayTitle)
            .accessibilityAddTraits(isSelected ? [.isSelected] : [])

            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lumaTextMuted)
                    .frame(width: 34, height: 34)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close \(tab.displayTitle)")
        }
        .contextMenu {
            Button(action: onNewGroup) {
                Label("Add to New Group", systemImage: "folder.badge.plus")
            }
            let others = groups.filter { $0.id != tab.groupID }
            if !others.isEmpty {
                Menu {
                    ForEach(others) { group in
                        Button(group.displayTitle) { onMove(group.id) }
                    }
                } label: {
                    Label("Add to Group", systemImage: "folder")
                }
            }
            if tab.groupID != nil {
                Button(action: onRemoveFromGroup) {
                    Label("Remove from Group", systemImage: "folder.badge.minus")
                }
            }
            if !workspaces.isEmpty {
                Menu {
                    ForEach(workspaces) { workspace in
                        Button(workspace.name) { onMoveToWorkspace(workspace.id) }
                    }
                } label: {
                    Label("Move to Workspace", systemImage: "square.stack.3d.up")
                }
            }
            Divider()
            Button(role: .destructive, action: onClose) {
                Label("Close Tab", systemImage: "xmark")
            }
        }
    }

    private var titleBar: some View {
        HStack(spacing: 6) {
            if let url = tab.url {
                FaviconView(url: url.absoluteString, size: 16)
            } else {
                Image(systemName: "moon.fill")
                    .font(.caption)
                    .foregroundStyle(Color.lumaAccent)
            }
            Text(tab.displayTitle)
                .font(.caption.weight(.medium))
                .foregroundStyle(Color.lumaText)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.leading, 10)
        .padding(.trailing, 34)
        .frame(height: 34)
    }

    private var preview: some View {
        Color.clear
            .aspectRatio(0.8, contentMode: .fit)
            .overlay { previewContent }
            .clipped()
    }

    @ViewBuilder
    private var previewContent: some View {
        if let image = tab.snapshot {
            Image(uiImage: image)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .accessibilityHidden(true)
        } else if let url = tab.url {
            ZStack {
                Color.lumaBg
                FaviconView(url: url.absoluteString, size: 40)
            }
            .accessibilityHidden(true)
        } else {
            ZStack {
                SkyBackgroundView()
                MoonPhaseView(phase: Moon.phase(at: Date()).phase, size: 48)
            }
            .accessibilityHidden(true)
        }
    }
}

/// The tabs open on the paired computer, as of the last sync.
private struct ComputerTabsView: View {
    @ObservedObject private var sync = SyncService.shared
    @AppStorage("showsComputerTabs") private var isOpen = true

    let onOpen: (URL) -> Void

    var body: some View {
        if let computer = sync.computer, !sync.remoteTabs.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { isOpen.toggle() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "desktopcomputer")
                            .foregroundStyle(Color.lumaAccent)
                        Text("Tabs on \(computer.name)")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lumaText)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        Image(systemName: isOpen ? "chevron.down" : "chevron.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lumaTextMuted)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if isOpen {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        // An address can be open twice there.
                        ForEach(Array(sync.remoteTabs.enumerated()), id: \.offset) { _, tab in
                            Button {
                                if let url = URL(string: tab.url) { onOpen(url) }
                            } label: {
                                PagesSiteRow(title: tab.title, url: tab.url)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(12)
            .background(Color.lumaSolid, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }
}

private struct GroupSection: Identifiable {
    let group: TabGroup
    let tabs: [Tab]
    var id: UUID { group.id }
}

extension TabGroupColor {
    /// The same colours as the desktop's group labels.
    var swatch: Color {
        switch self {
        case .grey: return Color(red: 0.64, green: 0.66, blue: 0.76)
        case .blue: return Color(red: 0.54, green: 0.71, blue: 1.0)
        case .red: return Color(red: 1.0, green: 0.56, blue: 0.56)
        case .yellow: return Color(red: 0.95, green: 0.83, blue: 0.42)
        case .green: return Color(red: 0.51, green: 0.85, blue: 0.65)
        case .pink: return Color(red: 0.97, green: 0.64, blue: 0.81)
        case .purple: return Color(red: 0.73, green: 0.68, blue: 0.98)
        case .cyan: return Color(red: 0.50, green: 0.86, blue: 0.90)
        case .orange: return Color(red: 0.96, green: 0.69, blue: 0.45)
        }
    }
}
