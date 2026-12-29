/**
 * Workspaces: sets of tabs of their own in a window (school, work, games).
 * A chip at the start of the tabs shows the one in front and opens the
 * list: switch, make a new one, rename or delete one. The tabs of the
 * others wait saved and asleep (src/main/window.ts).
 */
import type { CSSProperties } from "react";
import type { WindowState } from "@shared/types";
import { EditIcon, LayersIcon, PlusIcon, TrashIcon } from "@theme/icons";
import { GROUP_HEX } from "./group-colors";
import { ui } from "./store";

type Workspace = WindowState["workspaces"][number];

const colour = (w: Workspace) => ({ "--mb-ws": GROUP_HEX[w.color] }) as CSSProperties;

/** A workspace's mark: the first letter (or emoji) of its name in its colour. */
function WorkspaceMark({ workspace }: { workspace: Workspace }) {
  const [first] = new Intl.Segmenter().segment(workspace.name.trim());
  return (
    <span className="mb-workspace-mark" style={colour(workspace)} aria-hidden="true" translate="no">
      {first?.segment.toUpperCase() ?? "•"}
    </span>
  );
}

export function WorkspaceChip({
  state,
  compact = false,
  onOpen,
}: {
  state: WindowState;
  /** Only the mark (the narrow side bar). */
  compact?: boolean;
  onOpen: (anchor: DOMRect) => void;
}) {
  if (state.private) return null;
  const active = state.workspaces.find((w) => w.id === state.activeWorkspace);
  return (
    <button
      type="button"
      className="mb-workspace-chip"
      data-compact={compact || !active || undefined}
      data-none={!active || undefined}
      style={active && colour(active)}
      aria-label={active ? `Workspace: ${active.name}` : "Workspaces"}
      title={active ? `Workspace: ${active.name}` : "Workspaces: sets of tabs of their own"}
      onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
    >
      {active ? <WorkspaceMark workspace={active} /> : <LayersIcon size={16} />}
      {active && !compact && (
        <span className="mb-workspace-name" translate="no">
          {active.name}
        </span>
      )}
    </button>
  );
}

export function WorkspaceMenu({ state, onClose }: { state: WindowState; onClose: () => void }) {
  const run = (cmd: Parameters<typeof ui.command>[0]) => () => {
    onClose();
    void ui.command(cmd);
  };
  return (
    <div role="menu" aria-label="Workspaces">
      <div className="mb-menu-label">Workspaces</div>
      {state.workspaces.length === 0 && (
        <p className="m-0 px-3 py-2 text-xs text-(--mb-text-muted)">
          Sets of tabs of their own in this window: school, work, games. The others wait asleep and
          use no memory.
        </p>
      )}
      {state.workspaces.map((w) => (
        <div key={w.id} className="mb-workspace-row">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={w.id === state.activeWorkspace}
            className="mb-menu-item min-w-0 flex-1"
            onClick={run({ type: "workspaceSwitch", id: w.id })}
          >
            <WorkspaceMark workspace={w} />
            <span className="min-w-0 flex-1 truncate" translate="no">
              {w.name}
            </span>
            <span className="mb-workspace-count">{w.tabs}</span>
          </button>
          <button
            type="button"
            className="mb-icon-btn h-7! w-7!"
            aria-label={`Rename ${w.name}`}
            title="Rename"
            onClick={run({ type: "workspaceRename", id: w.id })}
          >
            <EditIcon size={13} />
          </button>
          <button
            type="button"
            className="mb-icon-btn h-7! w-7!"
            aria-label={`Delete ${w.name}`}
            title="Delete"
            onClick={run({ type: "workspaceDelete", id: w.id })}
          >
            <TrashIcon size={13} />
          </button>
        </div>
      ))}
      <div className="mb-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="mb-menu-item"
        onClick={run({ type: "workspaceNew" })}
      >
        <PlusIcon size={15} />
        <span className="flex-1">New workspace</span>
      </button>
    </div>
  );
}
