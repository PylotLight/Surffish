import {
  DEFAULT_SEARCH_ENGINE,
  isSearchEngineId,
  navigableUrlKind,
  SURFFISH_QUICK_LINKS_URL,
} from "./navigation.ts";
import {
  isDefaultZoom,
  MAX_SAVED_SITE_ZOOMS,
  normalizeZoomFactor,
} from "./zoom.ts";
import { parseSiteVolumes } from "./tab-volume.ts";
import {
  isOpenMeteoModelId,
  isWeatherProviderId,
  normalizeWeatherPlace,
} from "./weather.ts";
import {
  clampWeatherScale,
  DEFAULT_WEATHER_FORECAST,
  DEFAULT_WEATHER_SCALE,
  isWeatherForecastView,
} from "./weather-forecast.ts";
import { parseSshClient, parseSshTarget } from "./ssh-tunnel.ts";
import {
  CLOCK_SCALE_STEP,
  clockScaleFromLegacySize,
  isClockDateFormat,
  isClockTimeFormat,
  isClockWeight,
  isWeatherPosition,
  MAX_CLOCK_POSITION,
  MAX_CLOCK_SCALE,
  MIN_CLOCK_POSITION,
  MIN_CLOCK_SCALE,
} from "./new-tab-clock.ts";
import type {
  BrowserProxySettings,
  BrowserSiteSettings,
  BrowserUiFont,
  NewTabPageId,
  NewTabPreferences,
  PinnedSite,
  SearchEngineId,
  TabSleepMinutes,
  WorldClockPreference,
} from "./types";

export const MAX_RESTORED_TABS = 50;
export const MAX_PINNED_SITES = 12;
/** Cap for the New Tab page's own pinned sites (separate list, same size). */
export const MAX_NEW_TAB_PINNED_SITES = 12;
export const MAX_SAVED_SITE_SETTINGS = 200;
export const MAX_CACHED_FAVICON_BYTES = 48 * 1024;
export const DEFAULT_TAB_SLEEP_MINUTES: TabSleepMinutes = 30;
export const DEFAULT_NEW_TAB_PAGE: NewTabPageId = "quick-links";
export const DEFAULT_BROWSER_UI_FONT: BrowserUiFont = "system";
export const DEFAULT_SIDEBAR_WIDTH = 320;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 520;
export const TAB_SLEEP_OPTIONS: readonly TabSleepMinutes[] = [
  0, 1, 5, 15, 30, 60,
];
export const DEFAULT_NEW_TAB_PREFERENCES: NewTabPreferences = {
  showClock: true,
  showDate: true,
  timeFormat: "24h",
  showAmPm: true,
  showSeconds: false,
  dateFormat: "long",
  clockScale: 100,
  clockVerticalPosition: 0,
  clockWeight: "light",
  clockTabularDigits: true,
  showGreeting: false,
  timeZone: "local",
  worldClocks: [],
  worldClockShowDifference: false,
  worldClockShowDay: false,
  weatherEnabled: false,
  weatherLocation: "",
  weatherPlace: null,
  weatherProvider: "open-meteo",
  openMeteoModel: "best_match",
  temperatureUnit: "celsius",
  weatherPosition: "below",
  weatherScale: DEFAULT_WEATHER_SCALE,
  weatherForecast: DEFAULT_WEATHER_FORECAST,
  iconSize: 30,
  linksPerRow: 8,
  showLinkLabels: false,
  showFrequentSites: true,
  backgroundDim: 34,
  backgroundBlur: 0,
  iconVerticalPosition: 69,
};
/** New Tab icon position range (percent of the free space; see NewTabPreferences.iconVerticalPosition). */
export const MIN_ICON_VERTICAL_POSITION = 0;
export const MAX_ICON_VERTICAL_POSITION = 100;

/**
 * The old setting was px below the centre (0–480, default 340). Mapped so the icons land where they
 * were on a 1280×860 window with the clock shown: 0 px → 35 %, 340 px → 69 %, 480 px → 83 %.
 */
