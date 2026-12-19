/**
 * The command palette's matching: what is typed against a title or an
 * address. Whole words count most, then the start of a word, then letters
 * in order (so "nwt" finds "New tab"). Pure, so it is tested on its own.
 */

/** How well `query` matches `text`: 0 is no match, higher is better. */
export function paletteScore(query: string, text: string): number {
  const q = fold(query).trim();
  if (!q) return 1;
  const t = fold(text);
  if (!t) return 0;
  // Every word typed must be found.
  let total = 0;
  for (const word of q.split(/\s+/)) {
    const s = wordScore(word, t);
    if (!s) return 0;
    total += s;
  }
  return total;
}

function wordScore(word: string, text: string): number {
  if (text === word) return 100;
  if (text.startsWith(word)) return 80;
  const at = text.indexOf(word);
  if (at > 0) return /[\s/.\-_:]/.test(text[at - 1]) ? 60 : 40;
  // Letters in order, each at the start of a word or right after the last.
  let pos = -1;
  let gaps = 0;
  for (const ch of word) {
    const next = text.indexOf(ch, pos + 1);
    if (next < 0) return 0;
    if (next !== pos + 1) gaps++;
    pos = next;
  }
  return Math.max(1, 20 - gaps * 3);
}

/** Lower case, accents off ("ü" finds "u"), so typing is forgiving. */
function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * The items that match, best first; ties keep their order. Each item is
 * matched by its texts (a tab: its title and address), the best one counts.
 */
export function paletteFilter<T>(items: T[], query: string, texts: (item: T) => string[]): T[] {
  return items
    .map((item, i) => ({
      item,
      i,
      score: Math.max(0, ...texts(item).map((t) => paletteScore(query, t))),
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.item);
}
