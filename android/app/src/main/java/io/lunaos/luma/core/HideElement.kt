package io.lunaos.luma.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * "Hide this part of the page": the picker that marks a part of a page, and
 * the style that hides what was chosen on a site. As on the desktop
 * (src/main/hide-element.ts and src/shared/hidden-elements.ts).
 */
object HideElement {
    private const val MAX_SELECTOR = 1000

    /** The same script as on the desktop (src/main/element-picker.ts), which a test there checks. */
    const val PICKER = """(texts, at) => {
  const w = window;
  w.__lumaPicker?.();
  // ---- The chosen part, as a selector ----
  /** Names people wrote, not ones a build tool made up or a state sets. */
  const lasting = (name) =>
    name.length < 40 &&
    !/\d{3}|\d[a-z]+\d|^(css|sc|jsx|jss|emotion|svelte|tw)-|^_|__\w{5}$/i.test(name) &&
    !/^(is|has|js|ng)-|^(active|open|opened|show|shown|hover|focus|selected|visible|loaded|loading|animate\w*)$/i.test(
      name,
    );
  const only = (selector, el) => {
    try {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && found[0] === el;
    } catch {
      return false;
    }
  };
  const classesOf = (el) =>
    Array.from(el.classList)
      .filter(lasting)
      .slice(0, 3)
      .map((c) => "." + CSS.escape(c))
      .join("");
  /** The element by itself, where it has a name of its own on the page. */
  const named = (el) => {
    if (el.id && lasting(el.id)) {
      const byId = "#" + CSS.escape(el.id);
      if (only(byId, el)) return byId;
    }
    const tag = CSS.escape(el.localName);
    const byClass = tag + classesOf(el);
    if (byClass !== tag && only(byClass, el)) return byClass;
    for (const name of ["data-testid", "data-test", "aria-label", "name", "title", "src"]) {
      const value = el.getAttribute(name);
      if (!value || value.length > 120 || /["\\\n\r]/.test(value)) continue;
      const byAttribute = tag + "[" + name + '="' + value + '"]';
      if (only(byAttribute, el)) return byAttribute;
    }
    return null;
  };
  const describe = (el) => {
    const own = named(el);
    if (own) return own;
    let path = "";
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const name = e === el ? null : named(e);
      let step = name ?? CSS.escape(e.localName) + classesOf(e);
      const siblings = Array.from(e.parentElement?.children ?? []);
      if (!name && siblings.filter((s) => s.matches(step)).length > 1) {
        const alike = siblings.filter((s) => s.localName === e.localName);
        step = CSS.escape(e.localName) + ":nth-of-type(" + (alike.indexOf(e) + 1) + ")";
      }
      path = path ? step + " > " + path : step;
      if (only(path, el)) return path;
      if (name) break;
    }
    const whole = "body > " + path;
    return only(whole, el) ? whole : "";
  };
  // ---- What is shown meanwhile ----
  const make = (tag, className, text = "") => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const host = document.createElement("div");
  host.style.cssText =
    "all: initial !important; position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; z-index: 2147483647 !important; cursor: crosshair !important; overflow: visible !important;";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    [
      ".cover { position: fixed; inset: 0; }",
      ".box { position: fixed; border: 2px solid #8f7bf0; background: rgba(143, 123, 240, 0.28); border-radius: 6px; pointer-events: none; box-sizing: border-box; box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.65); }",
      ".bar { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 10px 12px; border-radius: 16px; background: #1b1638; color: #f4f1ff; font: 500 14px/1.3 system-ui, sans-serif; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(244, 241, 255, 0.14); cursor: default; }",
      ".bar.top { bottom: auto; top: 20px; }",
      ".hint { padding: 0 6px; }",
      "button { font: inherit; color: inherit; border: 0; border-radius: 10px; padding: 8px 12px; background: rgba(244, 241, 255, 0.12); cursor: pointer; }",
      "button:hover { background: rgba(244, 241, 255, 0.2); }",
      "button:focus-visible { outline: 2px solid #cbbcff; outline-offset: 2px; }",
      "button:disabled { opacity: 0.4; cursor: default; }",
      "button.main { background: #cbbcff; color: #1b1638; }",
      "button.main:hover { background: #ddd3ff; }",
    ].join("\n"),
  );
  root.adoptedStyleSheets = [sheet];
  const box = make("div", "box");
  box.hidden = true;
  const bar = make("div", "bar");
  bar.setAttribute("role", "toolbar");
  const button = (text, className = "") => {
    const el = make("button", className, text);
    el.type = "button";
    return el;
  };
  const larger = button(texts.larger);
  const smaller = button(texts.smaller);
  const hide = button(texts.hide, "main");
  const cancel = button(texts.cancel);
  bar.append(make("span", "hint", texts.hint), larger, smaller, cancel, hide);
  // Takes the pointer from the page, and from its frames.
  root.append(make("div", "cover"), box, bar);
  return new Promise((resolve) => {
    /** The part on show, and before it the smaller ones it was grown from. */
    let chain = [];
    /** Chosen with a click: moving the mouse leaves it alone. */
    let chosen = false;
    const current = () => chain[chain.length - 1];
    const parentOf = (el) => {
      const parent = el.parentElement;
      return parent && parent !== document.body && parent !== document.documentElement
        ? parent
        : null;
    };
    const show = () => {
      const el = current();
      box.hidden = !el;
      larger.disabled = !el || !parentOf(el);
      smaller.disabled = chain.length < 2;
      hide.disabled = !el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      box.style.left = r.left + "px";
      box.style.top = r.top + "px";
      box.style.width = r.width + "px";
      box.style.height = r.height + "px";
      // Out of the way of what is marked at the bottom of the page.
      bar.classList.toggle("top", r.top > innerHeight * 0.6);
    };
    /**
     * The part under the pointer. What only wraps it (the same size, or
     * nothing else in it) goes along: hiding the text of an advert would
     * leave its frame. "Smaller" goes back down.
     */
    const find = (x, y) => {
      let el = document
        .elementsFromPoint(x, y)
        .find((e) => e !== host && e !== document.body && e !== document.documentElement);
      if (!el) return;
      const size = (e) => {
        const r = e.getBoundingClientRect();
        return r.width * r.height;
      };
      const wraps = (parent, child) =>
        size(parent) <= size(child) * 1.05 ||
        (parent.childElementCount === 1 &&
          size(parent) < innerWidth * innerHeight * 0.5 &&
          (parent.textContent ?? "").trim() === (child.textContent ?? "").trim());
      chain = [el];
      for (let up = parentOf(el); up && wraps(up, el); up = parentOf(up)) {
        chain.push(up);
        el = up;
      }
      show();
    };
    const grow = () => {
      const el = current();
      const parent = el && parentOf(el);
      if (parent) chain.push(parent);
      chosen = true;
      show();
    };
    const shrink = () => {
      if (chain.length > 1) chain.pop();
      show();
    };
    const end = (answer) => {
      host.remove();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", show, true);
      window.removeEventListener("resize", show);
      delete w.__lumaPicker;
      resolve(answer);
    };
    const done = () => {
      const el = current();
      if (el) end(describe(el));
    };
    const onKey = (event) => {
      if (!event.isTrusted) return;
      const act = {
        Escape: () => end(null),
        Enter: root.activeElement ? null : done,
        ArrowUp: grow,
        ArrowDown: shrink,
      }[event.key];
      if (!act) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      act();
    };
    w.__lumaPicker = () => end(null);
    root.addEventListener("pointermove", (event) => {
      if (event.isTrusted && !chosen && !event.composedPath().includes(bar))
        find(event.clientX, event.clientY);
    });
    root.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      // A button pressed with the mouse leaves the keys to the picker.
      if (event.detail > 0 && root.activeElement) root.activeElement.blur();
      const path = event.composedPath();
      if (path.includes(larger)) grow();
      else if (path.includes(smaller)) shrink();
      else if (path.includes(hide)) done();
      else if (path.includes(cancel)) end(null);
      else if (!path.includes(bar)) {
        chosen = true;
        find(event.clientX, event.clientY);
      }
    });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", show, { capture: true, passive: true });
    window.addEventListener("resize", show);
    document.documentElement.append(host);
    // Above everything, also a page's own dialog.
    try {
      host.popover = "manual";
      host.showPopover();
    } catch {
      // Not there: the z-index has to do.
    }
    if (at) {
      chosen = true;
      find(at.x, at.y);
    } else show();
  });
}"""

