/**
 * Translating a page: Luma has no translator of its own, so the page opens
 * through Google Translate, which shows it in the interface's language. It
 * is offered where a page says it is in another language than Luma's.
 */
import type { Language } from "./i18n";

/** Google's code for Luma's languages (Chinese is the simplified one). */
const GOOGLE_CODE: Record<Language, string> = {
  en: "en",
  de: "de",
  es: "es",
  fr: "fr",
  it: "it",
  nl: "nl",
  pl: "pl",
  pt: "pt",
  tr: "tr",
  ru: "ru",
  uk: "uk",
  ja: "ja",
  zh: "zh-CN",
};

export function translateUrl(url: string, to: Language): string {
  return `https://translate.google.com/translate?sl=auto&tl=${GOOGLE_CODE[to]}&u=${encodeURIComponent(url)}`;
}

/** A page already shown through Google Translate (its *.translate.goog addresses). */
export function isTranslated(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host.endsWith(".translate.goog") || host === "translate.google.com";
  } catch {
    return false;
  }
}

/**
 * Whether to offer translating: a web page that says it is in a language
 * other than the interface's ("en-US" is English, "de" German).
 */
export function offersTranslation(url: string, pageLang: string, ui: Language): boolean {
  if (!/^https?:\/\//i.test(url) || isTranslated(url)) return false;
  const base = pageLang.toLowerCase().split(/[-_]/)[0];
  if (!/^[a-z]{2,3}$/.test(base)) return false;
  return base !== ui;
}
