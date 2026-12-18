/**
 * Luma's own pages and its window in the chosen language, without a
 * `t()` around every text: everything the page shows — text, and the
 * title, placeholder, aria-label and alt attributes — goes through the
 * dictionary as React writes it (src/shared/i18n). React compares against
 * what it rendered, not against the page, so a translated text stays until
 * React writes a new one, which is translated in turn.
 *
 * What the user or a website wrote — tab titles, bookmarks, history,
 * file names — sits in elements marked `translate="no"` and is left alone.
 */
import {
  dictionary,
  setLanguage,
  translateText,
  type Dictionary,
  type Language,
} from "@shared/i18n";

const ATTRIBUTES = ["title", "placeholder", "aria-label", "alt"] as const;

/** The English text behind each translated node or attribute. */
const sourceText = new WeakMap<Text, string>();
const shownText = new WeakMap<Text, string>();
const sourceAttr = new WeakMap<Element, Map<string, { english: string; shown: string }>>();

let dict: Dictionary = dictionary("en");
let observer: MutationObserver | null = null;

function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    const tag = e.tagName;
    if (
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      tag === "TEXTAREA" ||
      tag === "CODE" ||
      tag === "PRE"
    )
      return true;
    if (e.getAttribute("translate") === "no" || (e as HTMLElement).isContentEditable) return true;
  }
  return false;
}

function textNode(node: Text): void {
  const value = node.nodeValue ?? "";
  // A text we put there ourselves: its English is known.
  const english = shownText.get(node) === value ? sourceText.get(node)! : value;
  if (skipped(node.parentElement)) return;
  const shown = translateText(dict, english);
  sourceText.set(node, english);
  shownText.set(node, shown);
  if (shown !== value) node.nodeValue = shown;
}

function attributes(el: Element): void {
  let sources = sourceAttr.get(el);
  for (const name of ATTRIBUTES) {
    const value = el.getAttribute(name);
    if (value === null) continue;
    const known = sources?.get(name);
    const english = known && known.shown === value ? known.english : value;
    if (skipped(el)) return;
    const shown = translateText(dict, english);
    if (!sources)
      sourceAttr.set(el, (sources = new Map<string, { english: string; shown: string }>()));
    sources.set(name, { english, shown });
    if (shown !== value) el.setAttribute(name, shown);
  }
}

function walk(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    textNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) attributes(root as Element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textNode(n as Text);
    else attributes(n as Element);
  }
}

/** Shows the page in `language` from now on (English: as written). */
export function translatePage(language: Language): void {
  setLanguage(language);
  const changed = dict.language !== language;
  dict = dictionary(language);
  document.documentElement.lang = language;
  if (!observer) {
    observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") textNode(r.target as Text);
        else if (r.type === "attributes") attributes(r.target as Element);
        else r.addedNodes.forEach(walk);
      }
    });
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRIBUTES],
    });
    walk(document.documentElement);
  } else if (changed) {
    walk(document.documentElement);
  }
}
