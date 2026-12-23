import {
  Notifications,
  signal,
  Storage,
  type NotificationPermission,
} from "nsh";
import { SshProxy, WebExtensions, type ProxyStatus } from "surffish-nsh-native";
import type {
  AdRuleSubscription,
  AiMessage,
  AiSettings,
  ArchivedTab,
  Bookmark,
  ClockFormat,
  ClockPositionId,
  ClockScaleId,
  CrashRecord,
  CustomQuickLink,
  CustomSearchEngine,
  DiscoveredFeed,
  DownloadItem,
  FeedEntry,
  GlanceTarget,
  HistoryEntry,
  ImportPreview,
  ImportSource,
  NavItem,
  NetworkLogEntry,
  NewTabDateFormatId,
  NewTabPageId,
  NewTabThemeId,
  PinnedSite,
  ReadingItem,
  RetentionId,
  SearchEngineId,
  SiteDataRow,
  SiteRoute,
  Space,
  StartupId,
  TabArchiveAfter,
  TabGroup,
  Theme,
  ToolbarLayoutState,
  UiFontId,
  UpdateInfo,
  WeatherPositionId,
  WeatherProviderId,
  WeatherSizeId,
} from "./types";
import {
  AD_RULES,
  CLOCK_FORMATS,
  CLOCK_SCALES,
  DEFAULT_AI_SETTINGS,
  DEFAULT_CUSTOM_SEARCH_ENGINES,
  DEFAULT_TOOLBAR_LAYOUT,
  HOME,
  NEW_TAB_THEMES,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  RAIL_PANEL_WIDTH,
  RETENTIONS,
  SHELF_MAX_WIDTH,
  SHELF_MIN_WIDTH,
  SHELF_WIDTH,
  SLEEP_OPTIONS,
  STARTUPS,
  TAB_ARCHIVE_AFTER_OPTIONS,
  TRANSLATION_LANGUAGES,
  UI_FONTS,
  WORLD_CLOCK_DEFAULTS,
  clampWidth,
  cloneToolbarLayout,
  normalizeHttpsExceptions,
  normalizeTabVolume,
  originOf,
  parseCustomSearchEngines,
  parseFeed,
  parseSiteRoutes,
  parseToolbarLayoutState,
  siteRouteSuffix,
} from "./util";

// The editable world-clock list (max 8); restored on the New Tab page.
export const worldClocks =
  signal<{ name: string; tz: string }[]>(WORLD_CLOCK_DEFAULTS);

// Frame transparency: scales the palette's translucent surfaces (the
// shared backdrop, fields, panels) so the desktop shows through more.
// 1 is the shipped look; lower values are progressively see-through.
export const frameOpacity = signal(1);

export const setFrameOpacity = (value: number) => {
  frameOpacity.set(value);
  persist("surffish.frameopacity", value);
};

// Mini-window opacity: the popped-out window's root view renders at this
// opacity, so the desktop shows through a translucent mini window.
export const miniOpacity = signal(1);

export const setMiniOpacity = (value: number) => {
  miniOpacity.set(value);
  persist("surffish.miniopacity", value);
};

// Default page for a freshly opened mini window (Electron's
// MiniWindowSettings defaultUrl). Empty: pop out the current tab.
export const miniDefaultUrl = signal("");

export const setMiniDefaultUrl = (url: string) => {
  miniDefaultUrl.set(url);
  persist("surffish.minidefaulturl", url);
};

// Menu-bar shortcut for toggling a mini window (canonical keymap form,
// e.g. "mod+shift+m"). It fires while Surffish is frontmost; a
// system-wide global shortcut has no NSH API.
export const miniShortcut = signal("mod+shift+m");

export const setMiniShortcut = (shortcut: string) => {
  miniShortcut.set(shortcut);
  persist("surffish.mini.shortcut", shortcut);
};

// The system's Reduce Transparency setting: while it is on, the frame
// renders its translucent surfaces fully opaque.
export const reduceTransparency = signal(false);

export const theme = signal<Theme>("dark");

export const searchEngine = signal<SearchEngineId>("duckduckgo");

export const bookmarks = signal<Bookmark[]>([]);

export const bookmarkFolders = signal<string[]>([]);

export const history = signal<HistoryEntry[]>([]);

export const reading = signal<ReadingItem[]>([]);

export const downloads = signal<DownloadItem[]>([]);

// When the most recent download finished or failed: the Downloads
// button's `auto` placement stays on the toolbar for a minute after.
export const lastDownloadFinishedAt = signal(0);

export const archivedTabs = signal<ArchivedTab[]>([]);

export const aiMessages = signal<AiMessage[]>([]);

export const aiDraft = signal("");

export const aiSettings = signal<AiSettings>({ ...DEFAULT_AI_SETTINGS });

export const setAiSettings = (patch: Partial<AiSettings>) => {
  aiSettings.update((current) => {
    const next = { ...current, ...patch };
    persist("surffish.localai", next);
    return next;
  });
};

export const failedLoads = signal<
  Record<number, { url: string; message: string }>
>({});

export const networkLog = signal<NetworkLogEntry[]>([]);

/** The crash bookkeeping behind the auto-reload cap (tab-crash.ts): it
 *  outlives a tab's `crashed` flag, so a tab that keeps crashing stops being
 *  reloaded on its own once the window fills. */
export const crashRecords = signal<Record<number, CrashRecord>>({});

export const readerTabs = signal<Record<number, boolean>>({});

export const permissionPrompts = signal<
  Record<number, { id: number; host: string; kind: string }[]>
>({});

export const backForward = signal<
  Record<number, { back: NavItem[]; forward: NavItem[] }>
>({});

export const certificates = signal<
  Record<number, { url: string; valid: boolean; chain: string[] }>
>({});

export const certificateOpen = signal(false);

export const bookmarkBar = signal(false);

export const setBookmarkBarEnabled = (enabled: boolean) => {
  bookmarkBar.set(enabled);
  persist("surffish.bookmarkbar", enabled);
};

export const speechTabs = signal<Record<number, boolean>>({});

// Read-aloud voice ("" = the system's default) and rate (× the 175 wpm
// default), plus the system's voice list for the picker.
export const speechVoice = signal("");

export const speechRate = signal(1);

export const speechVoicesList = signal<
  { identifier: string; name: string; language: string }[]
>([]);

export const setSpeechVoice = (identifier: string) => {
  speechVoice.set(identifier);
  persist("surffish.speechvoice", identifier);
};

export const setSpeechRate = (rate: number) => {
  speechRate.set(rate);
  persist("surffish.speechrate", rate);
};

export const railPinned = signal(false);

export const setRailPinned = (enabled: boolean) => {
  railPinned.set(enabled);
  persist("surffish.rail", enabled);
};

export const shelfWidth = signal(SHELF_WIDTH);

