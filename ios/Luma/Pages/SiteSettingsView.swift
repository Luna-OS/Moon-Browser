import SwiftUI

/// One site's settings: text size, permissions and Luma Shield. Opened from
/// the menu ("Website Settings") and from Settings → Websites.
struct SiteSettingsView: View {
    let site: String
    /// The tab showing the site, if opened from the menu (its private state counts).
    var tab: Tab?
    @EnvironmentObject private var settings: AppSettings
    @ObservedObject private var preferences = SitePreferences.shared
    @Environment(\.dismiss) private var dismiss

    private var isPrivate: Bool { tab?.isPrivate ?? false }

    var body: some View {
        Form {
            Section {
                HStack {
                    Button {
                        change(zoom: SitePreferences.nextZoom(from: zoom, larger: false))
                    } label: {
                        Image(systemName: "textformat.size.smaller")
                            .frame(width: 44, height: 32)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Smaller")
                    .disabled(zoom <= SitePreferences.zoomSteps.first! + 0.001)
                    Spacer()
                    Button {
                        change(zoom: 1)
                    } label: {
                        Text("\(Int((zoom * 100).rounded())) %")
                            .monospacedDigit()
                            .foregroundStyle(Color.lumaText)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Text size \(Int((zoom * 100).rounded())) percent. Reset")
                    Spacer()
                    Button {
                        change(zoom: SitePreferences.nextZoom(from: zoom, larger: true))
                    } label: {
                        Image(systemName: "textformat.size.larger")
                            .frame(width: 44, height: 32)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Larger")
                    .disabled(zoom >= SitePreferences.zoomSteps.last! - 0.001)
                }
            } header: {
                Text("Text Size")
            }

            Section {
                ForEach(SitePermission.allCases) { permission in
                    Picker(selection: binding(for: permission)) {
                        ForEach(permission.choices) { choice in
                            Text(choice.label).tag(choice)
                        }
                    } label: {
                        Label(permission.label, systemImage: permission.systemImage)
                            .foregroundStyle(Color.lumaText)
                    }
                }
            } header: {
                Text("Permissions")
            } footer: {
                Text("“Ask” lets the site ask each time. Location can only be blocked: iOS asks before a site may use it. A change applies when the page loads again.")
            }

            Section {
                Toggle("Luma Shield", isOn: Binding(
                    get: { !settings.isAllowlisted(host: site) },
                    set: { settings.setAllowlisted(!$0, host: site) }
                ))
                .tint(Color.lumaAccent)
            } footer: {
                Text("Blocks ads and trackers on this site.")
            }

            Section {
                Button("Reset This Website", role: .destructive) {
                    preferences.reset(site: site)
                    tab?.applyZoom()
                }
                .disabled(preferences.settings(for: site, isPrivate: isPrivate).isEmpty)
            }
        }
        .pagesListBackground()
        .pagesNavigation(title: site)
    }

    private var zoom: Double { preferences.zoom(for: site, isPrivate: isPrivate) }

    private func change(zoom: Double) {
        if let tab, SitePreferences.site(for: tab.url?.host) == SitePreferences.site(for: site) {
            tab.setZoom(zoom)
        } else {
            preferences.setZoom(zoom, host: site, isPrivate: isPrivate)
        }
    }

    private func binding(for permission: SitePermission) -> Binding<SiteDecision> {
        Binding(
            get: { preferences.decision(permission, host: site, isPrivate: isPrivate) },
            set: { preferences.setDecision($0, for: permission, host: site, isPrivate: isPrivate) }
        )
    }
}

/// The sheet behind the menu's "Website Settings".
struct SiteSettingsSheet: View {
    @ObservedObject var tab: Tab
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let site = SitePreferences.site(for: tab.url?.host), let url = tab.url,
                   url.scheme == "http" || url.scheme == "https" {
                    SiteSettingsView(site: site, tab: tab)
                } else {
                    PagesEmptyState(systemImage: "globe",
                                    title: "No website",
                                    message: "Open a website to change its settings.")
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .tint(Color.lumaAccent)
    }
}

/// Settings → Websites: every site with settings of its own.
struct SiteListView: View {
    @ObservedObject private var preferences = SitePreferences.shared
    @State private var confirmsReset = false

    var body: some View {
        List {
            if preferences.sites.isEmpty {
                Text("Sites you change the text size or a permission for show up here.")
                    .font(.footnote)
                    .foregroundStyle(Color.lumaTextMuted)
            } else {
                ForEach(preferences.sites.keys.sorted(), id: \.self) { site in
                    NavigationLink {
                        SiteSettingsView(site: site)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(site)
                                .foregroundStyle(Color.lumaText)
                            Text(summary(preferences.sites[site] ?? SiteSettings()))
                                .font(.footnote)
                                .foregroundStyle(Color.lumaTextMuted)
                        }
                    }
                }
                .onDelete { offsets in
                    let sorted = preferences.sites.keys.sorted()
                    for i in offsets { preferences.reset(site: sorted[i]) }
                }
                Button("Reset All Websites", role: .destructive) {
                    confirmsReset = true
                }
                .confirmationDialog("Reset all websites?", isPresented: $confirmsReset, titleVisibility: .visible) {
                    Button("Reset All", role: .destructive) { preferences.resetAll() }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Text sizes and permissions go back to their defaults.")
                }
            }
        }
        .pagesListBackground()
        .pagesNavigation(title: "Websites")
    }

    private func summary(_ settings: SiteSettings) -> String {
        var parts: [String] = []
        if let zoom = settings.zoom { parts.append("Text \(Int((zoom * 100).rounded())) %") }
        for permission in SitePermission.allCases {
            if let decision = settings.permissions[permission.rawValue] {
                parts.append("\(permission.label): \(decision.label)")
            }
        }
        return parts.joined(separator: " · ")
    }
}
