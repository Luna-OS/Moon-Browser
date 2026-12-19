import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { SuggestResult } from "@shared/api";
import { isNewTabUrl } from "@shared/internal";
import { displayUrl, readerArticleUrl } from "@shared/display";
import type { Language } from "@shared/i18n";
import { offersTranslation } from "@shared/translate";
import type { Suggestion, TabInfo, WindowState } from "@shared/types";
import { Favicon } from "@theme/Favicon";
import {
  BookmarksIcon,
  ExternalIcon,
  GlobeIcon,
  InfoIcon,
  LockIcon,
  MoonIcon,
  PuzzleIcon,
  ReaderIcon,
  SearchIcon,
  StarIcon,
  TranslateIcon,
  TabIcon,
  WarningIcon,
} from "@theme/icons";
import { keys, onUiEvent, ui } from "./store";

function blockedName(kind: string): string {
  return kind === "clipboard-read"
    ? "reading the clipboard"
    : kind === "geolocation"
      ? "location"
      : kind === "popup"
        ? "pop-ups"
        : kind;
}

/** The address as shown while editing: complete, nothing for the new tab page. */
function editableUrl(tab: TabInfo | undefined): string {
  if (!tab || isNewTabUrl(tab.url)) return "";
  // In the reader view: the article's own address, to copy or share.
  return readerArticleUrl(tab.url) ?? tab.url;
}

