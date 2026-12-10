import SwiftUI
import UIKit

/// Settings → Passwords: the logins Luma saved in the keychain, shown after
/// Face ID or the passcode, and the sites it never saves for.
@MainActor
struct PasswordsView: View {
    @EnvironmentObject private var settings: AppSettings
    @State private var unlocked = false
    @State private var logins: [SavedLogin] = []
    @State private var neverSites: [String] = []
    /// Passwords shown in clear, by login.
    @State private var revealed: [String: String] = [:]
    @State private var confirmsDeleteAll = false

    var body: some View {
        Form {
            Section {
                Toggle(isOn: $settings.offerToSavePasswords) {
                    Text("Offer to save passwords")
                        .foregroundStyle(Color.lumaText)
                }
                .tint(Color.lumaAccent)
            } footer: {
                Text("Passwords stay in your iPhone’s keychain, encrypted, and go to your other devices with iCloud Keychain. Luma fills them in after Face ID or your passcode. Private tabs never save one.")
            }
            .listRowBackground(Color.lumaSolid)

            if unlocked {
                savedSection
                if !neverSites.isEmpty {
                    neverSection
                }
            } else {
                Section {
                    Button("Show Saved Passwords") {
                        Task { await unlock() }
                    }
                }
                .listRowBackground(Color.lumaSolid)
            }
        }
        .pagesListBackground()
        .pagesNavigation(title: "Passwords")
        .task { await unlock() }
        .confirmationDialog("Delete all saved passwords?", isPresented: $confirmsDeleteAll, titleVisibility: .visible) {
            Button("Delete All", role: .destructive) {
                PasswordStore.shared.deleteAll()
                reload()
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var savedSection: some View {
        Section {
            if logins.isEmpty {
                Text("No saved passwords yet.")
                    .foregroundStyle(Color.lumaTextMuted)
            }
            ForEach(logins) { login in
                row(login)
            }
            .onDelete { offsets in
                for index in offsets {
                    PasswordStore.shared.delete(logins[index])
                }
                reload()
            }
            if !logins.isEmpty {
                Button("Delete All Passwords", role: .destructive) {
                    confirmsDeleteAll = true
                }
            }
        } header: {
            Text("Saved")
        }
        .listRowBackground(Color.lumaSolid)
    }

    private var neverSection: some View {
        Section {
            ForEach(neverSites, id: \.self) { site in
                Text(site)
                    .foregroundStyle(Color.lumaText)
            }
            .onDelete { offsets in
                for index in offsets {
                    PasswordNeverSites.shared.remove(neverSites[index])
                }
                reload()
            }
        } header: {
            Text("Never saved")
        } footer: {
            Text("Swipe to let Luma offer to save passwords on a site again.")
        }
        .listRowBackground(Color.lumaSolid)
    }

    private func row(_ login: SavedLogin) -> some View {
        Button {
            if revealed[login.id] != nil {
                revealed[login.id] = nil
            } else {
                revealed[login.id] = PasswordStore.shared.password(for: login) ?? ""
            }
        } label: {
            HStack(spacing: 12) {
                FaviconView(url: "https://\(login.site)", size: 20)
                VStack(alignment: .leading, spacing: 2) {
                    Text(login.site)
                        .foregroundStyle(Color.lumaText)
                    Text(login.account.isEmpty ? "No user name" : login.account)
                        .font(.footnote)
                        .foregroundStyle(Color.lumaTextMuted)
                    if let password = revealed[login.id] {
                        Text(password)
                            .font(.footnote.monospaced())
                            .foregroundStyle(Color.lumaText)
                            .textSelection(.enabled)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: revealed[login.id] == nil ? "eye" : "eye.slash")
                    .foregroundStyle(Color.lumaTextMuted)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(revealed[login.id] == nil ? "Shows the password" : "Hides the password")
        .contextMenu {
            Button {
                UIPasteboard.general.string = login.account
            } label: {
                Label("Copy User Name", systemImage: "person")
            }
            .disabled(login.account.isEmpty)
            Button {
                if let password = PasswordStore.shared.password(for: login) {
                    // Gone from the clipboard after two minutes.
                    UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: password]],
                                                  options: [.expirationDate: Date().addingTimeInterval(120),
                                                            .localOnly: true])
                }
            } label: {
                Label("Copy Password", systemImage: "key")
            }
            Button(role: .destructive) {
                PasswordStore.shared.delete(login)
                reload()
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    private func unlock() async {
        guard !unlocked else { return }
        if await PasswordAgent.authenticate(reason: "Show your saved passwords.") {
            unlocked = true
            reload()
        }
    }

    private func reload() {
        logins = PasswordStore.shared.all()
        neverSites = PasswordNeverSites.shared.sites
        revealed = revealed.filter { id, _ in logins.contains { $0.id == id } }
    }
}
