import type { AppUpdate } from "nsh/updater";

export interface Navigation {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** WebKit's estimated load progress, 0..1. */
  progress?: number;
}

export interface NavItem {
  url: string;
  title: string;
}

export interface Tab extends Navigation {
  id: number;
  // Creation URL and the optional acknowledgment of a WebKit tab request.
  // The prop never changes afterwards; later loads are native commands.
  initial: { url: string; request?: number; private?: boolean };
  private: boolean;
  /** Only web tabs mount a WKWebView. */
  page: "web" | "newtab" | "settings";
  /** Pinned tabs cluster at the start of the strip as icon-only rows. */
  pinned: boolean;
  /** Whether the tab's media is playing (audio indicator). */
  audio: boolean;
  /** Tab-group colour; tabs sharing a colour form one group. */
  groupColor?: string;
  /** The named, collapsible tab group this tab belongs to. */
  groupId?: string;
  /** Memory saver: an idle tab has unloaded its page. */
  sleeping: boolean;
  /** The page process died: the recovery surface covers the tab's page
   *  until it reloads (tab-crash.ts). The bookkeeping behind the auto-reload
   *  cap rides `crashRecords`, which outlives this flag. */
  crashed: boolean;
  /** The wake snapshot: the tab's scroll position and edited form fields
   *  taken when it left the screen, applied on its first finished load
   *  after waking (wake-snapshot.ts's page state). Private tabs' snapshots
   *  stay in memory; the others persist with the session. */
  wakeState?: WakeState;
  /** When the tab was last active (the memory saver's idle clock). */
  lastActiveAt: number;
  /** The space this tab belongs to. */
  spaceId: number;
  /** Popped out to a mini window: hidden from the strip until it returns. */
  mini: boolean;
  /** A hidden prerender: born in `tabs` (so its WebView mounts once and
   *  stays), hidden from every strip, activated on Enter instead of
   *  starting a load. Dropped when the guess changes. */
  prerender: boolean;
  /** Small PNG data URI decoded in this tab's WebKit content world. */
  favicon?: string;
  /** The page is sharing the screen: getDisplayMedia's capture track is
   *  live (the native side's screen-share bridge reports it). */
  screenShare?: boolean;
}

// ---- tab crash bookkeeping (src/shared/tab-crash.ts) ------------------------

/** One tab's crash record: its recent crashes and the frame's own reloads
 *  after them, both pruned to the loop window. */
export interface CrashRecord {
  crashes: number[];
  autoReloads: number[];
}

// ---- wake snapshots (src/shared/wake-snapshot.ts's page state) --------------

/** One edited form field of a wake snapshot, keyed by its name or id. */
export interface WakeField {
  key: string;
  value?: string;
  checked?: boolean;
}

/** A tab's last picture as state: where its page was scrolled and what its
 *  forms held. Taken when the tab leaves the screen, applied on its first
 *  finished load after waking, then dropped. */
export interface WakeState {
  url: string;
  x: number;
  y: number;
  fields: WakeField[];
}

/** One phase of a trackpad swipe gesture (the native side's scroll monitor,
 *  src/preload/mac-trackpad-swipe.ts's gesture half): `begin` when the
 *  intent check accepts the gesture, `progress` while AppKit tracks it,
 *  `end` when the fingers lift — `committed` when the gesture ended as a
 *  swipe, and `peak` the progress it reached (the frame's minimum-commit
 *  check reads it). */
export interface SwipeEvent {
  direction: "back" | "forward";
  phase: "begin" | "progress" | "end";
  progress?: number;
  committed?: boolean;
  peak?: number;
}

export type ShelfPanel =
  "ai" | "notes" | "bookmarks" | "history" | "downloads" | "reading" | "feeds";

export type Theme = "dark" | "light";

export type SearchEngineId = "duckduckgo" | "google" | "bing" | "brave";

