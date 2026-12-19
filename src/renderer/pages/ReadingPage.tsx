/**
 * The reading list (moon://reading): pages saved for later, unread first.
 * Kept encrypted in the profile like the history (src/main/profile.ts).
 */
import { useState } from "react";
import { shortHost } from "@shared/display";
import { timeLabel } from "@shared/format";
import type { ReadingItem } from "@shared/types";
import { Favicon } from "@theme/Favicon";
import { CheckIcon, CloseIcon, RestoreIcon } from "@theme/icons";
import { api, useLive } from "./api";
import { Card, EmptyState, PageShell, Segmented } from "./ui";

type Show = "unread" | "read";

export function ReadingPage() {
  const [items] = useLive(api.readingList, ["reading"]);
  const [show, setShow] = useState<Show>("unread");
  const list = (items ?? []).filter((r) => (show === "unread" ? !r.readAt : !!r.readAt));
  const unread = (items ?? []).filter((r) => !r.readAt).length;

  const open = (item: ReadingItem) => {
    if (!item.readAt) void api.updateReading(item.id, { read: true });
    void api.openUrl(item.url, "current");
  };

  return (
    <PageShell
      title="Reading list"
      subtitle="Pages saved for later. Kept encrypted on this computer only."
    >
      <div className="flex">
        <Segmented
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "unread", label: unread ? `Unread (${unread})` : "Unread" },
            { value: "read", label: "Read" },
          ]}
        />
      </div>
      <Card>
        {items && list.length === 0 && (
          <EmptyState title={show === "unread" ? "Nothing to read" : "Nothing read yet"}>
            {show === "unread"
              ? "Save a page from the Luma menu, the command palette or the reader view, and it waits for you here."
              : "Pages you opened from the list show up here."}
          </EmptyState>
        )}
        <ul className="m-0 list-none p-1.5">
          {list.map((item) => (
            <li
              key={item.id}
              className="group flex items-start gap-3 rounded-[0.7rem] px-3.5 py-2.5 hover:bg-(--mb-hover)"
            >
              <span className="mt-0.5">
                <Favicon url={item.url} src={null} size={16} />
              </span>
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-(--mb-text)"
                onClick={() => open(item)}
              >
                <span className="block truncate text-sm font-medium" translate="no">
                  {item.title}
                </span>
                {item.excerpt && (
                  <span
                    className="mt-0.5 line-clamp-2 text-xs text-(--mb-text-muted)"
                    translate="no"
                  >
                    {item.excerpt}
                  </span>
                )}
                <span className="mt-0.5 block text-xs text-(--mb-text-faint)">
                  <span translate="no">{shortHost(item.url)}</span> · {timeLabel(item.addedAt)}
                </span>
              </button>
              <button
                type="button"
                className="mb-icon-btn opacity-0 group-hover:opacity-100 focus:opacity-100"
                aria-label={item.readAt ? "Mark as unread" : "Mark as read"}
                title={item.readAt ? "Mark as unread" : "Mark as read"}
                onClick={() => void api.updateReading(item.id, { read: !item.readAt })}
              >
                {item.readAt ? <RestoreIcon /> : <CheckIcon />}
              </button>
              <button
                type="button"
                className="mb-icon-btn opacity-0 group-hover:opacity-100 focus:opacity-100"
                aria-label="Remove from the reading list"
                title="Remove from the reading list"
                onClick={() => void api.removeReading(item.id)}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </PageShell>
  );
}