    private const val TEXTS =
        """{ hint: "Tap what to hide", larger: "Larger", smaller: "Smaller", hide: "Hide", cancel: "Cancel" }"""

    /** Starts the picker (once: one that is open stays), which waits for a tap. Its answer is fetched with [ANSWER]. */
    const val START = "(() => { if (window.__lumaPicker) return; delete window.__lumaPicked; ($PICKER)($TEXTS, null)" +
        ".then((s) => { window.__lumaPicked = { selector: s }; }, () => { window.__lumaPicked = { selector: null }; }); })()"

    /** The picker's answer, or null while the person is still choosing. */
    const val ANSWER = "(() => { const a = window.__lumaPicked; delete window.__lumaPicked; " +
        "return a ? JSON.stringify(a) : window.__lumaPicker ? null : '{\"selector\":null}'; })()"

    /** Takes the picker off the page. */
    const val STOP = "window.__lumaPicker?.()"

    /** What was picked; "" where it can't be described, null: nothing. */
    data class Picked(val selector: String?)

    /** [ANSWER]'s result (the JSON of a string of JSON), or null while it is open. */
    fun parseAnswer(result: String?): Picked? {
        if (result == null || result == "null") return null
        return runCatching {
            val text = Json.parseToJsonElement(result).jsonPrimitive.content
            Picked(Json.parseToJsonElement(text).jsonObject["selector"]?.jsonPrimitive?.contentOrNull)
        }.getOrDefault(Picked(null))
    }

