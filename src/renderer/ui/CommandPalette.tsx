/**
 * The command palette (Ctrl+Shift+P): one search box for the open tabs,
 * tabs closed lately, Luma's commands and the history and bookmarks. Its
 * tab search (Ctrl+Shift+E) shows only the tabs. Arrow keys move, Enter
 * takes the row, Escape closes it.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { UiCommand } from "@shared/ipc";
import { t } from "@shared/i18n";
import { paletteFilter } from "@shared/palette";
import type { PaletteMode, ShortcutHint } from "@shared/shortcuts";
import type { Suggestion, WindowState } from "@shared/types";
import {
  BookmarksIcon,
  CameraShotIcon,
  CloseIcon,
  ContrastIcon,
  DownloadIcon,
  ExpandIcon,
  EyeOffIcon,
  FindIcon,
  GlobeIcon,
  HistoryIcon,
  LayersIcon,
  MaskIcon,
  PipIcon,
  PrintIcon,
  PuzzleIcon,
  QrIcon,
  ReaderIcon,
  LockIcon,
  ReadingListIcon,
  ReloadIcon,
  RestoreIcon,
  SearchIcon,
  SettingsIcon,
  SparkleIcon,
  SpeakerIcon,
  SplitIcon,
  SyncIcon,
  StarIcon,
  TabIcon,
  TranslateIcon,
  TrashIcon,
  WindowIcon,
} from "@theme/icons";
import { closedLabel } from "./closed-label";
import { keys, ui } from "./store";

interface Row {
  key: string;
  section: string;
  title: string;
  /** The address or a hint, in grey after the title. */
  detail?: string;
  icon: ReactNode;
  favicon?: string | null;
  shortcut?: string;
  /** Page titles and addresses are the web's words, never translated. */
  userText?: boolean;
  run: () => void;
}

interface Action {
  label: string;
  icon: ReactNode;
  command: UiCommand;
  hint?: ShortcutHint;
  /** More words it is found by. */
  also?: string;
}

const ACTIONS: Action[] = [
  { label: "New tab", icon: <TabIcon />, command: { type: "newTab" }, hint: "newTab" },
  { label: "New window", icon: <WindowIcon />, command: { type: "newWindow" }, hint: "newWindow" },
  {
    label: "New private window",
    icon: <MaskIcon />,
    command: { type: "newPrivateWindow" },
    hint: "newPrivateWindow",
    also: "incognito",
  },
  { label: "Close tab", icon: <CloseIcon />, command: { type: "closeTab" }, hint: "closeTab" },
  {
    label: "Reopen closed tab",
    icon: <RestoreIcon />,
    command: { type: "reopenClosedTab" },
    also: "undo restore",
  },
  { label: "Reload", icon: <ReloadIcon />, command: { type: "reload" }, hint: "reload" },
  {
    label: "Picture in picture",
    icon: <PipIcon />,
    command: { type: "pictureInPicture" },
    also: "video pip float",
  },
  { label: "Find on page", icon: <FindIcon />, command: { type: "find" }, hint: "find" },
  {
    label: "Reader view",
    icon: <ReaderIcon />,
    command: { type: "reader" },
    hint: "reader",
    also: "read article",
  },
  {
    label: "Add to reading list",
    icon: <ReadingListIcon />,
    command: { type: "readingAdd" },
    also: "save later",
  },
  {
    label: "Screenshot",
    icon: <CameraShotIcon />,
    command: { type: "screenshot", mode: "visible" },
    hint: "screenshot",
    also: "capture image picture",
  },
  {
    label: "Screenshot of the whole page",
    icon: <CameraShotIcon />,
    command: { type: "screenshot", mode: "page" },
    also: "capture full long",
  },
  {
    label: "Save as PDF",
    icon: <DownloadIcon />,
    command: { type: "savePdf" },
    also: "print document file",
  },
  {
    label: "Copy the page's address",
    icon: <GlobeIcon />,
    command: { type: "copyAddress" },
    also: "link url share",
  },
  {
    label: "QR code for this page",
    icon: <QrIcon />,
    command: { type: "qrCode" },
    also: "phone share link",
  },
  {
    label: "Hide a part of this page",
    icon: <EyeOffIcon />,
    command: { type: "hideElement" },
    also: "element block banner shield remove",
  },
  {
    label: "Translate page",
    icon: <TranslateIcon />,
    command: { type: "translate" },
    also: "language google",
  },
  {
    label: "Dark websites",
    icon: <ContrastIcon />,
    command: { type: "forceDark" },
    also: "night dark mode invert",
  },
  {
    label: "Dark on this site",
    icon: <ContrastIcon />,
    command: { type: "forceDarkSite" },
    also: "night dark mode exception",
  },
  {
    label: "Reading list",
    icon: <ReadingListIcon />,
    command: { type: "openUrl", url: "moon://reading/", disposition: "foreground" },
    also: "saved later",
  },
  {
    label: "Two-factor codes",
    icon: <LockIcon />,
    command: { type: "openUrl", url: "moon://authenticator/", disposition: "foreground" },
    also: "2fa otp authenticator totp passkeys",
  },
  {
    label: "Bookmark this page",
    icon: <StarIcon />,
    command: { type: "bookmark" },
    hint: "bookmark",
  },
  {
    label: "Show bookmarks bar",
    icon: <BookmarksIcon />,
    command: { type: "toggleBookmarksBar" },
    hint: "bookmarksBar",
  },
  {
    label: "History",
    icon: <HistoryIcon />,
    command: { type: "openPage", page: "history" },
    hint: "history",
  },
  {
    label: "Downloads",
    icon: <DownloadIcon />,
    command: { type: "openPage", page: "downloads" },
    hint: "downloads",
  },
  {
    label: "Bookmarks",
    icon: <BookmarksIcon />,
    command: { type: "openPage", page: "bookmarks" },
    hint: "bookmarks",
  },
  {
    label: "Extensions",
    icon: <PuzzleIcon />,
    command: { type: "openPage", page: "extensions" },
  },
  {
    label: "Settings",
    icon: <SettingsIcon />,
    command: { type: "openPage", page: "settings" },
    hint: "settings",
    also: "preferences options",
  },
  { label: "Split view", icon: <SplitIcon />, command: { type: "split" } },
  { label: "Luma AI", icon: <SparkleIcon />, command: { type: "toggleAi" }, hint: "ai" },
  {
    label: "Full screen",
    icon: <ExpandIcon />,
    command: { type: "fullscreen" },
    hint: "fullscreen",
  },
  { label: "Print…", icon: <PrintIcon />, command: { type: "print" }, hint: "print" },
  { label: "Zoom in", icon: <SearchIcon />, command: { type: "zoomIn" } },
  { label: "Zoom out", icon: <SearchIcon />, command: { type: "zoomOut" } },
  { label: "Reset zoom", icon: <SearchIcon />, command: { type: "zoomReset" }, hint: "zoomReset" },
  {
    label: "Clear browsing data",
    icon: <TrashIcon />,
    command: { type: "clearData" },
    also: "cookies cache delete",
  },
  {
    label: "Developer tools",
    icon: <GlobeIcon />,
    command: { type: "devtools" },
    hint: "devtools",
  },
];