export function iconVerticalPositionFromOffset(offset: number): number {
  return Math.round(
    Math.min(
      MAX_ICON_VERTICAL_POSITION,
      Math.max(
        MIN_ICON_VERTICAL_POSITION,
        35 + Math.min(480, Math.max(0, offset)) / 10,
      ),
    ),
  );
}
export const MAX_WORLD_CLOCKS = 8;
const LOCAL_PROXY_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const SESSION_SECRET_QUERY_KEYS = new Set(
  [
    "access_token",
    "refresh_token",
    "id_token",
    "token",
    "auth",
    "authorization",
    "code",
    "code_verifier",
    "code_challenge",
    "client_secret",
    "secret",
    "api_key",
    "key",
    "password",
    "passwd",
    "passphrase",
    "pwd",
    "pin",
    "otp",
    "one_time_code",
    "session",
    "session_id",
    "sid",
    "ticket",
    "assertion",
    "jwt",
    "samlresponse",
    "state",
    "signature",
    "sig",
    "x_amz_credential",
    "x_amz_signature",
    "x_amz_security_token",
  ].map((key) => key.replaceAll("_", "")),
);
export const DEFAULT_BROWSER_PROXY_SETTINGS: BrowserProxySettings = {
  enabled: false,
  host: "127.0.0.1",
  port: 1080,
  sshHost: "",
  sshClient: "builtin",
  bypassLocalNetwork: true,
};

export interface SavedBrowserSession {
  urls: string[];
  activeIndex: number;
  pinnedIndexes: number[];
}

export interface BrowserPreferences {
  uiFont: BrowserUiFont;
  searchEngine: SearchEngineId;
  tabSleepMinutes: TabSleepMinutes;
  newTabPage: NewTabPageId;
  newTabPreferences: NewTabPreferences;
  /** Legacy copy of the old pinned strip, left in place for older builds. */
  pinnedSites: PinnedSite[];
  /**
   * The sidebar strip's own pinned sites (device-local). Null means "not seeded
   * yet": main seeds it once from Favourites so existing sidebar pins carry
   * over, then it evolves independently of bookmarks.
   */
  sidebarPinnedSites: PinnedSite[] | null;
  /**
   * The New Tab page's own pinned sites (device-local, like the legacy
   * `pinnedSites` copy), entirely separate from the sidebar strip. Null means
   * "not seeded yet": main seeds it once from the sidebar favourites so
   * existing New Tab pins carry over, then it evolves independently.
   */
  newTabPinnedSites: PinnedSite[] | null;
  sidebarWidth: number;
  siteSettings: Record<string, BrowserSiteSettings>;
  /** Per-origin page zoom factor; only non-100% values are kept. */
  siteZoom: Record<string, number>;
  /** Per-origin tab volume (0..1); only non-100% values are kept. */
  siteVolume: Record<string, number>;
}

export function isBrowserUiFont(value: unknown): value is BrowserUiFont {
  return value === "system" || value === "maple-mono";
}

export function isTabSleepMinutes(value: unknown): value is TabSleepMinutes {
  return (
    typeof value === "number" &&
    TAB_SLEEP_OPTIONS.includes(value as TabSleepMinutes)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function boundedNumber(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.min(maximum, Math.max(minimum, value)))
    : fallback;
}

export function normalizeSidebarWidth(value: unknown): number {
  return boundedNumber(
    value,
    DEFAULT_SIDEBAR_WIDTH,
    MIN_SIDEBAR_WIDTH,
    MAX_SIDEBAR_WIDTH,
  );
}

function normalizeWorldClocks(value: unknown): WorldClockPreference[] {
  if (!Array.isArray(value)) return [];
  const clocks: WorldClockPreference[] = [];
  const ids = new Set<string>();
  for (const entry of value.slice(0, MAX_WORLD_CLOCKS * 4)) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.label !== "string" ||
      !isTimeZone(entry.timeZone)
    )
      continue;
    const id = entry.id.trim().slice(0, 64);
    const label = entry.label.trim().slice(0, 40);
    if (!id || !label || ids.has(id)) continue;
    ids.add(id);
    clocks.push({ id, label, timeZone: entry.timeZone });
    if (clocks.length >= MAX_WORLD_CLOCKS) break;
  }
  return clocks;
}