    /**
     * The selector if it can only ever select: names in it come from the
     * page, so anything that could end the rule and start another is refused.
     */
    fun safeSelector(value: String?): String? {
        val selector = value?.trim() ?: return null
        if (selector.isEmpty() || selector.length > MAX_SELECTOR) return null
        if (selector.any { it < ' ' || it == '\u007f' || it == '\u2028' || it == '\u2029' }) return null
        // What stands in quotes or behind a backslash is text, not syntax.
        val syntax = selector
            .replace(Regex("""\\[0-9a-fA-F]{1,6} ?|\\."""), "x")
            .replace(Regex("\"[^\"]*\""), "x")
        if (Regex("""["'{}@;,<\\]|/\*|\*/""").containsMatchIn(syntax)) return null
        if (syntax.lowercase() in setOf("*", ":root", "html", "body")) return null
        return selector
    }

    /**
     * Puts the site's hidden parts away on the page, or shows them all again
     * (no selectors). A sheet made by script works where the page's own
     * policy lets no foreign <style> in. Does nothing on another site's page,
     * should one have loaded meanwhile.
     */
    fun apply(site: String, selectors: List<String>): String {
        val rules = JsonArray(selectors.map { JsonPrimitive("$it { display: none !important; }") })
        return "(() => { if (location.hostname.replace(/^www\\./, '') !== ${JsonPrimitive(site)}) return; " +
            "const rules = $rules; let s = window.__lumaHidden; if (!s) { if (!rules.length) return; " +
            "s = window.__lumaHidden = new CSSStyleSheet(); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; } " +
            "s.replaceSync(rules.join('\\n')); })()"
    }
}