export const railPanelWidth = signal(RAIL_PANEL_WIDTH);

let nextSpaceId = 2;

export const spaces = signal<Space[]>([{ id: 1, name: "Space 1" }]);

export const activeSpaceId = signal(1);

// Last selected tab id per space, restored when switching back.
export const spaceSelections = signal<Record<number, number>>({});

let shelfResizeDrag: { x: number; width: number } | null = null;

/** True while the shelf's edge is being dragged: the resize indicator
 *  lights up for it (and for the hover that starts it). */
export const shelfResizing = signal(false);

let railResizeDrag: { x: number; width: number } | null = null;

// Drag the shelf's width from the pointer's page x: dragging left widens
// (its edge is on the left). The drag's anchor is the first move after a
// grab; a release clears it.
export const shelfResizeFrom = (x: number) => {
  if (!shelfResizeDrag) {
    shelfResizeDrag = { x, width: shelfWidth() };
    shelfResizing.set(true);
    return;
  }
  const next = clampWidth(
    shelfResizeDrag.width + (shelfResizeDrag.x - x),
    SHELF_MIN_WIDTH,
    SHELF_MAX_WIDTH,
  );
  shelfWidth.set(next);
  persist("surffish.shelfwidth", next);
};

// The rail panel's edge is on the right: dragging right widens.
export const railResizeFrom = (x: number) => {
  if (!railResizeDrag) {
    railResizeDrag = { x, width: railPanelWidth() };
    return;
  }
  const next = clampWidth(
    railResizeDrag.width + (x - railResizeDrag.x),
    RAIL_MIN_WIDTH,
    RAIL_MAX_WIDTH,
  );
  railPanelWidth.set(next);
  persist("surffish.railwidth", next);
};

export const pinnedSites = signal<PinnedSite[]>([]);

// Per-origin ad-block exceptions: origin -> blocking off for that site.
export const adExceptions = signal<Record<string, boolean>>({});

export const disabledRules = signal<number[]>([]);

// User-added block rules: a bare domain (blocked on its own pages) or any
// URL-filter substring, compiled into the same WKContentRuleList.
export const customAdRules = signal<string[]>([]);

export const adSubscriptions = signal<AdRuleSubscription[]>([]);

// Bumped whenever a subscription's parsed rules land, so the frame
// recompiles the live WKContentRuleList.
export const adSubscriptionsVersion = signal(0);

export const subscriptionChecks = new Map<string, number>();

// Whether Surffish opens the system's http/https links (native check).
export const defaultBrowserState = signal<boolean | null>(null);

// Where the last library export landed (native writes the JSON file).
export const exportedLibrary = signal<string | null>(null);

// The page behind Settings' own storage estimate (navigator.storage.
// estimate on that page; null: unknown). The site-data row shows it for
// its host, as Electron does for the page it opened Settings from.
export const siteStorage = signal<{
  host: string;
  bytes: number | null;
} | null>(null);

// Storage estimates collected from every live tab on the full poll sweep,
// keyed by host, so site-data rows show a figure for hosts whose page is
// not the one behind Settings.
export const siteStorageByHost = signal<Record<string, number | null>>({});

// Settings → Privacy: the website data store's per-site records. The list
// lives in WebKit, not in Storage — it is read when the panel opens and
// after every clear, never cached across them. (Module level, like the
// keychain and update state, whose promise callbacks write them; the rows
// read them in their JSX, where NSH tracks the subscription.)
export const siteDataSites = signal<SiteDataRow[] | null>(null);

export const siteDataMessage = signal("");

// Settings → General: the browser import's panel state, likewise.
export const importOpen = signal(false);

export const importSources = signal<ImportSource[] | null>(null);

export const importSelected = signal("");

export const importWithBookmarks = signal(true);

export const importWithHistory = signal(false);

export const importBusy = signal(false);

export const importPreview = signal<ImportPreview | null>(null);

export const importMessage = signal("");

// Page watchers: watched url → its last digest (null: not recorded yet).
export const watchers = signal<Record<string, string | null>>({});

// Paused watchers are not polled (live or closed); Check now still runs.
export const watcherPaused = signal<Record<string, boolean>>({});

export const setWatcherPaused = (url: string, paused: boolean) => {
  watcherPaused.update((current) => ({ ...current, [url]: paused }));
  persist("surffish.watcherpaused", watcherPaused());
};

// Recent digests per watched URL, newest last (cap 3), for the history
// shown in Settings → General.
export const watcherHistory = signal<
  Record<string, { digests: string[]; lastChanged: number }>
>({});

// Per-tab mute (the Cast half): the recorded state of the active page's
// media; a navigation resets it (the new page's media starts unmuted).
export const mutedTabs = signal<Record<number, boolean>>({});

// Per-tab volume (Electron's shared/tab-volume.ts): the page plays at
// page volume × this factor, applied in-page by the native volume
// script. Levels are remembered per origin, most recent last, capped
// at 200; 100% is not stored.
export const tabVolumes = signal<Record<number, number>>({});

export const savedSiteVolumes = signal<Record<string, number>>({});

export const tabVolumeOrigins = signal<Record<number, string | null>>({});

// Watched pages with no live tab are checked by fetching the document
// (plain HTML digest: title + length), at most once a minute.
export const closedWatcherChecks = new Map<string, number>();

// ---- page fullscreen + external apps + trackpad swipes ---------------------

// Per-tab HTML5 fullscreen (src/shared/page-fullscreen.ts): the native
// side reports the WKWebView's fullscreen flips, and the frame tracks the
// active page's — an expanded video's chrome step-aside.
export const fullscreenTabs = signal<Record<number, boolean>>({});

// Per-site answers to "open external apps" (Electron's per-site
// "Open external apps" switch): origin -> allowed. A site that has not
// answered yet asks; its answer persists.
export const externalApps = signal<Record<string, boolean>>({});

// The pending ask: a non-page-safe scheme from a site without an answer.
export const externalAsk = signal<{
  tabId: number;
  origin: string;
  host: string;
  url: string;
} | null>(null);

export const setExternalAppChoice = (
  origin: string,
  allowed: boolean,
): void => {
  externalApps.update((current) => {
    const next = { ...current, [origin]: allowed };
    persist("surffish.externalapps", next);
    return next;
  });
};

// The pending screen-share ask: a page's getDisplayMedia request waiting
// for the frame's Allow/Deny (Electron's per-prompt consent — the native
// side's wrapper reports the ask, and the system picker, not this bar,
// picks the source, as Electron's does on macOS 15+).
export const screenShareAsk = signal<{
  tabId: number;
  id: number;
  host: string;
} | null>(null);

