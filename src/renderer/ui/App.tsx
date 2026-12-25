import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PaletteMode } from "@shared/shortcuts";
import type { WindowState } from "@shared/types";
import {
  BackIcon,
  CloseIcon,
  DownloadIcon,
  ForwardIcon,
  HomeIcon,
  MenuIcon,
  MusicIcon,
  PipIcon,
  PuzzleIcon,
  ReloadIcon,
  ShieldIcon,
  SparkleIcon,
  SplitIcon,
  UpdateIcon,
} from "@theme/icons";
import { translatePage } from "@theme/translate";
import { useDocumentTheme } from "@theme/useTheme";
import { AddressBar } from "./AddressBar";
import { FindBar, PasswordBar, PromptBar } from "./Bars";
import { BookmarkEditor, BookmarkFolderMenu, BookmarksBar } from "./Bookmarks";
import { CommandPalette } from "./CommandPalette";
import { ContentArea } from "./ContentArea";
import { MoonDialog } from "./Dialog";
import { pressExtension, useBrowserActions } from "./extension-actions";
import { ExtensionButtons, ExtensionsMenu } from "./Extensions";
import { useOverlay } from "./overlay";
import {
  AssistantMenu,
  DownloadsPanel,
  MainMenu,
  MediaPanel,
  Popover,
  QrPanel,
  ShieldPanel,
  SitePanel,
  type PopoverKind,
} from "./Popovers";
import { keys, onUiEvent, ui, useWindowState } from "./store";
import { GroupEditor } from "./TabGroups";
import { TabSidebar } from "./TabSidebar";
import { TabStrip } from "./TabStrip";
import { WorkspaceMenu } from "./Workspaces";

export function App() {
  const state = useWindowState();
  useDocumentTheme(state?.theme, state?.private);
  const language = state?.language;
  useEffect(() => {
    if (language) translatePage(language);
  }, [language]);
  if (!state) return <div className="h-full bg-(--mb-frame)" />;
  return <Browser state={state} />;
}

