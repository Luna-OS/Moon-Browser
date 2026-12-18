import { memo, type KeyboardEvent, type MouseEvent } from "react";
import type { TabGroupInfo } from "@shared/tab-groups";
import type { TabInfo } from "@shared/types";
import { Favicon } from "@theme/Favicon";
import { CloseIcon, SleepIcon, SpeakerIcon } from "@theme/icons";
import { GROUP_HEX } from "./group-colors";
import { keys, ui } from "./store";
import type { DragLook } from "./tab-drag";

/** No style of its own: shared rather than made anew each render. */
const NO_STYLE: React.CSSProperties & Record<string, string> = {};

/** Left and Right (Up and Down on the side) move the focus between the tabs, Home and End to the ends. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const tabs = [
    ...(event.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
  ];
  const at = tabs.indexOf(event.currentTarget);
  const to =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? (at + 1) % tabs.length
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? (at - 1 + tabs.length) % tabs.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : -1;
  if (to < 0 || at < 0) return;
  event.preventDefault();
  tabs[to].focus();
  tabs[to].scrollIntoView({ block: "nearest", inline: "nearest" });
}

interface TabProps {
  tab: TabInfo;
  group?: TabGroupInfo;
  active: boolean;
  inSplit: boolean;
  look: DragLook;
}

/** Same fields, for objects that arrive anew with every window state. */
function sameFields<T extends object>(a: T | undefined, b: T | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        a[k] === b[k] ||
        (typeof a[k] === "object" && JSON.stringify(a[k]) === JSON.stringify(b[k])),
    )
  );
}

// A state update re-renders only the tabs that changed, not all of them.
export const Tab = memo(
  TabView,
  (a: TabProps, b: TabProps) =>
    a.active === b.active &&
    a.inSplit === b.inSplit &&
    a.look.offset === b.look.offset &&
    a.look.drop === b.look.drop &&
    a.look.out === b.look.out &&
    sameFields(a.tab, b.tab) &&
    sameFields(a.group, b.group),
);

function TabView({ tab, group, active, inSplit, look }: TabProps) {
  const close = (event: MouseEvent) => {
    event.stopPropagation();
    void ui.command({ type: "close", tabId: tab.id });
  };

  const title = tab.sleeping ? `${tab.title} (asleep)` : tab.title;
  let style: React.CSSProperties & Record<string, string> = NO_STYLE;
  if (group || look.offset !== undefined) {
    style = {};
    if (group) style["--mb-group"] = GROUP_HEX[group.color];
    if (look.offset !== undefined) style.transform = look.offset;
  }

  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      title={title}
      className="mb-tab"
      data-tab-id={tab.id}
      data-pinned={tab.pinned}
      data-sleeping={tab.sleeping}
      data-split={inSplit}
      data-drop={look.drop}
      data-dragging={look.offset !== undefined || undefined}
      data-out={look.out || undefined}
      data-group={group ? "" : undefined}
      data-group-id={group?.id}
      style={style}
      onMouseDown={(e) => {
        if (e.button === 0) void ui.command({ type: "activate", tabId: tab.id });
      }}
      onAuxClick={(e) => {
        if (e.button === 1) close(e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        void ui.command({ type: "tabMenu", tabId: tab.id, x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (e.key === "Delete") void ui.command({ type: "close", tabId: tab.id });
        // The tab's own keys, not its buttons'.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void ui.command({ type: "activate", tabId: tab.id });
        } else moveFocus(e);
      }}
    >
      <span className="mb-tab-glow" />
      {group && <span className="mb-tab-group-line" aria-hidden="true" />}
      <span className="mb-tab-icon inline-flex">
        {tab.loading && !tab.sleeping ? (
          <span className="mb-loader" />
        ) : (
          <Favicon url={tab.url} src={tab.favicon} />
        )}
      </span>
      {!tab.pinned && (
        <span className="mb-tab-title" translate="no">
          {tab.title}
        </span>
      )}
      {!tab.pinned && tab.sleeping && (
        <span className="mb-tab-sleep text-(--mb-text-faint)" title="Asleep to save memory">
          <SleepIcon size={12} />
        </span>
      )}
      {!tab.pinned && (tab.audible || tab.muted) && (
        <button
          type="button"
          className="mb-tab-audio"
          aria-label={tab.muted ? "Unmute tab" : "Mute tab"}
          title={tab.muted ? "Unmute tab" : "Mute tab"}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void ui.command({ type: "toggleMute", tabId: tab.id });
          }}
        >
          <SpeakerIcon muted={tab.muted} />
        </button>
      )}
      {!tab.pinned && (
        <button
          type="button"
          className="mb-tab-close"
          aria-label={`Close ${tab.title}`}
          title={`Close tab (${keys("closeTab")})`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={close}
        >
          <CloseIcon size={13} />
        </button>
      )}
    </div>
  );
}