export interface Palette {
  ink: string;
  muted: string;
  accent: string;
  rowHover: string;
  rowSelected: string;
  frame: string;
  field: string;
  panel: string;
  card: string;
  hairline: string;
  chromeField: string;
  chromeSelection: string;
  flyout: string;
  /** The tint the glass material takes (`glassEffect`'s `glassTintColor`). */
  glassTint: string;
  /** The elevation shadow under floating surfaces. */
  shadow: string;
}

// ---- persisted library ----------------------------------------------------

export interface Bookmark {
  url: string;
  title: string;
  pinned: boolean;
  folder?: string;
}

export interface PinnedSite {
  url: string;
  title: string;
}

/** A registry entry for an installed extension (Settings → Extensions).
 *  `sourcePath` is what `WebExtensions.load` loads: a folder or ZIP. */
export interface InstalledExtension {
  identifier: string;
  /** The original Firefox listing slug. Updates use the stable GUID. */
  listing?: string;
  name: string;
  version: string;
  sourcePath: string;
  /** Disabled extensions stay in the registry but do not load. */
  enabled?: boolean;
}

/** What `WebExtensions.load` / `.list` report for a loaded extension. */
export interface ExtensionInfo {
  identifier: string;
  name: string;
  version: string;
  permissions: string[];
  hosts: string[];
  update_url?: string;
  icon?: string;
  /** The cache ZIP a store install unpacked into (store installs only). */
  sourcePath?: string;
  manifest_version?: number;
  has_options_page?: boolean;
  has_popup?: boolean;
  /** WKWebExtension compatibility notes from the manifest/permissions. */
  warnings?: string[];
}

export type Store = "firefox" | "chrome";

/** One result of `WebExtensions.checkUpdates`. */
export interface ExtensionUpdateResult {
  identifier: string;
  name: string;
  installed: string;
  latest?: string;
  codebase?: string;
  updateAvailable?: boolean;
  error?: string;
}

export interface HistoryEntry {
  url: string;
  title: string;
  at: number;
}

export interface ReadingItem {
  url: string;
  title: string;
  read: boolean;
  at: number;
}

export interface DownloadItem {
  id: number;
  name: string;
  state: "downloading" | "done" | "failed";
  path: string;
  progress?: number;
}

export interface ArchivedTab {
  url: string;
  title: string;
  page: "web" | "newtab";
  private: boolean;
  pinned: boolean;
  /** Space and group colour at archive time (Electron's MAX is 500). */
  spaceId?: number;
  groupColor?: string;
  /** The wake snapshot (scroll + form fields) captured when the tab
   *  last left the screen, restored on the first load after restore. */
  wakeState?: WakeState;
}

export interface Suggestion {
  kind: "url" | "search" | "tab" | "bookmark" | "history";
  label: string;
  detail: string;
  url: string;
  tabId?: number;
}

export interface AiMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
}

export type AiProvider = "echo" | "openai";

export interface AiSettings {
  provider: AiProvider;
  baseUrl: string;
  model: string;
}

/** Navigation log for Settings → Network: one entry per committed load or
 *  failed provisional navigation, newest last, capped. WKWebView exposes
 *  no per-resource delegate, so this is main-document navigation only —
 *  sub-resource requests, overrides and mocks are not possible here. */
export interface NetworkLogEntry {
  url: string;
  title: string;
  status: "loaded" | "failed";
  at: number;
  error?: string;
}

// Spaces: separate sets of tabs; the strips show the active space's tabs.
export interface Space {
  id: number;
  name: string;
}

// The curated rule list's managed subset: indices switched off in Settings
// drop out of the compiled WKContentRuleList.
export interface AdRule {
  trigger: {
    "url-filter"?: string;
    "load-type"?: string[];
    "unless-load-type"?: string[];
    selector?: string;
    "if-domain"?: string[];
    "unless-domain"?: string[];
  };
  action: { type: string; selector?: string };
}

// Downloaded filter-list subscriptions, parsed to WKContentRuleList rules.
// The parser covers domain, URL and CSS-selector blocks, `@@` exceptions
// and the common `$` options (domain/hostname, third-party, load types);
// scriptlets and redirect/csp options are skipped.
export interface AdRuleSubscription {
  url: string;
  rules: AdRule[];
}

