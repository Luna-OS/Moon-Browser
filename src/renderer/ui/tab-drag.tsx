/**
 * Moving tabs and group labels by dragging them, shared by the tab strip at
 * the top and the tab bar on the side; and the list of tabs both show.
 */
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { WindowState } from "@shared/types";
import { ui } from "./store";
import { Tab } from "./Tab";
import { GroupChip } from "./TabGroups";

/** What is being dragged: a tab, or a whole group by its label. */
type DragItem = { kind: "tab"; id: number } | { kind: "group"; id: number };
/** Where it would go: next to a tab, or onto / in front of a group's label. */
type DropTarget =
  { kind: "tab"; id: number; side: "before" | "after" } | { kind: "chip"; id: number };

interface Drag {
  item: DragItem;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  moved: boolean;
  target: DropTarget | null;
  /**
   * Dragged out of the tabs: let go over the page it opens in a split view,
   * over another window it moves there, anywhere else into a window of its own.
   */
  out: boolean;
}

/** No part in a drag: shared rather than made anew each render. */
const NO_LOOK: DragLook = {};

/** Pixels the pointer has to travel before a press becomes a drag. */
const DRAG_THRESHOLD = 6;
/** How far beyond the tabs a tab has to be dragged to come out of them. */
const OUT_DISTANCE = 36;

/** How a tab or group label shows its part in a drag. */
export interface DragLook {
  /** Follows the pointer: the CSS transform that moves it there. */
  offset?: string;
  drop?: "before" | "after" | "join";
  /** Dragged out of the tabs, on its way to a split view or another window: shown faded in its place. */
  out?: boolean;
}

/**
 * Dragging tabs and group labels to move them: along the strip at the top,
 * or up and down the bar on the side (where pinned tabs sit in a grid).
 */
