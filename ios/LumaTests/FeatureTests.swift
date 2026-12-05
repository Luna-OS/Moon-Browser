import XCTest
@testable import Luma

@MainActor
final class SitePreferencesTests: XCTestCase {
    private func freshDefaults() -> UserDefaults {
        let name = "luma-tests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    func testSiteKeysDropWwwAndCase() {
        XCTAssertEqual(SitePreferences.site(for: "WWW.Example.com"), "example.com")
        XCTAssertEqual(SitePreferences.site(for: "localhost"), "localhost")
        XCTAssertNil(SitePreferences.site(for: ""))
        XCTAssertNil(SitePreferences.site(for: nil))
        XCTAssertNil(SitePreferences.site(for: "bad host"))
    }

    func testZoomIsRememberedAndKept() {
        let defaults = freshDefaults()
        let prefs = SitePreferences(defaults: defaults)
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: false), 1)
        prefs.setZoom(1.25, host: "www.example.com", isPrivate: false)
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: false), 1.25)
        XCTAssertEqual(SitePreferences(defaults: defaults).zoom(for: "example.com", isPrivate: false), 1.25)
        // Back to 100 %: nothing left to remember.
        prefs.setZoom(1, host: "example.com", isPrivate: false)
        XCTAssertTrue(prefs.sites.isEmpty)
        // Out of range is clamped.
        prefs.setZoom(10, host: "example.com", isPrivate: false)
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: false), 3)
    }

    func testZoomSteps() {
        XCTAssertEqual(SitePreferences.nextZoom(from: 1, larger: true), 1.15)
        XCTAssertEqual(SitePreferences.nextZoom(from: 1, larger: false), 0.85)
        XCTAssertEqual(SitePreferences.nextZoom(from: 3, larger: true), 3)
        XCTAssertEqual(SitePreferences.nextZoom(from: 0.5, larger: false), 0.5)
        XCTAssertEqual(SitePreferences.nextZoom(from: 1.1, larger: true), 1.15)
    }

    func testPermissions() {
        let prefs = SitePreferences(defaults: freshDefaults())
        XCTAssertEqual(prefs.decision(.camera, host: "meet.example", isPrivate: false), .ask)
        prefs.setDecision(.allow, for: .camera, host: "meet.example", isPrivate: false)
        prefs.setDecision(.block, for: .microphone, host: "meet.example", isPrivate: false)
        XCTAssertEqual(prefs.decision(.camera, host: "meet.example", isPrivate: false), .allow)
        XCTAssertEqual(prefs.decision(.microphone, host: "meet.example", isPrivate: false), .block)
        // The location can't be allowed, only blocked.
        prefs.setDecision(.allow, for: .location, host: "maps.example", isPrivate: false)
        XCTAssertEqual(prefs.decision(.location, host: "maps.example", isPrivate: false), .ask)
        prefs.setDecision(.block, for: .location, host: "maps.example", isPrivate: false)
        XCTAssertEqual(prefs.locationBlockedSites(isPrivate: false), ["maps.example"])
        prefs.reset(site: "meet.example")
        XCTAssertEqual(prefs.decision(.camera, host: "meet.example", isPrivate: false), .ask)
    }

    func testPrivateChangesStayInMemory() {
        let defaults = freshDefaults()
        let prefs = SitePreferences(defaults: defaults)
        prefs.setZoom(1.5, host: "example.com", isPrivate: false)
        prefs.setZoom(2, host: "example.com", isPrivate: true)
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: true), 2)
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: false), 1.5)
        XCTAssertEqual(SitePreferences(defaults: defaults).zoom(for: "example.com", isPrivate: false), 1.5)
        prefs.clearPrivate()
        XCTAssertEqual(prefs.zoom(for: "example.com", isPrivate: true), 1.5)
    }

    func testLocationBlockScript() {
        XCTAssertNil(PageScripts.locationBlock(sites: []))
        let script = PageScripts.locationBlock(sites: ["maps.example"])
        XCTAssertNotNil(script)
        XCTAssertTrue(script!.contains("[\"maps.example\"]"))
    }
}

@MainActor
final class SearchHistoryStoreTests: XCTestCase {
    func testRecordMergeAndClear() {
        let store = SearchHistoryStore(fileURL: nil)
        let start = Date()
        store.record(query: "  luma browser ", engine: "Perplexity", url: "https://www.perplexity.ai/search?q=luma+browser", now: start)
        XCTAssertEqual(store.entries.first?.query, "luma browser")
        // The same search again soon after only moves up.
        store.record(query: "luma browser", engine: "Perplexity", url: "https://www.perplexity.ai/search?q=luma+browser",
                     now: start.addingTimeInterval(10))
        XCTAssertEqual(store.entries.count, 1)
        store.record(query: "moon phase", engine: "DuckDuckGo", url: "https://duckduckgo.com/?q=moon+phase",
                     now: start.addingTimeInterval(20))
        XCTAssertEqual(store.entries.map(\.query), ["moon phase", "luma browser"])
        XCTAssertEqual(store.search("duck").map(\.query), ["moon phase"])
        // Nothing for empty queries or non-web addresses.
        store.record(query: " ", engine: "X", url: "https://x.example/")
        store.record(query: "x", engine: "X", url: "javascript:alert(1)")
        XCTAssertEqual(store.entries.count, 2)
        store.clear(since: start.addingTimeInterval(15))
        XCTAssertEqual(store.entries.map(\.query), ["luma browser"])
        store.clear(since: nil)
        XCTAssertTrue(store.entries.isEmpty)
    }
}

final class ReaderArticleTests: XCTestCase {
    private let url = URL(string: "https://news.example/story")!

    func testParse() throws {
        let body = String(repeating: "Words of the article. ", count: 40)
        let json = try XCTUnwrap(String(data: JSONSerialization.data(withJSONObject: [
            "title": "A <story>", "byline": "Ann", "siteName": "", "html": "<p>\(body)</p>", "length": body.count
        ]), encoding: .utf8))
        let article = try XCTUnwrap(ReaderArticle.parse(json, url: url))
        XCTAssertEqual(article.title, "A <story>")
        XCTAssertEqual(article.siteName, "news.example")
        let page = article.page(dark: true, fontScale: 1)
        XCTAssertTrue(page.contains("<h1>A &lt;story&gt;</h1>"))
        XCTAssertTrue(page.contains("Content-Security-Policy"))
        XCTAssertTrue(page.contains("default-src 'none'"))
    }

    func testTooShortOrBrokenIsNoArticle() {
        XCTAssertNil(ReaderArticle.parse("null", url: url))
        XCTAssertNil(ReaderArticle.parse(nil, url: url))
        XCTAssertNil(ReaderArticle.parse("{\"html\":\"<p>hi</p>\",\"length\":2}", url: url))
    }
}
