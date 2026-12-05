import SwiftUI
import WebKit

/// The reader view: an article in Luma's night-sky or daylight look, with
/// a text size of its own. Links open in the tab.
struct ReaderView: View {
    let article: ReaderArticle
    let onOpenLink: (URL) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @AppStorage("readerFontScale") private var fontScale: Double = 1

    var body: some View {
        NavigationStack {
            ReaderWebView(html: article.page(dark: colorScheme == .dark, fontScale: fontScale),
                          baseURL: article.url,
                          onOpenLink: { url in
                              dismiss()
                              onOpenLink(url)
                          })
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(article.siteName)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                    ToolbarItemGroup(placement: .topBarLeading) {
                        Button {
                            fontScale = max(0.7, fontScale - 0.1)
                        } label: {
                            Image(systemName: "textformat.size.smaller")
                        }
                        .accessibilityLabel("Smaller text")
                        .disabled(fontScale <= 0.71)
                        Button {
                            fontScale = min(2.0, fontScale + 0.1)
                        } label: {
                            Image(systemName: "textformat.size.larger")
                        }
                        .accessibilityLabel("Larger text")
                        .disabled(fontScale >= 1.99)
                    }
                }
        }
        .tint(Color.lumaAccent)
    }
}

/// A web view for the reader's own page: no scripts, nothing kept, links
/// handed back instead of followed.
private struct ReaderWebView: UIViewRepresentable {
    let html: String
    let baseURL: URL
    let onOpenLink: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.dataDetectorTypes = []
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.navigationDelegate = context.coordinator
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onOpenLink = onOpenLink
        guard context.coordinator.shown != html else { return }
        context.coordinator.shown = html
        view.loadHTMLString(html, baseURL: baseURL)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var shown: String?
        var onOpenLink: ((URL) -> Void)?

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
                decisionHandler(.cancel)
                if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                    onOpenLink?(url)
                }
                return
            }
            // Only the reader's own page (and anchors within it) loads here.
            let isOwnPage = navigationAction.navigationType == .other
                && (navigationAction.targetFrame?.isMainFrame ?? false)
            decisionHandler(isOwnPage || navigationAction.targetFrame?.isMainFrame == false ? .allow : .cancel)
        }
    }
}
