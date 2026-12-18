import { useEffect, useState } from "react";
import { groupByDay, timeLabel } from "@shared/format";
import type { HistoryEntry } from "@shared/types";
import { Favicon } from "@theme/Favicon";
import { CloseIcon, SearchIcon, TrashIcon } from "@theme/icons";
import { shortHost } from "@shared/display";
import type { SearchEntry } from "@shared/search-history";
import { api } from "./api";
import { Card, EmptyState, PageShell, Segmented } from "./ui";

type Mode = "pages" | "searches";
const modeOf = (hash: string): Mode => (hash === "#searches" ? "searches" : "pages");

const PAGE = 150;

export function HistoryPage() {
  const [mode, setModeState] = useState<Mode>(() => modeOf(location.hash));
  const setMode = (next: Mode) => {
    setModeState(next);
    history.replaceState(null, "", next === "searches" ? "#searches" : location.pathname);
  };
  useEffect(() => {
    const onHash = () => setModeState(modeOf(location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <PageShell
      title="History"
      subtitle="Kept on this computer only. Private windows leave no trace here."
      actions={
        <a href="moon://settings/#privacy" className="mb-btn mb-btn-ghost no-underline">
          <TrashIcon /> Clear browsing data
        </a>
      }
    >
      <div className="flex">
        <Segmented
          label="Show"
          value={mode}
          onChange={setMode}
          options={[
            { value: "pages", label: "Pages" },
            { value: "searches", label: "Searches" },
          ]}
        />
      </div>
      {mode === "pages" ? <VisitedPages /> : <Searches />}
    </PageShell>
  );
}

function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label
      className="mb-glass flex h-11 items-center gap-2.5 px-4"
      style={{ borderRadius: "0.9rem" }}
    >
      <span className="text-(--mb-text-muted)">
        <SearchIcon size={16} />
      </span>
      <input
        className="h-full flex-1 border-0 bg-transparent text-sm text-(--mb-text) outline-none placeholder:text-(--mb-text-faint)"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** What was searched for from the address bar and the New Tab page. */
function Searches() {
  const [text, setText] = useState("");
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [now] = useState(Date.now);

  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => {
      void api.searches({ text, limit: PAGE }).then((list) => {
        if (!alive) return;
        setEntries(list);
        setMore(list.length === PAGE);
      });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [text, tick]);

  useEffect(() => window.moon.on((e) => e === "history" && setTick((t) => t + 1)), []);

  const loadMore = () => {
    if (!entries?.length) return;
    const before = entries[entries.length - 1].time;
    void api.searches({ text, limit: PAGE, before }).then((list) => {
      setEntries((prev) => [...(prev ?? []), ...list]);
      setMore(list.length === PAGE);
    });
  };

  const remove = (time: number) => {
    setEntries((prev) => prev?.filter((e) => e.time !== time) ?? null);
    void api.removeSearches([time]);
  };

  const groups = entries ? groupByDay(entries, (e) => e.time, now) : [];

  return (
    <>
      <SearchBox value={text} onChange={setText} label="Search your searches" />

      {entries && entries.length === 0 && (
        <Card>
          <EmptyState title={text ? "Nothing found" : "No searches yet"}>
            {text
              ? "None of your searches matches."
              : "What you search for in the address bar shows up here."}
          </EmptyState>
        </Card>
      )}

      {groups.map((group) => (
        <Card key={group.label} title={group.label}>
          <ul className="m-0 list-none p-1.5">
            {group.items.map((e) => (
              <li
                key={e.time}
                className="group flex items-center gap-3 rounded-[0.7rem] px-3 py-1.5 hover:bg-(--mb-hover)"
              >
                <span className="w-16 shrink-0 text-xs whitespace-nowrap text-(--mb-text-faint) tabular-nums">
                  {timeLabel(e.time)}
                </span>
                <span className="text-(--mb-text-muted)">
                  <SearchIcon size={14} />
                </span>
                <a
                  href={e.url}
                  className="min-w-0 flex-1 truncate text-sm text-(--mb-text) no-underline hover:underline"
                  title={e.url}
                >
                  <span translate="no">{e.query}</span>
                  <span className="ml-2 text-xs text-(--mb-text-faint)">{e.engine}</span>
                </a>
                <button
                  type="button"
                  className="mb-icon-btn h-7! w-7! opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={`Remove the search ${e.query}`}
                  onClick={() => remove(e.time)}
                >
                  <CloseIcon size={13} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}

      {more && (
        <button type="button" className="mb-btn mb-btn-ghost self-center" onClick={loadMore}>
          Show older
        </button>
      )}
    </>
  );
}

/** The visited pages. */
function VisitedPages() {
  const [text, setText] = useState("");
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [now] = useState(Date.now);

  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => {
      void api.history({ text, limit: PAGE }).then((list) => {
        if (!alive) return;
        setEntries(list);
        setMore(list.length === PAGE);
      });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [text, tick]);

  useEffect(() => window.moon.on((e) => e === "history" && setTick((t) => t + 1)), []);

  const loadMore = () => {
    if (!entries?.length) return;
    const before = entries[entries.length - 1].lastVisit;
    void api.history({ text, limit: PAGE, before }).then((list) => {
      setEntries((prev) => [...(prev ?? []), ...list]);
      setMore(list.length === PAGE);
    });
  };

  const remove = (url: string) => {
    setEntries((prev) => prev?.filter((e) => e.url !== url) ?? null);
    void api.removeHistory([url]);
  };

  const groups = entries ? groupByDay(entries, (e) => e.lastVisit, now) : [];

  return (
    <>
      <SearchBox value={text} onChange={setText} label="Search history" />

      {entries && entries.length === 0 && (
        <Card>
          <EmptyState title={text ? "Nothing found" : "No history yet"}>
            {text ? "No visited page matches your search." : "Pages you visit will show up here."}
          </EmptyState>
        </Card>
      )}

      {groups.map((group) => (
        <Card key={group.label} title={group.label}>
          <ul className="m-0 list-none p-1.5">
            {group.items.map((e) => (
              <li
                key={e.url}
                className="group flex items-center gap-3 rounded-[0.7rem] px-3 py-1.5 hover:bg-(--mb-hover)"
              >
                <span className="w-16 shrink-0 text-xs whitespace-nowrap text-(--mb-text-faint) tabular-nums">
                  {timeLabel(e.lastVisit)}
                </span>
                <Favicon url={e.url} src={e.favicon} />
                <a
                  href={e.url}
                  className="min-w-0 flex-1 truncate text-sm text-(--mb-text) no-underline hover:underline"
                  title={e.url}
                >
                  <span translate="no">{e.title || e.url}</span>
                  <span className="ml-2 text-xs text-(--mb-text-faint)">{shortHost(e.url)}</span>
                </a>
                <button
                  type="button"
                  className="mb-icon-btn h-7! w-7! opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={`Remove ${e.title || e.url} from history`}
                  onClick={() => remove(e.url)}
                >
                  <CloseIcon size={13} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}

      {more && (
        <button type="button" className="mb-btn mb-btn-ghost self-center" onClick={loadMore}>
          Show older
        </button>
      )}
    </>
  );
}
