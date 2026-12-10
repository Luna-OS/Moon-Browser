/**
 * The tabs on the side (Settings → Appearance → Tabs on the side): pinned
 * tabs as tiles at the top, then a new tab button and the tabs below one
 * another, groups as folders. Narrowed, it shows only the icons.
 */
import type { WindowState } from "@shared/types";
import { MaskIcon, PlusIcon } from "@theme/icons";
import { keys, ui } from "./store";
import { Tab } from "./Tab";
import { tabItems, useTabDrag } from "./tab-drag";

export function TabSidebar({
  state,
  onEditGroup,
}: {
  state: WindowState;
  onEditGroup: (groupId: number, anchor: DOMRect) => void;
}) {
  const { tabsRef, look, onPointerDown, onPointerMove, onPointerEnd, onClickCapture } = useTabDrag(
    state,
    true,
  );
  const collapsed = state.sidebarCollapsed;
  const splitIds = state.split ? [state.split.leftId, state.split.rightId] : [];
  const pinned = state.tabs.filter((t) => t.pinned);

  return (
    <nav className="mb-sidebar" data-collapsed={collapsed || undefined} aria-label="Tabs">
      <div className="mb-sidebar-head">
        <button
          type="button"
          className="mb-icon-btn"
          aria-label={collapsed ? "Widen the tab bar" : "Narrow the tab bar"}
          title={collapsed ? "Show tab titles" : "Show only the icons"}
          aria-pressed={!collapsed}
          onClick={() => void ui.command({ type: "tabLayout", collapsed: !collapsed })}
        >
          <SidebarIcon />
        </button>
        {state.private && !collapsed && (
          <span
            className="mb-private-badge"
            title="Private window: no history, cookies end with the window"
          >
            <MaskIcon size={14} /> Private
          </span>
        )}
      </div>
      <div
        className="mb-vtabs"
        role="tablist"
        aria-label="Tabs"
        aria-orientation="vertical"
        ref={tabsRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={onClickCapture}
      >
        {pinned.length > 0 && (
          <div className="mb-pinned-grid">
            {pinned.map((tab) => (
              <Tab
                key={tab.id}
                tab={tab}
                active={tab.id === state.activeId}
                inSplit={splitIds.includes(tab.id)}
                look={look({ tabId: tab.id, groupId: tab.groupId })}
              />
            ))}
          </div>
        )}
        <button
          type="button"
          className="mb-vnewtab"
          title={`New tab (${keys("newTab")})`}
          aria-label="New tab"
          onClick={() => void ui.command({ type: "newTab" })}
        >
          <PlusIcon size={15} />
          <span className="mb-vnewtab-label">New tab</span>
        </button>
        {tabItems(state, look, onEditGroup, true)}
      </div>
    </nav>
  );
}

/** A window with a bar on its left. */
function SidebarIcon() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
    </svg>
  );
}
