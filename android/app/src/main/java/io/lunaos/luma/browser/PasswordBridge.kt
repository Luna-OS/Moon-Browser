package io.lunaos.luma.browser

import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.lunaos.luma.LumaApp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** A sign-in seen on a page, to offer saving. */
data class PasswordOffer(val origin: String, val username: String, val password: String, val answer: (Boolean?) -> Unit)

/**
 * The password manager's link to pages. A script in every frame notices a
 * sign-in being sent and asks to fill once a sign-in field is focused. It
 * talks through WebView's message channel, which names the frame's origin
 * itself: a page can't pretend to be another site, so a password only ever
 * goes back to the site it was saved for. Only https sites; nothing is
 * saved from private tabs.
 */
object PasswordBridge {
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private data class Message(val type: String, val username: String = "", val password: String = "")

    @Serializable
    private data class Fill(val username: String, val password: String)

    fun install(wv: WebView, private: Boolean, offer: (PasswordOffer) -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        val app = LumaApp.instance
        WebViewCompat.addWebMessageListener(wv, "lumaPasswords", setOf("https://*")) {
                _: WebView, message: WebMessageCompat, sourceOrigin: Uri, _: Boolean, reply: JavaScriptReplyProxy ->
            val passwords = app.passwords ?: return@addWebMessageListener
            val origin = originOf(sourceOrigin) ?: return@addWebMessageListener
            val m = runCatching { json.decodeFromString<Message>(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            when (m.type) {
                "fill" -> {
                    val login = passwords.forOrigin(origin).firstOrNull() ?: return@addWebMessageListener
                    passwords.used(login.id)
                    reply.postMessage(json.encodeToString(Fill.serializer(), Fill(login.username, login.password)))
                }
                "save" -> {
                    if (private || !app.settings.savePasswords) return@addWebMessageListener
                    val password = m.password.take(1000)
                    val username = m.username.take(500)
                    if (password.isEmpty() || app.neverSave?.has(origin) == true) return@addWebMessageListener
                    if (passwords.has(origin, username, password)) return@addWebMessageListener
                    offer(PasswordOffer(origin, username, password) { saved ->
                        when (saved) {
                            true -> passwords.save(origin, username, password)
                            null -> app.neverSave?.add(origin)
                            false -> Unit
                        }
                    })
                }
            }
        }
        WebViewCompat.addDocumentStartJavaScript(wv, SCRIPT, setOf("https://*"))
    }

    /** "https://host[:port]" as WebView names the frame. */
    private fun originOf(uri: Uri): String? {
        if (uri.scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null
        return if (uri.port == -1 || uri.port == 443) "https://$host" else "https://$host:${uri.port}"
    }

    /** In every https frame: notices sign-ins sent, fills when a sign-in field is focused. */
    private const val SCRIPT = """(() => {
  if (window.__lumaPasswords || typeof lumaPasswords === "undefined") return;
  window.__lumaPasswords = true;
  const send = (m) => { try { lumaPasswords.postMessage(JSON.stringify(m)); } catch (e) {} };
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const passwordIn = (root) => Array.from((root || document).querySelectorAll('input[type="password"]')).find(visible);
  const userFor = (pw) => {
    const inputs = Array.from((pw.form || document).querySelectorAll("input"));
    for (let i = inputs.indexOf(pw) - 1; i >= 0; i--) {
      const type = (inputs[i].type || "text").toLowerCase();
      if (["text", "email", "tel"].includes(type) && visible(inputs[i])) return inputs[i];
    }
    return null;
  };
  let last = "";
  const capture = () => {
    const pw = Array.from(document.querySelectorAll('input[type="password"]')).find((p) => p.value);
    if (!pw) return;
    const user = userFor(pw);
    const key = (user ? user.value : "") + "\u0000" + pw.value;
    if (key === last) return;
    last = key;
    send({ type: "save", username: user ? user.value : "", password: pw.value });
  };
  document.addEventListener("submit", capture, true);
  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest('button, input[type="submit"], [role="button"]');
    if (b && passwordIn()) setTimeout(capture, 0);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target && e.target.type === "password") capture();
  }, true);
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let asked = false;
  lumaPasswords.onmessage = (event) => {
    let d;
    try { d = JSON.parse(event.data); } catch (e) { return; }
    const pw = passwordIn();
    if (!pw) return;
    const user = userFor(pw);
    if (user && !user.value && d.username) set(user, d.username);
    if (!pw.value) set(pw, d.password);
  };
  document.addEventListener("focusin", (e) => {
    const t = e.target;
    if (asked || !(t instanceof HTMLInputElement)) return;
    const pw = passwordIn(t.form || document);
    if (!pw || (t !== pw && t !== userFor(pw))) return;
    asked = true;
    send({ type: "fill" });
  }, true);
})()"""
}
