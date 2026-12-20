import { StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@theme/tokens.css";
import { internalPageOf, type InternalPage } from "@shared/internal";
import { Sky } from "@theme/Sky";
import { translatePage } from "@theme/translate";
import { useDocumentTheme } from "@theme/useTheme";
import { api, useLive } from "./api";
import { AboutPage } from "./AboutPage";
import { AiPage } from "./AiPage";
import { BookmarksPage } from "./BookmarksPage";
import { DownloadsPage } from "./DownloadsPage";
import { ExtensionsPage } from "./ExtensionsPage";
import { HistoryPage } from "./HistoryPage";
import { NewTabPage } from "./NewTabPage";
import { ReaderPage } from "./ReaderPage";
import { AuthenticatorPage } from "./AuthenticatorPage";
import { ReadingPage } from "./ReadingPage";
import { SettingsPage } from "./SettingsPage";

const TITLES: Record<InternalPage, string> = {
  newtab: "New tab",
  settings: "Settings",
  history: "History",
  bookmarks: "Bookmarks",
  downloads: "Downloads",
  extensions: "Extensions",
  about: "About Luma",
  ai: "Luma AI",
  reader: "Reader view",
  reading: "Reading list",
  authenticator: "Two-factor codes",
};

function Root({ page }: { page: InternalPage }) {
  const [info] = useLive(api.settings, ["settings"]);
  useDocumentTheme(info?.theme);
  const language = info?.language;
  useEffect(() => {
    if (language) translatePage(language);
  }, [language]);
  useEffect(() => {
    document.title = TITLES[page];
  }, [page]);

  let body: ReactNode;
  switch (page) {
    case "newtab":
      body = <NewTabPage settings={info?.settings ?? null} />;
      break;
    case "settings":
      body = info ? <SettingsPage info={info} /> : null;
      break;
    case "history":
      body = <HistoryPage />;
      break;
    case "bookmarks":
      body = <BookmarksPage />;
      break;
    case "downloads":
      body = <DownloadsPage />;
      break;
    case "extensions":
      body = <ExtensionsPage />;
      break;
    case "about":
      body = <AboutPage />;
      break;
    case "reading":
      body = <ReadingPage />;
      break;
    case "authenticator":
      body = <AuthenticatorPage />;
      break;
    case "reader":
      // The article alone: no sky, no stars between the letters.
      return <ReaderPage />;
    case "ai":
      // The chat fills the side panel: no moon behind it, and no page scroll.
      return (
        <div className="mb-night relative h-screen overflow-hidden">
          <Sky moon={false} />
          <div className="relative z-10 h-full">
            <AiPage />
          </div>
        </div>
      );
  }

  return (
    <div className="mb-night relative min-h-full">
      <Sky moon={page !== "newtab"} />
      <div className="relative z-10 min-h-full">{body}</div>
    </div>
  );
}

const page = internalPageOf(window.location.href) ?? "newtab";
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root page={page} />
  </StrictMode>,
);
