import SwiftUI
import Translation

/// Translates the page in front with Apple's on-device translation (iOS 18
/// and later): into the language of the device, from whatever language the
/// page is in. Languages not yet on the device are offered for download by
/// the system. Invisible; reacts to `BrowserChromeModel.translateRequest`.
@available(iOS 18.0, *)
struct TranslationHost: View {
    let tab: Tab?
    @EnvironmentObject private var chrome: BrowserChromeModel
    @State private var configuration: TranslationSession.Configuration?

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onChange(of: chrome.translateRequest) { _, _ in
                if configuration == nil {
                    configuration = TranslationSession.Configuration()
                } else {
                    configuration?.invalidate()
                }
            }
            .translationTask(configuration) { session in
                await translate(with: session)
            }
    }

    private func translate(with session: TranslationSession) async {
        guard let tab else { return }
        let texts = await tab.translatableTexts()
        guard !texts.isEmpty else {
            await MainActor.run { chrome.notice = "There is no text on this page to translate." }
            return
        }
        var results = [String?](repeating: nil, count: texts.count)
        let requests = texts.enumerated().map { index, text in
            TranslationSession.Request(sourceText: text, clientIdentifier: String(index))
        }
        do {
            // In batches, so the first part of the page is translated soon.
            var start = 0
            while start < requests.count {
                let end = min(start + 80, requests.count)
                let responses = try await session.translations(from: Array(requests[start..<end]))
                for response in responses {
                    if let id = response.clientIdentifier, let index = Int(id), index < results.count {
                        results[index] = response.targetText
                    }
                }
                await tab.applyTranslations(results)
                start = end
            }
        } catch {
            await MainActor.run {
                chrome.notice = "The page couldn’t be translated. It may already be in your language, or the language isn’t supported."
            }
        }
    }
}
