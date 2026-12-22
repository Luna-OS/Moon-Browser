import UIKit
import WebKit

/// Two-factor codes in pages. A script in a content world of its own (pages
/// can neither see it nor send it messages) tells Luma when a code field gets
/// the focus; when a code is saved for that site, Luma offers to fill it in,
/// after Face ID or the passcode. WebKit itself names the frame's origin, so a
/// page can't ask for another site's code. The same script notices a page
/// that sets two-factor sign-in up, and Luma offers to keep its QR code.
/// Only on HTTPS pages, never in private tabs.
@MainActor
final class OtpAgent: NSObject, WKScriptMessageHandler {
    static let shared = OtpAgent()
    static let world = WKContentWorld.world(name: "LumaCodes")
    static let handlerName = "lumaCodes"

    private struct PageState {
        var url = ""
        /// Said "Not Now" on this page.
        var declined = false
        var lastOffer = Date.distantPast
        var scans = 0
        var lastScan = Date.distantPast
    }

    private var pages: [ObjectIdentifier: PageState] = [:]
    private var isAsking = false

    static func installScript(in controller: WKUserContentController) {
        controller.addUserScript(WKUserScript(source: pageScript, injectionTime: .atDocumentEnd,
                                              forMainFrameOnly: false, in: world))
    }

    static func installHandler(in controller: WKUserContentController) {
        controller.add(shared, contentWorld: world, name: handlerName)
    }

    func forget(_ webView: WKWebView) {
        pages[ObjectIdentifier(webView)] = nil
    }

