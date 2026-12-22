/**
 * Default settings and the one place that turns stored or received data
 * back into valid settings. A broken or old settings file must never keep
 * Luma from starting — unknown or invalid fields fall back to the
 * defaults, known ones are kept.
 */
import {
  AI_MODEL_IDS,
  DEFAULT_AI_MODEL,
  DEFAULT_ASSISTANT_ID,
  defaultAssistant,
  sanitizeCustomAssistants,
} from "./ai";
import { sanitizeCustomDns, sanitizeDnsSetting } from "./dns";
import { isValidCustomSearchUrl, SEARCH_ENGINES } from "./engines";
import { isLanguageSetting } from "./i18n";
import { TIKTOK_THEMES } from "./tiktok";
import type { SearchEngineId, Settings } from "./types";

export const SLEEP_CHOICES = [5, 10, 15, 30, 60, 120, 240] as const;

export function defaultSettings(platform: string): Settings {
  return {
    theme: "dark",
    language: "auto",
    searchEngine: "perplexity",
    customSearchUrl: "",
    bangs: true,
    onlineSuggestions: false,
    // Tabs and tab groups come back after a restart, unless switched off.
    startup: "restore",
    homePage: "",
    showHomeButton: false,
    showBookmarksBar: false,
    verticalTabs: false,
    sidebarCollapsed: false,
    sidebarRight: false,
    httpsFirst: true,
    adblock: true,
    adblockAnnoyances: false,
    protectionAllowlist: [],
    blockThirdPartyCookies: true,
    globalPrivacyControl: true,
    webrtcProtection: true,
    stripTrackingParams: true,
    secureDns: "automatic",
    customDns: [],
    clearOnExit: false,
    sleepTabs: true,
    sleepAfterMinutes: 30,
    openTabsNextToActive: true,
    askDownloadLocation: false,
    downloadDir: "",
    // On Windows and macOS, spell checking uses the system's dictionaries. On Linux,
    // Chromium would download them from Google's servers, so it stays
    // opt-in there.
    spellcheck: platform !== "linux",
    newTabShortcuts: true,
    autoUpdate: true,
    protectedContent: true,
    hardwareAcceleration: true,
    webgpuEverywhere: false,
    perplexityLook: true,
    youtubeLook: false,
    forceDark: false,
    translateConfirmed: false,
    syncEnabled: false,
    forceDarkExceptions: [],
    tiktokMod: true,
    tiktokTheme: "moon",
    tiktokCalm: true,
    tiktokHideApp: true,
    tiktokHideBanners: true,
    tiktokHideCoins: true,
    tiktokHideSuggestions: true,
    tiktokWide: true,
    tiktokShortcuts: true,
    showAiButton: true,
    aiAssistant: DEFAULT_ASSISTANT_ID,
    aiAssistants: [],
    aiModel: DEFAULT_AI_MODEL,
    aiAskBeforeActing: true,
    aiMcpServer: false,
    savePasswords: true,
    protectPasswords: true,
  };
}

type Raw = Record<string, unknown>;

const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : d;

const ENGINE_IDS: SearchEngineId[] = [...SEARCH_ENGINES.map((e) => e.id), "custom"];

