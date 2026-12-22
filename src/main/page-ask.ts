/**
 * Questions a page's request leads to (a passkey, a two-factor code):
 * taken back when the page they are about goes away — its tab closes, or
 * the tab moves on to another page — so no question outlives its page.
 */
import type { WebContents } from "electron";

export function pageSignal(contents: WebContents): {
  signal: AbortSignal;
  abort: () => void;
  done: () => void;
} {
  const gone = new AbortController();
  const abort = () => gone.abort();
  const moved = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) abort();
  };
  contents.once("destroyed", abort);
  contents.on("did-start-navigation", moved);
  return {
    signal: gone.signal,
    abort,
    done: () => {
      if (contents.isDestroyed()) return;
      contents.off("destroyed", abort);
      contents.off("did-start-navigation", moved);
    },
  };
}