    // MARK: - Messages from the page script

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard let webView = message.webView, let tab = PasswordAgent.shared.tab(for: webView), !tab.isPrivate,
              tab.manager?.selectedTab === tab,
              let page = webView.url, page.scheme?.lowercased() == "https",
              origin.protocol.lowercased() == "https", !origin.host.isEmpty,
              let type = message.body as? String else { return }
        var state = pages[ObjectIdentifier(webView)] ?? PageState()
        if state.url != page.absoluteString {
            // A page can change its address at will: the waiting times stay.
            state.url = page.absoluteString
            state.declined = false
            state.scans = 0
        }
        let now = Date()
        let host = origin.host.lowercased()
        switch type {
        case "code":
            guard !isAsking, !state.declined, now.timeIntervalSince(state.lastOffer) > 8,
                  OtpVault.shared.mayHave(host: host) else { break }
            state.lastOffer = now
            offerToFill(host: host, frame: message.frameInfo, tab: tab, webView: webView)
        case "scan":
            guard !isAsking, message.frameInfo.isMainFrame, state.scans < 3,
                  now.timeIntervalSince(state.lastScan) > 3 else { break }
            state.scans += 1
            state.lastScan = now
            Task { await scan(webView, host: host, tab: tab) }
        default:
            break
        }
        pages[ObjectIdentifier(webView)] = state
    }

    // MARK: - Filling in

    private func offerToFill(host: String, frame: WKFrameInfo, tab: Tab, webView: WKWebView) {
        guard let presenter = tab.presentingController() else { return }
        isAsking = true
        let alert = UIAlertController(title: "Fill in your two-factor code?",
                                      message: "The one saved for \(Otp.pageKeys(host)?.site ?? host).",
                                      preferredStyle: .alert)
        let fill = UIAlertAction(title: "Fill In", style: .default) { [weak self, weak webView, weak tab] _ in
            guard let self, let webView, let tab else { return }
            Task {
                await self.fill(host: host, frame: frame, tab: tab, webView: webView)
                self.isAsking = false
            }
        }
        alert.addAction(fill)
        alert.addAction(UIAlertAction(title: "Not Now", style: .cancel) { [weak self, weak webView] _ in
            guard let self else { return }
            self.isAsking = false
            if let webView { self.pages[ObjectIdentifier(webView)]?.declined = true }
        })
        alert.preferredAction = fill
        presenter.present(alert, animated: true)
    }

    private func fill(host: String, frame: WKFrameInfo, tab: Tab, webView: WKWebView) async {
        let vault = OtpVault.shared
        defer { vault.lock() }
        do {
            try await vault.open(reason: "Fill in your two-factor code for \(host).")
            let matching = (vault.accounts ?? []).filter { Otp.matches($0, host: host) }
            guard let account = matching.count > 1 ? await choose(matching, tab: tab) : matching.first else { return }
            await insert(try vault.useCode(of: account), host: host, frame: frame, webView: webView)
        } catch OtpVaultError.failed(let message) {
            tell(message, over: tab)
        } catch {}
    }

    /// Which of several accounts of one site.
    private func choose(_ accounts: [OtpAccount], tab: Tab) async -> OtpAccount? {
        guard let presenter = tab.presentingController() else { return nil }
        return await withCheckedContinuation { continuation in
            let alert = UIAlertController(title: "Which account?", message: nil, preferredStyle: .alert)
            for account in accounts.prefix(8) {
                alert.addAction(UIAlertAction(title: account.account.isEmpty ? account.displayName : account.account,
                                              style: .default) { _ in continuation.resume(returning: account) })
            }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in continuation.resume(returning: nil) })
            presenter.present(alert, animated: true)
        }
    }

    /// Into the frame that asked, and only while it still is that site's.
    @discardableResult
    private func insert(_ code: String, host: String, frame: WKFrameInfo?, webView: WKWebView) async -> Bool {
        await withCheckedContinuation { continuation in
            webView.callAsyncJavaScript(
                "return location.protocol === 'https:' && location.hostname === host && typeof lumaFillCode === 'function' && lumaFillCode(code);",
                arguments: ["code": code, "host": host], in: frame, in: OtpAgent.world) { result in
                    continuation.resume(returning: ((try? result.get()) as? Bool) ?? false)
                }
        }
    }

    // MARK: - Setting up

    /// Looks for a setup QR code in what the page shows.
    private func scan(_ webView: WKWebView, host: String, tab: Tab) async {
        guard webView.bounds.width > 1, webView.bounds.height > 1, webView.window != nil else { return }
        let image: UIImage? = await withCheckedContinuation { continuation in
            webView.takeSnapshot(with: nil) { image, _ in continuation.resume(returning: image) }
        }
        guard let image else { return }
        let text = await Task.detached(priority: .utility) { QRCode.texts(in: image).first }.value
        // The page may have moved on meanwhile.
        guard let text, Otp.isSetupLink(text), webView.url?.host?.lowercased() == host else { return }
        offerSetup(text, host: host, tab: tab, webView: webView)
    }

    /// A site's two-factor setup, its QR code on the page or its link tapped: offered to keep.
    func offerSetup(_ text: String, host: String, tab: Tab, webView: WKWebView, link: URL? = nil) {
        let found = Otp.importText(text).accounts
        guard let first = found.first, !isAsking, let presenter = tab.presentingController() else { return }
        let site = Otp.pageKeys(host)?.site ?? host
        let name = [first.issuer, first.account].filter { !$0.isEmpty }.joined(separator: " · ")
        isAsking = true
        let alert = UIAlertController(
            title: "Save this two-factor account in Luma?",
            message: (name.isEmpty ? site : name) + "\n\nLuma keeps its codes encrypted on this device and fills them in on \(site), after Face ID or your passcode.",
            preferredStyle: .alert)
        let save = UIAlertAction(title: "Save", style: .default) { [weak self, weak webView, weak tab] _ in
            guard let self, let webView, let tab else { return }
            Task {
                await self.save(found, site: site, host: host, tab: tab, webView: webView)
                self.isAsking = false
            }
        }
        alert.addAction(save)
        if let link {
            alert.addAction(UIAlertAction(title: "Use Another App", style: .default) { [weak self] _ in
                self?.isAsking = false
                UIApplication.shared.open(link)
            })
        }
        alert.addAction(UIAlertAction(title: "Not Now", style: .cancel) { [weak self, weak webView] _ in
            guard let self else { return }
            self.isAsking = false
            if let webView { self.pages[ObjectIdentifier(webView)]?.scans = 3 }
        })
        alert.preferredAction = save
        presenter.present(alert, animated: true)
    }

    private func save(_ found: [OtpAccount], site: String, host: String, tab: Tab, webView: WKWebView) async {
        let vault = OtpVault.shared
        defer { vault.lock() }
        do {
            try await vault.open(reason: "Save your two-factor account for \(site).")
            let accounts = found.map { account -> OtpAccount in
                var account = account
                account.site = site
                return account
            }
            let added = try vault.add(accounts)
            var filled = false
            if let account = accounts.first, account.kind == .totp {
                filled = await insert(Otp.codeToFill(account, at: Date()), host: host, frame: nil, webView: webView)
            }
            if filled {
                ChromeHaptics.success()
            } else {
                tell(added > 0 ? "Saved. Luma offers to fill in the code when \(site) asks for it."
                     : "This account is already in your two-factor codes.", over: tab)
            }
        } catch OtpVaultError.failed(let message) {
            tell(message, over: tab)
        } catch {}
    }

    private func tell(_ message: String, over tab: Tab) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .cancel))
        tab.presentingController()?.present(alert, animated: true)
    }

    // MARK: - Script

    /// The same rules as the computer (src/shared/otp.ts looksLikeCodeField) and Android (OtpBridge.kt).
    static let pageScript = #"""
    (() => {
      if (window.__lumaCodes || location.protocol !== 'https:') return;
      window.__lumaCodes = true;
      const post = (type) => { try { window.webkit.messageHandlers.lumaCodes.postMessage(type); } catch (e) {} };
      const STRONG = /one.?time|\botp\b|totp|2fa|mfa|two.?factor|zwei.?faktor|authenticat|verification.?code|verif.?code|security.?code|sicherheitscode|bestätigungscode|einmal.?code|login.?code|anmeldecode/i;
      const WEAK = /\bcode\b|\btoken\b|\bpin\b/i;
      const NOT_SIGN_IN = /redeem|einlös|gift.?card|geschenk|voucher|gutschein|coupon|promo|rabatt|discount|referral|invite|einladung|product.?key|produktschlüssel|licen[cs]e.?key|lizenzschlüssel|serial|seriennummer|captcha|activation.?code|aktivierungscode/i;
      const OTHER = /zip|postal|postleitzahl|phone|mobile|telefon|handy/i;
      const shown = (el) => el.getClientRects().length > 0;
      const kinds = ['text', 'tel', 'number', ''];
      const around = (el) => {
        if (el.form) return (el.form.innerText || '').slice(0, 2000);
        let n = el.parentElement;
        for (let i = 0; n && i < 6; i++, n = n.parentElement) if ((n.innerText || '').length > 120) return n.innerText.slice(0, 2000);
        return '';
      };
      const boxes = (el) => {
        const scope = el.form || (el.parentElement && el.parentElement.parentElement) || document;
        const list = Array.from(scope.querySelectorAll('input')).filter((i) => i.maxLength === 1 && !i.disabled && shown(i) && kinds.includes(i.type));
        return list.length >= 6 && list.length <= 8 ? list : [];
      };
      const isCode = (el) => {
        if (el.disabled || el.readOnly || !shown(el) || !kinds.includes(el.type)) return false;
        const context = around(el) + ' ' + document.title;
        if (el.maxLength === 1) return boxes(el).length >= 6 && !NOT_SIGN_IN.test(context);
        const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
        if (ac.includes('one-time-code')) return true;
        if (ac && /username|email|name|tel|address|postal|cc-/.test(ac)) return false;
        const words = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.labels && el.labels[0] && el.labels[0].textContent].filter(Boolean).join(' ');
        if (NOT_SIGN_IN.test(words) || NOT_SIGN_IN.test(context) || OTHER.test(words)) return false;
        const max = el.maxLength;
        if (STRONG.test(words) || (STRONG.test(context) && WEAK.test(words))) return max <= 0 || (max >= 4 && max <= 10);
        return WEAK.test(words) && max >= 6 && max <= 8;
      };
      const type = (el, value) => {
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      let field = null;
      window.lumaFillCode = (code) => {
        if (!/^\d{6,8}$/.test(code)) return false;
        const target = field && field.isConnected && !field.value ? field : Array.from(document.querySelectorAll('input')).find((i) => isCode(i) && !i.value);
        if (!target) return false;
        const b = target.maxLength === 1 ? boxes(target) : [];
        if (b.length) b.forEach((box, i) => type(box, code[i] || ''));
        else type(target, code);
        return true;
      };
      const asked = (t) => {
        if (!(t instanceof HTMLInputElement) || t.value || !isCode(t)) return;
        field = t;
        post('code');
      };
      document.addEventListener('focusin', (e) => asked(e.target), true);
      // Focused by the page itself before this script was there.
      if (document.activeElement) asked(document.activeElement);
      // A setup page: a QR code beside words like "authenticator app".
      if (window.top !== window) return;
      const SETUP = /authenticator|authentifizierungs|google auth|two.?factor|2fa|zwei.?faktor|totp|scan (the|this) (qr )?code|qr.?code (scannen|scan)|einrichten/i;
      // Every page runs this: few checks, and the page's text only beside a likely QR code.
      let looks = 0, checks = 0, timer = 0;
      const done = () => looks >= 3 || checks >= 30;
      const look = () => {
        if (done() || document.hidden) return;
        checks++;
        const qr = Array.from(document.querySelectorAll('img, canvas, svg')).some((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= 80 && r.width <= 600 && Math.abs(r.width - r.height) < 12 && r.bottom > 0 && r.top < innerHeight;
        });
        if (!qr || !SETUP.test((document.body && document.body.innerText || '').slice(0, 20000))) return;
        looks++;
        field = Array.from(document.querySelectorAll('input')).find((i) => isCode(i) && !i.value) || null;
        post('scan');
      };
      const observer = new MutationObserver(() => soon());
      const soon = () => {
        if (done()) return observer.disconnect();
        clearTimeout(timer);
        timer = setTimeout(look, 1200);
      };
      soon();
      observer.observe(document.documentElement, { childList: true, subtree: true });
    })();
    """#
}
