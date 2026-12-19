/**
 * The tabs on the side (Settings → Appearance → Tabs on the side): pinned
 * tabs as tiles at the top, then a new tab button and the tabs below one
 * another, groups as folders. Narrowed, it shows only the icons.
 *
 * Wide, it also holds the toolbar: back, forward and reload at its top with
 * the address bar under them, the other buttons at its foot.
 */
import type { ReactNode } from "react";
import type { WindowState } from "@shared/types";
import { MaskIcon, PlusIcon } from "@theme/icons";
import { keys, ui } from "./store";
import { Tab } from "./Tab";
import { tabItems, useTabDrag } from "./tab-drag";
import { WorkspaceChip } from "./Workspaces";

export function TabSidebar({
  state,
  onEditGroup,
  toolbar,
  windowButtons,
  onWorkspaces,
}: {
  onWorkspaces: (anchor: DOMRect) => void;
  state: WindowState;
  onEditGroup: (groupId: number, anchor: DOMRect) => void;
  /** The toolbar's parts, when they are in the bar. */
  toolbar: { nav: ReactNode; address: ReactNode; actions: ReactNode } | null;
  /** The system's window buttons are over the bar's top, on this side. */
  windowButtons: "left" | "right" | null;
}) {
  const { tabsRef, look, onPointerDown, onPointerMove, onPointerEnd, onClickCapture } = useTabDrag(
    state,
    true,
  );
  const collapsed = state.sidebarCollapsed;
  const splitIds = state.split ? [state.split.leftId, state.split.rightId] : [];
  const pinned = state.tabs.filter((t) => t.pinned);

  return (
    <nav
      className="mb-sidebar"
      data-collapsed={collapsed || undefined}
      data-right={state.sidebarRight || undefined}
      data-toolbar={toolbar ? "" : undefined}
      data-window-buttons={windowButtons ?? undefined}
      aria-label="Tabs"
    >
      <div className="mb-sidebar-head" data-window-buttons={windowButtons ?? undefined}>
        {toolbar?.nav}
        {toolbar && <span className="flex-1" />}
        <WorkspaceChip state={state} compact={collapsed || !!toolbar} onOpen={onWorkspaces} />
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
        {state.private && !collapsed && !toolbar && <PrivateBadge />}
      </div>
      {toolbar && <div className="mb-sidebar-address">{toolbar.address}</div>}
      {state.private && toolbar && (
        <div className="mb-sidebar-private">
          <PrivateBadge />
        </div>
      )}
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
      {toolbar && <div className="mb-sidebar-foot">{toolbar.actions}</div>}
    </nav>
  );
}

function PrivateBadge() {
  return (
    <span
      className="mb-private-badge"
      title="Private window: no history, cookies end with the window"
    >
      <MaskIcon size={14} /> Private
    </span>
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
