/**
 * Luma in many languages.
 *
 * The interface is written in English, and the English text is the key:
 * `t("Settings")` gives "Einstellungen" in German, and a text without a
 * translation stays English. Texts with parts that change carry numbered
 * slots: "Open {0} tabs" matches "Open 12 tabs" and becomes "12 Tabs
 * öffnen".
 *
 * Each language is a list of "number|text" lines (de.ts, fr.ts, …), the
 * number being the English text's place in en.ts.
 */
import { EN } from "./en";
import de from "./de";
import es from "./es";
import fr from "./fr";
import it from "./it";
import ja from "./ja";
import nl from "./nl";
import pl from "./pl";
import pt from "./pt";
import ru from "./ru";
import tr from "./tr";
import uk from "./uk";
import zh from "./zh";

/** The languages Luma speaks, each by its own name. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
  { code: "it", name: "Italiano" },
  { code: "nl", name: "Nederlands" },
  { code: "pl", name: "Polski" },
  { code: "pt", name: "Português" },
  { code: "tr", name: "Türkçe" },
  { code: "ru", name: "Русский" },
  { code: "uk", name: "Українська" },
  { code: "ja", name: "日本語" },
  { code: "zh", name: "中文（简体）" },
] as const;

export type Language = (typeof LANGUAGES)[number]["code"];
/** The setting: a language, or "auto" for the system's. */
export type LanguageSetting = Language | "auto";

const SOURCES: Record<Exclude<Language, "en">, string> = {
  de,
  es,
  fr,
  it,
  ja,
  nl,
  pl,
  pt,
  ru,
  tr,
  uk,
  zh,
};

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && LANGUAGES.some((l) => l.code === value);
}

export function isLanguageSetting(value: unknown): value is LanguageSetting {
  return value === "auto" || isLanguage(value);
}

/** The language to show: the chosen one, or the first system language Luma speaks. */
export function resolveLanguage(setting: string, preferred: readonly string[]): Language {
  if (isLanguage(setting)) return setting;
  for (const tag of preferred) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (isLanguage(code)) return code;
  }
  return "en";
}

/** "number|text" lines → English text → translation. */
export function parseLanguage(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of source.split("\n")) {
    const bar = line.indexOf("|");
    if (bar < 1) continue;
    const en = EN[Number(line.slice(0, bar))];
    const text = line.slice(bar + 1).trim();
    if (en !== undefined && text) out.set(en, text);
  }
  return out;
}

interface Pattern {
  re: RegExp;
  to: string;
}

export interface Dictionary {
  language: Language;
  exact: Map<string, string>;
  patterns: Pattern[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cache = new Map<Language, Dictionary>();

export function dictionary(language: Language): Dictionary {
  const known = cache.get(language);
  if (known) return known;
  const exact = language === "en" ? new Map<string, string>() : parseLanguage(SOURCES[language]);
  const patterns: Pattern[] = [];
  for (const [en, to] of exact) {
    if (!/\{\d\}/.test(en)) continue;
    const re = new RegExp(
      `^${en
        .split(/(\{\d\})/)
        .map((part) => (/^\{\d\}$/.test(part) ? "(.+?)" : escapeRe(part)))
        .join("")}$`,
      "s",
    );
    patterns.push({ re, to });
  }
  // The most specific first: "Open all ({0})" before "Open {0}".
  patterns.sort(
    (a, b) =>
      b.re.source.replace(/\(\.\+\?\)/g, "").length - a.re.source.replace(/\(\.\+\?\)/g, "").length,
  );
  const dict = { language, exact, patterns };
  cache.set(language, dict);
  return dict;
}

const fill = (text: string, args: readonly (string | number)[]) =>
  text.replace(/\{(\d)\}/g, (slot, i: string) => {
    const v = args[Number(i)];
    return v === undefined ? slot : String(v);
  });

/**
 * One text in `dict`'s language: an exact translation, a pattern's, or the
 * text itself. Spaces around it stay as they are.
 */
export function translateText(dict: Dictionary, text: string): string {
  if (dict.language === "en" || !/[A-Za-z]/.test(text)) return text;
  const lead = /^\s*/.exec(text)![0];
  const trail = /\s*$/.exec(text)![0];
  const core = text.slice(lead.length, text.length - trail.length).replace(/\s+/g, " ");
  if (!core) return text;
  const exact = dict.exact.get(core);
  if (exact !== undefined) return lead + exact + trail;
  for (const p of dict.patterns) {
    const m = p.re.exec(core);
    if (m) return lead + fill(p.to, m.slice(1)) + trail;
  }
  return text;
}

let current: Dictionary = dictionary("en");

/** The language `t` translates into (each process sets it from the settings). */
export function setLanguage(language: Language): void {
  current = dictionary(language);
}

export function currentLanguage(): Language {
  return current.language;
}

/** `text` in the current language; `{0}`, `{1}` … are filled with `args`. */
export function t(text: string, ...args: (string | number)[]): string {
  if (current.language === "en") return fill(text, args);
  const to = current.exact.get(text);
  return fill(to ?? text, args);
}

/** The locale for dates and numbers ("de", "zh-CN", …). */
export function locale(): string {
  return current.language === "zh" ? "zh-CN" : current.language;
}
