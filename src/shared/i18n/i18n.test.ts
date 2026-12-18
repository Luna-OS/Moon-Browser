import { describe, expect, it } from "vitest";
import de from "./de";
import { EN } from "./en";
import es from "./es";
import fr from "./fr";
import itSource from "./it";
import ja from "./ja";
import nl from "./nl";
import pl from "./pl";
import pt from "./pt";
import ru from "./ru";
import tr from "./tr";
import uk from "./uk";
import zh from "./zh";
import {
  dictionary,
  isLanguageSetting,
  LANGUAGES,
  resolveLanguage,
  setLanguage,
  t,
  translateText,
} from ".";

const SOURCES = { de, es, fr, it: itSource, ja, nl, pl, pt, ru, tr, uk, zh };
const slots = (s: string) => (s.match(/\{\d\}/g) ?? []).sort().join();

describe("languages", () => {
  it("has a translation file for every language but English", () => {
    expect(Object.keys(SOURCES).sort()).toEqual(
      LANGUAGES.map((l) => l.code)
        .filter((c) => c !== "en")
        .sort(),
    );
  });

  for (const [code, source] of Object.entries(SOURCES)) {
    it(`${code}: every line names an English text once, with the same slots`, () => {
      const seen = new Set<number>();
      for (const line of source.split("\n")) {
        if (!line.trim()) continue;
        const m = /^(\d+)\|(.+)$/.exec(line);
        expect(m, line).not.toBeNull();
        const n = Number(m![1]);
        expect(EN[n], line).toBeDefined();
        expect(seen.has(n), `${code} ${n} twice`).toBe(false);
        seen.add(n);
        expect(slots(m![2]), `${code} ${n}`).toBe(slots(EN[n]));
      }
      // Each language covers the whole interface.
      expect(seen.size).toBe(EN.length);
    });
  }
});

describe("translation", () => {
  it("picks the chosen language, else the system's, else English", () => {
    expect(resolveLanguage("fr", ["de-DE"])).toBe("fr");
    expect(resolveLanguage("auto", ["xx", "pt-BR", "de"])).toBe("pt");
    expect(resolveLanguage("auto", ["xx-YY"])).toBe("en");
    expect(isLanguageSetting("auto")).toBe(true);
    expect(isLanguageSetting("klingon")).toBe(false);
  });

  it("translates whole texts, keeps the spaces around them and leaves unknown ones", () => {
    const d = dictionary("de");
    expect(translateText(d, "Settings")).toBe("Einstellungen");
    expect(translateText(d, " wants to use your camera")).toBe(" möchte deine Kamera verwenden");
    expect(translateText(d, "Something nobody wrote")).toBe("Something nobody wrote");
  });

  it("fills patterns, the most specific first", () => {
    const d = dictionary("de");
    expect(translateText(d, "Open 12 tabs?")).toBe("12 Tabs öffnen?");
    expect(translateText(d, "Open all (3)")).toBe("Alle öffnen (3)");
    expect(translateText(d, "Search DuckDuckGo for “moon”")).toBe(
      "Mit DuckDuckGo nach „moon“ suchen",
    );
  });

  it("t() translates into the current language", () => {
    setLanguage("de");
    expect(t("New tab")).toBe("Neuer Tab");
    expect(t("Open {0} tabs", 4)).toBe("4 Tabs öffnen");
    setLanguage("en");
    expect(t("Open {0} tabs", 4)).toBe("Open 4 tabs");
  });
});
