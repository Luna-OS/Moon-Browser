import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The two-factor codes as a sheet of their own (from the menu).
@MainActor
struct TwoFactorView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            TwoFactorPage()
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
        .tint(Color.lumaAccent)
    }
}

/// The two-factor codes, after Face ID or the passcode. They lock again when
/// the page closes or Luma goes to the background, and hide while the screen
/// is recorded or mirrored.
@MainActor
struct TwoFactorPage: View {
    @ObservedObject private var vault: OtpVault
    @EnvironmentObject private var settings: AppSettings
    @Environment(\.scenePhase) private var scenePhase

    private enum Panel: Identifiable {
        case scan, manual, backup
        case restore(String)
        case export(URL)

        var id: String {
            switch self {
            case .scan: return "scan"
            case .manual: return "manual"
            case .backup: return "backup"
            case .restore: return "restore"
            case .export: return "export"
            }
        }
    }

    @State private var query = ""
    @State private var isUnlocking = false
    @State private var wasInBackground = false
    @State private var isCaptured = UIScreen.main.isCaptured
    @State private var panel: Panel?
    /// What a panel found, taken once it has closed.
    @State private var afterPanel: (() -> Void)?
    @State private var showsFiles = false
    @State private var showsPhotos = false
    @State private var photo: PhotosPickerItem?
    @State private var notice: String?
    @State private var deleting: OtpAccount?
    /// Accounts another app handed over (a setup link), waiting for a yes.
    @State private var offered: [OtpAccount] = []
    /// Codes shown although codes are hidden.
    @State private var revealed: Set<String> = []
    /// The last code of each counter-based account.
    @State private var counterCodes: [String: String] = [:]
    @State private var copiedID: String?

    init() { self.init(vault: .shared) }

    init(vault: OtpVault) { self.vault = vault }

