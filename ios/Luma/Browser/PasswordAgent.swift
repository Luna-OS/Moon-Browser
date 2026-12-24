import LocalAuthentication
import UIKit
import WebKit

/// Saving and filling in passwords on web pages, with the iPhone's keychain.
///
/// A small script in a content world of its own (pages can neither see it
/// nor send it messages) watches login forms in the main frame: when one is
/// sent, Luma offers to save the login; when a login field gets the focus
/// and logins are saved for the site, it offers to fill one in, after Face
/// ID or the passcode. Only on HTTPS pages, and never saving in private tabs.
@MainActor
final class PasswordAgent: NSObject, WKScriptMessageHandler {
    static let shared = PasswordAgent()
    static let world = WKContentWorld.world(name: "LumaPasswords")
    static let handlerName = "lumaPasswords"

    /// The tab each web view belongs to (popups share their opener's scripts).
    private let owners = NSMapTable<WKWebView, Tab>.weakToWeakObjects()
    /// The page each web view was last offered a login on: once per page.
    private var offeredOn: [ObjectIdentifier: String] = [:]

    func register(_ webView: WKWebView, for tab: Tab) {
        owners.setObject(tab, forKey: webView)
    }

    /// The tab a web view belongs to.
    func tab(for webView: WKWebView) -> Tab? {
        owners.object(forKey: webView)
    }

    /// Adds the script to a web view's scripts (again after they were all removed).
    static func installScript(in controller: WKUserContentController) {
        controller.addUserScript(WKUserScript(source: pageScript,
                                              injectionTime: .atDocumentEnd,
                                              forMainFrameOnly: true,
                                              in: world))
    }

    /// Lets the script talk to Luma: once for each configuration.
    static func installHandler(in controller: WKUserContentController) {
        controller.add(shared, contentWorld: world, name: handlerName)
    }