// Feeds: an RSS/Atom reader in the shelf's feeds segment. The feed list
// (url + title) persists; items fetch on add and on demand, and opening
// one marks its link read.
export interface FeedItem {
  title: string;
  link: string;
  summary: string;
  date: string;
}

export interface FeedEntry {
  url: string;
  title: string;
  items: FeedItem[];
  loading?: boolean;
  error?: string;
  lastChecked?: number;
}

// Feed discovery on the current page (Electron's discoverFeedsOnActivePage,
// fetched instead of live-DOM: the HTML is parsed for advertised
// <link rel="alternate"> feeds).
export interface DiscoveredFeed {
  url: string;
  title: string;
}

export interface GlanceTarget {
  url: string;
  request: number;
}

// Tab archive (Electron's shared/tab-archive.ts): unused tabs close into
// the Archived list after a chosen idle period — never pinned, private,
// playing or non-web tabs — and a typed address can switch to an already
// open tab instead of navigating again. Off until the one-time prompt is
// answered.
export type TabArchiveAfter = "off" | "12h" | "24h" | "7d";

export type StartupId = "restore" | "newtab" | "homepage";

export type ClockFormat = "auto" | "12h" | "24h";

// Clock alignment, weight and greeting on the New Tab page.
export type ClockPositionId = "center" | "left" | "right";

// Date line format, AM/PM-only clock (minutes + period, no hour digits)
// and monospaced clock digits on the New Tab page.
export type NewTabDateFormatId = "long" | "short" | "numeric" | "iso";

// User-pinned New Tab tiles (custom quick links), shown before bookmarks.
export interface CustomQuickLink {
  url: string;
  title: string;
}

export type WeatherProviderId =
  "open-meteo" | "metnorway" | "wttrin" | "open-weather";

export type WeatherPositionId = "below" | "corner";

export type WeatherSizeId = "small" | "normal" | "large";

// What a fresh tab (⌘T) opens: the built-in quick-links page, the
// online Bonjourr start page, or the search engine's homepage.
export type NewTabPageId = "quick-links" | "bonjourr" | "search";

// Appearance: the New Tab page's clock size, background theme and font.
export type ClockScaleId =
  "50" | "75" | "100" | "125" | "150" | "175" | "200" | "250";

export type NewTabThemeId = "card" | "dim" | "tint";

export type UiFontId = "system" | "maple-mono";

export type RetentionId = "never" | "30d" | "90d" | "1y";

// The update check (nsh/updater): nsh.json's github source. A development
// run has no source to update from, so it resolves to null — "up to date".
export interface UpdateInfo {
  checking: boolean;
  update: AppUpdate | null;
  error: string;
}

// ---- site routes (Electron's per-site proxy routing) ------------------------
//
// Host → route rules. A Direct site loads without the proxy — the native
// side excludes it from the SOCKS configuration, so it keeps working while
// the kill switch blocks — and everything else uses the SSH proxy. WebKit's
// proxy is store-global and its match is a domain suffix, so an exact-host
// rule also covers its subdomains: Electron's exact/wildcard distinction
// collapses here (the honest ◐ of this port).
export interface SiteRoute {
  pattern: string;
  route: "proxy" | "direct";
}

// ---- toolbar layout (Electron's shared/toolbar-layout.ts) ------------------
//
// Every button the toolbar draws, which side of the band it lives on (the
// structure stays fixed — navigation cluster · address field · action
// cluster), its label and icon. The persisted layout orders each side and
// hides buttons; a hidden button keeps its slot, so showing it again
// restores where it was. Five near-miss buttons cover Electron's Reading
// List / History / Extensions / Downloads / Cast slots with actions the
// frame already has (opening the shelf's matching segment, muting the
// active tab); they stay hidden until the layout shows them. Bookmarking
// lives in the address pill instead, and the frame is dark-only, so
// neither is a toolbar button.