export function CommandPalette({
  state,
  mode,
  onClose,
}: {
  state: WindowState;
  mode: PaletteMode;
  onClose: () => void;
}) {
  const tabsOnly = mode === "tabs";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  /** History and bookmarks found for a query: shown while it is still the one typed. */
  const [results, setResults] = useState<{ query: string; items: Suggestion[] }>({
    query: "",
    items: [],
  });
  const found = useMemo(
    () => (results.query === query && !tabsOnly ? results.items : []),
    [results, query, tabsOnly],
  );
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => input.current?.focus(), []);

  // History and bookmarks, as the address bar finds them.
  useEffect(() => {
    if (tabsOnly || !query.trim()) return;
    let current = true;
    const timer = setTimeout(() => {
      void ui.suggest(query).then((r) => {
        if (current)
          setResults({
            query,
            items: r.suggestions.filter((s) => s.kind === "history" || s.kind === "bookmark"),
          });
      });
    }, 80);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, tabsOnly]);

  const rows = useMemo(() => {
    const done = (command: UiCommand) => () => {
      onClose();
      void ui.command(command);
    };
    const out: Row[] = [];
    const tabs = paletteFilter(state.tabs, query, (t) => [t.title, t.url]);
    for (const t of tabs)
      out.push({
        key: `tab${t.id}`,
        section: "Open tabs",
        title: t.title || t.url,
        detail: t.id === state.activeId ? "Current tab" : t.url,
        icon: <TabIcon />,
        favicon: t.favicon,
        userText: true,
        run: done({ type: "activate", tabId: t.id }),
      });
    // Tabs open on a paired phone (sync), to open here.
    for (const remote of state.remoteTabs) {
      const tabs = paletteFilter(remote.tabs, query, (r) => [r.title, r.url]);
      for (const r of tabs.slice(0, tabsOnly ? 20 : 8))
        out.push({
          key: `remote${remote.device}${r.url}`,
          section: t("Tabs on {0}", remote.device),
          title: r.title || r.url,
          detail: r.url,
          icon: <SyncIcon />,
          userText: true,
          run: done({ type: "openUrl", url: r.url, disposition: "foreground" }),
        });
    }
    const closed = paletteFilter(state.recentlyClosed, query, (c) => [c.title, c.url]);
    for (const c of closed.slice(0, tabsOnly ? 5 : 8))
      out.push({
        key: `closed${c.id}`,
        section: "Recently closed",
        title: closedLabel(c),
        detail: c.url,
        icon: <RestoreIcon />,
        userText: true,
        run: done({ type: "reopenClosed", id: c.id }),
      });
    if (!tabsOnly) {
      const tab = state.tabs.find((t) => t.id === state.activeId);
      const actions = ACTIONS.filter(
        (a) =>
          !(
            state.private &&
            (a.command.type === "reopenClosedTab" || a.command.type === "readingAdd")
          ),
      );
      if (tab?.audible)
        actions.unshift({
          label: tab.muted ? "Unmute tab" : "Mute tab",
          icon: <SpeakerIcon muted={!tab.muted} />,
          command: { type: "toggleMute", tabId: tab.id },
          also: "sound audio",
        });
      const matched = query.trim()
        ? paletteFilter(actions, query, (a) => [t(a.label), a.label, a.also ?? ""])
        : actions;
      for (const a of matched)
        out.push({
          key: `act${a.label}`,
          section: "Commands",
          title: a.label,
          icon: a.icon,
          shortcut: a.hint ? keys(a.hint) : undefined,
          run: done(a.command),
        });
      if (!state.private) {
        const spaces = paletteFilter(
          state.workspaces.filter((w) => w.id !== state.activeWorkspace),
          query,
          (w) => [w.name, "workspace"],
        );
        for (const w of spaces)
          out.push({
            key: `ws${w.id}`,
            section: "Workspaces",
            title: w.name,
            detail: `${w.tabs}`,
            icon: <LayersIcon />,
            userText: true,
            run: done({ type: "workspaceSwitch", id: w.id }),
          });
        if (
          !query.trim() ||
          paletteFilter([t("New workspace"), "New workspace"], query, (x) => [x]).length
        )
          out.push({
            key: "wsnew",
            section: "Workspaces",
            title: "New workspace",
            icon: <LayersIcon />,
            run: done({ type: "workspaceNew" }),
          });
      }
      for (const s of found)
        out.push({
          key: `found${s.kind}${s.url}`,
          section: s.kind === "bookmark" ? "Bookmarks" : "History",
          title: s.title || s.url,
          detail: s.url,
          icon: s.kind === "bookmark" ? <StarIcon /> : <HistoryIcon />,
          favicon: s.favicon,
          userText: true,
          run: done({ type: "openUrl", url: s.url, disposition: "current" }),
        });
    }
    return out;
  }, [state, query, found, tabsOnly, onClose]);

  const at = Math.min(selected, Math.max(0, rows.length - 1));
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-row="${at}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)) {
      event.preventDefault();
      setSelected((s) => (rows.length ? (Math.min(s, rows.length - 1) + 1) % rows.length : 0));
    } else if (event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)) {
      event.preventDefault();
      setSelected((s) =>
        rows.length ? (Math.min(s, rows.length - 1) - 1 + rows.length) % rows.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      rows[at]?.run();
    }
  };

  let lastSection = "";
  return (
    <div
      className="mb-palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mb-palette"
        role="dialog"
        aria-modal="true"
        aria-label={tabsOnly ? "Search tabs" : "Command palette"}
      >
        <div className="mb-palette-field">
          <SearchIcon size={16} />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={
              tabsOnly ? "Search open tabs" : "Search tabs, commands, history and bookmarks"
            }
            aria-label={tabsOnly ? "Search tabs" : "Command palette"}
            role="combobox"
            aria-expanded="true"
            aria-controls="mb-palette-list"
            aria-activedescendant={rows.length ? `mb-palette-row-${at}` : undefined}
            spellCheck={false}
          />
          <kbd>{keys(tabsOnly ? "tabSearch" : "palette")}</kbd>
        </div>
        <div ref={list} id="mb-palette-list" role="listbox" className="mb-palette-list">
          {rows.length === 0 && <p className="mb-palette-empty">Nothing found</p>}
          {rows.map((row, i) => {
            const head = row.section !== lastSection ? row.section : null;
            lastSection = row.section;
            return (
              <div key={row.key}>
                {head && <div className="mb-palette-section">{head}</div>}
                <div
                  id={`mb-palette-row-${i}`}
                  data-row={i}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === at}
                  className="mb-palette-row"
                  onMouseMove={() => i !== at && setSelected(i)}
                  onClick={row.run}
                >
                  <span className="mb-palette-icon">
                    {row.favicon ? (
                      <img src={row.favicon} alt="" width={16} height={16} />
                    ) : (
                      row.icon
                    )}
                  </span>
                  <span className="mb-palette-title" translate={row.userText ? "no" : undefined}>
                    {row.title}
                  </span>
                  {row.detail && (
                    <span
                      className="mb-palette-detail"
                      translate={row.detail.includes("/") ? "no" : undefined}
                    >
                      {row.detail}
                    </span>
                  )}
                  {row.shortcut && <kbd>{row.shortcut}</kbd>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