export function parseNewTabPreferences(value: unknown): NewTabPreferences {
  const record = isRecord(value) ? value : {};
  return {
    showClock:
      typeof record.showClock === "boolean"
        ? record.showClock
        : DEFAULT_NEW_TAB_PREFERENCES.showClock,
    showDate:
      typeof record.showDate === "boolean"
        ? record.showDate
        : DEFAULT_NEW_TAB_PREFERENCES.showDate,
    // Before Oct 2026 a boolean `use24HourTime`; keep what it showed.
    timeFormat: isClockTimeFormat(record.timeFormat)
      ? record.timeFormat
      : typeof record.use24HourTime === "boolean"
        ? record.use24HourTime
          ? "24h"
          : "12h"
        : DEFAULT_NEW_TAB_PREFERENCES.timeFormat,
    showAmPm:
      typeof record.showAmPm === "boolean"
        ? record.showAmPm
        : DEFAULT_NEW_TAB_PREFERENCES.showAmPm,
    showSeconds:
      typeof record.showSeconds === "boolean"
        ? record.showSeconds
        : DEFAULT_NEW_TAB_PREFERENCES.showSeconds,
    dateFormat: isClockDateFormat(record.dateFormat)
      ? record.dateFormat
      : DEFAULT_NEW_TAB_PREFERENCES.dateFormat,
    // The first clock-options build saved S/M/L/XL as `clockSize`; keep that size on the slider.
    clockScale:
      typeof record.clockScale === "number"
        ? Math.round(
            boundedNumber(
              record.clockScale,
              DEFAULT_NEW_TAB_PREFERENCES.clockScale,
              MIN_CLOCK_SCALE,
              MAX_CLOCK_SCALE,
            ) / CLOCK_SCALE_STEP,
          ) * CLOCK_SCALE_STEP
        : (clockScaleFromLegacySize(record.clockSize) ??
          DEFAULT_NEW_TAB_PREFERENCES.clockScale),
    clockVerticalPosition:
      typeof record.clockVerticalPosition === "number"
        ? boundedNumber(
            record.clockVerticalPosition,
            DEFAULT_NEW_TAB_PREFERENCES.clockVerticalPosition,
            MIN_CLOCK_POSITION,
            MAX_CLOCK_POSITION,
          )
        : DEFAULT_NEW_TAB_PREFERENCES.clockVerticalPosition,
    clockWeight: isClockWeight(record.clockWeight)
      ? record.clockWeight
      : DEFAULT_NEW_TAB_PREFERENCES.clockWeight,
    clockTabularDigits:
      typeof record.clockTabularDigits === "boolean"
        ? record.clockTabularDigits
        : DEFAULT_NEW_TAB_PREFERENCES.clockTabularDigits,
    showGreeting:
      typeof record.showGreeting === "boolean"
        ? record.showGreeting
        : DEFAULT_NEW_TAB_PREFERENCES.showGreeting,
    timeZone:
      record.timeZone === "local" || isTimeZone(record.timeZone)
        ? record.timeZone
        : DEFAULT_NEW_TAB_PREFERENCES.timeZone,
    worldClocks: normalizeWorldClocks(record.worldClocks),
    worldClockShowDifference:
      typeof record.worldClockShowDifference === "boolean"
        ? record.worldClockShowDifference
        : DEFAULT_NEW_TAB_PREFERENCES.worldClockShowDifference,
    worldClockShowDay:
      typeof record.worldClockShowDay === "boolean"
        ? record.worldClockShowDay
        : DEFAULT_NEW_TAB_PREFERENCES.worldClockShowDay,
    weatherEnabled:
      typeof record.weatherEnabled === "boolean"
        ? record.weatherEnabled
        : DEFAULT_NEW_TAB_PREFERENCES.weatherEnabled,
    weatherLocation:
      typeof record.weatherLocation === "string"
        ? record.weatherLocation.trim().slice(0, 100)
        : DEFAULT_NEW_TAB_PREFERENCES.weatherLocation,
    weatherPlace: normalizeWeatherPlace(record.weatherPlace),
    weatherProvider: isWeatherProviderId(record.weatherProvider)
      ? record.weatherProvider
      : DEFAULT_NEW_TAB_PREFERENCES.weatherProvider,
    openMeteoModel: isOpenMeteoModelId(record.openMeteoModel)
      ? record.openMeteoModel
      : DEFAULT_NEW_TAB_PREFERENCES.openMeteoModel,
    temperatureUnit:
      record.temperatureUnit === "fahrenheit" ? "fahrenheit" : "celsius",
    weatherPosition: isWeatherPosition(record.weatherPosition)
      ? record.weatherPosition
      : DEFAULT_NEW_TAB_PREFERENCES.weatherPosition,
    weatherScale: clampWeatherScale(record.weatherScale),
    weatherForecast: isWeatherForecastView(record.weatherForecast)
      ? record.weatherForecast
      : DEFAULT_NEW_TAB_PREFERENCES.weatherForecast,
    iconSize: boundedNumber(
      record.iconSize,
      DEFAULT_NEW_TAB_PREFERENCES.iconSize,
      20,
      52,
    ),
    linksPerRow: boundedNumber(
      record.linksPerRow,
      DEFAULT_NEW_TAB_PREFERENCES.linksPerRow,
      3,
      12,
    ),
    showLinkLabels:
      typeof record.showLinkLabels === "boolean"
        ? record.showLinkLabels
        : DEFAULT_NEW_TAB_PREFERENCES.showLinkLabels,
    showFrequentSites:
      typeof record.showFrequentSites === "boolean"
        ? record.showFrequentSites
        : DEFAULT_NEW_TAB_PREFERENCES.showFrequentSites,
    backgroundDim: boundedNumber(
      record.backgroundDim,
      DEFAULT_NEW_TAB_PREFERENCES.backgroundDim,
      0,
      70,
    ),
    backgroundBlur: boundedNumber(
      record.backgroundBlur,
      DEFAULT_NEW_TAB_PREFERENCES.backgroundBlur,
      0,
      12,
    ),
    iconVerticalPosition:
      typeof record.iconVerticalPosition === "number"
        ? boundedNumber(
            record.iconVerticalPosition,
            DEFAULT_NEW_TAB_PREFERENCES.iconVerticalPosition,
            MIN_ICON_VERTICAL_POSITION,
            MAX_ICON_VERTICAL_POSITION,
          )
        : typeof record.iconVerticalOffset === "number" &&
            Number.isFinite(record.iconVerticalOffset)
          ? iconVerticalPositionFromOffset(record.iconVerticalOffset)
          : DEFAULT_NEW_TAB_PREFERENCES.iconVerticalPosition,
  };
}