// The swipe hint: the edge badge shown while a trackpad swipe runs
// (src/preload/mac-trackpad-swipe.ts's presentation half), and the count
// of committed swipe navigations (the diagnostics line).
export const swipeHint = signal<{
  tabId: number;
  direction: "back" | "forward";
  progress: number;
  /** The gesture ended: the page eases back to rest (or settles as a
   *  committed swipe's navigation loads) instead of snapping. */
  settling?: boolean;
} | null>(null);

export const swipeCommits = signal(0);

export const feeds = signal<FeedEntry[]>([]);

export const readLinks = signal<Record<string, number>>({});

export const feedDraft = signal("");

// Per-feed refresh interval in minutes (default 60); the poll tick refreshes
// feeds whose interval has elapsed since their last check.
export const feedIntervals = signal<Record<string, number>>({});

export const setFeedInterval = (url: string, minutes: number) => {
  feedIntervals.update((current) => ({ ...current, [url]: minutes }));
  persist("surffish.feedintervals", feedIntervals());
};

// Paused feeds keep their items but are skipped by the poll tick.
export const feedPaused = signal<Record<string, boolean>>({});

export const setFeedPaused = (url: string, paused: boolean) => {
  feedPaused.update((current) => ({ ...current, [url]: paused }));
  persist("surffish.feedpaused", feedPaused());
};

export const persistFeeds = (): void =>
  persist(
    "surffish.feeds",
    feeds().map((feed) => ({ url: feed.url, title: feed.title })),
  );

export const refreshFeed = (url: string): void => {
  feeds.update((current) =>
    current.map((feed) =>
      feed.url === url
        ? { ...feed, loading: true, error: undefined, lastChecked: Date.now() }
        : feed,
    ),
  );
  void fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    })
    .then((xml) => {
      const parsed = parseFeed(xml);
      const previous = feeds().find((feed) => feed.url === url);
      feeds.update((current) =>
        current.map((feed) =>
          feed.url === url
            ? {
                ...feed,
                title: feed.title || parsed.title,
                items: parsed.items,
                loading: false,
              }
            : feed,
        ),
      );
      persistFeeds();
      // New items (unseen links on a previously loaded feed) notify.
      if (previous && previous.items.length > 0) {
        const known = new Set(previous.items.map((item) => item.link));
        const fresh = parsed.items.filter(
          (item) => item.link && !known.has(item.link),
        );
        if (fresh.length > 0) {
          void Notifications.show({
            id: `feed:${url}`,
            title: parsed.title || url,
            body: `${fresh.length} new ${fresh.length === 1 ? "item" : "items"}`,
          }).catch(() => undefined);
        }
      }
    })
    .catch((error: unknown) => {
      feeds.update((current) =>
        current.map((feed) =>
          feed.url === url
            ? {
                ...feed,
                loading: false,
                error: error instanceof Error ? error.message : "Fetch failed",
              }
            : feed,
        ),
      );
    });
};

export const discoveredFeeds = signal<DiscoveredFeed[]>([]);

export const discoveringFeeds = signal(false);

// Only status crosses the native bridge. The session ends when the app quits.
export const quickUnlockArmed = signal(false);

export const quickUnlockBusy = signal(false);

export const quickUnlockStatus = signal("");

export const forgetQuickUnlock = () => {
  WebExtensions.forgetBramble();
  quickUnlockArmed.set(false);
  quickUnlockStatus.set("");
};

export const quickUnlockEnabled = signal(true);

export const setQuickUnlockEnabled = (enabled: boolean) => {
  if (!enabled) forgetQuickUnlock();
  quickUnlockEnabled.set(enabled);
  persist("surffish.quickunlock.enabled", enabled);
};

export const quickUnlockBiometryOnly = signal(true);

export const setQuickUnlockBiometryOnly = (enabled: boolean) => {
  forgetQuickUnlock();
  quickUnlockBiometryOnly.set(enabled);
  persist("surffish.quickunlock.biometryonly", enabled);
};

// Glance: new-window link requests open in a floating sheet over the
// current tab instead of a real tab; one sheet at a time.
export const glanceEnabled = signal(true);

export const setGlanceEnabled = (enabled: boolean) => {
  glanceEnabled.set(enabled);
  persist("surffish.glance", enabled);
};

export const glanceTarget = signal<GlanceTarget | null>(null);

// The active pane's share of the split width (0.25–0.75), dragged via the
// divider between the panes and persisted.
export const splitRatio = signal(0.5);

export const sleepMinutes = signal(0);

export const setSleepMinutes = (minutes: number) => {
  sleepMinutes.set(minutes);
  persist("surffish.tabsleep", minutes);
};

export const tabArchiveAfter = signal<TabArchiveAfter>("off");

export const tabArchivePrompted = signal(false);

export const switchToOpenTab = signal(false);

export const setTabArchiveSettings = (patch: {
  after?: TabArchiveAfter;
  prompted?: boolean;
  switchToOpen?: boolean;
}) => {
  if (patch.after !== undefined) tabArchiveAfter.set(patch.after);
  if (patch.prompted !== undefined) tabArchivePrompted.set(patch.prompted);
  if (patch.switchToOpen !== undefined) switchToOpenTab.set(patch.switchToOpen);
  persist("surffish.tabarchive", {
    after: tabArchiveAfter(),
    prompted: tabArchivePrompted(),
    switch: switchToOpenTab(),
  });
};

export const homepage = signal(HOME);

export const startup = signal<StartupId>("restore");

export const setHomepage = (url: string) => {
  homepage.set(url);
  persist("surffish.homepage", url);
};

export const setStartup = (id: StartupId) => {
  startup.set(id);
  persist("surffish.startup", id);
};

export const clockFormat = signal<ClockFormat>("24h");

export const newTabSeconds = signal(false);

export const newTabHideClock = signal(false);

export const newTabHideDate = signal(false);

export const newTabClockPosition = signal<ClockPositionId>("center");

export const newTabClockWeight = signal("200");

export const newTabGreeting = signal(false);

export const setNewTabClockPosition = (id: ClockPositionId) => {
  newTabClockPosition.set(id);
  persist("surffish.newtab.clockposition", id);
};

export const setNewTabClockWeight = (weight: string) => {
  newTabClockWeight.set(weight);
  persist("surffish.newtab.clockweight", weight);
};

export const setNewTabGreeting = (enabled: boolean) => {
  newTabGreeting.set(enabled);
  persist("surffish.newtab.greeting", enabled);
};

export const newTabDateFormat = signal<NewTabDateFormatId>("long");

export const newTabAmPmOnly = signal(false);

// Hide the AM/PM suffix on a 12-hour clock (Electron's "Show AM/PM").
export const newTabShowAmPm = signal(true);

export const setNewTabShowAmPm = (enabled: boolean) => {
  newTabShowAmPm.set(enabled);
  persist("surffish.newtab.showampm", enabled);
};