    // In pieces: one long chain is hard on the compiler.
    var body: some View {
        importing
            .alert(notice ?? "", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
                Button("OK", role: .cancel) {}
            }
            .confirmationDialog("Delete \(deleting?.displayName ?? "")?",
                                isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { account in
                Button("Delete", role: .destructive) { delete(account) }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("Without its codes, you may not be able to sign in there.")
            }
            .confirmationDialog("Save \(offered.first?.displayName ?? "")?",
                                isPresented: Binding(get: { !offered.isEmpty }, set: { if !$0 { offered = [] } }),
                                titleVisibility: .visible, presenting: offered) { accounts in
                Button("Save") { add(Otp.Imported(accounts: accounts, error: nil)) }
                Button("Cancel", role: .cancel) {}
            } message: { accounts in
                Text(accounts.count > 1 ? "\(accounts.count) accounts from a setup link." : accounts.first?.account ?? "")
            }
    }

    private var page: some View {
        content
            .overlay { privacyCover }
            .pagesNavigation(title: "Two-Factor Codes")
            .toolbar { toolbarContent }
            .task { await unlock() }
            .onDisappear { vault.lock() }
            .onChange(of: scenePhase) { _, phase in sceneChanged(phase) }
            .onChange(of: vault.pendingLink) { _, link in
                if link != nil, vault.accounts != nil { takeLink() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
                isCaptured = UIScreen.main.isCaptured
            }
    }

    private var importing: some View {
        page
            .sheet(item: $panel, onDismiss: panelClosed) { panel in
                panelContent(panel)
            }
            .fileImporter(isPresented: $showsFiles, allowedContentTypes: [.json, .plainText, .image, .data]) { result in
                if case .success(let url) = result {
                    Task { await take(file: url) }
                }
            }
            .photosPicker(isPresented: $showsPhotos, selection: $photo, matching: .images)
            .onChange(of: photo) { _, item in
                guard let item else { return }
                photo = nil
                Task { await take(photo: item) }
            }
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        if vault.isBroken {
            locked(title: "These codes can't be opened",
                   message: "iOS deleted their key when the passcode was turned off. If you have a backup, start over and open it.") {
                Button("Start Over", role: .destructive) {
                    vault.deleteAll()
                    Task { await unlock() }
                }
            }
        } else if let accounts = vault.accounts {
            if accounts.isEmpty {
                empty
            } else {
                list(accounts)
            }
        } else {
            locked(title: "Your codes are locked", message: "Only Face ID, Touch ID or your passcode opens them.") {
                Button("Unlock") { Task { await unlock() } }
                    .disabled(isUnlocking)
            }
        }
    }

    private func locked<Buttons: View>(title: String, message: String, @ViewBuilder buttons: () -> Buttons) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "lock.shield")
                .font(.system(size: 52, weight: .light))
                .foregroundStyle(Color.lumaAccent)
                .accessibilityHidden(true)
            Text(title)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color.lumaText)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(Color.lumaTextMuted)
                .multilineTextAlignment(.center)
            buttons()
                .buttonStyle(.borderedProminent)
                .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.lumaBg)
    }

    private var empty: some View {
        ScrollView {
            VStack(spacing: 16) {
                Image(systemName: "lock.shield")
                    .font(.system(size: 52, weight: .light))
                    .foregroundStyle(Color.lumaAccent)
                    .accessibilityHidden(true)
                Text("Your codes in one place")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Color.lumaText)
                Text("Scan the QR code a website shows you, or bring your codes along from Google Authenticator, Proton Authenticator, Aegis or Luma on your computer. Luma fills them in for you.")
                    .font(.subheadline)
                    .foregroundStyle(Color.lumaTextMuted)
                    .multilineTextAlignment(.center)
                VStack(spacing: 10) {
                    Button { panel = .scan } label: {
                        Label("Scan QR Code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    Button { showsFiles = true } label: {
                        Label("Import a File", systemImage: "folder").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    Button { showsPhotos = true } label: {
                        Label("Choose a Picture", systemImage: "photo").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
                .controlSize(.large)
                .frame(maxWidth: 320)
                Text("They stay on this device, encrypted, and open only with Face ID, Touch ID or your passcode.")
                    .font(.footnote)
                    .foregroundStyle(Color.lumaTextFaint)
                    .multilineTextAlignment(.center)
            }
            .padding(28)
            .frame(maxWidth: .infinity)
        }
        .background(Color.lumaBg)
    }

    private func list(_ accounts: [OtpAccount]) -> some View {
        let tokens = CoreStorage.tokens(query)
        let shown = accounts
            .filter { account in
                let text = CoreStorage.fold("\(account.issuer) \(account.account) \(account.site)")
                return tokens.allSatisfy { text.contains($0) }
            }
            .sorted { ($0.displayName.lowercased(), $0.account.lowercased()) < ($1.displayName.lowercased(), $1.account.lowercased()) }
        return List {
            Section {
                ForEach(shown) { account in
                    row(account)
                }
                if shown.isEmpty {
                    Text("No account found.")
                        .foregroundStyle(Color.lumaTextMuted)
                }
            } footer: {
                Text(isCaptured ? "The codes are hidden while the screen is recorded or mirrored."
                     : "Tap a code to copy it. It leaves the clipboard after a minute.")
            }
            .listRowBackground(Color.lumaSolid)
        }
        .listStyle(.insetGrouped)
        .pagesListBackground()
        .searchable(text: $query, prompt: Text("Search codes"))
    }

    private func isHidden(_ account: OtpAccount) -> Bool {
        isCaptured || (settings.hideCodes && !revealed.contains(account.id))
    }

    private func row(_ account: OtpAccount) -> some View {
        Button {
            copy(account)
        } label: {
            HStack(spacing: 12) {
                OtpAccountTile(name: account.displayName)
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.displayName)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.lumaText)
                        .lineLimit(1)
                    if !account.account.isEmpty, account.account != account.displayName {
                        Text(account.account)
                            .font(.footnote)
                            .foregroundStyle(Color.lumaTextMuted)
                            .lineLimit(1)
                    }
                    OtpCodeLine(account: account, counterCode: counterCodes[account.id], isHidden: isHidden(account))
                }
                Spacer(minLength: 4)
                if copiedID == account.id {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(Color.lumaSuccess)
                        .accessibilityLabel("Copied")
                } else if account.kind == .totp {
                    OtpCountdown(account: account)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .foregroundStyle(Color.lumaAccent)
                        .accessibilityHidden(true)
                }
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(account.kind == .totp ? "Copies the code" : "Makes the next code and copies it")
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button { deleting = account } label: {
                Label("Delete", systemImage: "trash")
            }
            .tint(Color.lumaDanger)
        }
        .contextMenu {
            Button { copy(account) } label: {
                Label("Copy Code", systemImage: "doc.on.doc")
            }
            if settings.hideCodes {
                Button {
                    if revealed.remove(account.id) == nil { revealed.insert(account.id) }
                } label: {
                    Label(revealed.contains(account.id) ? "Hide Code" : "Show Code",
                          systemImage: revealed.contains(account.id) ? "eye.slash" : "eye")
                }
            }
            Button(role: .destructive) { deleting = account } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    /// Nothing to see in the app switcher.
    @ViewBuilder
    private var privacyCover: some View {
        if scenePhase != .active, vault.accounts?.isEmpty == false {
            ZStack {
                Color.lumaBg
                Image(systemName: "lock.shield")
                    .font(.system(size: 52, weight: .light))
                    .foregroundStyle(Color.lumaAccent)
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
        }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            if vault.accounts?.isEmpty == false {
                Button {
                    settings.hideCodes.toggle()
                    revealed = []
                } label: {
                    Image(systemName: settings.hideCodes ? "eye.slash" : "eye")
                }
                .accessibilityLabel(settings.hideCodes ? "Show codes" : "Hide codes")
            }
            if vault.accounts != nil {
                Menu {
                    Button { panel = .scan } label: { Label("Scan QR Code", systemImage: "qrcode.viewfinder") }
                    Button { showsPhotos = true } label: { Label("Choose a Picture", systemImage: "photo") }
                    Button { showsFiles = true } label: { Label("Import a File or Backup", systemImage: "folder") }
                    Button { paste() } label: { Label("Paste a Link", systemImage: "doc.on.clipboard") }
                    Button { panel = .manual } label: { Label("Enter a Key", systemImage: "keyboard") }
                    if vault.accounts?.isEmpty == false {
                        Divider()
                        Button { panel = .backup } label: { Label("Save an Encrypted Backup", systemImage: "externaldrive.badge.plus") }
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("Add accounts")
            }
        }
    }

    @ViewBuilder
    private func panelContent(_ panel: Panel) -> some View {
        switch panel {
        case .scan:
            QRScannerSheet(prompt: "A website's setup code, or Google Authenticator's export (Transfer accounts) on another phone.") { text in
                afterPanel = { take(text) }
            }
        case .manual:
            OtpKeySheet { account in
                afterPanel = { add(Otp.Imported(accounts: [account], error: nil)) }
            }
        case .backup:
            OtpPassphraseSheet(isNew: true) { passphrase in
                await writeBackup(passphrase)
            }
        case .restore(let text):
            OtpPassphraseSheet(isNew: false) { passphrase in
                await readBackup(text, passphrase: passphrase)
            }
        case .export(let url):
            OtpBackupExporter(url: url)
                .ignoresSafeArea()
        }
    }

    // MARK: - Locking

    private func unlock() async {
        guard !isUnlocking else { return }
        isUnlocking = true
        defer { isUnlocking = false }
        do {
            try await vault.open(reason: "Show your two-factor codes.")
            takeLink()
        } catch OtpVaultError.failed(let message) {
            if !vault.isBroken { notice = message }
        } catch {}
    }

    private func sceneChanged(_ phase: ScenePhase) {
        switch phase {
        case .background:
            vault.lock()
            revealed = []
            counterCodes = [:]
            wasInBackground = true
        case .active where wasInBackground:
            // Once per return: cancelling Face ID doesn't bring it up again.
            wasInBackground = false
            Task { await unlock() }
        default:
            break
        }
    }

    // MARK: - Codes

    private func copy(_ account: OtpAccount) {
        do {
            let code = try vault.useCode(of: account)
            if account.kind == .hotp { counterCodes[account.id] = code }
            // Gone from the clipboard after a minute, and not on other devices.
            UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: code]],
                                          options: [.expirationDate: Date().addingTimeInterval(60), .localOnly: true])
            ChromeHaptics.success()
            withAnimation { copiedID = account.id }
            Task {
                try? await Task.sleep(nanoseconds: 1_600_000_000)
                withAnimation { if copiedID == account.id { copiedID = nil } }
            }
        } catch {
            show(error)
        }
    }

    private func delete(_ account: OtpAccount) {
        do {
            try vault.save((vault.accounts ?? []).filter { $0.id != account.id })
        } catch {
            show(error)
        }
    }

    private func show(_ error: Error) {
        if case OtpVaultError.failed(let message) = error {
            notice = message
        } else {
            notice = "The codes are locked. Unlock them and try again."
        }
    }

    // MARK: - Adding

    private func panelClosed() {
        let next = afterPanel
        afterPanel = nil
        next?()
    }

    /// A setup link from another app ("Set Up Codes In" in iOS's settings): only after a yes.
    private func takeLink() {
        guard let link = vault.takePendingLink() else { return }
        let found = Otp.importText(link)
        if found.accounts.isEmpty {
            notice = found.error
        } else {
            offered = found.accounts
        }
    }

    private func paste() {
        guard let text = UIPasteboard.general.string, !text.isEmpty else {
            notice = "There is no link on the clipboard. Copy an otpauth:// link first."
            return
        }
        take(text)
    }

    private func take(_ text: String) {
        if OtpBackup.looksLikeOne(text) {
            panel = .restore(text)
        } else {
            add(Otp.importText(text))
        }
    }

    private func add(_ found: Otp.Imported) {
        guard !found.accounts.isEmpty else {
            notice = found.error ?? "No two-factor accounts found."
            return
        }
        do {
            let count = try vault.add(found.accounts)
            ChromeHaptics.success()
            if count == 0 {
                notice = found.accounts.count == 1 ? "This account is already there." : "These accounts are already there."
            } else if found.accounts.count > 1 {
                notice = count == 1 ? "1 account added." : "\(count) accounts added."
            }
        } catch {
            show(error)
        }
    }

    private func take(file url: URL) async {
        guard let data = await PickedFile.read(url) else {
            notice = "The file couldn't be read."
            return
        }
        if let text = String(data: data, encoding: .utf8) {
            take(text)
        } else {
            await take(picture: data)
        }
    }

    private func take(photo item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            notice = "The picture couldn't be read."
            return
        }
        await take(picture: data)
    }

    private func take(picture data: Data) async {
        let texts = await Task.detached(priority: .userInitiated) {
            UIImage(data: data).map { QRCode.texts(in: $0) } ?? []
        }.value
        if texts.isEmpty {
            notice = "No QR code found in this picture."
        } else {
            take(texts.joined(separator: "\n"))
        }
    }

    // MARK: - Backup

    /// An error text for the panel, or nil when it is done.
    private func writeBackup(_ passphrase: String) async -> String? {
        guard let accounts = vault.accounts else { return "The codes are locked. Unlock them and try again." }
        do {
            // Slow on purpose: that is what makes guessing the passphrase expensive.
            let text = try await Task.detached(priority: .userInitiated) {
                try OtpBackup.write(accounts, passphrase: passphrase)
            }.value
            let day = Date().formatted(.iso8601.year().month().day())
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("Luma two-factor backup \(day).luma2fa")
            try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtection])
            afterPanel = { panel = .export(url) }
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    private func readBackup(_ text: String, passphrase: String) async -> String? {
        do {
            let opened = try await Task.detached(priority: .userInitiated) {
                try OtpBackup.read(text, passphrase: passphrase)
            }.value
            afterPanel = { add(Otp.Imported(accounts: opened.accounts, error: "There are no two-factor accounts in this backup.")) }
            return nil
        } catch {
            return error.localizedDescription
        }
    }
}

