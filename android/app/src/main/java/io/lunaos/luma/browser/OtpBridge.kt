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
    fun install(
        wv: WebView,
        private: Boolean,
        ask: (host: String, done: (String?) -> Unit) -> Unit,
        setup: (text: String, host: String, done: (String?) -> Unit) -> Unit,
    ) {
        if (private) return
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        var lastAsked = 0L
        var scans = 0
        var lastScan = 0L
        var scannedPage = ""
        WebViewCompat.addWebMessageListener(wv, "lumaOtp", setOf("https://*")) {
                _: WebView, message: WebMessageCompat, sourceOrigin: Uri, _: Boolean, reply: JavaScriptReplyProxy ->
            if (sourceOrigin.scheme != "https") return@addWebMessageListener
            val host = sourceOrigin.host?.lowercase() ?: return@addWebMessageListener
            if (message.data == "scan") {
                // A setup page: what the tab shows is read for a QR code, a few times per page at most.
                val page = wv.url ?: ""
                if (page != scannedPage) { scannedPage = page; scans = 0 }
                // A page can change its address at will: also a while between two looks.
                val at = System.currentTimeMillis()
                if (at - lastScan < 3000 || scans++ >= 3) return@addWebMessageListener
                lastScan = at
                val text = qrOnScreen(wv) ?: return@addWebMessageListener
                if (!text.startsWith("otpauth:") && !text.startsWith("otpauth-migration:")) return@addWebMessageListener
                setup(text, host) { code -> if (code != null) reply.postMessage(code) }
                return@addWebMessageListener
            }
            if (message.data != "code") return@addWebMessageListener
            if (!OtpVault.mayHave(host)) return@addWebMessageListener
            // A page can't keep the unlock prompt coming.
            val now = System.currentTimeMillis()
            if (now - lastAsked < 8000) return@addWebMessageListener
            lastAsked = now
            ask(host) { code -> if (code != null) reply.postMessage(code) }
        }
        WebViewCompat.addDocumentStartJavaScript(wv, SCRIPT, setOf("https://*"))
    }

    /** The QR code in what the WebView shows now, or null. */
    private fun qrOnScreen(wv: WebView): String? {
        if (wv.width <= 0 || wv.height <= 0) return null
        val scale = if (wv.width > 1200) 2 else 1
        val bitmap = android.graphics.Bitmap.createBitmap(wv.width / scale, wv.height / scale, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        canvas.scale(1f / scale, 1f / scale)
        canvas.translate(-wv.scrollX.toFloat(), -wv.scrollY.toFloat())
        wv.draw(canvas)
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        val source = com.google.zxing.RGBLuminanceSource(bitmap.width, bitmap.height, pixels)
        bitmap.recycle()
        return runCatching {
            com.google.zxing.qrcode.QRCodeReader().decode(
                com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source)),
                mapOf(com.google.zxing.DecodeHintType.TRY_HARDER to true),
            ).text
        }.getOrNull()
    }

    private const val SCRIPT = """(() => {
  if (window.__lumaOtp || typeof lumaOtp === "undefined") return;
  window.__lumaOtp = true;
  // The same rules as the computer (src/shared/otp.ts looksLikeCodeField).
  const STRONG = /one.?time|\botp\b|totp|2fa|mfa|two.?factor|zwei.?faktor|authenticat|verification.?code|verif.?code|security.?code|sicherheitscode|bestätigungscode|einmal.?code|login.?code|anmeldecode/i;
  const WEAK = /\bcode\b|\btoken\b|\bpin\b/i;
  const NOT_SIGN_IN = /redeem|einlös|gift.?card|geschenk|voucher|gutschein|coupon|promo|rabatt|discount|referral|invite|einladung|product.?key|produktschlüssel|licen[cs]e.?key|lizenzschlüssel|serial|seriennummer|captcha|activation.?code|aktivierungscode/i;
  const OTHER = /zip|postal|postleitzahl|phone|mobile|telefon|handy/i;
  const shown = (el) => el.getClientRects().length > 0;
  const kinds = ["text", "tel", "number", ""];
  const around = (el) => {
    if (el.form) return (el.form.innerText || "").slice(0, 2000);
    let n = el.parentElement;
    for (let i = 0; n && i < 6; i++, n = n.parentElement) if ((n.innerText || "").length > 120) return n.innerText.slice(0, 2000);
    return "";
  };
  const boxes = (el) => {
    const scope = el.form || (el.parentElement && el.parentElement.parentElement) || document;
    const list = Array.from(scope.querySelectorAll("input")).filter((i) => i.maxLength === 1 && !i.disabled && shown(i) && kinds.includes(i.type));
    return list.length >= 6 && list.length <= 8 ? list : [];
  };
  const isCode = (el) => {
    if (el.disabled || el.readOnly || !shown(el) || !kinds.includes(el.type)) return false;
    const context = around(el) + " " + document.title;
    if (el.maxLength === 1) return boxes(el).length >= 6 && !NOT_SIGN_IN.test(context);
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (ac.includes("one-time-code")) return true;
    if (ac && /username|email|name|tel|address|postal|cc-/.test(ac)) return false;
    const words = [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels && el.labels[0] && el.labels[0].textContent].filter(Boolean).join(" ");
    if (NOT_SIGN_IN.test(words) || NOT_SIGN_IN.test(context) || OTHER.test(words)) return false;
    const max = el.maxLength;
    if (STRONG.test(words) || (STRONG.test(context) && WEAK.test(words))) return max <= 0 || (max >= 4 && max <= 10);
    return WEAK.test(words) && max >= 6 && max <= 8;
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
  // A setup page: a QR code beside words like "authenticator app".
  if (window.top !== window) return;
  const SETUP = /authenticator|authentifizierungs|google auth|two.?factor|2fa|zwei.?faktor|totp|scan (the|this) (qr )?code|qr.?code (scannen|scan)|einrichten/i;
  // Every page runs this: few checks, and the page's text only beside a likely QR code.
  let looks = 0, checks = 0, timer = 0;
  const look = () => {
    if (looks >= 3 || checks >= 30 || document.hidden) return;
    checks++;
    const qr = Array.from(document.querySelectorAll("img, canvas, svg")).some((el) => {
      const r = el.getBoundingClientRect();
      return r.width >= 80 && r.width <= 600 && Math.abs(r.width - r.height) < 12 && r.bottom > 0 && r.top < innerHeight;
    });
    if (!qr) return;
    if (!SETUP.test((document.body && document.body.innerText || "").slice(0, 20000))) return;
    looks++;
    field = Array.from(document.querySelectorAll("input")).find((i) => isCode(i) && !i.value) || null;
    try { lumaOtp.postMessage("scan"); } catch (err) {}
  };
  const soon = () => { if (looks >= 3 || checks >= 30) return observer.disconnect(); clearTimeout(timer); timer = setTimeout(look, 1200); };
  const observer = new MutationObserver(soon);
  const start = () => { soon(); observer.observe(document.documentElement, { childList: true, subtree: true }); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();
})()"""
}
