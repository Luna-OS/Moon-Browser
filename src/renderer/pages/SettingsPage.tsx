import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatNumber, timeAgo } from "@shared/format";
import { generatePassword, type PasswordCheck } from "@shared/password-tools";
import { isLanguageSetting, LANGUAGES } from "@shared/i18n";
import { SLEEP_CHOICES } from "@shared/settings";
import { shortcutHint } from "@shared/shortcuts";
import { TIKTOK_THEME_LABELS, TIKTOK_THEMES } from "@shared/tiktok";
import type {
  AdblockStatus,
  ImportableProfile,
  ImportResult,
  PermissionKind,
  SearchEngineId,
  Settings,
} from "@shared/types";
import {
  BoltIcon,
  CoffeeIcon,
  DownloadIcon,
  FolderIcon,
  GlobeIcon,
  InfoIcon,
  KeyIcon,
  MoonIcon,
  PlayIcon,
  SearchIcon,
  ShieldIcon,
  SparkleIcon,
  TabIcon,
  TrashIcon,
  SyncIcon,
  UpdateIcon,
} from "@theme/icons";
import { AiSettings } from "./AiSettings";
import { SyncCard } from "./SyncCard";
import { TwoFactorCard } from "./TwoFactorCard";
import { api, useLive, type SettingsInfo } from "./api";
import { DnsSettings } from "./DnsSettings";
import { Card, Row, Segmented, Toggle } from "./ui";
import { UpdateRow } from "./UpdateRow";

const SECTIONS: { id: string; label: string; icon: ReactNode }[] = [
  { id: "appearance", label: "Appearance", icon: <MoonIcon /> },
  { id: "tiktok", label: "TikTok", icon: <PlayIcon size={15} /> },
  { id: "search", label: "Search", icon: <SearchIcon size={16} /> },
  { id: "ai", label: "Luma AI", icon: <SparkleIcon /> },
  { id: "passwords", label: "Passwords", icon: <KeyIcon /> },
  { id: "import", label: "Import", icon: <FolderIcon size={16} /> },
  { id: "privacy", label: "Privacy & Shield", icon: <ShieldIcon /> },
  { id: "permissions", label: "Site permissions", icon: <GlobeIcon /> },
  { id: "tabs", label: "Tabs & startup", icon: <TabIcon size={16} /> },
  { id: "downloads", label: "Downloads", icon: <DownloadIcon /> },
  { id: "system", label: "System", icon: <BoltIcon size={16} /> },
  { id: "sync", label: "Sync", icon: <SyncIcon size={16} /> },
  { id: "updates", label: "Updates", icon: <UpdateIcon size={16} /> },
];

const PERMISSION_LABELS: Record<PermissionKind, string> = {
  camera: "Camera",
  microphone: "Microphone",
  "camera-microphone": "Camera and microphone",
  geolocation: "Location",
  notifications: "Notifications",
  "clipboard-read": "Clipboard",
  "local-network": "Apps and devices nearby",
  "open-external": "Open apps",
  popup: "Pop-ups",
};

const CLEAR_RANGES = [
  { value: 1, label: "Last hour" },
  { value: 24, label: "Last 24 hours" },
  { value: 24 * 7, label: "Last 7 days" },
  { value: 0, label: "All time" },
];