export function useTabDrag(state: WindowState, vertical: boolean) {
  // Tabs and groups are dragged with the pointer (captured, so the drag
  // goes on over the window's drag area), not with HTML drag and drop:
  // that one doesn't work reliably in the title bar.
  const tabsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const draggedAway = useRef(false);
  /** The pointer's last place on screen while a tab is out, sent once per frame. */
  const outAt = useRef<{ tabId: number; x: number; y: number } | null>(null);
  const outFrame = useRef(0);

  /** Tells the main process where a tab out of the tabs is, so it can show where it would go. */
  const reportOut = (tabId: number, x: number, y: number) => {
    outAt.current = { tabId, x: Math.round(x), y: Math.round(y) };
    if (outFrame.current) return;
    outFrame.current = requestAnimationFrame(() => {
      outFrame.current = 0;
      const at = outAt.current;
      if (at)
        void ui.command({ type: "dragTabOut", tabId: at.tabId, screenX: at.x, screenY: at.y });
    });
  };
  const endOut = () => {
    if (outFrame.current) cancelAnimationFrame(outFrame.current);
    outFrame.current = 0;
    if (!outAt.current) return;
    outAt.current = null;
    void ui.command({ type: "dragTabEnd" });
  };

  // When the tabs don't fit even at their narrowest, the strip scrolls: the
  // active tab is always brought into view.
  // A preview left on screen when the tabs go away mid-drag goes too.
  useEffect(
    () => () => {
      if (outFrame.current) cancelAnimationFrame(outFrame.current);
      if (outAt.current) void ui.command({ type: "dragTabEnd" });
    },
    [],
  );

  useEffect(() => {
    tabsRef.current
      ?.querySelector(`[data-tab-id="${state.activeId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [state.activeId, state.tabs.length]);

  const isDragged = (el: HTMLElement, item: DragItem) =>
    item.kind === "tab"
      ? el.dataset.tabId === String(item.id)
      : el.dataset.groupChip === String(item.id) || el.dataset.groupId === String(item.id);

  const targetAt = (x: number, y: number, item: DragItem): DropTarget | null => {
    const els = [
      ...(tabsRef.current?.querySelectorAll<HTMLElement>("[data-tab-id],[data-group-chip]") ?? []),
    ].filter((el) => !isDragged(el, item));
    if (!els.length) return null;
    const rects = els.map((el) => el.getBoundingClientRect());
    const gap = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0);
    // The one under the pointer, or else the nearest (between two of them,
    // or beyond the ends).
    const dist = rects.map((r) =>
      vertical
        ? Math.hypot(gap(x, r.left, r.right), gap(y, r.top, r.bottom))
        : gap(x, r.left, r.right),
    );
    const i = dist.indexOf(Math.min(...dist));
    const el = els[i];
    const r = rects[i];
    if (el.dataset.groupChip !== undefined)
      return { kind: "chip", id: Number(el.dataset.groupChip) };
    // Side by side: the strip, and the pinned tabs' grid on the side.
    const across = !vertical || el.dataset.pinned === "true";
    return {
      kind: "tab",
      id: Number(el.dataset.tabId),
      side: (across ? x < r.left + r.width / 2 : y < r.top + r.height / 2) ? "before" : "after",
    };
  };

  const drop = (item: DragItem, target: DropTarget) => {
    const tabs = state.tabs;
    if (item.kind === "tab") {
      if (target.kind === "chip") {
        void ui.command({ type: "groupTab", tabId: item.id, groupId: target.id });
        return;
      }
      if (target.id === item.id) return;
      const from = tabs.findIndex((t) => t.id === item.id);
      let to = tabs.findIndex((t) => t.id === target.id) + (target.side === "after" ? 1 : 0);
      if (from < to) to--;
      if (from !== to) void ui.command({ type: "move", tabId: item.id, index: to });
      return;
    }
    // A group: to the place among the other tabs (the main process keeps
    // it away from pinned tabs and out of other groups).
    const at =
      target.kind === "chip"
        ? tabs.findIndex((t) => t.groupId === target.id)
        : tabs.findIndex((t) => t.id === target.id) + (target.side === "after" ? 1 : 0);
    if (at < 0) return;
    const index = tabs.slice(0, at).filter((t) => t.groupId !== item.id).length;
    void ui.command({ type: "moveGroup", groupId: item.id, index });
  };

  /** The tab or group label a press started on, unless on a tab's own buttons. */
  const itemAt = (target: EventTarget): DragItem | null => {
    const el = (target as HTMLElement).closest<HTMLElement>("[data-tab-id],[data-group-chip]");
    if (!el) return null;
    if (el.dataset.groupChip !== undefined)
      return { kind: "group", id: Number(el.dataset.groupChip) };
    // Close and mute keep their clicks.
    if ((target as HTMLElement).closest("button")) return null;
    return { kind: "tab", id: Number(el.dataset.tabId) };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    draggedAway.current = false;
    const item = e.button === 0 ? itemAt(e.target) : null;
    dragRef.current = item
      ? {
          item,
          startX: e.clientX,
          startY: e.clientY,
          dx: 0,
          dy: 0,
          moved: false,
          target: null,
          out: false,
        }
      : null;
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const out = d.item.kind === "tab" && isOut(e.clientX, e.clientY);
    const dx = e.clientX - d.startX;
    const dy = vertical || out ? e.clientY - d.startY : 0;
    if (!d.moved) {
      // Any direction starts a drag: straight down is how a tab comes out.
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return;
      // From here on the strip gets the pointer wherever it goes.
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const next = {
      ...d,
      dx,
      dy,
      moved: true,
      out,
      target: out ? null : targetAt(e.clientX, e.clientY, d.item),
    };
    dragRef.current = next;
    setDrag(next);
    if (out && d.item.kind === "tab") reportOut(d.item.id, e.screenX, e.screenY);
    else endOut();
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d?.moved) return;
    setDrag(null);
    const wasOut = outAt.current !== null;
    if (outFrame.current) cancelAnimationFrame(outFrame.current);
    outFrame.current = 0;
    outAt.current = null;
    // Let go out of the tabs, "dropTab" below takes the preview away; else it goes now.
    if (wasOut && !(e.type === "pointerup" && d.out)) void ui.command({ type: "dragTabEnd" });
    // The click that ends a drag isn't one.
    draggedAway.current = true;
    if (e.type !== "pointerup") return;
    if (d.out && d.item.kind === "tab")
      void ui.command({
        type: "dropTab",
        tabId: d.item.id,
        screenX: Math.round(e.screenX),
        screenY: Math.round(e.screenY),
      });
    else if (d.target) drop(d.item, d.target);
  };

  /** Whether the pointer is out of the tabs: past them across, or out of the window. */
  const isOut = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return true;
    const r = tabsRef.current?.getBoundingClientRect();
    if (!r) return false;
    return vertical
      ? x < r.left - OUT_DISTANCE || x > r.right + OUT_DISTANCE
      : y > r.bottom + OUT_DISTANCE;
  };

  /** How an element looks in the current drag. */
  const look = (el: { tabId?: number; groupId?: number | null; chipId?: number }): DragLook => {
    if (!drag) return NO_LOOK;
    const { item, target, dx, dy } = drag;
    const dragged =
      item.kind === "tab"
        ? el.tabId === item.id
        : el.chipId === item.id || (el.tabId !== undefined && el.groupId === item.id);
    if (dragged)
      // Out of the tabs, the preview that follows the pointer stands for it;
      // its place in the tabs stays, faded, until it is let go.
      return drag.out
        ? { out: true }
        : { offset: vertical ? `translate(${dx}px, ${dy}px)` : `translateX(${dx}px)` };
    if (!target) return NO_LOOK;
    if (target.kind === "tab" && el.tabId === target.id) return { drop: target.side };
    if (target.kind === "chip" && el.chipId === target.id)
      return { drop: item.kind === "tab" ? "join" : "before" };
    return NO_LOOK;
  };

  /** The click that ends a drag isn't one. */
  const onClickCapture = (e: MouseEvent) => {
    if (!draggedAway.current) return;
    draggedAway.current = false;
    e.stopPropagation();
    e.preventDefault();
  };

  return { tabsRef, look, onPointerDown, onPointerMove, onPointerEnd, onClickCapture };
}

/**
 * The tabs in their order, each group's label in front of its tabs; a
 * collapsed group shows only the label. `skipPinned`: the side bar shows
 * pinned tabs apart, in a grid.
 */
export function tabItems(
  state: WindowState,
  look: (el: { tabId?: number; groupId?: number | null; chipId?: number }) => DragLook,
  onEditGroup: (groupId: number, anchor: DOMRect) => void,
  skipPinned = false,
): ReactNode[] {
  const splitIds = state.split ? [state.split.leftId, state.split.rightId] : [];
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const items: ReactNode[] = [];
  let previous: number | null = null;
  for (const tab of state.tabs) {
    if (skipPinned && tab.pinned) continue;
    const group = tab.groupId !== null ? groups.get(tab.groupId) : undefined;
    if (group && tab.groupId !== previous) {
      items.push(
        <GroupChip
          key={`group-${group.id}`}
          group={group}
          count={state.tabs.filter((t) => t.groupId === group.id).length}
          look={look({ chipId: group.id })}
          onEdit={(anchor) => onEditGroup(group.id, anchor)}
        />,
      );
    }
    previous = tab.groupId;
    if (group?.collapsed) continue;
    items.push(
      <Tab
        key={tab.id}
        tab={tab}
        group={group}
        active={tab.id === state.activeId}
        inSplit={splitIds.includes(tab.id)}
        look={look({ tabId: tab.id, groupId: tab.groupId })}
      />,
    );
  }
  return items;
}