function Browser({ state }: { state: WindowState }) {
  const [popover, setPopover] = useState<{
    kind: PopoverKind;
    anchor: DOMRect;
    groupId?: number;
    folder?: { id: string; title: string };
    /** The bookmarks bar's overflow menu: from this bookmark on. */
    overflowFrom?: number;
    /** The star's editor: the page was just bookmarked. */
    added?: boolean;
    qr?: { image: string; url: string };
  } | null>(null);
  const [dropdown, setDropdown] = useState(false);
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [notice, setNotice] = useState<{ text: string; at: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The tab the find bar was opened for; switching tabs closes it, like Chrome. */
  const [findTab, setFindTab] = useState<number | null>(null);
  const findOpen = findTab === state.activeId;
  const snapshots = useOverlay(
    popover !== null || dropdown || dragging || palette !== null || state.dialog !== null,
  );
  const actions = useBrowserActions(!state.private);
  const content = useRef<HTMLDivElement>(null);
  const activeRef = useRef(state.activeId);
  useEffect(() => {
    activeRef.current = state.activeId;
  }, [state.activeId]);

  const tab = state.tabs.find((t) => t.id === state.activeId);
  const prompt =
    state.prompts.find((p) => p.tabId === state.activeId) ??
    state.prompts.find((p) =>
      state.split ? p.tabId === state.split.leftId || p.tabId === state.split.rightId : false,
    );
  const running = state.downloads.filter((d) => d.state === "progressing");
  const progress = running.length
    ? running.reduce((sum, d) => sum + (d.total ? d.received / d.total : 0), 0) / running.length
    : 0;

  // Tell the main process where the page area is: when it changes size,
  // and when it moves without changing size (the tab bar from left to right).
  const where = [
    state.verticalTabs,
    state.sidebarRight,
    state.sidebarCollapsed,
    state.fullscreen,
    state.showBookmarksBar,
  ].join();
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      void ui.command({
        type: "insets",
        top: r.top,
        bottom: window.innerHeight - r.bottom,
        left: r.left,
        right: window.innerWidth - r.right,
      });
    };
    const observer = new ResizeObserver(report);
    observer.observe(el);
    report();
    return () => observer.disconnect();
  }, [where]);

  useEffect(
    () =>
      onUiEvent((event) => {
        if (event.type === "find") setFindTab(activeRef.current);
        if (event.type === "closePopovers") {
          setPopover(null);
          setPalette(null);
        }
        if (event.type === "extensionAction") pressExtension(event.extensionId);
        if (event.type === "notice") setNotice({ text: event.text, at: Date.now() });
        if (event.type === "palette") {
          setPopover(null);
          setPalette((open) => (open === event.mode ? null : event.mode));
        }
        if (event.type === "showBookmark") {
          const star = document.querySelector("[data-bookmark-star]");
          if (star)
            setPopover({
              kind: "bookmark",
              anchor: star.getBoundingClientRect(),
              added: star.getAttribute("aria-pressed") !== "true",
            });
        }
        if (event.type === "qrCode") {
          const button = document.querySelector("[data-main-menu]");
          if (button)
            setPopover({
              kind: "qr",
              anchor: button.getBoundingClientRect(),
              qr: { image: event.image, url: event.url },
            });
        }
        if (event.type === "editGroup") {
          // The new group's label appears with the next state; wait for it.
          let tries = 0;
          const open = () => {
            const chip = document.querySelector(`[data-group-chip="${event.groupId}"]`);
            if (chip)
              setPopover({
                kind: "group",
                anchor: chip.getBoundingClientRect(),
                groupId: event.groupId,
              });
            else if (tries++ < 30) requestAnimationFrame(open);
          };
          requestAnimationFrame(open);
        }
      }),
    [],
  );

  const toggle = (kind: PopoverKind) => (event: React.MouseEvent<HTMLButtonElement>) => {
    const anchor = event.currentTarget.getBoundingClientRect();
    setPopover((p) => (p?.kind === kind ? null : { kind, anchor }));
  };
  // A notice in the address bar fades after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  const closePopover = useCallback(() => setPopover(null), []);
  const closePalette = useCallback(() => {
    setPalette(null);
    void ui.command({ type: "focusPage" });
  }, []);
  const onDropdown = useCallback((open: boolean) => setDropdown(open), []);
  const shieldOn =
    state.protection.adblock && !state.protection.siteAllowed && !!state.protection.site;
  // Tabs on the side: the toolbar is the window's title bar.
  const vertical = state.verticalTabs;
  const openWorkspaces = (anchor: DOMRect) =>
    setPopover((p) => (p?.kind === "workspaces" ? null : { kind: "workspaces", anchor }));
  const editGroup = (groupId: number, anchor: DOMRect) =>
    setPopover({ kind: "group", anchor, groupId });

  /** Back, forward, reload and home. */
  const nav = (
    <>
      <button
        type="button"
        className="mb-icon-btn"
        aria-label="Back"
        title={`Back (${keys("back")})`}
        disabled={!tab?.canGoBack}
        onClick={() => void ui.command({ type: "back" })}
      >
        <BackIcon />
      </button>
      <button
        type="button"
        className="mb-icon-btn"
        aria-label="Forward"
        title={`Forward (${keys("forward")})`}
        disabled={!tab?.canGoForward}
        onClick={() => void ui.command({ type: "forward" })}
      >
        <ForwardIcon />
      </button>
      {tab?.loading ? (
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Stop loading"
          title="Stop (Esc)"
          onClick={() => void ui.command({ type: "stop" })}
        >
          <CloseIcon size={16} />
        </button>
      ) : (
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Reload"
          title={`Reload (${keys("reload")})`}
          onClick={(e) => void ui.command({ type: e.shiftKey ? "hardReload" : "reload" })}
        >
          <ReloadIcon />
        </button>
      )}
      {state.showHomeButton && (
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Home"
          title={`Home (${keys("home")})`}
          onClick={() => void ui.command({ type: "home" })}
        >
          <HomeIcon />
        </button>
      )}
    </>
  );
  const address = (
    <div className="mx-1 flex min-w-0 flex-1">
      <AddressBar
        tab={tab}
        engineName={state.searchEngineName}
        bookmarked={state.bookmarked}
        site={state.site}
        onDropdownChange={onDropdown}
        notice={notice?.text ?? null}
        language={state.language}
        onSiteInfo={(anchor) =>
          setPopover((p) => (p?.kind === "site" ? null : { kind: "site", anchor }))
        }
      />
    </div>
  );
  /** Extensions, Luma Shield, split view, Luma AI, downloads, update and the menu. */
  const buttons = (
    <>
      {!state.private && <ExtensionButtons state={state} actions={actions} />}
      {!state.private && (
        <button
          type="button"
          className="mb-icon-btn"
          data-extensions-menu
          aria-label="Extensions"
          title="Extensions"
          aria-expanded={popover?.kind === "extensions"}
          onClick={toggle("extensions")}
        >
          <PuzzleIcon />
        </button>
      )}
      <button
        type="button"
        className="mb-icon-btn relative"
        aria-label="Luma Shield"
        title={shieldOn ? `Luma Shield: ${tab?.blocked ?? 0} blocked` : "Luma Shield is off here"}
        aria-pressed={shieldOn}
        aria-expanded={popover?.kind === "shield"}
        onClick={toggle("shield")}
      >
        <ShieldIcon off={!!state.protection.site && !shieldOn} />
        {shieldOn && !!tab?.blocked && (
          <span className="mb-shield-count">{tab.blocked > 99 ? "99+" : tab.blocked}</span>
        )}
      </button>
      {state.media.some((m) => m.tabId !== state.activeId) && (
        <button
          type="button"
          className="mb-icon-btn"
          data-media-button
          aria-label="Playing in your tabs"
          title="Playing in your tabs"
          aria-expanded={popover?.kind === "media"}
          onClick={toggle("media")}
        >
          <MusicIcon />
        </button>
      )}
      {tab?.audible && (
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Picture in picture"
          title="Picture in picture: the video in a small window of its own"
          onClick={() => void ui.command({ type: "pictureInPicture" })}
        >
          <PipIcon />
        </button>
      )}
      <button
        type="button"
        className="mb-icon-btn"
        aria-label={state.split ? "Close split view" : "Split view"}
        title={state.split ? "Close split view" : "Split view: show two tabs side by side"}
        aria-pressed={!!state.split}
        onClick={() => void ui.command({ type: state.split ? "unsplit" : "split" })}
      >
        <SplitIcon />
      </button>
      {state.ai.showButton && (
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Luma AI"
          title={`Luma AI: your assistant next to the page (${keys("ai")})`}
          aria-pressed={!!state.sidePanel?.assistant}
          onClick={() => void ui.command({ type: "toggleAi" })}
        >
          <SparkleIcon />
        </button>
      )}
      {state.downloads.length > 0 && (
        <button
          type="button"
          className="mb-icon-btn relative"
          aria-label="Downloads"
          title="Downloads"
          aria-expanded={popover?.kind === "downloads"}
          onClick={toggle("downloads")}
        >
          {running.length > 0 && (
            <svg className="absolute inset-0.5" viewBox="0 0 36 36" aria-hidden="true">
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="var(--mb-accent)"
                strokeWidth="2.5"
                strokeDasharray={`${Math.max(4, progress * 94)} 94`}
                transform="rotate(-90 18 18)"
                strokeLinecap="round"
              />
            </svg>
          )}
          <DownloadIcon />
        </button>
      )}
      {state.updateDownload !== null && !state.updateReady && (
        <span
          className="mb-update-pill mb-update-pill-quiet"
          role="status"
          title={`Downloading the new version of Luma… ${state.updateDownload}%`}
        >
          <MoonPhase phase={state.updateDownload / 100} /> {state.updateDownload}%
        </span>
      )}
      {state.updatedTo && !state.updateReady && state.updateDownload === null && (
        <button
          type="button"
          className="mb-update-pill mb-update-pill-quiet"
          title={`Luma was updated to ${state.updatedTo}. See what's new.`}
          onClick={() => void ui.command({ type: "whatsNew" })}
        >
          <MoonPhase phase={1} /> What's new
        </button>
      )}
      {state.updateReady && (
        <button
          type="button"
          className="mb-update-pill"
          title={
            state.updateManual
              ? `Version ${state.updateReady} is out: open its download page.`
              : `Restart Luma to install version ${state.updateReady}. Your tabs come back.`
          }
          onClick={() => void ui.command({ type: "installUpdate" })}
        >
          <UpdateIcon size={14} /> Update
        </button>
      )}
      <button
        type="button"
        className="mb-icon-btn"
        data-main-menu
        aria-label="Menu"
        title="Menu"
        aria-expanded={popover?.kind === "menu"}
        onClick={toggle("menu")}
      >
        <MenuIcon />
      </button>
    </>
  );
  const bookmarksBar = state.showBookmarksBar && (
    <BookmarksBar
      bookmarks={state.bookmarksBar}
      openFolder={
        popover?.kind === "bookmarkFolder" && popover.overflowFrom === undefined
          ? (popover.folder?.id ?? null)
          : null
      }
      overflowOpen={popover?.overflowFrom !== undefined}
      onOpenFolder={(folder, anchor) =>
        setPopover({
          kind: "bookmarkFolder",
          anchor,
          folder: { id: folder.id, title: folder.title },
        })
      }
      onOpenOverflow={(from, anchor) =>
        setPopover({
          kind: "bookmarkFolder",
          anchor,
          folder: { id: "", title: "More bookmarks" },
          overflowFrom: from,
        })
      }
    />
  );
  const passwordPrompt = prompt
    ? undefined
    : (state.passwordPrompts.find((p) => p.tabId === state.activeId) ??
      state.passwordPrompts.find((p) =>
        state.split ? p.tabId === state.split.leftId || p.tabId === state.split.rightId : false,
      ));
  const promptBar = prompt ? (
    <PromptBar key={prompt.id} prompt={prompt} />
  ) : (
    passwordPrompt && <PasswordBar key={`pw${passwordPrompt.id}`} prompt={passwordPrompt} />
  );
  // Tabs on the side and the bar wide: everything is in the bar, the page a
  // card beside it. Narrowed to icons, the toolbar stays at the top.
  const inBar = vertical && !state.sidebarCollapsed;
  const right = vertical && state.sidebarRight;
  // The window buttons: macOS's on the left, the others' on the right. Over
  // the page's column, a strip above the page leaves room for them.
  const mac = state.platform === "darwin";
  const buttonsOverPage =
    inBar && !state.fullscreen && (mac ? right && state.trafficLights : !right);

  return (
    <div
      className="flex h-full flex-col"
      data-cards={(vertical && !state.fullscreen) || undefined}
      data-side={right ? "right" : undefined}
    >
      {!state.fullscreen && !inBar && (
        <header>
          {!vertical && (
            <TabStrip state={state} onEditGroup={editGroup} onWorkspaces={openWorkspaces} />
          )}
          <div
            className="mb-toolbar"
            data-titlebar={vertical || undefined}
            data-traffic-lights={(vertical && state.trafficLights) || undefined}
          >
            {nav}
            {address}
            {buttons}
          </div>
          {!vertical && bookmarksBar}
          {!vertical && promptBar}
        </header>
      )}

      <div className={`flex min-h-0 flex-1 ${right ? "flex-row-reverse" : ""}`}>
        {vertical && !state.fullscreen && (
          <TabSidebar
            state={state}
            onEditGroup={editGroup}
            onWorkspaces={openWorkspaces}
            toolbar={inBar ? { nav, address, actions: buttons } : null}
            windowButtons={
              inBar && (mac ? !right && state.trafficLights : right)
                ? mac
                  ? "left"
                  : "right"
                : null
            }
          />
        )}
        <div className="mb-page-column flex min-h-0 min-w-0 flex-1 flex-col">
          {buttonsOverPage && (
            <div className="mb-title-strip" data-traffic-lights={mac || undefined} />
          )}
          {vertical && !state.fullscreen && bookmarksBar}
          {vertical && !state.fullscreen && promptBar}
          <div ref={content} className="mb-card relative flex min-h-0 min-w-0 flex-1 flex-col">
            <ContentArea
              state={state}
              snapshots={snapshots}
              onDividerDrag={setDragging}
              assistantMenuOpen={popover?.kind === "ai"}
              onAssistantMenu={(anchor) =>
                setPopover((p) => (p?.kind === "ai" ? null : { kind: "ai", anchor }))
              }
            />
          </div>
          {vertical && findOpen && !state.fullscreen && (
            <FindBar state={state} onClose={() => setFindTab(null)} />
          )}
        </div>
      </div>

      {!vertical && findOpen && !state.fullscreen && (
        <FindBar state={state} onClose={() => setFindTab(null)} />
      )}

      {popover && popover.kind === "group" && (
        <Popover
          anchor={popover.anchor}
          align="left"
          width={250}
          label="Tab group"
          onClose={closePopover}
        >
          {(() => {
            const group = state.groups.find((g) => g.id === popover.groupId);
            return group ? (
              <GroupEditor
                key={group.id}
                group={group}
                alone={state.tabs.every((t) => t.groupId === group.id)}
                onClose={closePopover}
              />
            ) : null;
          })()}
        </Popover>
      )}
      {popover?.kind === "bookmarkFolder" && popover.folder && (
        <Popover
          anchor={popover.anchor}
          align="left"
          width={280}
          label={popover.folder.title}
          onClose={closePopover}
        >
          <BookmarkFolderMenu
            key={popover.folder.id}
            folder={popover.folder}
            overflow={
              popover.overflowFrom !== undefined
                ? state.bookmarksBar.slice(popover.overflowFrom)
                : undefined
            }
            onClose={closePopover}
          />
        </Popover>
      )}
      {popover?.kind === "bookmark" && state.currentBookmark && (
        <Popover anchor={popover.anchor} width={300} label="Bookmark" onClose={closePopover}>
          <BookmarkEditor
            key={state.currentBookmark.id}
            bookmark={state.currentBookmark}
            added={!!popover.added}
            barVisible={state.showBookmarksBar}
            onClose={closePopover}
          />
        </Popover>
      )}
      {popover?.kind === "ai" && state.sidePanel?.assistant && (
        <Popover
          anchor={popover.anchor}
          align="left"
          width={240}
          label="Assistants"
          onClose={closePopover}
        >
          <AssistantMenu state={state} onClose={closePopover} />
        </Popover>
      )}
      {popover?.kind === "media" && (
        <Popover
          anchor={popover.anchor}
          width={340}
          label="Playing in your tabs"
          onClose={closePopover}
        >
          <MediaPanel state={state} onClose={closePopover} />
        </Popover>
      )}
      {popover?.kind === "qr" && popover.qr && (
        <Popover
          anchor={popover.anchor}
          width={280}
          label="QR code for this page"
          onClose={closePopover}
        >
          <QrPanel image={popover.qr.image} url={popover.qr.url} />
        </Popover>
      )}
      {popover && popover.kind === "workspaces" && (
        <Popover
          anchor={popover.anchor}
          align="left"
          width={270}
          label="Workspaces"
          onClose={closePopover}
        >
          <WorkspaceMenu state={state} onClose={closePopover} />
        </Popover>
      )}
      {popover &&
        popover.kind !== "workspaces" &&
        popover.kind !== "group" &&
        popover.kind !== "bookmarkFolder" &&
        popover.kind !== "bookmark" &&
        popover.kind !== "ai" &&
        popover.kind !== "media" &&
        popover.kind !== "qr" && (
          <Popover
            anchor={popover.anchor}
            align={popover.kind === "site" ? "left" : "right"}
            width={
              popover.kind === "menu"
                ? 312
                : popover.kind === "shield" || popover.kind === "extensions"
                  ? 320
                  : 340
            }
            label={
              popover.kind === "menu"
                ? "Menu"
                : popover.kind === "shield"
                  ? "Luma Shield"
                  : popover.kind === "extensions"
                    ? "Extensions"
                    : popover.kind === "site"
                      ? "Site permissions"
                      : "Downloads"
            }
            onClose={closePopover}
          >
            {popover.kind === "site" && <SitePanel state={state} onClose={closePopover} />}
            {popover.kind === "menu" && <MainMenu state={state} onClose={closePopover} />}
            {popover.kind === "shield" && <ShieldPanel state={state} onClose={closePopover} />}
            {popover.kind === "downloads" && (
              <DownloadsPanel state={state} onClose={closePopover} />
            )}
            {popover.kind === "extensions" && (
              <ExtensionsMenu
                state={state}
                actions={actions}
                anchor={popover.anchor}
                onClose={closePopover}
              />
            )}
          </Popover>
        )}
      {palette && !state.dialog && (
        <CommandPalette key={palette} state={state} mode={palette} onClose={closePalette} />
      )}
      {state.dialog && <MoonDialog key={state.dialog.id} dialog={state.dialog} />}
    </div>
  );
}

/**
 * The moon at a phase from 0 (new) to 1 (full), lit from the right: an
 * update's download fills it.
 */
function MoonPhase({ phase }: { phase: number }) {
  const p = Math.min(1, Math.max(0, phase));
  const k = Math.cos(Math.PI * p);
  const lit = `M8 1.5 A6.5 6.5 0 0 1 8 14.5 A${Math.abs(k * 6.5).toFixed(2)} 6.5 0 0 ${k > 0 ? 0 : 1} 8 1.5 Z`;
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="mb-moon-phase">
      <circle cx="8" cy="8" r="6.5" fill="currentColor" opacity="0.22" />
      {p > 0.01 && <path d={lit} fill="currentColor" />}
    </svg>
  );
}