export const newTabMonoDigits = signal(true);

export const setNewTabDateFormat = (id: NewTabDateFormatId) => {
  newTabDateFormat.set(id);
  persist("surffish.newtab.dateformat", id);
};

export const setNewTabAmPmOnly = (enabled: boolean) => {
  newTabAmPmOnly.set(enabled);
  persist("surffish.newtab.ampmonly", enabled);
};

export const setNewTabMonoDigits = (enabled: boolean) => {
  newTabMonoDigits.set(enabled);
  persist("surffish.newtab.mono", enabled);
};

export const customQuickLinks = signal<CustomQuickLink[]>([]);

// Photo dimming on the New Tab page (0 = none, 0.6 = darkest).
export const newTabPhotoDim = signal(0.3);

export const setNewTabPhotoDim = (dim: number) => {
  newTabPhotoDim.set(dim);
  persist("surffish.newtab.photodim", dim);
};

// Photo blur on the New Tab page, in points (0 = sharp). Applied as a
// backdrop blur on the dim overlay, so the photo behind it softens.
export const newTabPhotoBlur = signal(0);

export const setNewTabPhotoBlur = (blur: number) => {
  newTabPhotoBlur.set(blur);
  persist("surffish.newtab.photoblur", blur);
};

// Primary time zone for the New Tab clock ("local" = the system zone) and
// whether world clocks show their offset from local time.
export const newTabPrimaryTz = signal("local");

export const newTabShowOffsets = signal(false);

// World clocks can show their difference from local time ("+5h").
export const newTabShowDifferences = signal(false);

export const setNewTabShowDifferences = (enabled: boolean) => {
  newTabShowDifferences.set(enabled);
  persist("surffish.newtab.showdifferences", enabled);
};

export const setNewTabPrimaryTz = (tz: string) => {
  newTabPrimaryTz.set(tz);
  persist("surffish.newtab.primarytz", tz);
};

export const setNewTabShowOffsets = (enabled: boolean) => {
  newTabShowOffsets.set(enabled);
  persist("surffish.newtab.showoffsets", enabled);
};

// Tile controls: labels, most-visited, icon size, links per row, and the
// column's vertical position on the page.
export const newTabShowLabels = signal(false);

export const newTabShowMostVisited = signal(true);

export const newTabIconSize = signal(40);

export const newTabLinksPerRow = signal(8);

export const newTabWeatherProvider = signal<WeatherProviderId>("open-meteo");

export const setNewTabWeatherProvider = (provider: WeatherProviderId) => {
  newTabWeatherProvider.set(provider);
  persist("surffish.newtab.weatherprovider", provider);
};

// How many days the New Tab forecast shows (2–7).
export const newTabForecastDays = signal(4);

export const setNewTabForecastDays = (days: number) => {
  newTabForecastDays.set(days);
  persist("surffish.newtab.forecastdays", days);
};

export const newTabWeatherPosition = signal<WeatherPositionId>("below");

export const setNewTabWeatherPosition = (position: WeatherPositionId) => {
  newTabWeatherPosition.set(position);
  persist("surffish.newtab.weatherposition", position);
};

export const newTabWeatherSize = signal<WeatherSizeId>("normal");

export const setNewTabWeatherSize = (size: WeatherSizeId) => {
  newTabWeatherSize.set(size);
  persist("surffish.newtab.weathersize", size);
};

export const newTabWeatherEnabled = signal(true);

export const newTabWeatherUnits = signal<"c" | "f">("c");

export const setNewTabWeatherEnabled = (enabled: boolean) => {
  newTabWeatherEnabled.set(enabled);
  persist("surffish.newtab.weatherenabled", enabled);
};

export const setNewTabWeatherUnits = (units: "c" | "f") => {
  newTabWeatherUnits.set(units);
  persist("surffish.newtab.weatherunits", units);
};

export const newTabVerticalPosition = signal(75);

export const setNewTabHideClock = (enabled: boolean) => {
  newTabHideClock.set(enabled);
  persist("surffish.newtab.hideclock", enabled);
};

export const setNewTabHideDate = (enabled: boolean) => {
  newTabHideDate.set(enabled);
  persist("surffish.newtab.hidedate", enabled);
};

export const setNewTabSeconds = (enabled: boolean) => {
  newTabSeconds.set(enabled);
  persist("surffish.newtab.seconds", enabled);
};

export const setNewTabShowLabels = (enabled: boolean) => {
  newTabShowLabels.set(enabled);
  persist("surffish.newtab.showlabels", enabled);
};

export const setNewTabShowMostVisited = (enabled: boolean) => {
  newTabShowMostVisited.set(enabled);
  persist("surffish.newtab.showmostvisited", enabled);
};

export const setNewTabIconSize = (size: number) => {
  newTabIconSize.set(size);
  persist("surffish.newtab.iconsize", size);
};

export const setNewTabLinksPerRow = (count: number) => {
  newTabLinksPerRow.set(count);
  persist("surffish.newtab.linksperrow", count);
};

export const newTabPage = signal<NewTabPageId>("quick-links");

export const setNewTabPage = (id: NewTabPageId) => {
  newTabPage.set(id);
  persist("surffish.newtabpage", id);
};

// Clock vertical position, independent of the search/tiles column:
// the clock block moves within the free space above the column.
// Electron's default is 0 (top).
export const newTabClockVerticalPosition = signal(25);

export const setNewTabClockVerticalPosition = (percent: number) => {
  newTabClockVerticalPosition.set(Math.min(100, Math.max(0, percent)));
  persist("surffish.newtab.clockverticalposition", percent);
};

export const setNewTabVerticalPosition = (percent: number) => {
  const clamped = Math.min(100, Math.max(0, percent));
  newTabVerticalPosition.set(clamped);
  persist("surffish.newtab.verticalposition", clamped);
};

// Speculative origin warm-up while typing (src/shared/preconnect.ts):
// default on, persisted.
export const preconnectEnabled = signal(true);

// An OpenWeather API key switches New Tab weather from Open-Meteo to
// OpenWeather (Electron's provider); empty keeps Open-Meteo.
export const openWeatherKey = signal("");

export const setOpenWeatherKey = (key: string) => {
  openWeatherKey.set(key);
  persist("surffish.openweatherkey", key);
};

export const setClockFormat = (id: ClockFormat) => {
  clockFormat.set(id);
  persist("surffish.clockformat", id);
};

export const translationTarget = signal("en");

export const setTranslationTarget = (code: string) => {
  translationTarget.set(code);
  persist("surffish.translate", code);
};

export const clockScale = signal<ClockScaleId>("100");

export const setClockScale = (id: ClockScaleId) => {
  clockScale.set(id);
  persist("surffish.clockscale", id);
};

export const newTabTheme = signal<NewTabThemeId>("card");

