/**
 * The reader view (moon://reader): the article Readability found in a page
 * (src/main/reader.ts), calm to read, in Luma's colours. The article's HTML
 * is the web's: it is sanitized here with DOMPurify (no scripts, no forms,
 * no styles of its own) and the page's CSP runs no script anyway.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReaderArticle } from "@shared/types";
import { ExternalIcon, MinusIcon, PlusIcon, ReadingListIcon, SpeakerIcon } from "@theme/icons";
import { api } from "./api";
import { cleanArticle } from "./reader-clean";
import { Segmented } from "./ui";
import "./reader.css";

type Font = "serif" | "sans";
type Tone = "luma" | "paper";
interface Look {
  size: number;
  font: Font;
  tone: Tone;
  wide: boolean;
}

const LOOK_KEY = "luma-reader-look";
const DEFAULT_LOOK: Look = { size: 19, font: "serif", tone: "luma", wide: false };

function loadLook(): Look {
  try {
    const raw = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null") as Partial<Look> | null;
    if (!raw) return DEFAULT_LOOK;
    return {
      size: typeof raw.size === "number" ? Math.min(28, Math.max(14, raw.size)) : DEFAULT_LOOK.size,
      font: raw.font === "sans" ? "sans" : "serif",
      tone: raw.tone === "paper" ? "paper" : "luma",
      wide: raw.wide === true,
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

export function ReaderPage() {
  const [article, setArticle] = useState<ReaderArticle | null | undefined>(undefined);
  const [look, setLook] = useState<Look>(loadLook);
  const [speaking, setSpeaking] = useState(false);
  const [saved, setSaved] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  /** The page it came from, also when Luma restarted and the article is gone. */
  const original = useMemo(() => {
    try {
      const url = decodeURIComponent(location.hash.slice(1));
      return /^https?:/i.test(url) ? url : "";
    } catch {
      return "";
    }
  }, []);

  useEffect(() => {
    void api.readerArticle().then((a) => {
      setArticle(a);
      if (a) document.title = a.title || a.siteName || "Reader view";
    });
    return () => speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LOOK_KEY, JSON.stringify(look));
    } catch {
      // Not kept: fine.
    }
  }, [look]);

  // The sanitized article goes in as nodes, never as an HTML string.
  useEffect(() => {
    if (article && body.current) body.current.replaceChildren(cleanArticle(article.content));
  }, [article]);
  const minutes = article ? Math.max(1, Math.round(article.length / 1200)) : 0;
  const set = (patch: Partial<Look>) => setLook((l) => ({ ...l, ...patch }));

  const speak = () => {
    if (speaking) {
      speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const text = `${article?.title ?? ""}. ${body.current?.innerText ?? ""}`;
    const utterance = new SpeechSynthesisUtterance(text);
    if (article?.lang) utterance.lang = article.lang;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    speechSynthesis.speak(utterance);
    setSpeaking(true);
  };

  if (article === undefined) return null;
  if (article === null)
    return (
      <main className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 pt-24 text-center">
        <h1 className="mb-title m-0 text-2xl font-semibold">Reader view</h1>
        <p className="m-0 text-(--mb-text-muted)">
          The article isn&apos;t kept after Luma restarts. Open the page again for its reader view.
        </p>
        {original && (
          <a className="mb-btn mb-btn-primary no-underline" href={original}>
            <ExternalIcon /> Open the page
          </a>
        )}
      </main>
    );

  return (
    <div className="mb-reader" data-tone={look.tone} data-font={look.font} data-wide={look.wide}>
      <div className="mb-reader-bar" role="toolbar" aria-label="Reader view">
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Smaller text"
          onClick={() => set({ size: Math.max(14, look.size - 1) })}
        >
          <MinusIcon />
        </button>
        <span className="mb-reader-size" aria-live="polite">
          {look.size}
        </span>
        <button
          type="button"
          className="mb-icon-btn"
          aria-label="Larger text"
          onClick={() => set({ size: Math.min(28, look.size + 1) })}
        >
          <PlusIcon />
        </button>
        <Segmented
          label="Font"
          value={look.font}
          onChange={(font) => set({ font })}
          options={[
            { value: "serif", label: "Serif" },
            { value: "sans", label: "Sans" },
          ]}
        />
        <Segmented
          label="Colours"
          value={look.tone}
          onChange={(tone) => set({ tone })}
          options={[
            { value: "luma", label: "Luma" },
            { value: "paper", label: "Paper" },
          ]}
        />
        <Segmented
          label="Width"
          value={look.wide ? "wide" : "narrow"}
          onChange={(w) => set({ wide: w === "wide" })}
          options={[
            { value: "narrow", label: "Narrow" },
            { value: "wide", label: "Wide" },
          ]}
        />
        <span className="flex-1" />
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          aria-pressed={speaking}
          onClick={speak}
        >
          <SpeakerIcon muted={speaking} /> {speaking ? "Stop reading aloud" : "Read aloud"}
        </button>
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          disabled={saved}
          onClick={() => void api.addToReadingList().then(() => setSaved(true))}
        >
          <ReadingListIcon /> {saved ? "In your reading list" : "Save for later"}
        </button>
      </div>
      <article
        className="mb-reader-article"
        lang={article.lang || undefined}
        dir={article.dir}
        style={{ fontSize: `${look.size}px` }}
      >
        <header>
          <a className="mb-reader-site" href={article.url} translate="no">
            {article.siteName || new URL(article.url).hostname}
          </a>
          <h1 translate="no">{article.title}</h1>
          <p className="mb-reader-meta">
            {article.byline && <span translate="no">{article.byline} · </span>}
            {minutes} min read
          </p>
        </header>
        <div ref={body} className="mb-reader-body" translate="no" />
        <footer>
          <a className="mb-btn mb-btn-ghost no-underline" href={article.url}>
            <ExternalIcon /> Open the original page
          </a>
        </footer>
      </article>
    </div>
  );
}
