/**
 * Links to a passage of a page: "…#:~:text=first%20words,last%20words", which
 * every current browser opens scrolled to the passage and highlighted.
 */

/** Up to this long, the whole passage goes into the link. */
const WHOLE = 120;
const WORDS = 5;

/** encodeURIComponent, and the dash, which has a meaning of its own here. */
const encode = (text: string) => encodeURIComponent(text).replace(/-/g, "%2D");

/** `url` with a link to `selection`, a passage of its page as it reads there. */
export function textFragmentUrl(url: string, selection: string): string {
  // Lines stand for blocks of the page: a text can't reach over them, but a
  // passage may start in one and end in another.
  const lines = selection
    .split(/[\r\n]+/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (!lines.length) return url;
  const [base, hash = ""] = splitHash(url);
  const first = lines[0];
  const last = lines[lines.length - 1];
  let text: string;
  if (lines.length === 1 && first.length <= WHOLE) text = encode(first);
  else {
    const start = first.split(" ");
    const end = last.split(" ");
    if (lines.length === 1 && start.length < WORDS * 2) text = encode(first);
    else text = `${encode(start.slice(0, WORDS).join(" "))},${encode(end.slice(-WORDS).join(" "))}`;
  }
  return `${base}#${hash}:~:text=${text}`;
}

/** The address and its fragment, without a text link that is already there. */
function splitHash(url: string): [string, string?] {
  const at = url.indexOf("#");
  if (at < 0) return [url];
  return [url.slice(0, at), url.slice(at + 1).split(":~:")[0]];
}