export const setNewTabTheme = (id: NewTabThemeId) => {
  newTabTheme.set(id);
  persist("surffish.newtabtheme", id);
};

export const uiFont = signal<UiFontId>("system");

export const setUiFont = (id: UiFontId) => {
  uiFont.set(id);
  persist("surffish.uifont", id);
};

export const overviewOpen = signal(false);

export const overviewQuery = signal("");

export const notes = signal("");

export const findOpen = signal(false);

export const findQuery = signal("");

export const findResult = signal<{ count: number; index: number }>({
  count: 0,
  index: -1,
});

// Per-pane find results, so split view can search both panes at once.
export const findResults = signal<
  Record<number, { count: number; index: number }>
>({});

export const paletteOpen = signal(false);

export const commandPaletteEnabled = signal(true);

export const setCommandPaletteEnabled = (enabled: boolean) => {
  commandPaletteEnabled.set(enabled);
  if (!enabled) paletteOpen.set(false);
  persist("surffish.commandpalette", enabled);
};

export const paletteQuery = signal("");

export const paletteIndex = signal(0);

// Entrance transitions: an overlay mounts hidden and flips visible a frame
// later, so its opacity/scale transition plays instead of snapping. One flip
// serves every overlay — they animate together when they share a screen.
export const entranceFlip = signal(0);

export const zoomByOrigin = signal<Record<string, number>>({});

export const retention = signal<RetentionId>("never");

// The app's notification permission (NSH's Notifications module); pages'
// Notification API rides the same system permission.
export const notificationPermission = signal<NotificationPermission>("default");

export const updateInfo = signal<UpdateInfo>({
  checking: false,
  update: null,
  error: "",
});

// The update channel: "beta" checks the package's declared `beta`
// channel manifest instead of the default source. Channels need a
// signing publicKey in nsh.json, which a maintainer adds with the first
// beta manifest; until then a beta check rejects and falls back to the
// default source, so the toggle is safe to ship first.
export const updateChannel = signal<"stable" | "beta">("stable");

export const setUpdateChannel = (channel: "stable" | "beta") => {
  updateChannel.set(channel);
  persist("surffish.updatechannel", channel);
};

export const autoUpdateChecksEnabled = signal(true);

export const setAutoUpdateChecksEnabled = (enabled: boolean) => {
  autoUpdateChecksEnabled.set(enabled);
  persist("surffish.autoupdatechecks", enabled);
};

export const notifiedUpdateKeys = new Set<string>();

export const dismissedUpdateKeys = signal<string[]>([]);

// ---- the SSH tunnel's state, the kill switch and the site routes ------------
//
// The frame owns these; the native side holds the tunnel (Electron's
// proxy-kill-switch.ts's job: while the kill switch is on, a tunnel that
// drops keeps its proxy configuration in force, so requests fail instead of
// leaking direct — and a site route's Direct host bypasses the proxy, as
// Electron's per-site Direct rules keep working while it blocks).
export const sshTarget = signal(SshProxy.defaultTarget());

export const sshPort = signal("1080");

// Last proxy probe result (Settings → Connection "Test connection").
export const proxyTestResult = signal<string | null>(null);

export const sshLan = signal(false);

export const sshReconnect = signal(false);

export const sshInputError = signal("");

export const awaitingStartupProxy = signal(true);

export const setSshReconnect = (enabled: boolean): void => {
  sshReconnect.set(enabled);
  persist("surffish.sshreconnect", enabled);
};

export const sshStatus = signal<ProxyStatus>(SshProxy.status());

export const proxyKill = signal(false);

export const setProxyKillEnabled = (enabled: boolean): void => {
  proxyKill.set(enabled);
  persist("surffish.proxykill", enabled);
  SshProxy.setKillSwitch(enabled);
};

// The banner's Retry: bring the tunnel up now. Electron's Retry probes
// immediately; the PoC's supervisor already retries on its own, so Retry
// restarts the tunnel instead — a reconnected supervisor resumes traffic
// the same way Electron's first good probe does.
export const proxyRetryPending = signal(false);

export const startSshTunnel = (remember = false): void => {
  sshInputError.set("");
  try {
    SshProxy.start(sshTarget(), sshPort(), sshLan());
    sshStatus.set(SshProxy.status());
    if (remember) setSshReconnect(true);
  } catch (error) {
    sshInputError.set(error instanceof Error ? error.message : String(error));
  }
};

export const siteRoutes = signal<SiteRoute[]>([]);

/** The Direct hosts to the native side: they bypass the proxy. */
const applySiteRouteExclusions = (): void => {
  const hosts = [
    ...new Set(
      siteRoutes()
        .filter((rule) => rule.route === "direct")
        .map((rule) => siteRouteSuffix(rule.pattern)),
    ),
  ];
  SshProxy.setRouteExclusions(JSON.stringify(hosts));
};

export const setSiteRoutes = (rules: SiteRoute[]): void => {
  siteRoutes.set(rules);
  persist("surffish.siteroutes", rules);
  applySiteRouteExclusions();
};

export function pruneHistory(entries: HistoryEntry[]): HistoryEntry[] {
  const ms = RETENTIONS[retention()];
  if (!ms) return entries;
  const cutoff = Date.now() - ms;
  return entries.filter((entry) => entry.at >= cutoff);
}

export function persist(key: string, value: unknown): void {
  void Storage.setItem(key, JSON.stringify(value)).catch(() => undefined);
}

/** Coerces a persisted flag back to a boolean. `persist` JSON-encodes and
 *  older profiles stored `String(flag)`, which decodes to the string
 *  "true"/"false" — both shapes mean the same thing. */
export function decodeFlag(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === "boolean") return raw;
  if (raw === "true" || raw === 1) return true;
  if (raw === "false" || raw === 0) return false;
  return fallback;
}

/** The number twin of `decodeFlag`: legacy `String(number)` profiles and
 *  plain numbers both mean the same thing. */
export function decodeNumber(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim().length > 0) {
    const value = Number(raw);
    if (Number.isFinite(value)) return value;
  }
  return fallback;
}

