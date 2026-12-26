import { t } from "@shared/i18n";
import type { RecentlyClosed } from "@shared/types";

/** An entry of "Recently closed": a tab's title, or a window with its tabs. */
export function closedLabel(closed: RecentlyClosed): string {
  const title = closed.title || closed.url;
  return closed.tabs ? `${t("Window, tabs: {0}", String(closed.tabs))} · ${title}` : title;
}
