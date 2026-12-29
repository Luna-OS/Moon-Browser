/**
 * The open tabs as they are kept between two runs (session.json), and what
 * may happen to them. One rule stands above the rest: tabs that were open
 * are never written over by a window that doesn't know about them. They are
 * open, they wait in `windows`, or they are under "Recently closed".
 */
import { NEWTAB_URL } from "@shared/internal";
import { cleanGroupTitle, isGroupColor, type GroupColor } from "@shared/tab-groups";

export interface SavedTab {
  url: string;
  title: string;
  pinned: boolean;
  entries?: { url: string; title: string }[];
  index?: number;
  /** Index into the window's `groups`. */
  group?: number;
}

/** Tabs and their groups: a window's, or a workspace's kept aside. */
export interface SavedTabs {
  tabs: SavedTab[];
  active: number;
  groups?: { title: string; color: GroupColor; collapsed: boolean }[];
}

/** A workspace of a window: its name and colour, and its tabs while it isn't shown. */
export interface SavedWorkspace extends SavedTabs {
  id: string;
  name: string;
  color: GroupColor;
}

export interface SavedWindow extends SavedTabs {
  bounds?: { x: number; y: number; width: number; height: number };
  maximized?: boolean;
  /** The window's workspaces (none: just its tabs); the active one's tabs are `tabs`. */
  workspaces?: SavedWorkspace[];
  activeWorkspace?: string;
}

export interface SavedSession {
  /** The open windows, or the ones that come back with the next window. */
  windows: SavedWindow[];
  /** Whole windows closed or not brought back, oldest first ("Recently closed"). */
  closed: SavedWindow[];
}

/** So many closed windows are kept. */
export const MAX_CLOSED_WINDOWS = 5;
/**
 * Closing Luma with several windows open means closing them one after the
 * other: those closed this shortly before the last one come back with it.
 */
export const CLOSED_TOGETHER = 10_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const str = (v: unknown, max = 8192) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A new tab, as the window's only one when its other workspaces hold the tabs. */
const blankTab = (): SavedTab => ({ url: NEWTAB_URL, title: "", pinned: false });

/** A window's tabs and groups, or those of one of its workspaces. */
function parseTabsPart(w: Record<string, unknown>): SavedTabs | null {
  if (!Array.isArray(w.tabs)) return null;
  const tabs = w.tabs.filter(isObj).flatMap((t): SavedTab[] => {
    const url = str(t.url);
    if (!/^(https?|file|moon):/i.test(url)) return [];
    const entries = Array.isArray(t.entries)
      ? t.entries
          .filter(isObj)
          .map((e) => ({ url: str(e.url), title: str(e.title, 512) }))
          .filter((e) => /^(https?|file|moon):/i.test(e.url))
          .slice(-50)
      : undefined;
    return [
      {
        url,
        title: str(t.title, 512),
        pinned: t.pinned === true,
        entries,
        index: entries ? Math.min(entries.length - 1, Math.max(0, num(t.index))) : undefined,
        group:
          typeof t.group === "number" && Number.isInteger(t.group) && t.group >= 0
            ? t.group
            : undefined,
      },
    ];
  });
  const groups = Array.isArray(w.groups)
    ? w.groups
        .filter(isObj)
        .slice(0, 100)
        .map((g) => ({
          title: cleanGroupTitle(g.title),
          color: isGroupColor(g.color) ? g.color : ("grey" as const),
          collapsed: g.collapsed === true,
        }))
    : [];
  return {
    tabs,
    groups,
    active: Math.min(Math.max(0, tabs.length - 1), Math.max(0, num(w.active))),
  };
}

function parseWorkspaces(raw: unknown): SavedWorkspace[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter(isObj)
    .slice(0, 50)
    .flatMap((w): SavedWorkspace[] => {
      const id = str(w.id, 64);
      if (!id || seen.has(id)) return [];
      seen.add(id);
      const part = parseTabsPart(w) ?? { tabs: [], groups: [], active: 0 };
      return [
        {
          id,
          name: str(w.name, 60) || "Workspace",
          color: isGroupColor(w.color) ? w.color : "blue",
          ...part,
        },
      ];
    });
}