export function parseBrowserProxySettings(
  value: unknown,
): BrowserProxySettings {
  const record = isRecord(value) ? value : {};
  const host =
    typeof record.host === "string" ? record.host.trim().toLowerCase() : "";
  const port = Number(record.port);
  if (
    typeof record.enabled !== "boolean" ||
    !LOCAL_PROXY_HOSTS.has(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return { ...DEFAULT_BROWSER_PROXY_SETTINGS };
  }
  // Saved before the setting existed: on, like the default.
  return {
    enabled: record.enabled,
    host,
    port,
    sshHost: parseSshTarget(record.sshHost),
    // Saved before the choice existed: the in-app client, which was the only one.
    sshClient: parseSshClient(record.sshClient),
    bypassLocalNetwork: record.bypassLocalNetwork !== false,
  };
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    )
      return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Drop the fragment and credential-like query keys from a saved tab URL. */
function scrubSessionUrl(url: URL): string {
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (
      SESSION_SECRET_QUERY_KEYS.has(key.toLowerCase().replaceAll(/[-_]/g, ""))
    )
      url.searchParams.delete(key);
  }
  return url.toString();
}

/**
 * Preserve ordinary URL behavior in restored tabs while dropping common secrets from plaintext
 * session storage. Web pages and local files (and view-source: of either) restore after a restart,
 * like Chrome; about:blank, page-made and internal pages do not (they reopen as a New Tab).
 */
