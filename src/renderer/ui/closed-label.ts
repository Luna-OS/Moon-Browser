import { displayUrl } from "@shared/display";
import { t } from "@shared/i18n";
import type { RecentlyClosed } from "@shared/types";

/** An entry of "Recently closed": a tab's title, or a window with its tabs. */
export function closedLabel(closed: RecentlyClosed): string {
  // A page without a title of its own has its address for one.
  const title =
    closed.title && closed.title !== closed.url
      ? closed.title
      : displayUrl(closed.url) || closed.url;
  return closed.tabs > 1 ? `${t("Window, tabs: {0}", String(closed.tabs))} · ${title}` : title;
}