/** A site entry of the allowlist: a lower-case host name, nothing else. */
export function normalizeSite(site: string): string | null {
  const s = site
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  return /^[a-z0-9.-]+$/.test(s) && s.includes(".") ? s : s === "localhost" ? s : null;
}

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function sanitizeSettings(input: unknown, platform: string): Settings {
  const d = defaultSettings(platform);
  const raw: Raw = input && typeof input === "object" ? (input as Raw) : {};

  const customSearchUrl =
    typeof raw.customSearchUrl === "string" && isValidCustomSearchUrl(raw.customSearchUrl)
      ? raw.customSearchUrl
      : "";
  let searchEngine = oneOf(raw.searchEngine, ENGINE_IDS, d.searchEngine);
  if (searchEngine === "custom" && !customSearchUrl) searchEngine = d.searchEngine;

  const allowlist = Array.isArray(raw.protectionAllowlist)
    ? [
        ...new Set(
          raw.protectionAllowlist
            .filter((s): s is string => typeof s === "string")
            .map(normalizeSite)
            .filter((s): s is string => s !== null),
        ),
      ].slice(0, 5000)
    : d.protectionAllowlist;

  const siteList = (v: unknown, fallback: string[]) =>
    Array.isArray(v)
      ? [
          ...new Set(
            v
              .filter((s): s is string => typeof s === "string")
              .map(normalizeSite)
              .filter((s): s is string => s !== null),
          ),
        ].slice(0, 5000)
      : fallback;

  const sleep = Number(raw.sleepAfterMinutes);
  const customDns = sanitizeCustomDns(raw.customDns);
  const aiAssistants = sanitizeCustomAssistants(raw.aiAssistants);

  return {
    theme: oneOf(raw.theme, ["dark", "light", "system"] as const, d.theme),
    language: isLanguageSetting(raw.language) ? raw.language : d.language,
    searchEngine,
    customSearchUrl,
    bangs: bool(raw.bangs, d.bangs),
    onlineSuggestions: bool(raw.onlineSuggestions, d.onlineSuggestions),
    startup: oneOf(raw.startup, ["newtab", "restore"] as const, d.startup),
    homePage:
      typeof raw.homePage === "string" && isHttpUrl(raw.homePage) ? raw.homePage : d.homePage,
    showHomeButton: bool(raw.showHomeButton, d.showHomeButton),
    showBookmarksBar: bool(raw.showBookmarksBar, d.showBookmarksBar),
    verticalTabs: bool(raw.verticalTabs, d.verticalTabs),
    sidebarCollapsed: bool(raw.sidebarCollapsed, d.sidebarCollapsed),
    sidebarRight: bool(raw.sidebarRight, d.sidebarRight),
    httpsFirst: bool(raw.httpsFirst, d.httpsFirst),
    adblock: bool(raw.adblock, d.adblock),
    adblockAnnoyances: bool(raw.adblockAnnoyances, d.adblockAnnoyances),
    protectionAllowlist: allowlist,
    blockThirdPartyCookies: bool(raw.blockThirdPartyCookies, d.blockThirdPartyCookies),
    globalPrivacyControl: bool(raw.globalPrivacyControl, d.globalPrivacyControl),
    webrtcProtection: bool(raw.webrtcProtection, d.webrtcProtection),
    stripTrackingParams: bool(raw.stripTrackingParams, d.stripTrackingParams),
    secureDns: sanitizeDnsSetting(raw.secureDns, customDns, d.secureDns),
    customDns,
    clearOnExit: bool(raw.clearOnExit, d.clearOnExit),
    sleepTabs: bool(raw.sleepTabs, d.sleepTabs),
    sleepAfterMinutes: (SLEEP_CHOICES as readonly number[]).includes(sleep)
      ? sleep
      : d.sleepAfterMinutes,
    openTabsNextToActive: bool(raw.openTabsNextToActive, d.openTabsNextToActive),
    askDownloadLocation: bool(raw.askDownloadLocation, d.askDownloadLocation),
    downloadDir:
      typeof raw.downloadDir === "string" && raw.downloadDir.length < 4096 ? raw.downloadDir : "",
    spellcheck: bool(raw.spellcheck, d.spellcheck),
    newTabShortcuts: bool(raw.newTabShortcuts, d.newTabShortcuts),
    autoUpdate: bool(raw.autoUpdate, d.autoUpdate),
    protectedContent: bool(raw.protectedContent, d.protectedContent),
    hardwareAcceleration: bool(raw.hardwareAcceleration, d.hardwareAcceleration),
    webgpuEverywhere: bool(raw.webgpuEverywhere, d.webgpuEverywhere),
    perplexityLook: bool(raw.perplexityLook, d.perplexityLook),
    youtubeLook: bool(raw.youtubeLook, d.youtubeLook),
    forceDark: bool(raw.forceDark, d.forceDark),
    translateConfirmed: bool(raw.translateConfirmed, d.translateConfirmed),
    syncEnabled: bool(raw.syncEnabled, d.syncEnabled),
    forceDarkExceptions: siteList(raw.forceDarkExceptions, d.forceDarkExceptions),
    tiktokMod: bool(raw.tiktokMod, d.tiktokMod),
    tiktokTheme: oneOf(raw.tiktokTheme, TIKTOK_THEMES, d.tiktokTheme),
    tiktokCalm: bool(raw.tiktokCalm, d.tiktokCalm),
    tiktokHideApp: bool(raw.tiktokHideApp, d.tiktokHideApp),
    tiktokHideBanners: bool(raw.tiktokHideBanners, d.tiktokHideBanners),
    tiktokHideCoins: bool(raw.tiktokHideCoins, d.tiktokHideCoins),
    tiktokHideSuggestions: bool(raw.tiktokHideSuggestions, d.tiktokHideSuggestions),
    tiktokWide: bool(raw.tiktokWide, d.tiktokWide),
    tiktokShortcuts: bool(raw.tiktokShortcuts, d.tiktokShortcuts),
    showAiButton: bool(raw.showAiButton, d.showAiButton),
    // An assistant that was removed (or never existed) gives way to Claude.
    aiAssistant: defaultAssistant(
      typeof raw.aiAssistant === "string" ? raw.aiAssistant : d.aiAssistant,
      aiAssistants,
    ).id,
    aiAssistants,
    aiModel: oneOf(raw.aiModel, AI_MODEL_IDS, d.aiModel),
    aiAskBeforeActing: bool(raw.aiAskBeforeActing, d.aiAskBeforeActing),
    aiMcpServer: bool(raw.aiMcpServer, d.aiMcpServer),
    savePasswords: bool(raw.savePasswords, d.savePasswords),
    protectPasswords: bool(raw.protectPasswords, d.protectPasswords),
  };
}

/** Applies a partial update from the settings page on top of the current settings. */
export function mergeSettings(current: Settings, patch: unknown, platform: string): Settings {
  const p = patch && typeof patch === "object" ? (patch as Raw) : {};
  return sanitizeSettings({ ...current, ...p }, platform);
}