// MARK: - Rows

/// The account's first letter. No icon from the web: nobody is told which accounts are here.
private struct OtpAccountTile: View {
    let name: String

    private var color: Color {
        let sum = name.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0xFFFF }
        return TabGroupColor.allCases[1 + sum % (TabGroupColor.allCases.count - 1)].swatch
    }

    var body: some View {
        Text(name.first.map { String($0).uppercased() } ?? "?")
            .font(.system(size: 17, weight: .semibold, design: .rounded))
            .foregroundStyle(Color.lumaText)
            .frame(width: 36, height: 36)
            .background(color.opacity(0.28), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// The code itself; only this line and the countdown follow the clock.
private struct OtpCodeLine: View {
    let account: OtpAccount
    let counterCode: String?
    let isHidden: Bool

    var body: some View {
        if isHidden {
            text(String(repeating: "•", count: account.digits), color: .lumaTextMuted)
                .accessibilityLabel("Code hidden")
        } else if account.kind == .hotp {
            text(counterCode ?? String(repeating: "–", count: account.digits), color: .lumaAccent)
        } else {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                text(Otp.totp(account, at: context.date),
                     color: Otp.secondsLeft(account, at: context.date) <= 5 ? .lumaDanger : .lumaAccent)
            }
        }
    }

    private func text(_ code: String, color: Color) -> some View {
        Text(Otp.spaced(code))
            .font(.system(size: 26, weight: .semibold, design: .rounded).monospacedDigit())
            .foregroundStyle(color)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }
}

private struct OtpCountdown: View {
    let account: OtpAccount

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let left = Otp.secondsLeft(account, at: context.date)
            ZStack {
                Circle()
                    .stroke(Color.lumaBorder, lineWidth: 3)
                Circle()
                    .trim(from: 0, to: CGFloat(left) / CGFloat(account.period))
                    .stroke(left <= 5 ? Color.lumaDanger : Color.lumaAccent, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text("\(left)")
                    .font(.caption2.weight(.semibold).monospacedDigit())
                    .foregroundStyle(Color.lumaTextMuted)
            }
            .frame(width: 30, height: 30)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(left) seconds left")
        }
    }
}