function parseWindow(w: Record<string, unknown>): SavedWindow[] {
  const part = parseTabsPart(w);
  if (!part) return [];
  const workspaces = parseWorkspaces(w.workspaces);
  const activeWorkspace = str(w.activeWorkspace, 64);
  const b = isObj(w.bounds) ? w.bounds : null;
  return withATab({
    ...part,
    bounds:
      b && num(b.width) >= 400 && num(b.height) >= 300
        ? { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) }
        : undefined,
    maximized: w.maximized === true,
    ...(workspaces.some((x) => x.id === activeWorkspace) ? { workspaces, activeWorkspace } : {}),
  });
}

export function parseSession(raw: unknown): SavedSession {
  if (!isObj(raw)) return { windows: [], closed: [] };
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObj).flatMap(parseWindow) : []);
  return { windows: list(raw.windows), closed: closedWorthListing(list(raw.closed)) };
}

/**
 * A window has at least one tab. One whose last tab was closed is gone —
 * unless it has workspaces, which stay with their names and tabs: then it
 * shows a new tab.
 */
export function withATab(win: SavedWindow): SavedWindow[] {
  if (win.tabs.length) return [win];
  if (!hasWorkspaces(win)) return [];
  return [{ ...win, tabs: [blankTab()], groups: [], active: 0 }];
}

/** Whether the person has set up workspaces in the window (one alone is none). */
export function hasWorkspaces(win: SavedWindow): boolean {
  return (win.workspaces?.length ?? 0) > 1;
}

/** All of a window's tabs, those of its other workspaces too. */
export function allTabsOf(win: SavedWindow): SavedTab[] {
  return [...win.tabs, ...(win.workspaces ?? []).flatMap((w) => w.tabs)];
}

/** A page of the web, a file or an article: Luma's settings, history, … are a click away anyway. */
const isContent = (url: string) => /^(https?|file):|^moon:\/\/reader\//i.test(url);

/** Whether anything would be missed: workspaces, or more than new tabs and Luma's own pages. */
export function worthKeeping(win: SavedWindow): boolean {
  if (hasWorkspaces(win)) return true;
  return allTabsOf(win).some((t) => [t, ...(t.entries ?? [])].some((e) => isContent(e.url)));
}

/** Whether two windows hold the same pages. */
const samePages = (a: SavedWindow, b: SavedWindow): boolean => {
  const pages = (w: SavedWindow) =>
    JSON.stringify(
      [w.tabs, ...(w.workspaces ?? []).map((x) => x.tabs)].map((l) => l.map((t) => t.url)),
    );
  return pages(a) === pages(b);
};

/** The closed windows worth listing: each once, the last few, oldest first. */
export function closedWorthListing(closed: SavedWindow[]): SavedWindow[] {
  return closed
    .filter(worthKeeping)
    .filter((w, i, all) => !all.slice(i + 1).some((later) => samePages(w, later)))
    .slice(-MAX_CLOSED_WINDOWS);
}

/**
 * Two sessions into one: the one that couldn't be opened for a run (the
 * Mac's Keychain said no) and what was opened meanwhile.
 */
export function mergeSessions(kept: SavedSession, since: SavedSession): SavedSession {
  return {
    windows: [...kept.windows, ...since.windows.filter(worthKeeping)],
    closed: closedWorthListing([...kept.closed, ...since.closed]),
  };
}

type Rect = { x: number; y: number; width: number; height: number };

/**
 * Where a saved window opens: where it was, or — when that is off every
 * screen now (one was unplugged) — on the first one, no larger than it. A
 * window nobody can see looks like lost tabs.
 */
export function onScreen(bounds: Rect, areas: Rect[]): Rect {
  // Enough of the top edge to see the tabs, and to get hold of the window.
  const reachable = areas.some((a) => {
    const across = Math.min(bounds.x + bounds.width, a.x + a.width) - Math.max(bounds.x, a.x);
    return across >= 120 && bounds.y >= a.y - 20 && bounds.y <= a.y + a.height - 60;
  });
  const [first] = areas;
  if (reachable || !first) return bounds;
  const width = Math.min(bounds.width, first.width);
  const height = Math.min(bounds.height, first.height);
  return {
    x: first.x + Math.round((first.width - width) / 2),
    y: first.y + Math.round((first.height - height) / 2),
    width,
    height,
  };
}