export function normalizeSessionUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const kind = navigableUrlKind(trimmed);
  if (kind === "view-source") {
    const inner = normalizeSessionUrl(trimmed.slice(trimmed.indexOf(":") + 1));
    return inner ? `view-source:${inner}` : null;
  }
  if (kind === "web") {
    const safe = safeHttpUrl(trimmed);
    return safe ? scrubSessionUrl(new URL(safe)) : null;
  }
  if (kind === "file") {
    try {
      const url = new URL(trimmed);
      url.username = "";
      url.password = "";
      return scrubSessionUrl(url);
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeHttpOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Persist only bounded, credential-free web image URLs; data URLs stay transient. */
export function normalizeFaviconUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length > 4_096) return null;
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.href.length > 4_096
    )
      return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Validate a bounded raster/vector image data URL for the private on-disk favicon cache. */
export function normalizeCachedFaviconDataUrl(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil((MAX_CACHED_FAVICON_BYTES * 4) / 3) + 128
  )
    return null;
  const match =
    /^data:(image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml));base64,([A-Za-z\d+/]+={0,2})$/i.exec(
      value,
    );
  if (!match) return null;
  const encoded = match[2]!;
  if (encoded.length % 4 !== 0) return null;
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const byteLength = (encoded.length * 3) / 4 - padding;
  if (byteLength <= 0 || byteLength > MAX_CACHED_FAVICON_BYTES) return null;
  return `data:${match[1]!.toLowerCase()};base64,${encoded}`;
}

export function parseBrowserSiteSettings(
  originInput: unknown,
  value: unknown,
): BrowserSiteSettings | null {
  const origin = normalizeHttpOrigin(originInput);
  if (!origin) return null;
  const record = isRecord(value) ? value : {};
  return {
    origin,
    blockAds: typeof record.blockAds === "boolean" ? record.blockAds : true,
    openPopupsInTabs: record.openPopupsInTabs === true,
    allowMedia: record.allowMedia === true,
    allowGeolocation: record.allowGeolocation === true,
    allowNotifications: record.allowNotifications === true,
    allowClipboardRead: record.allowClipboardRead === true,
    allowOpenExternal: record.allowOpenExternal === true,
  };
}

export function normalizePinnedSites(value: unknown): PinnedSite[] {
  if (!Array.isArray(value)) return [];
  const pinned: PinnedSite[] = [];
  const seen = new Set<string>();
  for (const entry of value.slice(0, MAX_PINNED_SITES * 4)) {
    if (!isRecord(entry)) continue;
    const url = safeHttpUrl(entry.url);
    if (!url || seen.has(url)) continue;
    const parsed = new URL(url);
    const title =
      typeof entry.title === "string" ? entry.title.trim().slice(0, 80) : "";
    const faviconUrl = normalizeFaviconUrl(entry.faviconUrl);
    pinned.push({
      title: title || parsed.hostname,
      url,
      ...(faviconUrl ? { faviconUrl } : {}),
    });
    seen.add(url);
    if (pinned.length >= MAX_PINNED_SITES) break;
  }
  return pinned;
}

export function normalizeBrowserSession(
  urls: readonly string[],
  activeIndex: number,
  pinnedIndexes: readonly number[] = [],
): SavedBrowserSession {
  const indexedUrls = urls.slice(0, MAX_RESTORED_TABS).flatMap((url, index) => {
    if (url === SURFFISH_QUICK_LINKS_URL) return [{ url, index }];
    const safeUrl = normalizeSessionUrl(url);
    return safeUrl ? [{ url: safeUrl, index }] : [];
  });
  if (indexedUrls.length === 0)
    return { urls: [], activeIndex: 0, pinnedIndexes: [] };

  const safeActiveIndex = Number.isInteger(activeIndex) ? activeIndex : 0;
  const normalizedActiveIndex = indexedUrls.findIndex(
    (entry) => entry.index === safeActiveIndex,
  );
  const pinnedIndexSet = new Set(
    pinnedIndexes.filter(
      (index) => Number.isInteger(index) && index >= 0 && index < urls.length,
    ),
  );
  const normalizedPinnedIndexes = indexedUrls.flatMap((entry, index) =>
    pinnedIndexSet.has(entry.index) ? [index] : [],
  );
  return {
    urls: indexedUrls.map((entry) => entry.url),
    activeIndex: normalizedActiveIndex < 0 ? 0 : normalizedActiveIndex,
    pinnedIndexes: normalizedPinnedIndexes,
  };
}

