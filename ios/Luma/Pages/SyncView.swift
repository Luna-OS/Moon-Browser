import SwiftUI

/// Settings → Sync: bookmarks, the reading list and open tabs, exchanged with
/// Luma on a computer in the same Wi-Fi. No server, no account.
@MainActor
struct SyncView: View {
    @ObservedObject private var sync = SyncService.shared
    @EnvironmentObject private var tabs: TabManager

    @State private var isScanning = false
    @State private var scanned: String?
    @State private var problem: String?
    @State private var confirmsUnpair = false

    var body: some View {
        Form {
            if let computer = sync.computer {
                paired(computer)
            } else {
                unpaired
            }
        }
        .pagesListBackground()
        .pagesNavigation(title: "Sync")
        .sheet(isPresented: $isScanning, onDismiss: pair) {
            QRScannerSheet(prompt: "The code in Luma on your computer: Settings → Sync → Show code.") { text in
                scanned = text
            }
        }
        .confirmationDialog("Unpair this computer?", isPresented: $confirmsUnpair, titleVisibility: .visible) {
            Button("Unpair", role: .destructive) { sync.unpair() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This device forgets the computer and its key. Your bookmarks and reading list stay.")
        }
    }

    private var unpaired: some View {
        Section {
            Button {
                problem = nil
                isScanning = true
            } label: {
                HStack {
                    Label("Pair with Your Computer", systemImage: "qrcode.viewfinder")
                    Spacer()
                    if sync.isBusy { ProgressView() }
                }
            }
            .disabled(sync.isBusy)
            if sync.isBusy {
                Text("Looking for the computer. Say yes there when it asks.")
                    .font(.footnote)
                    .foregroundStyle(Color.lumaTextMuted)
            }
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Color.lumaDanger)
            }
        } footer: {
            Text("Bookmarks, the reading list and open tabs, exchanged with Luma on your computer whenever both are in the same Wi-Fi. On the computer: Settings → Sync → Show code. Everything goes straight from one to the other, end-to-end encrypted; there is no server and no account. Passwords and two-factor codes don't take part.")
        }
        .listRowBackground(Color.lumaSolid)
    }

    @ViewBuilder
    private func paired(_ computer: PairedComputer) -> some View {
        Section {
            LabeledContent("Computer", value: computer.name)
            LabeledContent("Last sync", value: computer.lastSync.map { $0.formatted(date: .abbreviated, time: .shortened) } ?? "Not yet")
            Button {
                Task { await sync.syncNow(tabs: tabs) }
            } label: {
                HStack {
                    Text(sync.isBusy ? "Syncing…" : "Sync Now")
                    Spacer()
                    if sync.isBusy { ProgressView() }
                }
            }
            .disabled(sync.isBusy)
            if let error = sync.lastError {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Color.lumaDanger)
            }
        } footer: {
            Text("Luma syncs by itself when you open it. The computer's open tabs are at the bottom of the tab overview.")
        }
        .listRowBackground(Color.lumaSolid)
        Section {
            Button("Unpair", role: .destructive) { confirmsUnpair = true }
        }
        .listRowBackground(Color.lumaSolid)
    }

    private func pair() {
        guard let text = scanned else { return }
        scanned = nil
        Task {
            problem = await sync.pair(scanned: text)
            if problem == nil { await sync.syncNow(tabs: tabs) }
        }
    }
}