export async function hydrate(): Promise<void> {
  const [
    themeRaw,
    searchRaw,
    bookmarksRaw,
    bookmarkFoldersRaw,
    historyRaw,
    notesRaw,
    readingRaw,
    archivedRaw,
    aiSettingsRaw,
    zoomRaw,
    retentionRaw,
    bookmarkBarRaw,
    railRaw,
    frameLayoutRaw,
    widePinnedRaw,
    wideWidthRaw,
    pinnedSitesRaw,
    adExceptionsRaw,
    homepageRaw,
    startupRaw,
    clockFormatRaw,
    translationRaw,
    clockScaleRaw,
    newTabThemeRaw,
    uiFontRaw,
    adRulesRaw,
    customAdRulesRaw,
    adSubscriptionsRaw,
    faviconsRaw,
    shelfWidthRaw,
    railWidthRaw,
    glanceRaw,
    sleepRaw,
    siteVolumesRaw,
    spacesRaw,
    spaceRaw,
    spaceSelectionsRaw,
    watchersRaw,
    watcherHistoryRaw,
    feedsRaw,
    feedReadRaw,
    feedIntervalsRaw,
    feedPausedRaw,
    watcherPausedRaw,
    quickUnlockEnabledRaw,
    quickUnlockBiometryOnlyRaw,
    keywordsRaw,
    httpsOnlyRaw,
    httpsExceptionsRaw,
    toolbarRaw,
    externalAppsRaw,
    proxyKillRaw,
    siteRoutesRaw,
    preconnectRaw,
    speechVoiceRaw,
    speechRateRaw,
    frameOpacityRaw,
    miniOpacityRaw,
    miniDefaultUrlRaw,
    miniShortcutRaw,
    newTabPageRaw,
    openWeatherKeyRaw,
    cfRewriteRaw,
    tabArchiveRaw,
    splitRatioRaw,
    updateChannelRaw,
    blockingRaw,
    sshTargetRaw,
    sshPortRaw,
    sshLanRaw,
    sshReconnectRaw,
    tabGroupsRaw,
    commandPaletteRaw,
  ] = await Promise.all([
    Storage.getItem("surffish.theme"),
    Storage.getItem("surffish.search"),
    Storage.getItem("surffish.bookmarks"),
    Storage.getItem("surffish.bookmarkfolders"),
    Storage.getItem("surffish.history"),
    Storage.getItem("surffish.notes"),
    Storage.getItem("surffish.reading"),
    Storage.getItem("surffish.archived"),
    Storage.getItem("surffish.localai"),
    Storage.getItem("surffish.zoom"),
    Storage.getItem("surffish.retention"),
    Storage.getItem("surffish.bookmarkbar"),
    Storage.getItem("surffish.rail"),
    Storage.getItem("surffish.framelayout"),
    Storage.getItem("surffish.widepinned"),
    Storage.getItem("surffish.widewidth"),
    Storage.getItem("surffish.pinnedsites"),
    Storage.getItem("surffish.adexceptions"),
    Storage.getItem("surffish.homepage"),
    Storage.getItem("surffish.startup"),
    Storage.getItem("surffish.clockformat"),
    Storage.getItem("surffish.translate"),
    Storage.getItem("surffish.clockscale"),
    Storage.getItem("surffish.newtabtheme"),
    Storage.getItem("surffish.uifont"),
    Storage.getItem("surffish.adrules"),
    Storage.getItem("surffish.customadrules"),
    Storage.getItem("surffish.adsubscriptions"),
    Storage.getItem("surffish.favicons"),
    Storage.getItem("surffish.shelfwidth"),
    Storage.getItem("surffish.railwidth"),
    Storage.getItem("surffish.glance"),
    Storage.getItem("surffish.tabsleep"),
    Storage.getItem("surffish.sitevolumes"),
    Storage.getItem("surffish.spaces"),
    Storage.getItem("surffish.space"),
    Storage.getItem("surffish.spaceselections"),
    Storage.getItem("surffish.watchers"),
    Storage.getItem("surffish.watcherhistory"),
    Storage.getItem("surffish.feeds"),
    Storage.getItem("surffish.feedread"),
    Storage.getItem("surffish.feedintervals"),
    Storage.getItem("surffish.feedpaused"),
    Storage.getItem("surffish.watcherpaused"),
    Storage.getItem("surffish.quickunlock.enabled"),
    Storage.getItem("surffish.quickunlock.biometryonly"),
    Storage.getItem("surffish.keywords"),
    Storage.getItem("surffish.httpsonly"),
    Storage.getItem("surffish.httpsexceptions"),
    Storage.getItem("surffish.toolbar"),
    Storage.getItem("surffish.externalapps"),
    Storage.getItem("surffish.proxykill"),
    Storage.getItem("surffish.siteroutes"),
    Storage.getItem("surffish.preconnect"),
    Storage.getItem("surffish.speechvoice"),
    Storage.getItem("surffish.speechrate"),
    Storage.getItem("surffish.frameopacity"),
    Storage.getItem("surffish.miniopacity"),
    Storage.getItem("surffish.minidefaulturl"),
    Storage.getItem("surffish.mini.shortcut"),
    Storage.getItem("surffish.newtabpage"),
    Storage.getItem("surffish.openweatherkey"),
    Storage.getItem("surffish.cfrewrite"),
    Storage.getItem("surffish.tabarchive"),
    Storage.getItem("surffish.splitratio"),
    Storage.getItem("surffish.updatechannel"),
    Storage.getItem("surffish.blocking"),
    Storage.getItem("surffish.sshtarget"),
    Storage.getItem("surffish.sshport"),
    Storage.getItem("surffish.sshlan"),
    Storage.getItem("surffish.sshreconnect"),
    Storage.getItem("surffish.tabgroups"),
    Storage.getItem("surffish.commandpalette"),
  ]);
  const parse = <T>(raw: string | null, fallback: T): T => {
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  // Light mode is disabled: a stored "light" coerces to dark and the
  // correction is persisted, so no load path can resurrect it.
  const storedTheme = parse<Theme>(themeRaw, "dark");
  theme.set("dark");
  if (storedTheme === "light") persist("surffish.theme", "dark");
  searchEngine.set(parse(searchRaw, "duckduckgo"));
  searchKeywords.set(parseCustomSearchEngines(parse(keywordsRaw, null)));
  httpsOnly.set(parse(httpsOnlyRaw, false));
  cloudflareRewrite.set(parse(cfRewriteRaw, false));
  updateChannel.set(parse<"stable" | "beta">(updateChannelRaw, "stable"));
  const savedSplitRatio = parse<number>(splitRatioRaw, 0.5);
  if (savedSplitRatio >= 0.25 && savedSplitRatio <= 0.75) {
    splitRatio.set(savedSplitRatio);
  }
  httpsExceptions.set(normalizeHttpsExceptions(parse(httpsExceptionsRaw, [])));
  retention.set(parse<RetentionId>(retentionRaw, "never"));
  bookmarkBar.set(parse(bookmarkBarRaw, false));
  // Carry over the active sidebar from the short-lived layout preview once.
  const wasWide = parse<string>(frameLayoutRaw, "") === "sidebar";
  railPinned.set(wasWide ? parse(widePinnedRaw, true) : parse(railRaw, false));
  pinnedSites.set(parse(pinnedSitesRaw, []));
  adExceptions.set(parse(adExceptionsRaw, {}));
  externalApps.set(parse(externalAppsRaw, {}));
  toolbarLayout.set(parseToolbarLayoutState(parse(toolbarRaw, null)));
  const storedHomepage = parse<string>(homepageRaw, "");
  homepage.set(storedHomepage.trim() ? storedHomepage : HOME);
  const startupId = parse<StartupId>(startupRaw, "restore");
  startup.set(
    STARTUPS.some((entry) => entry.id === startupId) ? startupId : "restore",
  );
  const clockId = parse<ClockFormat>(clockFormatRaw, "24h");
  clockFormat.set(
    CLOCK_FORMATS.some((entry) => entry.id === clockId) ? clockId : "24h",
  );
  const translateCode = parse<string>(translationRaw, "en");
  translationTarget.set(
    TRANSLATION_LANGUAGES.some((entry) => entry.code === translateCode)
      ? translateCode
      : "en",
  );
  const legacyScale: Record<string, ClockScaleId> = {
    s: "75",
    m: "100",
    l: "150",
  };
  const scaleId = parse<string>(clockScaleRaw, "100");
  clockScale.set(
    CLOCK_SCALES.some((entry) => entry.id === scaleId)
      ? (scaleId as ClockScaleId)
      : (legacyScale[scaleId] ?? "100"),
  );
  const themeId = parse<NewTabThemeId>(newTabThemeRaw, "card");
  newTabTheme.set(
    NEW_TAB_THEMES.some((entry) => entry.id === themeId) ? themeId : "card",
  );
  const fontId = parse<UiFontId>(uiFontRaw, "system");
  uiFont.set(UI_FONTS.some((entry) => entry.id === fontId) ? fontId : "system");
  disabledRules.set(
    parse<number[]>(adRulesRaw, []).filter(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < AD_RULES.length,
    ),
  );
  customAdRules.set(
    parse<string[]>(customAdRulesRaw, []).filter(
      (pattern) => typeof pattern === "string" && pattern.length > 0,
    ),
  );
  adSubscriptions.set(
    parse<AdRuleSubscription[]>(adSubscriptionsRaw, []).filter(
      (entry) => typeof entry.url === "string" && Array.isArray(entry.rules),
    ),
  );
  faviconCache.set(
    Object.fromEntries(
      Object.entries(parse<Record<string, string>>(faviconsRaw, {})).filter(
        ([host, uri]) =>
          typeof host === "string" &&
          typeof uri === "string" &&
          uri.startsWith("data:image/png;base64,"),
      ),
    ),
  );
  tabGroups.set(
    Object.fromEntries(
      Object.entries(parse<Record<string, TabGroup>>(tabGroupsRaw, {})).filter(
        ([id, group]) =>
          typeof id === "string" &&
          typeof group?.color === "string" &&
          typeof group?.collapsed === "boolean",
      ),
    ),
  );
  shelfWidth.set(
    clampWidth(
      parse(shelfWidthRaw, SHELF_WIDTH),
      SHELF_MIN_WIDTH,
      SHELF_MAX_WIDTH,
    ),
  );
  railPanelWidth.set(
    clampWidth(
      parse(wasWide ? wideWidthRaw : railWidthRaw, RAIL_PANEL_WIDTH),
      RAIL_MIN_WIDTH,
      RAIL_MAX_WIDTH,
    ),
  );
  if (frameLayoutRaw != null) {
    const saveRail = wasWide
      ? Promise.all([
          Storage.setItem("surffish.rail", JSON.stringify(railPinned())),
          Storage.setItem(
            "surffish.railwidth",
            JSON.stringify(railPanelWidth()),
          ),
        ])
      : Promise.resolve();
    void saveRail
      .then(() => Storage.removeItem("surffish.framelayout"))
      .then(() =>
        Promise.all([
          Storage.removeItem("surffish.widepinned"),
          Storage.removeItem("surffish.widewidth"),
        ]),
      )
      .catch(() => undefined);
  }
  glanceEnabled.set(parse(glanceRaw, true));
  commandPaletteEnabled.set(decodeFlag(parse(commandPaletteRaw, true), true));
  const storedSshTarget = parse<unknown>(sshTargetRaw, "");
  if (sshTargetRaw !== null)
    sshTarget.set(typeof storedSshTarget === "string" ? storedSshTarget : "");
  const storedSshPort = parse<unknown>(sshPortRaw, "");
  if (sshPortRaw !== null)
    sshPort.set(typeof storedSshPort === "string" ? storedSshPort : "");
  const storedLan = parse<unknown>(sshLanRaw, false);
  sshLan.set(storedLan === true || storedLan === "true");
  if (sshReconnectRaw === null) {
    // First run: a configured launcher target (the SURFFISH_SSH_TARGET
    // default or a stored one) means the proxy is meant to run — enable
    // reconnect once, on the default port if none was saved, never
    // enabling LAN sharing.
    setSshReconnect(
      !!sshTarget().trim() &&
        !sshLan() &&
        /^\d+$/.test(sshPort()) &&
        Number(sshPort()) > 0 &&
        Number(sshPort()) <= 65535,
    );
  } else {
    sshReconnect.set(parse<unknown>(sshReconnectRaw, false) === true);
  }
  savedSiteVolumes.set(
    Object.fromEntries(
      Object.entries(parse<Record<string, number>>(siteVolumesRaw, {}))
        .filter(([origin, level]) => originOf(origin) === origin && level !== 1)
        .map(([origin, level]) => [origin, normalizeTabVolume(level) ?? 1])
        .filter((entry) => entry[1] !== 1)
        .slice(-200),
    ),
  );
  preconnectEnabled.set(decodeFlag(parse(preconnectRaw, true), true));
  speechVoice.set(parse(speechVoiceRaw, ""));
  const loadedOpacity = parse(frameOpacityRaw, 1);
  frameOpacity.set(
    Number.isFinite(loadedOpacity)
      ? Math.min(1, Math.max(0.4, loadedOpacity))
      : 1,
  );
  openWeatherKey.set(parse(openWeatherKeyRaw, ""));
  miniDefaultUrl.set(parse(miniDefaultUrlRaw, ""));
  const newTabPageId = parse<NewTabPageId>(newTabPageRaw, "quick-links");
  if (
    newTabPageId === "quick-links" ||
    newTabPageId === "bonjourr" ||
    newTabPageId === "search"
  )
    newTabPage.set(newTabPageId);
  const storedMiniShortcut = parse<string>(miniShortcutRaw, "");
  if (storedMiniShortcut.trim()) miniShortcut.set(storedMiniShortcut.trim());
  const loadedMiniOpacity = parse(miniOpacityRaw, 1);
  miniOpacity.set(
    Number.isFinite(loadedMiniOpacity)
      ? Math.min(1, Math.max(0.5, loadedMiniOpacity))
      : 1,
  );
  const loadedRate = parse(speechRateRaw, 1);
  speechRate.set(
    Number.isFinite(loadedRate) ? Math.min(2, Math.max(0.5, loadedRate)) : 1,
  );
  // First run: idle tabs sleep after 15 minutes, so a many-tab window
  // does not keep every WebKit page live. An explicit "Off" (persisted
  // as 0) stays off.
  const sleepId = parse<number>(sleepRaw, 15);
  sleepMinutes.set(
    SLEEP_OPTIONS.some((entry) => entry.minutes === sleepId) ? sleepId : 15,
  );
  const loadedArchive = parse<{
    after?: TabArchiveAfter;
    prompted?: boolean;
    switch?: boolean;
  }>(tabArchiveRaw, {});
  tabArchiveAfter.set(
    TAB_ARCHIVE_AFTER_OPTIONS.some((entry) => entry.id === loadedArchive.after)
      ? (loadedArchive.after as TabArchiveAfter)
      : "off",
  );
  tabArchivePrompted.set(loadedArchive.prompted === true);
  switchToOpenTab.set(loadedArchive.switch === true);
  const loadedSpaces = parse<Space[]>(spacesRaw, []);
  if (loadedSpaces.length > 0) {
    spaces.set(loadedSpaces);
    restoreNextSpaceId(loadedSpaces);
    const spaceId = parse<number>(spaceRaw, loadedSpaces[0].id);
    activeSpaceId.set(
      loadedSpaces.some((space) => space.id === spaceId)
        ? spaceId
        : loadedSpaces[0].id,
    );
  }
  spaceSelections.set(parse<Record<number, number>>(spaceSelectionsRaw, {}));
  watchers.set(parse<Record<string, string | null>>(watchersRaw, {}));
  watcherHistory.set(
    parse<Record<string, { digests: string[]; lastChanged: number }>>(
      watcherHistoryRaw,
      {},
    ),
  );
  const loadedFeeds = parse<{ url: string; title: string }[]>(feedsRaw, []);
  feeds.set(
    loadedFeeds.map((feed) => ({
      url: feed.url,
      title: feed.title,
      items: [],
    })),
  );
  readLinks.set(parse<Record<string, number>>(feedReadRaw, {}));
  feedIntervals.set(parse<Record<string, number>>(feedIntervalsRaw, {}));
  feedPaused.set(parse<Record<string, boolean>>(feedPausedRaw, {}));
  watcherPaused.set(parse<Record<string, boolean>>(watcherPausedRaw, {}));
  quickUnlockEnabled.set(decodeFlag(parse(quickUnlockEnabledRaw, true), true));
  quickUnlockBiometryOnly.set(
    decodeFlag(parse(quickUnlockBiometryOnlyRaw, true), true),
  );
  for (const feed of loadedFeeds) refreshFeed(feed.url);
  bookmarks.set(parse(bookmarksRaw, []));
  bookmarkFolders.set(parse(bookmarkFoldersRaw, []));
  history.set(pruneHistory(parse(historyRaw, [])));
  notes.set(parse(notesRaw, ""));
  reading.set(parse<ReadingItem[]>(readingRaw, []));
  archivedTabs.set(parse<ArchivedTab[]>(archivedRaw, []));
  const loadedAi = parse<Partial<AiSettings>>(aiSettingsRaw, {});
  aiSettings.set({
    provider: loadedAi.provider === "openai" ? "openai" : "echo",
    baseUrl: loadedAi.baseUrl || DEFAULT_AI_SETTINGS.baseUrl,
    model: loadedAi.model || "",
  });
  zoomByOrigin.set(parse<Record<string, number>>(zoomRaw, {}));
  // The kill switch and the site routes go to the native side too: the
  // persisted state holds the proxy configuration in force (or excludes the
  // Direct hosts from it) before any tunnel runs.
  proxyKill.set(parse(proxyKillRaw, false));
  SshProxy.setKillSwitch(proxyKill());
  siteRoutes.set(parseSiteRoutes(parse(siteRoutesRaw, [])));
  applySiteRouteExclusions();
  if (
    sshReconnect() &&
    sshTarget().trim() &&
    SshProxy.status().phase === "stopped"
  )
    startSshTunnel();
  awaitingStartupProxy.set(sshStatus().phase === "connecting");
  void Notifications.permission()
    .then((permission) => notificationPermission.set(permission))
    .catch(() => notificationPermission.set("unavailable"));
}

export const toolbarLayout = signal<ToolbarLayoutState>(
  cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT),
);