// MARK: - Panels

/// Typing a key in, for websites that show one beside the QR code.
@MainActor
private struct OtpKeySheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var issuer = ""
    @State private var account = ""
    @State private var secret = ""

    let onAdd: (OtpAccount) -> Void

    private var result: OtpAccount? {
        Otp.make(issuer: issuer, account: account, secret: secret)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Website or service", text: $issuer)
                    TextField("Account (optional)", text: $account)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                    SecureField("Key", text: $secret)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                } footer: {
                    if !secret.isEmpty, result == nil {
                        Text("A key has at least 16 letters and digits (A–Z, 2–7).")
                            .foregroundStyle(Color.lumaDanger)
                    } else {
                        Text("The key a website shows beside its QR code (“Can't scan it?”).")
                    }
                }
                .listRowBackground(Color.lumaSolid)
            }
            .pagesListBackground()
            .pagesNavigation(title: "Enter a Key")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        guard let result else { return }
                        onAdd(result)
                        dismiss()
                    }
                    .disabled(result == nil || issuer.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .tint(Color.lumaAccent)
    }
}

/// The passphrase of a backup: a new one (twice), or the one it was made with.
@MainActor
private struct OtpPassphraseSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var passphrase = ""
    @State private var again = ""
    @State private var problem: String?
    @State private var isWorking = false

    let isNew: Bool
    /// Works on it; an error text keeps the sheet open.
    let onSubmit: (String) async -> String?

    private var canSubmit: Bool {
        guard !isWorking else { return false }
        return isNew ? passphrase.count >= OtpBackup.minimumPassphrase && passphrase == again : !passphrase.isEmpty
    }

    private var hint: String {
        if let problem { return problem }
        if !isNew { return "The passphrase this backup was made with." }
        if !again.isEmpty, passphrase != again { return "The two don't match." }
        return "At least \(OtpBackup.minimumPassphrase) characters; a few words are best. Without it nobody can open the backup, not even you — and Luma can't reset it."
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Passphrase", text: $passphrase)
                        .onSubmit(submit)
                    if isNew {
                        SecureField("Passphrase again", text: $again)
                            .onSubmit(submit)
                    }
                } footer: {
                    Text(hint)
                        .foregroundStyle(problem == nil ? Color.lumaTextMuted : Color.lumaDanger)
                }
                .listRowBackground(Color.lumaSolid)
                if isWorking {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text(isNew ? "Encrypting…" : "Opening…")
                            .foregroundStyle(Color.lumaTextMuted)
                    }
                    .listRowBackground(Color.lumaSolid)
                }
            }
            .pagesListBackground()
            .pagesNavigation(title: isNew ? "Encrypted Backup" : "Open Backup")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(isWorking)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Save" : "Open", action: submit)
                        .disabled(!canSubmit)
                }
            }
        }
        .interactiveDismissDisabled(isWorking)
        .tint(Color.lumaAccent)
    }

    private func submit() {
        guard canSubmit else { return }
        isWorking = true
        problem = nil
        Task {
            problem = await onSubmit(passphrase)
            isWorking = false
            if problem == nil { dismiss() }
        }
    }
}

/// Where the (encrypted) backup file goes: Files, iCloud Drive, a stick.
private struct OtpBackupExporter: UIViewControllerRepresentable {
    let url: URL

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let url: URL
        init(url: URL) { self.url = url }

        deinit {
            // The copy in the temporary folder has done its work.
            try? FileManager.default.removeItem(at: url)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}
