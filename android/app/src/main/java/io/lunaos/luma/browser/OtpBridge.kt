package io.lunaos.luma.browser

import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.lunaos.luma.data.OtpVault

/**
 * Two-factor codes in pages: a script in every https frame asks for the
 * site's code when a code field gets focus (autocomplete="one-time-code",
 * or a field or row of digit boxes that says code / 2FA / verification),
 * and fills it in. WebView's message channel names the frame's origin
 * itself, so a page can't ask for another site's code; codes go only to
 * the site an account was set up on, or exactly its issuer's name. The
 * codes stay locked until the person unlocks with fingerprint, face or
 * screen lock (MainActivity.otpFor); never in private tabs.
 */
object OtpBridge {
    fun install(wv: WebView, private: Boolean, ask: (host: String, done: (String?) -> Unit) -> Unit) {
        if (private) return
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        var lastAsked = 0L
        WebViewCompat.addWebMessageListener(wv, "lumaOtp", setOf("https://*")) {
                _: WebView, message: WebMessageCompat, sourceOrigin: Uri, _: Boolean, reply: JavaScriptReplyProxy ->
            if (sourceOrigin.scheme != "https" || message.data != "code") return@addWebMessageListener
            val host = sourceOrigin.host?.lowercase() ?: return@addWebMessageListener
            if (!OtpVault.mayHave(host)) return@addWebMessageListener
            // A page can't keep the unlock prompt coming.
            val now = System.currentTimeMillis()
            if (now - lastAsked < 8000) return@addWebMessageListener
            lastAsked = now
            ask(host) { code -> if (code != null) reply.postMessage(code) }
        }
        WebViewCompat.addDocumentStartJavaScript(wv, SCRIPT, setOf("https://*"))
    }

    private const val SCRIPT = """(() => {
  if (window.__lumaOtp || typeof lumaOtp === "undefined") return;
  window.__lumaOtp = true;
  const HINT = /one.?time|otp|totp|2fa|mfa|two.?factor|zwei.?faktor|verification|verif|authenticat|security.?code|sicherheitscode|bestätigungscode|einmal|\bcode\b|token|pin/i;
  const shown = (el) => el.getClientRects().length > 0;
  const kinds = ["text", "tel", "number", ""];
  const boxes = (el) => {
    const scope = el.form || (el.parentElement && el.parentElement.parentElement) || document;
    const list = Array.from(scope.querySelectorAll("input")).filter((i) => i.maxLength === 1 && !i.disabled && shown(i) && kinds.includes(i.type));
    return list.length >= 6 && list.length <= 8 ? list : [];
  };
  const isCode = (el) => {
    if (el.disabled || el.readOnly || !shown(el) || !kinds.includes(el.type)) return false;
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (ac.includes("one-time-code")) return true;
    if (ac && /username|email|name|tel|address|postal|cc-/.test(ac)) return false;
    if (el.maxLength === 1) return boxes(el).length >= 6;
    const words = [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels && el.labels[0] && el.labels[0].textContent].filter(Boolean).join(" ");
    return HINT.test(words) && (el.maxLength <= 0 || (el.maxLength >= 6 && el.maxLength <= 10)) && !/phone|mobile|zip|postal/i.test(words);
  };
  const type = (el, value) => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let field = null;
  lumaOtp.onmessage = (event) => {
    const code = String(event.data || "");
    if (!/^\d{6,8}$/.test(code)) return;
    const target = field && field.isConnected && !field.value ? field : Array.from(document.querySelectorAll("input")).find((i) => isCode(i) && !i.value);
    if (!target) return;
    const b = target.maxLength === 1 ? boxes(target) : [];
    if (b.length) b.forEach((box, i) => type(box, code[i] || ""));
    else type(target, code);
  };
  document.addEventListener("focusin", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.value || !isCode(t)) return;
    field = t;
    try { lumaOtp.postMessage("code"); } catch (err) {}
  }, true);
})()"""
}