    // MARK: - Messages from the page script

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let webView = message.webView,
              let tab = owners.object(forKey: webView),
              let pageURL = webView.url,
              pageURL.scheme?.lowercased() == "https",
              // From the page on show, not one it is leaving.
              message.frameInfo.securityOrigin.host == pageURL.host,
              let site = SitePreferences.site(for: pageURL.host),
              let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }
        switch type {
        case "submit":
            offerToSave(body, site: site, tab: tab)
        case "focus":
            offerToFill(site: site, tab: tab, webView: webView, pageURL: pageURL)
        default:
            break
        }
    }

    // MARK: - Saving

    private func offerToSave(_ body: [String: Any], site: String, tab: Tab) {
        guard !tab.isPrivate,
              AppSettings.shared.offerToSavePasswords,
              !PasswordNeverSites.shared.contains(site),
              let submitted = SubmittedLogin(message: body),
              let presenter = tab.presentingController() else { return }
        let login = SavedLogin(site: site, account: submitted.account)
        let store = PasswordStore.shared
        let existing = store.password(for: login)
        guard existing != submitted.password else { return }
        let account = submitted.account.isEmpty ? "" : " for “\(submitted.account)”"
        let isNew = existing == nil
        let alert = UIAlertController(
            title: isNew ? "Save password?" : "Update password?",
            message: isNew
                ? "Luma keeps it in your iPhone’s keychain and fills it in next time on \(site)\(account)."
                : "Luma has a different password\(account) on \(site).",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: isNew ? "Save" : "Update", style: .default) { _ in
            store.save(login, password: submitted.password)
        })
        if isNew {
            alert.addAction(UIAlertAction(title: "Never for This Site", style: .destructive) { _ in
                PasswordNeverSites.shared.add(site)
            })
        }
        alert.addAction(UIAlertAction(title: "Not Now", style: .cancel))
        presenter.present(alert, animated: true)
    }

    // MARK: - Filling in

    private func offerToFill(site: String, tab: Tab, webView: WKWebView, pageURL: URL) {
        let key = ObjectIdentifier(webView)
        guard offeredOn[key] != pageURL.absoluteString else { return }
        let logins = PasswordStore.shared.logins(forSite: site)
        guard !logins.isEmpty, let presenter = tab.presentingController(),
              presenter.presentedViewController == nil else { return }
        offeredOn[key] = pageURL.absoluteString
        let sheet = UIAlertController(title: "Fill in a saved password?",
                                      message: "From your keychain, for \(site).",
                                      preferredStyle: .actionSheet)
        for login in logins.prefix(6) {
            let title = login.account.isEmpty ? "Password only" : login.account
            sheet.addAction(UIAlertAction(title: title, style: .default) { [weak self, weak webView] _ in
                guard let self, let webView else { return }
                Task { await self.fill(login, into: webView, pageURL: pageURL) }
            })
        }
        sheet.addAction(UIAlertAction(title: "Not Now", style: .cancel))
        if let popover = sheet.popoverPresentationController {
            // iPad: in the middle of the page.
            popover.sourceView = webView
            popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        presenter.present(sheet, animated: true)
    }

    private func fill(_ login: SavedLogin, into webView: WKWebView, pageURL: URL) async {
        guard await PasswordAgent.authenticate(reason: "Fill in your password for \(login.site).") else { return }
        // The page may have moved on while Face ID asked.
        guard webView.url?.host == pageURL.host,
              let password = PasswordStore.shared.password(for: login) else { return }
        let arguments: [String: Any] = ["username": login.account, "secret": password]
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            webView.callAsyncJavaScript(PasswordAgent.fillScript,
                                        arguments: arguments,
                                        in: nil,
                                        in: PasswordAgent.world) { _ in
                continuation.resume()
            }
        }
    }

    /// Face ID, Touch ID or the passcode. A device without a passcode can't
    /// protect its passwords any better, so it isn't asked.
    static func authenticate(reason: String) async -> Bool {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            return error?.code == LAError.passcodeNotSet.rawValue
        }
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch {
            return false
        }
    }

    // MARK: - Scripts

    /// Watches the page's login forms (in Luma's own content world).
    static let pageScript = """
    (function () {
      if (window.__lumaPasswords) return;
      window.__lumaPasswords = true;
      function post(message) {
        try { window.webkit.messageHandlers.lumaPasswords.postMessage(message); } catch (e) {}
      }
      function visible(el) {
        return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      }
      function passwordIn(scope) {
        var all = scope.querySelectorAll('input[type="password"]');
        for (var i = 0; i < all.length; i++) {
          if (visible(all[i]) && !all[i].disabled) return all[i];
        }
        return null;
      }
      function usernameFor(password) {
        var inputs = (password.form || document).querySelectorAll('input');
        var found = null;
        for (var i = 0; i < inputs.length; i++) {
          var el = inputs[i];
          if (el === password) break;
          var type = (el.type || 'text').toLowerCase();
          if ((type === 'text' || type === 'email' || type === 'tel') && visible(el) && !el.disabled) found = el;
        }
        return found;
      }
      var lastSent = '';
      function capture(password) {
        if (!password || !password.value) return;
        var user = usernameFor(password);
        var name = user ? user.value : '';
        var key = name + '\\u0000' + password.value;
        if (key === lastSent) return;
        lastSent = key;
        post({ type: 'submit', username: name, password: password.value });
      }
      document.addEventListener('submit', function (e) {
        if (e.target && e.target.querySelector) capture(passwordIn(e.target));
      }, true);
      // Sign-ins that never submit a form: their button, or Return in the password field.
      document.addEventListener('click', function (e) {
        var button = e.target && e.target.closest &&
          e.target.closest('button, input[type="submit"], [role="button"]');
        if (!button) return;
        var scope = button.form || button.closest('form') || document;
        capture(passwordIn(scope));
      }, true);
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.type === 'password') capture(e.target);
      }, true);
      // A login field gets the focus: Luma may offer a saved login.
      document.addEventListener('focusin', function (e) {
        var el = e.target;
        if (!el || el.tagName !== 'INPUT') return;
        var type = (el.type || 'text').toLowerCase();
        if (type === 'password') { post({ type: 'focus' }); return; }
        var password = passwordIn(el.form || document);
        if (password && usernameFor(password) === el) post({ type: 'focus' });
      }, true);
    })();
    """

    /// Fills `username` and `secret` (the password) into the page's login form.
    static let fillScript = """
    function visible(el) {
      return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    }
    var fields = Array.prototype.filter.call(
      document.querySelectorAll('input[type="password"]'),
      function (el) { return visible(el) && !el.disabled && !el.readOnly; });
    if (!fields.length) return false;
    var field = fields[0];
    var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    function set(el, value) {
      el.focus();
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (username) {
      var inputs = (field.form || document).querySelectorAll('input');
      var user = null;
      for (var i = 0; i < inputs.length; i++) {
        var el = inputs[i];
        if (el === field) break;
        var type = (el.type || 'text').toLowerCase();
        if ((type === 'text' || type === 'email' || type === 'tel') && visible(el) && !el.disabled) user = el;
      }
      if (user && user.value !== username) set(user, username);
    }
    set(field, secret);
    return true;
    """
}