export function parseBrowserSession(value: unknown): SavedBrowserSession {
  if (!isRecord(value)) return { urls: [], activeIndex: 0, pinnedIndexes: [] };
  if (value.version !== 1 || !Array.isArray(value.tabs))
    return { urls: [], activeIndex: 0, pinnedIndexes: [] };
  const activeIndex =
    typeof value.activeIndex === "number" ? value.activeIndex : 0;
  const urls = value.tabs
    .slice(0, MAX_RESTORED_TABS)
    .map((url) => (typeof url === "string" ? url : ""));
  const pinnedIndexes = Array.isArray(value.pinnedTabs)
    ? value.pinnedTabs
        .slice(0, MAX_RESTORED_TABS * 4)
        .filter(
          (index): index is number =>
            typeof index === "number" && Number.isInteger(index),
        )
    : [];
  return normalizeBrowserSession(urls, activeIndex, pinnedIndexes);
}

export function parseBrowserPreferences(value: unknown): BrowserPreferences {
  const defaults: BrowserPreferences = {
    uiFont: DEFAULT_BROWSER_UI_FONT,
    searchEngine: DEFAULT_SEARCH_ENGINE,
    tabSleepMinutes: DEFAULT_TAB_SLEEP_MINUTES,
    newTabPage: DEFAULT_NEW_TAB_PAGE,
    newTabPreferences: { ...DEFAULT_NEW_TAB_PREFERENCES, worldClocks: [] },
    pinnedSites: [],
    sidebarPinnedSites: null,
    newTabPinnedSites: null,
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    siteSettings: {},
    siteZoom: {},
    siteVolume: {},
  };
  if (!isRecord(value) || value.version !== 1) return defaults;

  const siteSettings: Record<string, BrowserSiteSettings> = {};
  if (isRecord(value.siteSettings)) {
    for (const [key, settings] of Object.entries(value.siteSettings).slice(
      0,
      MAX_SAVED_SITE_SETTINGS,
    )) {
      const parsed = parseBrowserSiteSettings(key, settings);
      if (parsed) siteSettings[parsed.origin] = parsed;
    }
  }

  return {
    uiFont: isBrowserUiFont(value.uiFont) ? value.uiFont : defaults.uiFont,
    searchEngine: isSearchEngineId(value.searchEngine)
      ? value.searchEngine
      : defaults.searchEngine,
    tabSleepMinutes: isTabSleepMinutes(value.tabSleepMinutes)
      ? value.tabSleepMinutes
      : defaults.tabSleepMinutes,
    newTabPage:
      value.newTabPage === "search" ||
      value.newTabPage === "bonjourr" ||
      value.newTabPage === "quick-links"
        ? value.newTabPage
        : defaults.newTabPage,
    newTabPreferences: parseNewTabPreferences(value.newTabPreferences),
    pinnedSites: normalizePinnedSites(value.pinnedSites),
    // Missing or null stays null ("not seeded yet"); an array (even empty) is seeded.
    sidebarPinnedSites: Array.isArray(value.sidebarPinnedSites)
      ? normalizePinnedSites(value.sidebarPinnedSites).slice(
          0,
          MAX_PINNED_SITES,
        )
      : null,
    newTabPinnedSites: Array.isArray(value.newTabPinnedSites)
      ? normalizePinnedSites(value.newTabPinnedSites).slice(
          0,
          MAX_NEW_TAB_PINNED_SITES,
        )
      : null,
    sidebarWidth: normalizeSidebarWidth(value.sidebarWidth),
    siteSettings,
    siteZoom: parseSiteZoom(value.siteZoom),
    siteVolume: parseSiteVolumes(value.siteVolume, normalizeHttpOrigin),
  };
}

export function parseSiteZoom(value: unknown): Record<string, number> {
  const siteZoom: Record<string, number> = {};
  if (!isRecord(value)) return siteZoom;
  for (const [key, factor] of Object.entries(value).slice(
    -MAX_SAVED_SITE_ZOOMS,
  )) {
    const origin = normalizeHttpOrigin(key);
    const zoom = normalizeZoomFactor(factor);
    if (origin && zoom !== null && !isDefaultZoom(zoom))
      siteZoom[origin] = zoom;
  }
  return siteZoom;
}