export function AddressBar({
  tab,
  engineName,
  bookmarked,
  site,
  onDropdownChange,
  onSiteInfo,
  notice = null,
  language,
}: {
  /** The interface's language: pages in another one offer translating. */
  language: Language;
  tab: TabInfo | undefined;
  /** A short message in the bar for a few seconds ("Saved to your reading list."). */
  notice?: string | null;
  engineName: string;
  bookmarked: boolean;
  /** The page's site and its permissions: the site icon opens them. */
  site: WindowState["site"];
  onDropdownChange: (open: boolean) => void;
  onSiteInfo: (anchor: DOMRect) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  /** What the user typed; null while not editing, then the bar follows the tab. */
  const [draft, setDraft] = useState<string | null>(null);
  const [result, setResult] = useState<SuggestResult | null>(null);
  const [selected, setSelected] = useState(0);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [tabId, setTabId] = useState(tab?.id);
  const typed = useRef("");
  const pendingSelection = useRef<[number, number] | null>(null);
  /** Focused by a mouse press: the button's release selects everything, as in Chrome. */
  const focusingClick = useRef(false);

  // A new active tab ends any editing.
  if (tab?.id !== tabId) {
    setTabId(tab?.id);
    setDraft(null);
    setResult(null);
  }

  const edited = draft !== null;
  const text = draft ?? (focused ? editableUrl(tab) : tab ? displayUrl(tab.url) : "");

  useLayoutEffect(() => {
    const sel = pendingSelection.current;
    if (sel && input.current) {
      input.current.setSelectionRange(sel[0], sel[1]);
      pendingSelection.current = null;
    }
  });

  const focusAndSelect = useCallback(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    requestAnimationFrame(() => el.select());
  }, []);

  useEffect(
    () =>
      onUiEvent((event) => {
        if (event.type === "focusAddressBar") focusAndSelect();
      }),
    [focusAndSelect],
  );

  const open = focused && edited && !!result && result.suggestions.length > 0 && text.trim() !== "";
  useEffect(() => onDropdownChange(open), [open, onDropdownChange]);
  // The suggestions follow the address bar when the window is resized.
  useEffect(() => {
    if (!open) return;
    const follow = () => setAnchor(box.current?.getBoundingClientRect() ?? null);
    window.addEventListener("resize", follow);
    return () => window.removeEventListener("resize", follow);
  }, [open]);

  const reset = () => {
    setDraft(null);
    setResult(null);
    setSelected(0);
  };

  const go = (suggestion: Suggestion | null, newTab: boolean) => {
    const disposition = newTab ? "foreground" : "current";
    if (suggestion?.kind === "tab" && suggestion.tabId !== undefined) {
      void ui.command({ type: "activate", tabId: suggestion.tabId });
    } else if (suggestion?.kind === "online") {
      void ui.command({ type: "navigate", input: suggestion.title, disposition });
    } else if (suggestion && suggestion.kind !== "go" && suggestion.kind !== "search") {
      void ui.command({ type: "openUrl", url: suggestion.url, disposition });
    } else if (text.trim()) {
      void ui.command({ type: "navigate", input: text, disposition });
    } else {
      return;
    }
    reset();
    input.current?.blur();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = result?.suggestions.length ?? 0;
    switch (event.key) {
      case "ArrowDown":
        if (open) {
          event.preventDefault();
          setSelected((s) => (s + 1) % count);
        }
        break;
      case "ArrowUp":
        if (open) {
          event.preventDefault();
          setSelected((s) => (s - 1 + count) % count);
        }
        break;
      case "Enter": {
        event.preventDefault();
        let pick = open && selected > 0 ? (result?.suggestions[selected] ?? null) : null;
        // Shift+Enter goes straight to the first search result.
        if (!pick && event.shiftKey)
          pick = result?.suggestions.find((s) => s.kind === "first-result") ?? null;
        // Alt+Enter opens a new tab, and Cmd+Enter does too on macOS.
        go(pick, event.altKey || event.metaKey);
        break;
      }
      case "Escape":
        event.preventDefault();
        if (edited) {
          reset();
          focusAndSelect();
        } else {
          input.current?.blur();
          void ui.command({ type: "focusPage" });
        }
        break;
      case "Delete":
        if (open && selected > 0 && event.shiftKey) event.preventDefault();
        break;
    }
  };

  const onlineTimer = useRef<number | undefined>(undefined);
  const onChange = (value: string, inputType: string | undefined) => {
    typed.current = value;
    setDraft(value);
    setSelected(0);
    setAnchor(box.current?.getBoundingClientRect() ?? null);
    if (!value.trim()) {
      setResult(null);
      return;
    }
    void ui.suggest(value).then((r) => {
      if (typed.current !== value) return;
      setResult(r);
      // Suggestions from the web only when switched on in Settings (main
      // answers with none otherwise), and only once typing pauses.
      window.clearTimeout(onlineTimer.current);
      onlineTimer.current = window.setTimeout(() => {
        void ui.suggestOnline(value).then((online) => {
          if (typed.current !== value || online.length === 0) return;
          setResult((now) =>
            now ? { ...now, suggestions: withOnline(now.suggestions, online) } : now,
          );
        });
      }, 150);
      const el = input.current;
      const atEnd = el && el.selectionStart === value.length && el.selectionEnd === value.length;
      if (r.inline && inputType?.startsWith("insert") && atEnd) {
        setDraft(value + r.inline);
        pendingSelection.current = [value.length, value.length + r.inline.length];
      }
    });
  };

  const security = tab?.security;
  const showSite = !focused && !!tab && !isNewTabUrl(tab.url);
  const siteIcon =
    focused || !tab || isNewTabUrl(tab.url) ? (
      <SearchIcon size={14} />
    ) : security === "secure" ? (
      <LockIcon size={13} />
    ) : security === "insecure" || security === "error" ? (
      <WarningIcon size={13} />
    ) : security === "internal" ? (
      <MoonIcon size={13} />
    ) : security === "extension" ? (
      <PuzzleIcon size={13} />
    ) : (
      <InfoIcon size={13} />
    );
  const siteTitle =
    security === "secure"
      ? "Connection is secure"
      : security === "insecure"
        ? "Not secure: this page is loaded over plain HTTP"
        : security === "internal"
          ? "Luma page"
          : security === "extension"
            ? "A page of an extension"
            : security === "error"
              ? "The page could not be loaded"
              : "Local page";

  const [host, rest] = splitDisplay(text);
  const rect = anchor;

  return (
    <>
      <div
        ref={box}
        className="mb-omnibox"
        onMouseDown={(e) => e.target === box.current && focusAndSelect()}
      >
        {site && !focused && showSite ? (
          // Like Chrome's padlock: the site's connection and permissions,
          // where pages tell people to allow the camera or microphone.
          <button
            type="button"
            className="mb-site-chip mb-site-button"
            data-security={security}
            data-blocked={site.blocked.length > 0 || undefined}
            aria-label={
              site.blocked.length
                ? `${siteTitle}. Blocked here: ${site.blocked.map(blockedName).join(", ")}`
                : `${siteTitle}. Site permissions`
            }
            title={
              site.blocked.length
                ? `Blocked on this site: ${site.blocked.map(blockedName).join(", ")}. Click to change.`
                : `${siteTitle}. Click for this site's permissions.`
            }
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => onSiteInfo(e.currentTarget.getBoundingClientRect())}
          >
            {siteIcon}
          </button>
        ) : (
          <span
            className="mb-site-chip"
            data-security={focused ? undefined : security}
            title={focused ? undefined : siteTitle}
          >
            {siteIcon}
          </span>
        )}
        <div className="relative flex h-full min-w-0 flex-1 items-center">
          <input
            ref={input}
            className={showSite && !edited ? "mb-omnibox-hidden" : undefined}
            value={text}
            spellCheck={false}
            autoComplete="off"
            aria-label="Address and search bar"
            aria-expanded={open}
            aria-controls="mb-suggestions"
            role="combobox"
            aria-autocomplete="both"
            placeholder={`Search with ${engineName} or type an address`}
            aria-activedescendant={open ? `mb-suggestion-${selected}` : undefined}
            onMouseDown={() => {
              focusingClick.current = !focused;
            }}
            onMouseUp={(e) => {
              if (!focusingClick.current) return;
              focusingClick.current = false;
              // A plain click selects the whole address; a drag keeps its selection.
              const el = e.currentTarget;
              if (el.selectionStart === el.selectionEnd) {
                e.preventDefault();
                el.select();
              }
            }}
            onFocus={() => {
              setFocused(true);
              // From the keyboard; a click selects on its release instead.
              if (!focusingClick.current) requestAnimationFrame(() => input.current?.select());
            }}
            onBlur={() => {
              setFocused(false);
              focusingClick.current = false;
              reset();
            }}
            onChange={(e) => onChange(e.target.value, (e.nativeEvent as InputEvent).inputType)}
            onKeyDown={onKeyDown}
          />
          {notice && !edited && (
            <div className="mb-omnibox-notice" role="status">
              {notice}
            </div>
          )}
          {showSite && !edited && (
            <div className="mb-omnibox-display" aria-hidden="true">
              <span className="text-(--mb-text)">{host}</span>
              <span className="text-(--mb-text-faint)">{rest}</span>
            </div>
          )}
        </div>
        {tab && !focused && offersTranslation(tab.url, tab.lang, language) && (
          <button
            type="button"
            className="mb-icon-btn h-7! w-7!"
            aria-label="Translate page"
            title="Translate this page with Google Translate"
            onClick={() => void ui.command({ type: "translate" })}
          >
            <TranslateIcon />
          </button>
        )}
        {tab && (tab.readerable || tab.reader) && !focused && (
          <button
            type="button"
            className="mb-icon-btn h-7! w-7!"
            aria-pressed={tab.reader}
            aria-label={tab.reader ? "Close reader view" : "Reader view"}
            title={
              tab.reader
                ? `Close reader view (${keys("reader")})`
                : `Reader view: only the article, calm to read (${keys("reader")})`
            }
            onClick={() => void ui.command({ type: "reader" })}
          >
            <ReaderIcon />
          </button>
        )}
        {tab && tab.zoom !== 100 && !focused && (
          <button
            type="button"
            className="mb-chip"
            title={`Reset zoom (${keys("zoomReset")})`}
            onClick={() => void ui.command({ type: "zoomReset" })}
          >
            {tab.zoom}%
          </button>
        )}
        {tab && !isNewTabUrl(tab.url) && !focused && (
          <button
            type="button"
            className="mb-icon-btn h-7! w-7!"
            data-bookmark-star
            aria-pressed={bookmarked}
            aria-label={bookmarked ? "Edit bookmark" : "Bookmark this page"}
            title={
              bookmarked
                ? `Edit bookmark (${keys("bookmark")})`
                : `Bookmark this page (${keys("bookmark")})`
            }
            onClick={() => void ui.command({ type: "bookmark" })}
          >
            <StarIcon filled={bookmarked} />
          </button>
        )}
      </div>

      {open && rect && result && (
        <div
          id="mb-suggestions"
          role="listbox"
          className="mb-popover mb-suggestions"
          style={suggestionsBox(rect)}
        >
          {result.suggestions.map((s, i) => (
            <button
              type="button"
              key={`${s.kind}:${s.url}:${i}`}
              id={`mb-suggestion-${i}`}
              role="option"
              aria-selected={i === selected}
              className="mb-suggestion"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setSelected(i)}
              onClick={(e) => go(i === 0 ? null : s, e.altKey || e.ctrlKey || e.metaKey)}
            >
              <SuggestionIcon s={s} />
              <span className="min-w-0 flex-1 truncate">
                {s.kind === "search" || s.kind === "online" || s.kind === "first-result" ? (
                  s.title
                ) : s.kind === "go" ? (
                  <span className="mb-suggestion-url">{displayUrl(s.url) || s.url}</span>
                ) : (
                  <>
                    <span translate="no">{s.title}</span>
                    <span className="text-(--mb-text-faint)"> — </span>
                    <span className="mb-suggestion-url">{displayUrl(s.url)}</span>
                  </>
                )}
              </span>
              <span className="shrink-0 text-xs text-(--mb-text-faint)">
                {s.detail ??
                  (s.kind === "tab" ? "Switch to tab" : s.kind === "bookmark" ? "Bookmark" : "")}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Web suggestions go after the typed row(s) and the best few local matches,
 * never twice, and the list stays at eight.
 */
function withOnline(current: Suggestion[], online: Suggestion[]): Suggestion[] {
  const head = current.filter(
    (s) => s.kind === "go" || s.kind === "search" || s.kind === "first-result",
  );
  const rest = current.filter((s) => !head.includes(s) && s.kind !== "online");
  const fresh = online.filter((o) => !current.some((s) => s.url === o.url));
  return [...head, ...rest.slice(0, 3), ...fresh, ...rest.slice(3)].slice(0, 8);
}

function SuggestionIcon({ s }: { s: Suggestion }) {
  if (s.kind === "first-result")
    return (
      <span className="text-(--mb-accent)">
        <ExternalIcon size={15} />
      </span>
    );
  if (s.kind === "search" || s.kind === "online")
    return (
      <span className="text-(--mb-text-muted)">
        <SearchIcon size={15} />
      </span>
    );
  if (s.kind === "go")
    return (
      <span className="text-(--mb-text-muted)">
        <GlobeIcon size={15} />
      </span>
    );
  if (s.kind === "tab")
    return (
      <span className="text-(--mb-accent)">
        <TabIcon size={15} />
      </span>
    );
  if (s.kind === "bookmark" && !s.favicon)
    return (
      <span className="text-(--mb-accent)">
        <BookmarksIcon size={15} />
      </span>
    );
  return <Favicon url={s.url} src={s.favicon} size={15} />;
}

/** "example.com/path" → ["example.com", "/path"] for the emphasized host. */
function splitDisplay(text: string): [string, string] {
  const i = text.search(/[/?#]/);
  if (text.includes("://") || i < 0) return [text, ""];
  return [text.slice(0, i), text.slice(i)];
}

/**
 * Where the suggestions go: under the address bar, as wide as it — or wider
 * when it is narrow (in the tab bar on the side), kept inside the window.
 */
function suggestionsBox(rect: DOMRect): React.CSSProperties {
  const width = Math.min(Math.max(rect.width + 12, 560), window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left - 6, window.innerWidth - width - 8));
  return { left, top: rect.bottom + 6, width };
}