export function SettingsPage({ info }: { info: SettingsInfo }) {
  const s = info.settings;
  const set = (patch: Partial<Settings>) => void api.setSettings(patch);
  const [engines] = useLive(api.engines, []);
  const [adblock, refreshAdblock] = useLive(api.adblock, ["adblock", "settings"]);
  const [permissions, refreshPermissions] = useLive(api.permissions, ["settings"]);
  const [isDefault, setIsDefault] = useState<boolean | null>(null);
  const [isDefaultPdf, setIsDefaultPdf] = useState<boolean | null>(null);
  const [customUrl, setCustomUrl] = useState(s.customSearchUrl);
  const [homePage, setHomePage] = useState(s.homePage);
  const [showBangs, setShowBangs] = useState(false);
  const [active, setActive] = useState(() => window.location.hash.slice(1) || "appearance");
  const [query, setQuery] = useState("");
  const [noMatch, setNoMatch] = useState(false);
  const content = useRef<HTMLDivElement>(null);

  // Search: cards without the words are hidden, in the language shown
  // (the page's text, translated), and within big cards the rows too.
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const has = (el: Element) => {
      const text = (el.textContent ?? "").toLowerCase();
      return words.every((w) => text.includes(w));
    };
    let any = false;
    for (const card of Array.from(root.querySelectorAll<HTMLElement>("section.mb-glass"))) {
      const cardMatches = !words.length || has(card);
      card.hidden = !cardMatches;
      any ||= cardMatches;
      // A card matching as a whole by its title shows all its rows.
      const title = card.querySelector("header");
      const byTitle = !words.length || (title !== null && has(title));
      const body = card.querySelector(":scope > div");
      for (const row of Array.from(body?.children ?? []) as HTMLElement[])
        row.hidden = cardMatches && !byTitle ? !has(row) : false;
    }
    setNoMatch(!any);
  }, [query]);

  useEffect(() => {
    void api.isDefaultBrowser().then(setIsDefault);
    void api.isDefaultPdf().then(setIsDefaultPdf);
  }, []);

  // Jump to a section when opened as moon://settings/#privacy.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();
  }, []);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "0px 0px -60% 0px" },
    );
    for (const section of SECTIONS) {
      const el = document.getElementById(section.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <div className="mx-auto flex max-w-5xl gap-8 px-6 pt-10 pb-20">
      <nav
        className="sticky top-10 flex h-fit w-52 shrink-0 flex-col gap-1 max-md:hidden"
        aria-label="Settings sections"
      >
        <div className="mb-4 flex items-center gap-3 px-2">
          <img src="/moon.svg" width={36} height={36} alt="" />
          <h1 className="mb-title m-0 text-2xl font-semibold">Settings</h1>
        </div>
        {SECTIONS.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            aria-current={active === section.id ? "true" : undefined}
            className={`flex items-center gap-2.5 rounded-[0.7rem] px-3 py-2 text-sm no-underline transition-colors ${
              active === section.id
                ? "bg-(--mb-selected) text-(--mb-accent)"
                : "text-(--mb-text-muted) hover:bg-(--mb-hover) hover:text-(--mb-text)"
            }`}
          >
            {section.icon}
            {section.label}
          </a>
        ))}
        <a
          href="moon://about/"
          className="mt-3 flex items-center gap-2.5 rounded-[0.7rem] px-3 py-2 text-sm text-(--mb-text-muted) no-underline hover:bg-(--mb-hover) hover:text-(--mb-text)"
        >
          <InfoIcon size={16} /> About Luma
        </a>
      </nav>

      <div ref={content} className="flex min-w-0 flex-1 flex-col gap-6">
        <div className="sticky top-3 z-20 rounded-[0.65rem] bg-(--mb-solid) shadow-lg">
          <input
            className="mb-input w-full"
            type="search"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
          {noMatch && (
            <p className="m-0 px-3 py-2 text-sm text-(--mb-text-muted)" role="status">
              No setting matches.
            </p>
          )}
        </div>
        {/* Narrow windows have no sidebar: the title, and the sections as chips. */}
        <header className="flex flex-col gap-3 md:hidden">
          <div className="flex items-center gap-3">
            <img src="/moon.svg" width={32} height={32} alt="" />
            <h1 className="mb-title m-0 text-2xl font-semibold">Settings</h1>
          </div>
          <nav className="flex flex-wrap gap-1.5" aria-label="Settings sections">
            {SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                aria-current={active === section.id ? "true" : undefined}
                className={`rounded-full border px-3 py-1 text-xs no-underline transition-colors ${
                  active === section.id
                    ? "border-transparent bg-(--mb-selected) text-(--mb-accent)"
                    : "border-(--mb-border) text-(--mb-text-muted) hover:bg-(--mb-hover) hover:text-(--mb-text)"
                }`}
              >
                {section.label}
              </a>
            ))}
          </nav>
        </header>
        <Card id="appearance" title="Appearance">
          <Row
            label="Theme"
            hint="Night is Luma's home; websites follow it when they support dark mode."
          >
            <Segmented
              label="Theme"
              value={s.theme}
              onChange={(theme) => set({ theme })}
              options={[
                { value: "dark", label: "Night" },
                { value: "light", label: "Day" },
                { value: "system", label: "System" },
              ]}
            />
          </Row>
          <Row label="Language" hint="The language of menus, settings and Luma's own pages.">
            <select
              className="mb-input w-56"
              aria-label="Language"
              value={s.language}
              onChange={(e) => {
                if (isLanguageSetting(e.target.value)) set({ language: e.target.value });
              }}
            >
              <option value="auto">System language</option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} translate="no">
                  {l.name}
                </option>
              ))}
            </select>
          </Row>
          <Toggle
            label="Show home button"
            checked={s.showHomeButton}
            onChange={(v) => set({ showHomeButton: v })}
          />
          <Toggle
            label="Show bookmarks bar"
            hint={shortcutHint("bookmarksBar", info.platform)}
            checked={s.showBookmarksBar}
            onChange={(v) => set({ showBookmarksBar: v })}
          />
          <Row
            label="Tabs"
            hint="On the left or right, the tabs are in a bar with the address bar and buttons, and pages are cards beside it — pinned tabs as tiles, groups as folders."
          >
            <Segmented
              label="Tabs"
              value={s.verticalTabs ? (s.sidebarRight ? "right" : "left") : "top"}
              onChange={(place) =>
                set({ verticalTabs: place !== "top", sidebarRight: place === "right" })
              }
              options={[
                { value: "top", label: "Top" },
                { value: "left", label: "Left" },
                { value: "right", label: "Right" },
              ]}
            />
          </Row>
          <Toggle
            label="Shortcuts on the new tab page"
            hint="Your most visited sites, from your local history."
            checked={s.newTabShortcuts}
            onChange={(v) => set({ newTabShortcuts: v })}
          />
          {/* Sites in Luma's look, side by side. */}
          <Toggle
            label="Dark websites"
            hint="Light websites are shown dark, also those without a dark look of their own; pictures and videos keep their colours. Turn it off for a site from the Luma menu."
            checked={s.forceDark}
            onChange={(v) => set({ forceDark: v })}
          />
          {s.forceDark && s.forceDarkExceptions.length > 0 && (
            <ul className="m-0 list-none border-b border-(--mb-border) px-5 pb-3">
              {s.forceDarkExceptions.map((site) => (
                <li key={site} className="flex items-center gap-3 py-1 text-sm">
                  <span className="flex-1" translate="no">
                    {site}
                  </span>
                  <button
                    type="button"
                    className="mb-btn mb-btn-ghost mb-btn-sm"
                    onClick={() =>
                      set({ forceDarkExceptions: s.forceDarkExceptions.filter((x) => x !== site) })
                    }
                  >
                    Dark here too
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Toggle
            label="YouTube in Luma's look"
            hint="YouTube and YouTube Music wear the night sky: a moonlit progress bar and a starry volume slider. Applies from the next page load."
            checked={s.youtubeLook}
            onChange={(v) => set({ youtubeLook: v })}
          />
          <Toggle
            label="Perplexity in Luma's look, with Axo"
            hint="Perplexity wears the night sky, and Axo, the pixel axolotl from Moon Code, sits on its search box — click it for a tour of the search or a tip."
            checked={s.perplexityLook}
            onChange={(v) => set({ perplexityLook: v })}
          />
        </Card>

        <Card
          id="tiktok"
          title="TikTok"
          description="MoonTok changes only how TikTok looks and how light it runs: sign-in, For You, Following, search, likes, comments, sharing, messages, profiles, upload and Live all work as before."
        >
          <Toggle
            label="MoonTok"
            hint="Luma's mod for tiktok.com. Changes apply at once, also to open TikTok tabs."
            checked={s.tiktokMod}
            onChange={(v) => set({ tiktokMod: v })}
          />
          {s.tiktokMod && (
            <>
              <Row
                label="Theme"
                hint="Moon is MoonTube's night; Original keeps TikTok's look with the performance fixes. The moon at the bottom left of TikTok switches it too."
              >
                <Segmented
                  label="TikTok theme"
                  value={s.tiktokTheme}
                  onChange={(theme) => set({ tiktokTheme: theme })}
                  options={TIKTOK_THEMES.map((id) => ({
                    value: id,
                    label: TIKTOK_THEME_LABELS[id],
                  }))}
                />
              </Row>
              <Toggle
                label="Calm motion"
                hint="No transitions, animations or blur — less work for the graphics card."
                checked={s.tiktokCalm}
                onChange={(v) => set({ tiktokCalm: v })}
              />
              <Toggle
                label="Hide “Get the app”"
                hint="Its buttons and pop-ups."
                checked={s.tiktokHideApp}
                onChange={(v) => set({ tiktokHideApp: v })}
              />
              <Toggle
                label="Hide banners"
                checked={s.tiktokHideBanners}
                onChange={(v) => set({ tiktokHideBanners: v })}
              />
              <Toggle
                label="Hide coin promotions"
                hint="“Get coins” in the sidebar and top bar. Live's gifts stay."
                checked={s.tiktokHideCoins}
                onChange={(v) => set({ tiktokHideCoins: v })}
              />
              <Toggle
                label="Hide sidebar suggestions"
                hint="Suggested accounts and the footer of links."
                checked={s.tiktokHideSuggestions}
                onChange={(v) => set({ tiktokHideSuggestions: v })}
              />
              <Toggle
                label="Desktop layout"
                hint="The video larger and in the middle, the comments beside it."
                checked={s.tiktokWide}
                onChange={(v) => set({ tiktokWide: v })}
              />
              <Toggle
                label="Keyboard shortcuts"
                hint="↑ ↓ previous and next video, L like, M mute, C comments."
                checked={s.tiktokShortcuts}
                onChange={(v) => set({ tiktokShortcuts: v })}
              />
              <Row
                label="Video on the graphics card"
                hint={
                  !s.hardwareAcceleration
                    ? "Off: hardware acceleration is switched off (System)."
                    : info.videoDecode.startsWith("enabled")
                      ? "On: videos are decoded by the graphics card. Videos far out of view are paused."
                      : `Not available here now (${info.videoDecode || "unknown"}): videos are decoded by the processor.`
                }
              />
            </>
          )}
        </Card>

        <Card
          id="search"
          title="Search"
          description="Search suggestions never leave your computer: they come from your history and bookmarks only."
        >
          <Row label="Search engine">
            <select
              className="mb-input w-56"
              aria-label="Search engine"
              value={s.searchEngine}
              onChange={(e) => set({ searchEngine: e.target.value as SearchEngineId })}
            >
              {engines?.engines.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.name}
                </option>
              ))}
              <option value="custom" disabled={!s.customSearchUrl}>
                Custom…
              </option>
            </select>
          </Row>
          <Row
            label="Custom search engine"
            hint="Its search address with %s where the query goes, e.g. https://search.example/?q=%s"
          >
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void api
                  .setSettings({ customSearchUrl: customUrl, searchEngine: "custom" })
                  .then((next) => {
                    setCustomUrl(next.customSearchUrl);
                  });
              }}
            >
              <input
                className="mb-input w-64"
                aria-label="Custom search URL"
                placeholder="https://…?q=%s"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
              />
              <button
                type="submit"
                className="mb-btn mb-btn-ghost"
                disabled={!customUrl.includes("%s")}
              >
                Use
              </button>
            </form>
          </Row>
          <Toggle
            label="Bangs"
            hint={
              <>
                Type <code>!w moon</code> to search Wikipedia, <code>!yt</code> for YouTube,{" "}
                <code>!gh</code> for GitHub — straight from the address bar.{" "}
                <button
                  type="button"
                  className="cursor-pointer border-0 bg-transparent p-0 text-xs text-(--mb-accent) underline"
                  onClick={(e) => {
                    e.preventDefault();
                    setShowBangs((v) => !v);
                  }}
                >
                  {showBangs ? "Hide all bangs" : "Show all bangs"}
                </button>
              </>
            }
            checked={s.bangs}
            onChange={(v) => set({ bangs: v })}
          />
          {showBangs && engines && (
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 px-5 py-3.5 text-xs md:grid-cols-3">
              {engines.bangs.map((b) => (
                <div key={b.trigger} className="flex gap-2">
                  <code className="w-16 shrink-0 text-(--mb-accent)">!{b.trigger}</code>
                  <span className="truncate text-(--mb-text-muted)">{b.name}</span>
                </div>
              ))}
            </div>
          )}
          <Toggle
            label="Search suggestions while typing"
            hint={
              <>
                Suggests searches from DuckDuckGo as you type. What you type is sent to DuckDuckGo
                (without cookies, never from a private window), so it is off by default. Either way,{" "}
                <kbd>Shift</kbd>+<kbd>Enter</kbd> goes straight to the first result.
              </>
            }
            checked={s.onlineSuggestions}
            onChange={(v) => set({ onlineSuggestions: v })}
          />
        </Card>

        <AiSettings settings={s} platform={info.platform} set={set} />
        <PasswordsCard
          enabled={s.savePasswords}
          onEnabled={(v) => set({ savePasswords: v })}
          guarded={s.protectPasswords}
          onGuarded={(v) => set({ protectPasswords: v })}
        />
        <TwoFactorCard />
        <ImportCard />

        <Card id="privacy" title="Privacy & Luma Shield">
          <Toggle
            label="Block ads and trackers"
            hint="Luma Shield uses uBlock Origin's filter lists, EasyList, EasyPrivacy, Peter Lowe's list and HaGeZi's Multi PRO — no paid exceptions for anyone."
            checked={s.adblock}
            onChange={(v) => set({ adblock: v })}
          />
          <Toggle
            label="Hide cookie banners and annoyances"
            hint="Adds the cookie-notice and annoyance lists."
            checked={s.adblockAnnoyances}
            onChange={(v) => set({ adblockAnnoyances: v })}
          />
          <AdblockRow
            status={adblock}
            onUpdate={() => void api.updateAdblock().then(refreshAdblock)}
          />
          <Toggle
            label="Block third-party cookies"
            hint="Other sites embedded in a page can't set or read cookies to follow you around."
            checked={s.blockThirdPartyCookies}
            onChange={(v) => set({ blockThirdPartyCookies: v })}
          />
          <Toggle
            label="Send Global Privacy Control"
            hint="Tells sites you don't want your data sold or shared. In some places, they have to listen."
            checked={s.globalPrivacyControl}
            onChange={(v) => set({ globalPrivacyControl: v })}
          />
          <Toggle
            label="HTTPS first"
            hint="Try every site over a secure connection first, and warn before falling back to plain HTTP."
            checked={s.httpsFirst}
            onChange={(v) => set({ httpsFirst: v })}
          />
          <Toggle
            label="Hide your local IP address from WebRTC"
            hint="Video calls keep working; only your address inside your network stays private."
            checked={s.webrtcProtection}
            onChange={(v) => set({ webrtcProtection: v })}
          />
          <Toggle
            label="Remove tracking parameters from links"
            hint="Strips click IDs and campaign tags like utm_source, fbclid and gclid before a page loads."
            checked={s.stripTrackingParams}
            onChange={(v) => set({ stripTrackingParams: v })}
          />
          <DnsSettings settings={s} set={set} />
          <Toggle
            label="Delete cookies and site data when Luma closes"
            hint="Every start is a fresh start: you'll be signed out of websites."
            checked={s.clearOnExit}
            onChange={(v) => set({ clearOnExit: v })}
          />
          <Row
            label="Always on"
            hint="Every page runs in Chromium's sandbox, dangerous and scam sites on the filter lists are stopped before they load, programs and scripts are only downloaded after you confirm, and saved passwords stay encrypted on this computer."
          />
          <Row
            label="Sites with Luma Shield off"
            hint={
              s.protectionAllowlist.length
                ? undefined
                : "None. Switch the shield off for a site from the shield button in the toolbar."
            }
          >
            {null}
          </Row>
          {s.protectionAllowlist.length > 0 && (
            <ul className="m-0 list-none border-b border-(--mb-border) px-5 pb-3">
              {s.protectionAllowlist.map((site) => (
                <li key={site} className="flex items-center gap-3 py-1 text-sm">
                  <span className="flex-1">{site}</span>
                  <button
                    type="button"
                    className="mb-btn mb-btn-ghost mb-btn-sm"
                    onClick={() => void api.removeProtectionException(site)}
                  >
                    Turn shield back on
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ClearData />
        </Card>

        <Card
          id="permissions"
          title="Site permissions"
          description="Luma asks before a site may use your camera, microphone, location, notifications or clipboard."
        >
          {!permissions || permissions.length === 0 ? (
            <Row
              label="No decisions saved yet"
              hint="When you allow or block something and keep “Remember for this site” ticked, it shows up here."
            />
          ) : (
            permissions.map((p) => (
              <Row
                key={`${p.origin} ${p.kind}`}
                label={p.origin}
                hint={`${PERMISSION_LABELS[p.kind]}: ${p.decision === "allow" ? "allowed" : "blocked"}`}
              >
                <button
                  type="button"
                  className="mb-btn mb-btn-ghost mb-btn-sm"
                  onClick={() =>
                    void api.resetPermission(p.origin, p.kind).then(refreshPermissions)
                  }
                >
                  Reset
                </button>
              </Row>
            ))
          )}
        </Card>

        <Card id="tabs" title="Tabs & startup">
          <Row label="On startup">
            <Segmented
              label="On startup"
              value={s.startup}
              onChange={(startup) => set({ startup })}
              options={[
                { value: "newtab", label: "New tab" },
                { value: "restore", label: "Continue where I left off" },
              ]}
            />
          </Row>
          <Row label="Home page" hint="Where the home button goes. Empty for the new tab page.">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void api
                  .setSettings({ homePage: homePage.trim() })
                  .then((next) => setHomePage(next.homePage));
              }}
            >
              <input
                className="mb-input w-64"
                aria-label="Home page"
                placeholder="https://…"
                value={homePage}
                onChange={(e) => setHomePage(e.target.value)}
              />
              <button type="submit" className="mb-btn mb-btn-ghost">
                Save
              </button>
            </form>
          </Row>
          <Toggle
            label="Put unused tabs to sleep"
            hint="Frees memory from tabs you haven't looked at for a while, and sooner when Luma uses a lot of memory. They wake up when you switch to them."
            checked={s.sleepTabs}
            onChange={(v) => set({ sleepTabs: v })}
          />
          {s.sleepTabs && (
            <Row label="Sleep after">
              <select
                className="mb-input w-40"
                aria-label="Sleep after"
                value={s.sleepAfterMinutes}
                onChange={(e) => set({ sleepAfterMinutes: Number(e.target.value) })}
              >
                {SLEEP_CHOICES.map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? "s" : ""}`}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Toggle
            label="Open new tabs next to the current one"
            checked={s.openTabsNextToActive}
            onChange={(v) => set({ openTabsNextToActive: v })}
          />
        </Card>

        <Card id="downloads" title="Downloads">
          <Row label="Save files to" hint={s.downloadDir || "Your Downloads folder"}>
            <button
              type="button"
              className="mb-btn mb-btn-ghost"
              onClick={() => void api.chooseDownloadFolder()}
            >
              Change…
            </button>
          </Row>
          <Toggle
            label="Ask where to save each file"
            checked={s.askDownloadLocation}
            onChange={(v) => set({ askDownloadLocation: v })}
          />
        </Card>

        <Card id="system" title="System">
          <Row
            label="Default browser"
            hint={
              isDefault
                ? "Luma is your default browser."
                : info.platform === "win32"
                  ? "Windows lets you choose it in Settings → Apps → Default apps."
                  : "Open links from other apps in Luma."
            }
          >
            {!isDefault && (
              <button
                type="button"
                className="mb-btn mb-btn-primary"
                onClick={() => void api.makeDefaultBrowser().then(setIsDefault)}
              >
                Make default
              </button>
            )}
          </Row>
          <Row
            label="PDF files"
            hint={
              isDefaultPdf
                ? "PDFs from your computer open in Luma."
                : info.platform === "win32"
                  ? "Open PDFs in Luma: Windows lets you choose it for .pdf in Settings → Apps → Default apps. Ctrl+O opens one any time."
                  : `Open PDFs from your computer in Luma. ${info.platform === "darwin" ? "⌘O" : "Ctrl+O"} opens one any time.`
            }
          >
            {isDefaultPdf === false && (
              <button
                type="button"
                className="mb-btn mb-btn-primary"
                onClick={() => void api.makeDefaultPdf().then(setIsDefaultPdf)}
              >
                Open PDFs with Luma
              </button>
            )}
          </Row>
          <Row
            label="Extensions"
            hint="Add-ons from the Chrome Web Store, such as your password manager."
          >
            <a href="moon://extensions/" className="mb-btn no-underline">
              Manage
            </a>
          </Row>
          <Toggle
            label="Spell check"
            hint={
              info.platform === "linux"
                ? "On Linux, the dictionaries are downloaded from Google's servers the first time."
                : "Uses your system's dictionaries."
            }
            checked={s.spellcheck}
            onChange={(v) => set({ spellcheck: v })}
          />
          <Toggle
            label="Protected content"
            hint="Lets sites like Netflix, Disney+ and Spotify play DRM-protected video and music, with Google's Widevine module (downloaded and kept up to date from Google's servers)."
            checked={s.protectedContent}
            onChange={(v) => set({ protectedContent: v })}
          />
          <Toggle
            label="Hardware acceleration"
            hint="Uses your graphics card to draw pages and video. Switch it off if pages flicker or show blank areas."
            checked={s.hardwareAcceleration}
            onChange={(v) => set({ hardwareAcceleration: v })}
          />
          <Toggle
            label="WebGPU on every graphics card"
            hint={
              <>
                For 3D sites and games: pages may use WebGPU also where Chromium doesn't allow it
                yet for your graphics card{info.platform === "linux" ? " or on Linux" : ""}. A
                graphics driver Chromium doesn't trust can make such pages crash.{" "}
                {info.webgpu.startsWith("enabled")
                  ? "WebGPU works here now."
                  : !s.hardwareAcceleration
                    ? "WebGPU needs hardware acceleration."
                    : "WebGPU isn't available here now."}
              </>
            }
            checked={s.webgpuEverywhere}
            onChange={(v) => set({ webgpuEverywhere: v })}
          />
          {info.restartNeeded && (
            <Row label="Restart to apply" hint="Your tabs come back after the restart.">
              <button
                type="button"
                className="mb-btn mb-btn-primary"
                onClick={() => void api.restart()}
              >
                Restart
              </button>
            </Row>
          )}
        </Card>

        <SyncCard settings={s} set={set} />

        <Card
          id="updates"
          title="Updates"
          description="New versions install over the old one — nothing to uninstall, and your profile stays as it is."
        >
          <UpdateRow autoCheck={s.autoUpdate} />
          <Toggle
            label="Look for updates automatically"
            hint="Every few hours, Luma asks GitHub for a new release and downloads it in the background."
            checked={s.autoUpdate}
            onChange={(v) => set({ autoUpdate: v })}
          />
        </Card>

        <Card
          id="support"
          title="Support Luma"
          description="Luma is free, without ads or accounts. If you like it, you can buy Luna a coffee."
        >
          <Row label="Ko-fi" hint={<span translate="no">ko-fi.com/devluna</span>}>
            <a
              href="https://ko-fi.com/devluna"
              target="_blank"
              rel="noreferrer"
              className="mb-btn mb-btn-primary inline-flex items-center gap-2 no-underline"
            >
              <CoffeeIcon /> Support on Ko-fi
            </a>
          </Row>
        </Card>
      </div>
    </div>
  );
}

function PasswordsCard({
  enabled,
  onEnabled,
  guarded,
  onGuarded,
}: {
  enabled: boolean;
  onEnabled: (value: boolean) => void;
  guarded: boolean;
  onGuarded: (value: boolean) => void;
}) {
  const [data, reload] = useLive(api.passwords, ["passwords"]);
  const [check, setCheck] = useState<(PasswordCheck & { leaked: string[] }) | null>(null);
  const [asking, setAsking] = useState(false);
  const [strong, setStrong] = useState("");
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const logins = data?.logins ?? [];
  const q = filter.trim().toLowerCase();
  let visible = q
    ? logins.filter(
        (l) => l.origin.toLowerCase().includes(q) || l.username.toLowerCase().includes(q),
      )
    : logins;

  // What the check found comes first, leaked ones before all.
  const rank = (id: string) =>
    !check
      ? 0
      : (check.leaked.includes(id) ? 4 : 0) +
        (check.weak.includes(id) ? 2 : 0) +
        (check.reused.includes(id) ? 1 : 0);
  if (check) visible = [...visible].sort((a, b) => rank(b.id) - rank(a.id));

  const reveal = (id: string) => {
    if (shown[id] !== undefined) {
      setShown(({ [id]: _, ...rest }) => rest);
      return;
    }
    void api.revealPassword(id).then((pw) => {
      if (pw !== null) setShown((s) => ({ ...s, [id]: pw }));
    });
  };
  const copy = (id: string) =>
    void api.revealPassword(id).then((pw) => {
      if (pw === null) return;
      void navigator.clipboard
        .writeText(pw)
        .then(() => setMessage({ text: "Copied.", warn: false }));
    });
  const runCheck = () =>
    void api.checkPasswords().then((r) => {
      setCheck((c) => ({ ...r, leaked: c?.leaked ?? [] }));
      setMessage(
        r.weak.length || r.reused.length
          ? {
              text: `${formatNumber(r.weak.length)} weak and ${formatNumber(r.reused.length)} reused passwords. They are at the top of the list: change them on their sites.`,
              warn: true,
            }
          : { text: "No weak or reused passwords.", warn: false },
      );
    });
  const runLeaks = () => {
    setAsking(true);
    void api
      .findLeaks()
      .then((r) => {
        setCheck((c) => ({ weak: c?.weak ?? [], reused: c?.reused ?? [], leaked: r.leaked }));
        setMessage(
          r.leaked.length
            ? {
                text: `${formatNumber(r.leaked.length)} passwords are in known leaks. Change them on their sites soon.`,
                warn: true,
              }
            : r.incomplete
              ? { text: "Not all passwords could be checked. Try again later.", warn: true }
              : { text: "None of your passwords is in a known leak.", warn: false },
        );
      })
      .finally(() => setAsking(false));
  };
  const importFile = () =>
    void api.importPasswords().then((r) => {
      if (!r) return;
      setMessage(
        r.error
          ? { text: r.error, warn: true }
          : {
              text: `Imported ${formatNumber(r.added)} passwords${r.skipped ? `, skipped ${formatNumber(r.skipped)} without a web address or password` : ""}. Delete the CSV file now — it holds your passwords unprotected.`,
              warn: !!r.skipped,
            },
      );
      reload();
    });
  const exportFile = () => {
    if (
      !window.confirm(
        "The exported file holds all your passwords unprotected — anyone who gets it can read them. Export anyway?",
      )
    )
      return;
    void api.exportPasswords().then((done) => {
      if (done)
        setMessage({ text: "Exported. Keep the file safe, and delete it once used.", warn: true });
    });
  };

  return (
    <Card
      id="passwords"
      title="Passwords"
      description={
        data && !data.persistent
          ? "This system has no keyring to encrypt with: saved passwords last until Luma closes."
          : "Kept on this computer only, encrypted with your system's keyring."
      }
    >
      <Toggle
        label="Offer to save passwords"
        hint="After you sign in, Luma asks to save the password, and fills it in next time. Never in private windows."
        checked={enabled}
        onChange={onEnabled}
      />
      <Toggle
        label="Ask before showing passwords"
        hint="Touch ID, or the passphrase of your two-factor codes, before Luma shows, copies or exports a saved password. Without either, nothing is asked."
        checked={guarded}
        onChange={onGuarded}
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-(--mb-border) px-5 py-3.5">
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          disabled={!logins.length}
          onClick={runCheck}
        >
          Check passwords
        </button>
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          disabled={!logins.length || asking}
          title="Asks Have I Been Pwned with the first 5 characters of each password's hash. The passwords stay here."
          onClick={runLeaks}
        >
          {asking ? "Checking…" : "Check for leaks"}
        </button>
        <span className="flex-1" />
        {strong && (
          <code className="text-sm" translate="no">
            {strong}
          </code>
        )}
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          onClick={() => {
            const made = generatePassword();
            setStrong(made);
            void navigator.clipboard
              .writeText(made)
              .then(() => setMessage({ text: "A strong password is copied.", warn: false }));
          }}
        >
          New strong password
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-(--mb-border) px-5 py-3.5">
        <input
          className="mb-input min-w-40 flex-1"
          type="search"
          placeholder={`Search ${formatNumber(logins.length)} saved passwords`}
          aria-label="Search passwords"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className="mb-btn mb-btn-ghost" onClick={importFile}>
          Import from a file…
        </button>
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          disabled={!logins.length}
          onClick={exportFile}
        >
          Export…
        </button>
      </div>
      {message && (
        <p
          className={`m-0 border-b border-(--mb-border) px-5 py-3 text-sm ${message.warn ? "text-(--mb-warning)" : "text-(--mb-success)"}`}
          role="status"
        >
          {message.text}
        </p>
      )}
      {visible.length > 0 ? (
        <ul className="m-0 max-h-96 list-none overflow-auto p-0" aria-label="Saved passwords">
          {visible.map((l) => (
            <li
              key={l.id}
              className="flex items-center gap-3 border-b border-(--mb-border) px-5 py-2.5 text-sm last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate">{l.origin.replace(/^https:\/\//, "")}</div>
                <div className="truncate text-xs text-(--mb-text-muted)">
                  {l.username || "(no name)"}
                </div>
              </div>
              {check?.leaked.includes(l.id) && (
                <span className="text-xs text-(--mb-danger)">Leaked</span>
              )}
              {check?.weak.includes(l.id) && (
                <span className="text-xs text-(--mb-warning)">Weak</span>
              )}
              {check?.reused.includes(l.id) && (
                <span className="text-xs text-(--mb-warning)">Reused</span>
              )}
              <code className="w-36 truncate text-xs text-(--mb-text-muted)">
                {shown[l.id] ?? "••••••••"}
              </code>
              <button
                type="button"
                className="mb-btn mb-btn-ghost mb-btn-sm"
                onClick={() => reveal(l.id)}
              >
                {shown[l.id] !== undefined ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                className="mb-btn mb-btn-ghost mb-btn-sm"
                onClick={() => copy(l.id)}
              >
                Copy
              </button>
              <button
                type="button"
                className="mb-btn mb-btn-ghost mb-btn-sm"
                aria-label={`Delete the password for ${l.origin}`}
                onClick={() => void api.removePassword(l.id).then(reload)}
              >
                <TrashIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 px-5 py-3.5 text-xs text-(--mb-text-muted)">
          {logins.length ? "No password matches." : "No passwords saved yet."}
        </p>
      )}
    </Card>
  );
}

function ImportCard() {
  const [profiles, setProfiles] = useState<ImportableProfile[] | null>(null);
  const [selected, setSelected] = useState("");
  const [what, setWhat] = useState({ bookmarks: true, history: true, passwords: true });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    void api.detectImports().then((list) => {
      setProfiles(list);
      if (list[0]) setSelected(list[0].path);
    });
  }, []);

  const choose = () =>
    void api.chooseImportFolder().then((p) => {
      if (!p) return;
      setProfiles((list) => [...(list ?? []).filter((x) => x.path !== p.path), p]);
      setSelected(p.path);
    });

  const run = () => {
    setBusy(true);
    setResult(null);
    void api
      .runImport(selected, what)
      .then(setResult, (err: unknown) =>
        setResult({ bookmarks: 0, history: 0, passwords: 0, errors: [String(err)] }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Card
      id="import"
      title="Import from another browser"
      description="Bookmarks, history and passwords from Comet, Chrome, Brave, Edge, Helium, Zen, Firefox and other Chromium or Firefox browsers — read directly from their profile folder, nothing goes online."
    >
      <Row
        label="Import from"
        hint={
          profiles && profiles.length === 0
            ? "No browser found automatically. Choose its profile folder instead."
            : undefined
        }
      >
        <div className="flex flex-wrap justify-end gap-2">
          {profiles && profiles.length > 0 && (
            <select
              className="mb-input w-64"
              aria-label="Browser profile"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              {profiles.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.label}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="mb-btn mb-btn-ghost" onClick={choose}>
            Choose folder…
          </button>
        </div>
      </Row>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-(--mb-border) px-5 py-3.5 text-sm">
        {(
          [
            ["bookmarks", "Bookmarks"],
            ["history", "History"],
            ["passwords", "Passwords"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={what[key]}
              onChange={() => setWhat((w) => ({ ...w, [key]: !w[key] }))}
            />
            {label}
          </label>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          className="mb-btn mb-btn-primary"
          disabled={!selected || busy || (!what.bookmarks && !what.history && !what.passwords)}
          onClick={run}
        >
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
      {result && (
        <p
          className={`m-0 px-5 py-3 text-sm ${result.errors.length ? "text-(--mb-warning)" : "text-(--mb-success)"}`}
          role="status"
        >
          Imported {formatNumber(result.bookmarks)} bookmarks, {formatNumber(result.history)}{" "}
          history entries and {formatNumber(result.passwords)} passwords.
          {result.errors.map((e) => (
            <span key={e} className="block text-xs">
              {e}
            </span>
          ))}
        </p>
      )}
      <p className="m-0 px-5 py-3.5 text-xs leading-relaxed text-(--mb-text-muted)">
        Passwords come straight from Zen and Firefox (unless a primary password locks them). Chrome,
        Comet, Helium and the other Chromium browsers lock theirs so only they can read them: export
        them there as a CSV file (Settings → Passwords → Export) and import the file under Passwords
        above. Cookies and payment data are not imported.
      </p>
    </Card>
  );
}

function AdblockRow({ status, onUpdate }: { status: AdblockStatus | null; onUpdate: () => void }) {
  if (!status) return <Row label="Filter lists" hint="Loading…" />;
  const hint = status.updating
    ? "Updating the filter lists…"
    : status.error && !status.ready
      ? `Couldn't download the filter lists yet (${status.error}). Luma tries again in a while.`
      : status.updatedAt
        ? `${status.lists.length} lists, updated ${timeAgo(status.updatedAt)}. ${formatNumber(status.totalBlocked)} ads and trackers blocked so far.`
        : "The filter lists are downloaded on first start.";
  return (
    <Row label="Filter lists" hint={hint}>
      <button
        type="button"
        className="mb-btn mb-btn-ghost"
        disabled={status.updating}
        onClick={onUpdate}
      >
        {status.updating ? "Updating…" : "Update now"}
      </button>
    </Row>
  );
}

function ClearData() {
  const [hours, setHours] = useState(1);
  const [what, setWhat] = useState({
    history: true,
    cookies: false,
    cache: true,
    downloads: false,
  });
  const [done, setDone] = useState(false);
  const toggle = (key: keyof typeof what) => setWhat((w) => ({ ...w, [key]: !w[key] }));
  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      <div>
        <div className="text-sm">Clear browsing data</div>
        <div className="mt-0.5 text-xs text-(--mb-text-muted)">
          The time range applies to history. Cookies, site data and the cache are always cleared
          completely.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <select
          className="mb-input"
          aria-label="Time range"
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
        >
          {CLEAR_RANGES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        {(
          [
            ["history", "History"],
            ["cookies", "Cookies and site data"],
            ["cache", "Cached files"],
            ["downloads", "Download list"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={what[key]} onChange={() => toggle(key)} />
            {label}
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="mb-btn mb-btn-danger"
          disabled={!Object.values(what).some(Boolean)}
          onClick={() => {
            setDone(false);
            void api.clearData({ hours, ...what }).then(() => setDone(true));
          }}
        >
          <TrashIcon /> Clear data
        </button>
        {done && <span className="text-xs text-(--mb-success)">Cleared.</span>}
      </div>
    </div>
  );
}
