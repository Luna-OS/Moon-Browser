/**
 * The reader view's article, made safe: Readability's HTML is the web's, so
 * only text, links and pictures stay (DOMPurify), links only to the web,
 * pictures without a referrer. The page's CSP runs no script on top.
 */
import DOMPurify from "dompurify";

/** The article's HTML, safe to show: only text, links, pictures and their kin. */
export function cleanArticle(html: string): DocumentFragment {
  const purify = DOMPurify();
  // Links go to the web as plain links; pictures load without a referrer.
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? "";
      if (!/^https?:/i.test(href)) node.removeAttribute("href");
      node.setAttribute("rel", "noreferrer");
    }
    if (node.tagName === "IMG") {
      const src = node.getAttribute("src") ?? "";
      if (!/^https?:/i.test(src)) node.removeAttribute("src");
      node.setAttribute("loading", "lazy");
      node.setAttribute("referrerpolicy", "no-referrer");
      node.removeAttribute("srcset");
    }
  });
  const clean = purify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: [
      "style",
      "form",
      "input",
      "button",
      "textarea",
      "select",
      "iframe",
      "frame",
      "object",
      "embed",
      "video",
      "audio",
      "source",
      "svg",
      "math",
      "link",
      "meta",
      "base",
    ],
    FORBID_ATTR: ["style", "class", "id", "srcset", "width", "height", "target"],
    ALLOW_DATA_ATTR: false,
  });
  if (!clean) return document.createDocumentFragment();
  // Pictures that only lazy-load by script (no src left) would show as broken.
  for (const img of clean.querySelectorAll("img:not([src])")) img.remove();
  return clean;
}