export type ToolbarButtonId =
  | "back"
  | "forward"
  | "reload"
  | "home"
  | "reader"
  | "speak"
  | "screenshot"
  | "reading"
  | "adshield"
  | "mute"
  | "history"
  | "downloads"
  | "shelf"
  | "split"
  | "settings";

export interface ToolbarButtonDef {
  label: string;
  hint: string;
  /** An SF Symbol name for Settings' row; omit it to draw the glyph. */
  icon?: string;
  /** The glyph a Settings row draws when the button has no icon. */
  glyph?: string;
  /** Which side of the address field the button lives on. */
  side: "nav" | "actions";
  /** Only meaningful on a web page (reader / read aloud / screenshot). */
  webOnly?: boolean;
  /** Not drawn until the layout shows it. */
  hiddenByDefault?: boolean;
  /** Electron's `auto` placement: a hidden button that still rides the
   *  band while it matters — a download running or just finished, or a
   *  page playing media. */
  contextual?: "downloads" | "audio";
}

export interface ToolbarLayoutState {
  version: number;
  /** Each side's buttons, left to right. */
  nav: ToolbarButtonId[];
  actions: ToolbarButtonId[];
  /** Buttons off the band; they keep their slot in the order. */
  hidden: ToolbarButtonId[];
}

/** What a toolbar button draws and does right now. The frame builds these
 *  from live state; the layout picks which appear and in which order. */
export interface ToolbarButtonSpec {
  label: string;
  glyph: string;
  icon?: string;
  testID?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onContextMenu?: (event: { pagePosition: { x: number; y: number } }) => void;
}

// ---- search keywords (Electron's shared/search-keywords.ts) ----------------
//
// Custom omnibox keywords / search engines (Chrome's "site search" plus
// DuckDuckGo-style !bangs): `gh surffish` or `surffish !gh` routes to the
// engine's search URL with the query encoded; a bare `!gh` opens its home.

export interface CustomSearchEngine {
  id: string;
  name: string;
  /** Lower-case, no spaces: typed as `keyword query` or `!keyword` anywhere in the query. */
  keyword: string;
  /** https URL with `%s` where the (URL-encoded) query goes. */
  urlTemplate: string;
}

export interface KeywordSearchMatch {
  engine: CustomSearchEngine;
  query: string;
  via: "keyword" | "bang";
  /** Where to go: the template with the query, or the engine's home page for a bare `!bang`. */
  url: string;
}

/** Host -> favicon URL from every open tab that has reported one; the
 *  New Tab tiles and history rows draw their real site icons from it. */
/** A named, coloured, collapsible run of tabs (Electron's
 *  shared/tab-groups.ts). Tabs carry a `groupId`; a group with no tabs
 *  is pruned. Pinned tabs are never grouped. */
export interface TabGroup {
  id: string;
  /** May be empty: the strip then labels it "Blue group". */
  name: string;
  color: string;
  collapsed: boolean;
}

export type StripRow =
  | { kind: "header"; groupId: string; count: number }
  | { kind: "tab"; tab: Tab }
  /** A hairline between the pinned cluster and the tabs behind it. */
  | { kind: "divider" };

export interface WeatherCity {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

// ---- site data & browser import (Settings) ----------------------------------

/** One site's row of the website data store (the native side's answer). */
export interface SiteDataRow {
  host: string;
  cookies: number;
  classes: string[];
}

/** One browser profile the native side found (BrowserImport.sources). */
export interface ImportSource {
  id: string;
  browser: string;
  label: string;
  profile: string;
  hasBookmarks: boolean;
  hasHistory: boolean;
}

/** A bookmark or folder of another browser (BrowserImport.bookmarks). */
export interface ImportedNode {
  title: string;
  url?: string;
  children?: ImportedNode[];
}

/** One imported history entry (BrowserImport.history). */
export interface ImportedHistoryEntry {
  url: string;
  title: string;
  visitedAt: number;
}

/** What the import preview found in a source. */
export interface ImportPreview {
  found: number;
  folders: number;
  duplicates: number;
  skipped: number;
  history: number | null;
  samples: string[];
}
