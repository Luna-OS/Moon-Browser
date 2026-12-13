/**
 * Pop-up rules ($popup) of the filter lists. Brave's engine leaves them
 * out, so they get an engine of their own: each one is rewritten to a
 * $document rule, which that engine checks against the address a page
 * opens in a new tab or window, with the opening page as the source, so
 * domain= and third-party mean what they mean for pop-ups.
 */
const POPUP_TYPES = new Set(["popup", "popunder"]);

export function popupFilters(list: string): string {
  const out: string[] = [];
  for (const raw of list.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || line.startsWith("[") || /#[@?$%]?#/.test(line)) continue;
    const dollar = line.lastIndexOf("$");
    if (dollar < 0) continue;
    const options = line.slice(dollar + 1).split(",");
    if (!options.some((o) => POPUP_TYPES.has(o.trim()))) continue;
    const rest = options.filter((o) => !POPUP_TYPES.has(o.trim()));
    out.push(`${line.slice(0, dollar)}$${["document", ...rest].join(",")}`);
  }
  return out.join("\n");
}
