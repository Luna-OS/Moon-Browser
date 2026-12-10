import type { WindowState } from "@shared/types";
import { MaskIcon, PlusIcon } from "@theme/icons";
import { keys, ui } from "./store";
import { tabItems, useTabDrag } from "./tab-drag";

export function TabStrip({
  state,
  onEditGroup,
}: {
  state: WindowState;
  onEditGroup: (groupId: number, anchor: DOMRect) => void;
}) {
  const { tabsRef, look, onPointerDown, onPointerMove, onPointerEnd, onClickCapture } = useTabDrag(
    state,
    false,
  );
  return (
    <div className="mb-tabstrip" data-traffic-lights={state.trafficLights || undefined}>
      {state.private && (
        <span
          className="mb-private-badge"
          title="Private window: no history, cookies end with the window"
        >
          <MaskIcon size={14} /> Private
        </span>
      )}
      <div
        className="mb-tabs"
        role="tablist"
        aria-label="Tabs"
        ref={tabsRef}
        // A fade at the start shows that more tabs are scrolled out of view.
        onScroll={(e) =>
          e.currentTarget.toggleAttribute("data-scrolled", e.currentTarget.scrollLeft > 0)
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        // The mouse wheel scrolls the tabs sideways.
        onWheel={(e) => {
          const el = tabsRef.current;
          if (el && e.deltaY && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY;
        }}
        onClickCapture={onClickCapture}
      >
        {tabItems(state, look, onEditGroup)}
        <button
          type="button"
          className="mb-icon-btn mb-newtab"
          title={`New tab (${keys("newTab")})`}
          aria-label="New tab"
          onClick={() => void ui.command({ type: "newTab" })}
        >
          <PlusIcon />
        </button>
      </div>
    </div>
  );
}