export const setToolbarLayoutState = (next: ToolbarLayoutState): void => {
  toolbarLayout.set(next);
  persist("surffish.toolbar", next);
};

export const searchKeywords = signal<CustomSearchEngine[]>(
  DEFAULT_CUSTOM_SEARCH_ENGINES.map((engine) => ({ ...engine })),
);

export const httpsOnly = signal(false);

export const httpsExceptions = signal<string[]>([]);

export function setHttpsOnly(enabled: boolean): void {
  httpsOnly.set(enabled);
  persist("surffish.httpsonly", enabled);
}

export const cloudflareRewrite = signal(false);

export function setCloudflareRewrite(enabled: boolean): void {
  cloudflareRewrite.set(enabled);
  persist("surffish.cfrewrite", enabled);
}

// The http:// URL a tab's last upgrade came from: a site that bounces
// straight back to http is a redirect loop, not a site with HTTPS (the
// request gate in Electron does the same within a short window).
export const httpsUpgrades = new Map<number, { httpUrl: string; at: number }>();

export const tabGroups = signal<Record<string, TabGroup>>({});

// Group rename prompt (no native prompt API, so an in-app overlay):
// the header's right-click menu opens it with the current name as draft.
export const renamingGroup = signal<{ id: string; draft: string } | null>(null);

// Persisted favicon cache: host → PNG data URI, so New Tab tiles and the
// rail keep real icons for sites whose tab is closed. Capped so a long
// browsing history cannot grow Storage without bound.
export const faviconCache = signal<Record<string, string>>({});

// A jump request: open Settings at one section (the palette's Diagnostics
// entry and Shift+Esc raise it; the panel reveals and forgets each request).
export const settingsJump = signal<{ section: string; at: number } | null>(
  null,
);

let settingsJumpSeq = 0;

export function endShelfResize(): void {
  shelfResizeDrag = null;
  shelfResizing.set(false);
}

export function endRailResize(): void {
  railResizeDrag = null;
}

export function nextSettingsJumpSequence(): number {
  return ++settingsJumpSeq;
}

export function allocateSpace(): Space {
  const space = { id: nextSpaceId, name: `Space ${nextSpaceId}` };
  nextSpaceId += 1;
  return space;
}

export function restoreNextSpaceId(restoredSpaces: Space[]): void {
  nextSpaceId = Math.max(...restoredSpaces.map((space) => space.id)) + 1;
}
