// Surffish NSH — the PoC's browser frame: a slim seamless chrome (toolbar +
// tab strips + a left rail and a right shelf), one WKWebView per tab (the
// Rust `surffish.tab` component, with the shared WKWebExtensionController and
// ad-block rules behind it), persisted library stores and a Settings surface.
import {
  appInfo,
  Clipboard,
  cleanup,
  computed,
  effect,
  Image,
  keymap,
  mount,
  nativeComponent,
  Notifications,
  openUrl,
  Picker,
  Scroll,
  signal,
  Storage,
  Text,
  View,
  type InputRef,
  type NativeComponentRef,
  type NotificationPermission,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Input, Switch, Tooltip } from "nsh/base";
import {
  Application,
  Menu,
  Window,
  type MenuItem,
  type WindowRef,
} from "nsh/desktop";
import { checkForUpdate, installAndRestart, type AppUpdate } from "nsh/updater";
import {
  SshProxy,
  WebExtensions,
  BrowserImport,
  SiteData,
  type ProxyPhase,
  type ProxyStatus,
} from "surffish-nsh-native";
import adblockRules from "./ext/surffish-nsh-native/adblock.json";
import {
  getQuickLinkBackgroundIndex,
  OFFLINE_NEW_TAB_BACKGROUNDS,
} from "../../src/shared/quick-links-backgrounds";
import forestLake from "./assets/forest-lake.webp";
import brambleDark, { brambleLight } from "./assets/bramble-icon";
import mountainLake from "./assets/tranquil-mountain-lake.webp";

const offlinePhotos = [forestLake, mountainLake];

interface Navigation {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** WebKit's estimated load progress, 0..1. */
  progress?: number;
}

interface NavItem {
  url: string;
  title: string;
}

interface Tab extends Navigation {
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

// The tab-group palette: a colour per group, named for the context menu.
const TAB_GROUP_COLORS: { color: string; name: string }[] = [
  { color: "#3b82f6", name: "Blue" },
  { color: "#ef4444", name: "Red" },
  { color: "#22c55e", name: "Green" },
  { color: "#eab308", name: "Yellow" },
  { color: "#ec4899", name: "Pink" },
  { color: "#8b5cf6", name: "Purple" },
];

// ---- tab crash bookkeeping (src/shared/tab-crash.ts) ------------------------

/** One tab's crash record: its recent crashes and the frame's own reloads
 *  after them, both pruned to the loop window. */
interface CrashRecord {
  crashes: number[];
  autoReloads: number[];
}

/** Auto-reloads allowed inside the window before the frame stops and leaves
 *  the crash screen up. */
const MAX_AUTO_RELOADS = 2;
const CRASH_LOOP_WINDOW_MS = 60_000;

const emptyCrashRecord = (): CrashRecord => ({ crashes: [], autoReloads: [] });

function recentTimes(times: readonly number[], now: number): number[] {
  return times.filter(
    (time) => now - time < CRASH_LOOP_WINDOW_MS && time <= now,
  );
}

function recordCrash(record: CrashRecord, now: number): CrashRecord {
  return {
    crashes: [...recentTimes(record.crashes, now), now],
    autoReloads: recentTimes(record.autoReloads, now),
  };
}

function recordAutoReload(record: CrashRecord, now: number): CrashRecord {
  return {
    crashes: recentTimes(record.crashes, now),
    autoReloads: [...recentTimes(record.autoReloads, now), now],
  };
}

/** A page that crashes on load would loop forever; stop after a couple of
 *  tries per minute. */
function canAutoReload(record: CrashRecord, now: number): boolean {
  return recentTimes(record.autoReloads, now).length < MAX_AUTO_RELOADS;
}

/** Electron's crash reasons; WebKit reports none with the process
 *  termination, so the bare "crashed" is the only one the PoC reaches. */
const CRASH_REASONS: Record<string, string> = {
  crashed: "the page crashed",
  oom: "it ran out of memory",
  killed: "the page process was stopped",
  "abnormal-exit": "the page process exited unexpectedly",
  "launch-failed": "the page process could not start",
  "integrity-failure": "a code integrity check failed",
  "memory-eviction": "the system reclaimed its memory",
  "clean-exit": "the page process exited",
};

function crashReasonLabel(reason: string): string {
  return CRASH_REASONS[reason] ?? "the page process stopped";
}

// ---- wake snapshots (src/shared/wake-snapshot.ts's page state) --------------

/** One edited form field of a wake snapshot, keyed by its name or id. */
interface WakeField {
  key: string;
  value?: string;
  checked?: boolean;
}

/** A tab's last picture as state: where its page was scrolled and what its
 *  forms held. Taken when the tab leaves the screen, applied on its first
 *  finished load after waking, then dropped. */
interface WakeState {
  url: string;
  x: number;
  y: number;
  fields: WakeField[];
}

/** The native side's captured state → a validated snapshot on `url`. */
function parseWakeState(value: unknown, url: string): WakeState | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const finite = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n);
  if (!finite(record.x) || !finite(record.y)) return null;
  const fields: WakeField[] = [];
  if (Array.isArray(record.fields)) {
    for (const item of record.fields) {
      if (typeof item !== "object" || item === null) continue;
      const field = item as Record<string, unknown>;
      if (typeof field.key !== "string" || field.key === "") continue;
      const entry: WakeField = { key: field.key };
      if (typeof field.value === "string") entry.value = field.value;
      if (typeof field.checked === "boolean") entry.checked = field.checked;
      fields.push(entry);
    }
  }
  return { url, x: record.x, y: record.y, fields };
}

/** A stored snapshot (the session store's) → the tab's wake state. */
function parseStoredWakeState(value: unknown): WakeState | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.url !== "string") return undefined;
  return parseWakeState(record, record.url) ?? undefined;
}

/** The page a snapshot shows is the one about to load (fragments aside). */
function sameWakePage(snapshotUrl: string, targetUrl: string): boolean {
  const strip = (value: string): string | null => {
    try {
      const url = new URL(value);
      url.hash = "";
      return url.toString();
    } catch {
      return null;
    }
  };
  const captured = strip(snapshotUrl);
  return captured !== null && captured === strip(targetUrl);
}

/** One phase of a trackpad swipe gesture (the native side's scroll monitor,
 *  src/preload/mac-trackpad-swipe.ts's gesture half): `begin` when the
 *  intent check accepts the gesture, `progress` while AppKit tracks it,
 *  `end` when the fingers lift — `committed` when the gesture ended as a
 *  swipe, and `peak` the progress it reached (the frame's minimum-commit
 *  check reads it). */
interface SwipeEvent {
  direction: "back" | "forward";
  phase: "begin" | "progress" | "end";
  progress?: number;
  committed?: boolean;
  peak?: number;
}

const TabWeb = nativeComponent<
  {
    initial: { url: string; request?: number; private?: boolean };
    active: boolean;
  },
  {
    navigation: Navigation;
    locationChange: { url: string };
    openTab: { url: string; active: boolean; request: number };
    /** An extension's options page: opens as a fresh tab, whose web
     *  view is built from the extension context's configuration. */
    openExtensionPage: { url: string };
    find: { count: number; index: number };
    download: {
      id: number;
      name: string;
      state: "downloading" | "done" | "failed";
      path: string;
    };
    downloadProgress: { id: number; progress: number };
    defaultBrowser: { isDefault: boolean };
    libraryExported: { path: string };
    pageDigest: { digest: string };
    /** The page's current text selection (translate selection). */
    selectionText: { text: string };
    /** The local SOCKS proxy probe (Settings → Connection). */
    proxyTest: { ok: boolean; ms: number; error: string | null };
    failed: { url: string; message: string };
    audio: { playing: boolean };
    progress: { progress: number };
    permission: { id: number; host: string; kind: string };
    history: { back: NavItem[]; forward: NavItem[] };
    certificate: { url: string; valid: boolean; chain: string[] };
    favicon: { url: string };
    speech: { speaking: boolean };
    speechVoices: {
      voices: { identifier: string; name: string; language: string }[];
    };
    /** The system's Reduce Transparency accessibility setting. */
    reduceTransparency: { enabled: boolean };
    screenshot: { saved: boolean; path: string; truncated?: boolean };
    /** The wake-snapshot "last picture": a PNG data URI of the viewport. */
    bitmap: { data: string };
    crashed: { reason: string };
    wakeState: { url: string; state: unknown };
    /** A navigation the native side cancelled: an external-app scheme
     *  (mailto:, tel:, a deep link), for the frame's per-scheme policy. */
    externalLink: { url: string; scheme: string };
    /** The page's HTML5 fullscreen flipped (a video going fullscreen). */
    fullscreen: { entering: boolean };
    /** A polled "theater" expansion: a video covering the viewport
     *  without the fullscreen API (page-fullscreen.ts). */
    pageExpanded: { expanded: boolean };
    /** A two-finger trackpad swipe over the page. */
    swipe: SwipeEvent;
    /** The page's own navigator.storage.estimate usage, in bytes (the
     *  site-data row's storage figure for the page behind Settings). */
    storageEstimate: { usage: number | null };
    /** The page's getDisplayMedia wrapper: the frame's ask (an id the
     *  decision answers), the share starting and ending. */
    screenShare: {
      host: string;
      phase: "ask" | "sharing" | "ended";
      id: number;
    };
  }
>("surffish.tab", {
  props: ["initial", "active"],
  events: [
    "navigation",
    "locationChange",
    "openTab",
    "openExtensionPage",
    "find",
    "download",
    "downloadProgress",
    "defaultBrowser",
    "libraryExported",
    "pageDigest",
    "selectionText",
    "proxyTest",
    "failed",
    "audio",
    "progress",
    "permission",
    "history",
    "certificate",
    "favicon",
    "speech",
    "speechVoices",
    "reduceTransparency",
    "screenshot",
    "bitmap",
    "crashed",
    "wakeState",
    "externalLink",
    "fullscreen",
    "pageExpanded",
    "swipe",
    "storageEstimate",
    "screenShare",
  ],
});

/** An SF Symbol drawn by AppKit — the frame's real icons. macOS only;
 *  an unknown name simply renders nothing. */
const SymbolIcon = nativeComponent<
  {
    name: string;
    size?: number;
    color?: string;
    weight?: string;
    scale?: string;
  },
  {}
>("surffish.icon", {
  props: ["name", "size", "color", "weight", "scale"],
});

const HOME = "https://example.com";
const BRAMBLE_PATH = "extensions/bramble";
const BRAMBLE_ID = "bramble-extension-vault-stable";
const brambleIcon = () => (theme() === "dark" ? brambleDark : brambleLight);
const SHELF_WIDTH = 250;
const SHELF_GRACE_MS = 320;
const HISTORY_LIMIT = 500;
const REOPEN_LIMIT = 20;

type ShelfPanel =
  "ai" | "notes" | "bookmarks" | "history" | "downloads" | "reading" | "feeds";
const SHELF_SEGMENTS: ShelfPanel[] = [
  "ai",
  "notes",
  "bookmarks",
  "history",
  "downloads",
  "reading",
  "feeds",
];
type Theme = "dark" | "light";
type SearchEngineId = "duckduckgo" | "google" | "bing" | "brave";

interface Palette {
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

const PALETTES: Record<Theme, Palette> = {
  dark: {
    ink: "#ecf3fa",
    muted: "#a4b5c8",
    accent: "#a1e3da",
    rowHover: "#e1f0ff1c",
    rowSelected: "#7ee8d62a",
    frame: "#101b2d79",
    field: "#0b152b52",
    panel: "#c0dcff0d",
    card: "#111e31c4",
    hairline: "#e1f0ff21",
    chromeField: "#10192c46",
    chromeSelection: "#e1efff1c",
    flyout: "#202d3a",
    glassTint: "#9fc8ff12",
    shadow: "#00000045",
  },
  light: {
    ink: "#1b2733",
    muted: "#3c4e62",
    accent: "#0e7569",
    rowHover: "#1b273314",
    rowSelected: "#0e756922",
    frame: "#e1eaf4a6",
    field: "#ffffffb3",
    panel: "#1b273308",
    card: "#ffffffcf",
    hairline: "#1b273321",
    chromeField: "#ffffff66",
    chromeSelection: "#2945631a",
    flyout: "#e7edf5",
    glassTint: "#ffffff4d",
    shadow: "#1b273329",
  },
};

// Frame transparency: scales the palette's translucent surfaces (the
// shared backdrop, fields, panels) so the desktop shows through more.
// 1 is the shipped look; lower values are progressively see-through.
const frameOpacity = signal(1);
const setFrameOpacity = (value: number) => {
  frameOpacity.set(value);
  persist("surffish.frameopacity", value);
};
// Mini-window opacity: the popped-out window's root view renders at this
// opacity, so the desktop shows through a translucent mini window.
const miniOpacity = signal(1);
const setMiniOpacity = (value: number) => {
  miniOpacity.set(value);
  persist("surffish.miniopacity", value);
};
// Default page for a freshly opened mini window (Electron's
// MiniWindowSettings defaultUrl). Empty: pop out the current tab.
const miniDefaultUrl = signal("");
const setMiniDefaultUrl = (url: string) => {
  miniDefaultUrl.set(url);
  persist("surffish.minidefaulturl", url);
};
// Menu-bar shortcut for toggling a mini window (canonical keymap form,
// e.g. "mod+shift+m"). It fires while Surffish is frontmost; a
// system-wide global shortcut has no NSH API.
const miniShortcut = signal("mod+shift+m");
const setMiniShortcut = (shortcut: string) => {
  miniShortcut.set(shortcut);
  persist("surffish.mini.shortcut", shortcut);
};
const withAlpha = (hex: string, factor: number): string => {
  const match = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(hex);
  if (!match) return hex;
  const alpha = Math.round(parseInt(match[2], 16) * factor);
  return `#${match[1]}${alpha.toString(16).padStart(2, "0")}`;
};
// The system's Reduce Transparency setting: while it is on, the frame
// renders its translucent surfaces fully opaque.
const reduceTransparency = signal(false);
const opaque = (hex: string): string => {
  const match = /^#([0-9a-fA-F]{6})[0-9a-fA-F]{2}$/.exec(hex);
  return match ? `#${match[1]}ff` : hex;
};
const pal = (): Palette => {
  const base = PALETTES[theme()];
  if (reduceTransparency()) {
    return {
      ...base,
      frame: opaque(base.frame),
      field: opaque(base.field),
      panel: opaque(base.panel),
      card: opaque(base.card),
      chromeField: opaque(base.chromeField),
      glassTint: opaque(base.glassTint),
    };
  }
  const factor = frameOpacity();
  if (factor >= 1) return base;
  return {
    ...base,
    frame: withAlpha(base.frame, factor),
    field: withAlpha(base.field, factor),
    panel: withAlpha(base.panel, factor),
    card: withAlpha(base.card, factor),
    chromeField: withAlpha(base.chromeField, factor),
    glassTint: withAlpha(base.glassTint, factor),
  };
};

// The glass recipe every floating surface shares: Apple's glass material
// where the system draws it (macOS 26+), a blur fallback before that, a
// directional sheen, a one-point inset highlight along the raised edge and
// — for the floating ones — an elevation shadow. Surfaces keep their own
// radius; the translucent palette does the rest.
const glassSurface = (radius: number, floating = true): Partial<ViewStyle> => {
  const p = pal();
  return {
    glassEffect: "regular",
    glassTintColor: p.glassTint,
    backdropFilter: "blur(28px) saturate(1.5)",
    backgroundImage: "linear-gradient(155deg, #ffffff16, #ffffff03)",
    borderWidth: 1,
    borderColor: p.hairline,
    borderRadius: radius,
    boxShadow: floating
      ? `0 12px 32px ${p.shadow}, inset 0 1px 0 #ffffff16`
      : "inset 0 1px 0 #ffffff10",
  };
};

// The frosted scrim behind a palette, the overview, the certificate panel
// and the glance sheet: the frame's ground, blurred, so what's beneath
// reads as depth instead of a flat wash. It fades in with the entrance.
const scrimStyle = (): Partial<ViewStyle> => ({
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: pal().frame,
  backdropFilter: "blur(14px)",
  opacity: entranceFlip() ? 0.72 : 0,
  transitionProperty: "opacity",
  transitionDuration: 160,
});

// ---- persisted library ----------------------------------------------------

interface Bookmark {
  url: string;
  title: string;
  pinned: boolean;
  folder?: string;
}

interface PinnedSite {
  url: string;
  title: string;
}

/** A registry entry for an installed extension (Settings → Extensions).
 *  `sourcePath` is what `WebExtensions.load` loads: a folder or ZIP. */
interface InstalledExtension {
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
interface ExtensionInfo {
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

const STORES = { firefox: "Firefox Add-ons", chrome: "Chrome Web Store" };
type Store = keyof typeof STORES;
const STORE_URLS = {
  firefox: "https://addons.mozilla.org/firefox/extensions/",
  chrome: "https://chromewebstore.google.com/category/extensions",
};

function extensionSource(identifier: string): string {
  if (identifier === BRAMBLE_ID) return "Bramble · GitHub releases";
  if (identifier.startsWith("amo:")) return STORES.firefox;
  if (/^[a-p]{32}$/.test(identifier)) return STORES.chrome;
  return "Local";
}

/** A pasted Mozilla slug resolves to a stable GUID before registration. */
function storeExtensionId(text: string): string | null {
  const trimmed = text.trim();
  if (/^[a-p]{32}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.port || url.username || url.password)
      return null;
    if (url.hostname === "addons.mozilla.org") {
      const slug = /^\/(?:[a-z-]+\/)?firefox\/addon\/([a-z0-9_-]+)\/?$/i.exec(
        url.pathname,
      )?.[1];
      return slug ? `amo-slug:${slug}` : null;
    }
    if (
      url.hostname === "chromewebstore.google.com" ||
      url.hostname === "chrome.google.com"
    )
      return (
        /^\/(?:webstore\/)?detail\/(?:[^/]+\/)?([a-p]{32})\/?$/.exec(
          url.pathname,
        )?.[1] ?? null
      );
  } catch {
    return null;
  }
  return null;
}

/** One result of `WebExtensions.checkUpdates`. */
interface ExtensionUpdateResult {
  identifier: string;
  name: string;
  installed: string;
  latest?: string;
  codebase?: string;
  updateAvailable?: boolean;
  error?: string;
}

interface HistoryEntry {
  url: string;
  title: string;
  at: number;
}

interface ReadingItem {
  url: string;
  title: string;
  read: boolean;
  at: number;
}

interface DownloadItem {
  id: number;
  name: string;
  state: "downloading" | "done" | "failed";
  path: string;
  progress?: number;
}

interface ArchivedTab {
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

interface Suggestion {
  kind: "url" | "search" | "tab" | "bookmark" | "history";
  label: string;
  detail: string;
  url: string;
  tabId?: number;
}

const theme = signal<Theme>("dark");
const searchEngine = signal<SearchEngineId>("duckduckgo");
const bookmarks = signal<Bookmark[]>([]);
const bookmarkFolders = signal<string[]>([]);
const history = signal<HistoryEntry[]>([]);
const reading = signal<ReadingItem[]>([]);
const downloads = signal<DownloadItem[]>([]);
// When the most recent download finished or failed: the Downloads
// button's `auto` placement stays on the toolbar for a minute after.
const lastDownloadFinishedAt = signal(0);
const archivedTabs = signal<ArchivedTab[]>([]);

interface AiMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
}
let aiMessageSeq = 0;
const aiMessages = signal<AiMessage[]>([]);
const aiDraft = signal("");
type AiProvider = "echo" | "openai";
interface AiSettings {
  provider: AiProvider;
  baseUrl: string;
  model: string;
}
const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: "echo",
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "",
};
const AI_PROVIDERS: { id: AiProvider; label: string }[] = [
  { id: "echo", label: "Echo" },
  { id: "openai", label: "OpenAI-compatible" },
];
const aiSettings = signal<AiSettings>({ ...DEFAULT_AI_SETTINGS });
const setAiSettings = (patch: Partial<AiSettings>) => {
  aiSettings.update((current) => {
    const next = { ...current, ...patch };
    persist("surffish.localai", next);
    return next;
  });
};
const sendAiMessage = () => {
  const text = aiDraft().trim();
  if (!text) return;
  aiDraft.set("");
  aiMessages.update((current) => [
    ...current,
    { id: ++aiMessageSeq, role: "user", text },
  ]);
  const settings = aiSettings();
  const reply = (assistantText: string) =>
    aiMessages.update((current) => [
      ...current,
      { id: ++aiMessageSeq, role: "assistant", text: assistantText },
    ]);
  if (settings.provider !== "openai" || !settings.baseUrl) {
    reply(
      `You said "${text}". Point Local AI at an OpenAI-compatible server in Settings for real answers.`,
    );
    return;
  }
  const history = aiMessages();
  void fetch(`${settings.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: settings.model || undefined,
      messages: history.map((message) => ({
        role: message.role,
        content: message.text,
      })),
    }),
  })
    .then((response) => response.json())
    .then((data) => {
      const choices = (
        data as { choices?: { message?: { content?: string } }[] }
      ).choices;
      const answer = choices?.[0]?.message?.content;
      reply(answer && answer.trim() ? answer : "(empty response)");
    })
    .catch(() => reply("(the local AI server did not answer)"));
};
const failedLoads = signal<Record<number, { url: string; message: string }>>(
  {},
);

/** Navigation log for Settings → Network: one entry per committed load or
 *  failed provisional navigation, newest last, capped. WKWebView exposes
 *  no per-resource delegate, so this is main-document navigation only —
 *  sub-resource requests, overrides and mocks are not possible here. */
interface NetworkLogEntry {
  url: string;
  title: string;
  status: "loaded" | "failed";
  at: number;
  error?: string;
}
const networkLog = signal<NetworkLogEntry[]>([]);
const recordNetwork = (entry: NetworkLogEntry) => {
  networkLog.update((current) => [...current.slice(-199), entry]);
};
const buildHar = (): string => {
  const toIso = (at: number) => new Date(at).toISOString();
  return JSON.stringify(
    {
      log: {
        version: "1.2",
        creator: { name: "Surffish NSH", version: "1.0.0" },
        entries: networkLog().map((entry) => ({
          startedDateTime: toIso(entry.at),
          time: 0,
          request: {
            method: "GET",
            url: entry.url,
            httpVersion: "HTTP/1.1",
            headers: [],
            queryString: [],
            cookies: [],
            headersSize: -1,
            bodySize: 0,
          },
          response: {
            status: entry.status === "loaded" ? 200 : 0,
            statusText: entry.status === "loaded" ? "OK" : (entry.error ?? ""),
            httpVersion: "HTTP/1.1",
            headers: [],
            cookies: [],
            content: { size: 0, mimeType: "text/html" },
            redirectURL: "",
            headersSize: -1,
            bodySize: 0,
          },
          cache: {},
          timings: { send: 0, wait: 0, receive: 0 },
          comment: entry.title,
        })),
      },
    },
    null,
    2,
  );
};
/** The crash bookkeeping behind the auto-reload cap (tab-crash.ts): it
 *  outlives a tab's `crashed` flag, so a tab that keeps crashing stops being
 *  reloaded on its own once the window fills. */
const crashRecords = signal<Record<number, CrashRecord>>({});
const readerTabs = signal<Record<number, boolean>>({});
const permissionPrompts = signal<
  Record<number, { id: number; host: string; kind: string }[]>
>({});
const backForward = signal<
  Record<number, { back: NavItem[]; forward: NavItem[] }>
>({});
const certificates = signal<
  Record<number, { url: string; valid: boolean; chain: string[] }>
>({});
const certificateOpen = signal(false);
const bookmarkBar = signal(false);
const setBookmarkBarEnabled = (enabled: boolean) => {
  bookmarkBar.set(enabled);
  persist("surffish.bookmarkbar", enabled);
};
const speechTabs = signal<Record<number, boolean>>({});
// Read-aloud voice ("" = the system's default) and rate (× the 175 wpm
// default), plus the system's voice list for the picker.
const speechVoice = signal("");
const speechRate = signal(1);
const speechVoicesList = signal<
  { identifier: string; name: string; language: string }[]
>([]);
const setSpeechVoice = (identifier: string) => {
  speechVoice.set(identifier);
  persist("surffish.speechvoice", identifier);
};
const setSpeechRate = (rate: number) => {
  speechRate.set(rate);
  persist("surffish.speechrate", rate);
};
// Speak the active page with the chosen voice/rate (native "speak").
// Call sites live inside App, where `activeId` and `command` exist.
const railPinned = signal(false);
const setRailPinned = (enabled: boolean) => {
  railPinned.set(enabled);
  persist("surffish.rail", enabled);
};

// The panels' widths: persisted and resizable via their edge handles.
const SHELF_MIN_WIDTH = 180;
const SHELF_MAX_WIDTH = 460;
// The top band is static at a fixed height between the old slim
// (28pt) and expanded (46pt) modes: roomy enough for the address pill
// and buttons without the hover-expansion animation.
const TOOLBAR_HEIGHT = 37;
const WINDOW_CONTROLS_WIDTH = 82;
const FRAME_INSET = 8;
const RAIL_WIDTH = 48;
const RAIL_PANEL_WIDTH = 212;
const RAIL_MIN_WIDTH = 140;
const RAIL_MAX_WIDTH = 300;
const TOOLBAR_BUTTON_SIZE = 24;
const TOOLBAR_GAP = 8;
const ADDRESS_MIN_WIDTH = 160;
const shelfWidth = signal(SHELF_WIDTH);
const railPanelWidth = signal(RAIL_PANEL_WIDTH);

// Spaces: separate sets of tabs; the strips show the active space's tabs.
interface Space {
  id: number;
  name: string;
}
let nextSpaceId = 2;
const spaces = signal<Space[]>([{ id: 1, name: "Space 1" }]);
const activeSpaceId = signal(1);
// Last selected tab id per space, restored when switching back.
const spaceSelections = signal<Record<number, number>>({});
const activeSpaceName = (): string =>
  spaces().find((space) => space.id === activeSpaceId())?.name ?? "Space 1";
const spaceNameOf = (id: number): string =>
  spaces().find((space) => space.id === id)?.name ?? "";
let shelfResizeDrag: { x: number; width: number } | null = null;
let railResizeDrag: { x: number; width: number } | null = null;
const clampWidth = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
// Drag the shelf's width from the pointer's page x: dragging left widens
// (its edge is on the left). The drag's anchor is the first move after a
// grab; a release clears it.
const shelfResizeFrom = (x: number) => {
  if (!shelfResizeDrag) {
    shelfResizeDrag = { x, width: shelfWidth() };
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
const railResizeFrom = (x: number) => {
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
const pinnedSites = signal<PinnedSite[]>([]);
// Per-origin ad-block exceptions: origin -> blocking off for that site.
const adExceptions = signal<Record<string, boolean>>({});

// The curated rule list's managed subset: indices switched off in Settings
// drop out of the compiled WKContentRuleList.
interface AdRule {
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
const AD_RULES: AdRule[] = adblockRules;
const adRuleLabel = (rule: AdRule): string =>
  rule.trigger.selector ?? rule.trigger["url-filter"] ?? "rule";
const disabledRules = signal<number[]>([]);
// User-added block rules: a bare domain (blocked on its own pages) or any
// URL-filter substring, compiled into the same WKContentRuleList.
const customAdRules = signal<string[]>([]);
// Downloaded filter-list subscriptions, parsed to WKContentRuleList rules.
// The parser covers domain, URL and CSS-selector blocks, `@@` exceptions
// and the common `$` options (domain/hostname, third-party, load types);
// scriptlets and redirect/csp options are skipped.
interface AdRuleSubscription {
  url: string;
  rules: AdRule[];
}
const adSubscriptions = signal<AdRuleSubscription[]>([]);
// Bumped whenever a subscription's parsed rules land, so the frame
// recompiles the live WKContentRuleList.
const adSubscriptionsVersion = signal(0);
const subscriptionChecks = new Map<string, number>();

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LOAD_TYPE_OPTIONS: Record<string, string> = {
  document: "document",
  subdocument: "subdocument",
  image: "image",
  script: "script",
  stylesheet: "stylesheet",
  font: "font",
  media: "media",
  xhr: "other",
  popup: "popup",
};

/** Fold a rule's `$` options into a WKContentRuleList trigger. */
const applyAdblockOptions = (
  trigger: AdRule["trigger"],
  optionsText: string | undefined,
): void => {
  if (!optionsText) return;
  const loadTypes: string[] = [];
  const unlessLoadTypes: string[] = [];
  const ifDomains: string[] = [];
  const unlessDomains: string[] = [];
  for (const raw of optionsText.split(",")) {
    const option = raw.trim();
    if (!option) continue;
    const negated = option.startsWith("~");
    const name = negated ? option.slice(1) : option;
    if (name === "third-party") {
      (negated ? unlessLoadTypes : loadTypes).push("third-party");
      continue;
    }
    if (name in LOAD_TYPE_OPTIONS) {
      (negated ? unlessLoadTypes : loadTypes).push(LOAD_TYPE_OPTIONS[name]);
      continue;
    }
    const [key, value] = name.split("=", 2);
    if ((key === "domain" || key === "hostname") && value) {
      for (const domain of value.split("|")) {
        if (domain) (negated ? unlessDomains : ifDomains).push(domain);
      }
    }
    // redirect=, csp, collapse, important, match-case and the rest have
    // no WKContentRuleList equivalent and are ignored.
  }
  if (loadTypes.length) trigger["load-type"] = loadTypes;
  if (unlessLoadTypes.length) trigger["unless-load-type"] = unlessLoadTypes;
  if (ifDomains.length)
    trigger["if-domain"] = [...(trigger["if-domain"] ?? []), ...ifDomains];
  if (unlessDomains.length) trigger["unless-domain"] = unlessDomains;
};

/** Split a filter line into its body and its `$` options text. */
const splitAdblockLine = (line: string): { body: string; options?: string } => {
  const dollar = line.indexOf("$");
  return dollar === -1
    ? { body: line }
    : { body: line.slice(0, dollar), options: line.slice(dollar + 1) };
};

/** Parse one adblock filter-list line into a WKContentRuleList rule. */
const parseAdblockRule = (line: string): AdRule | null => {
  if (!line || line.startsWith("!") || line.startsWith("[")) {
    return null;
  }
  if (line.startsWith("@@")) {
    // An exception: allow matching requests, scoped by $domain when given.
    const { body, options } = splitAdblockLine(line.slice(2));
    if (!body.startsWith("||")) return null;
    const domain = body.slice(2).replace(/\^$/, "").split("/")[0];
    if (!domain || !domain.includes(".")) return null;
    const trigger: AdRule["trigger"] = { "if-domain": [domain] };
    applyAdblockOptions(trigger, options);
    return { trigger, action: { type: "allow" } };
  }
  if (line.startsWith("##")) {
    const selector = line.slice(2).split("#")[0].trim();
    return selector
      ? { trigger: { selector }, action: { type: "block", selector } }
      : null;
  }
  const { body, options } = splitAdblockLine(line);
  if (body.startsWith("||")) {
    const rest = body.slice(2).replace(/\^$/, "");
    const slash = rest.indexOf("/");
    const domain = slash === -1 ? rest : rest.slice(0, slash);
    const path = slash === -1 ? "" : rest.slice(slash);
    if (!domain || !domain.includes(".")) return null;
    const trigger: AdRule["trigger"] = {
      "url-filter": `^https?://([^/]+\\.)?${escapeRegExp(domain)}${escapeRegExp(path)}`,
      "if-domain": [domain],
    };
    applyAdblockOptions(trigger, options);
    return { trigger, action: { type: "block" } };
  }
  if (body.startsWith("|")) {
    const trigger: AdRule["trigger"] = {
      "url-filter": escapeRegExp(body.slice(1)).replace(/\\\*/g, ".*"),
    };
    applyAdblockOptions(trigger, options);
    return { trigger, action: { type: "block" } };
  }
  if (body.includes(".") && !body.includes(" ")) {
    const trigger: AdRule["trigger"] = {
      "url-filter": escapeRegExp(body).replace(/\\\*/g, ".*"),
    };
    applyAdblockOptions(trigger, options);
    return { trigger, action: { type: "block" } };
  }
  return null;
};

const parseAdblockList = (text: string): AdRule[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .map(parseAdblockRule)
    .filter((rule): rule is AdRule => rule !== null);

const refreshSubscription = (url: string): void => {
  subscriptionChecks.set(url, Date.now());
  void fetch(url)
    .then((response) => (response.ok ? response.text() : Promise.reject()))
    .then((text) => {
      const rules = parseAdblockList(text);
      adSubscriptions.update((current) => {
        const next = current.filter((entry) => entry.url !== url);
        next.push({ url, rules });
        return next;
      });
      persist("surffish.adsubscriptions", adSubscriptions());
      adSubscriptionsVersion.set(adSubscriptionsVersion() + 1);
    })
    .catch(() => undefined);
};
// Whether Surffish opens the system's http/https links (native check).
const defaultBrowserState = signal<boolean | null>(null);
// Where the last library export landed (native writes the JSON file).
const exportedLibrary = signal<string | null>(null);
// The page behind Settings' own storage estimate (navigator.storage.
// estimate on that page; null: unknown). The site-data row shows it for
// its host, as Electron does for the page it opened Settings from.
const siteStorage = signal<{ host: string; bytes: number | null } | null>(null);
// Storage estimates collected from every live tab on the full poll sweep,
// keyed by host, so site-data rows show a figure for hosts whose page is
// not the one behind Settings.
const siteStorageByHost = signal<Record<string, number | null>>({});

// Settings → Privacy: the website data store's per-site records. The list
// lives in WebKit, not in Storage — it is read when the panel opens and
// after every clear, never cached across them. (Module level, like the
// keychain and update state, whose promise callbacks write them; the rows
// read them in their JSX, where NSH tracks the subscription.)
const siteDataSites = signal<SiteDataRow[] | null>(null);
const siteDataMessage = signal("");
// Settings → General: the browser import's panel state, likewise.
const importOpen = signal(false);
const importSources = signal<ImportSource[] | null>(null);
const importSelected = signal("");
const importWithBookmarks = signal(true);
const importWithHistory = signal(false);
const importBusy = signal(false);
const importPreview = signal<ImportPreview | null>(null);
const importMessage = signal("");

// Page watchers: watched url → its last digest (null: not recorded yet).
const watchers = signal<Record<string, string | null>>({});
// Paused watchers are not polled (live or closed); Check now still runs.
const watcherPaused = signal<Record<string, boolean>>({});
const setWatcherPaused = (url: string, paused: boolean) => {
  watcherPaused.update((current) => ({ ...current, [url]: paused }));
  persist("surffish.watcherpaused", watcherPaused());
};
// Recent digests per watched URL, newest last (cap 3), for the history
// shown in Settings → General.
const watcherHistory = signal<
  Record<string, { digests: string[]; lastChanged: number }>
>({});

// Per-tab mute (the Cast half): the recorded state of the active page's
// media; a navigation resets it (the new page's media starts unmuted).
const mutedTabs = signal<Record<number, boolean>>({});

// Per-tab volume (Electron's shared/tab-volume.ts): the page plays at
// page volume × this factor, applied in-page by the native volume
// script. Levels are remembered per origin, most recent last, capped
// at 200; 100% is not stored.
const tabVolumes = signal<Record<number, number>>({});
const savedSiteVolumes = signal<Record<string, number>>({});
const tabVolumeOrigins = signal<Record<number, string | null>>({});
const normalizeTabVolume = (value: unknown): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
};
const originOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
};
/** Records a level and remembers it per origin (the App-level
 *  `setTabVolume` also pushes it to the tab's web view). */
const recordTabVolume = (id: number, volume: number) => {
  const normalized = normalizeTabVolume(volume) ?? 1;
  tabVolumes.update((current) => ({ ...current, [id]: normalized }));
  const origin = tabVolumeOrigins()[id];
  if (!origin) return;
  savedSiteVolumes.update((current) => {
    const next = { ...current };
    delete next[origin];
    if (normalized !== 1) next[origin] = normalized;
    const keys = Object.keys(next);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200)))
      delete next[key];
    return next;
  });
  persist("surffish.sitevolumes", savedSiteVolumes());
};
const isWatching = (url: string | undefined): boolean =>
  url !== undefined && watchers()[url] !== undefined;
const toggleWatch = (url: string) => {
  watchers.update((current) => {
    const next = { ...current };
    if (next[url] !== undefined) delete next[url];
    else next[url] = null;
    persist("surffish.watchers", next);
    return next;
  });
};
const recordDigest = (url: string, digest: string) => {
  const known = watchers()[url];
  if (known === undefined) return;
  if (known !== null && known !== digest) {
    void Notifications.show({
      id: `watcher:${url}`,
      title: "Page changed",
      body: url,
    }).catch(() => undefined);
    watcherHistory.update((current) => {
      const previous = current[url]?.digests ?? [];
      const digests = [
        ...previous.filter((entry) => entry !== digest),
        digest,
      ].slice(-3);
      const next = { ...current, [url]: { digests, lastChanged: Date.now() } };
      persist("surffish.watcherhistory", next);
      return next;
    });
  }
  watchers.update((current) => ({ ...current, [url]: digest }));
  persist("surffish.watchers", watchers());
};

// Watched pages with no live tab are checked by fetching the document
// (plain HTML digest: title + length), at most once a minute.
const closedWatcherChecks = new Map<string, number>();
const checkClosedWatcher = (url: string, force = false) => {
  const now = Date.now();
  if (!force && now - (closedWatcherChecks.get(url) ?? 0) < 60_000) return;
  closedWatcherChecks.set(url, now);
  void fetch(url)
    .then((response) => (response.ok ? response.text() : Promise.reject()))
    .then((html) => {
      const title =
        html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1].trim() ?? "";
      // Approximate innerText: drop script/style, strip tags, collapse
      // whitespace — so the digest matches the live pageDigest shape.
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      recordDigest(url, `${text.length}|${title}`);
    })
    .catch(() => undefined);
};

// ---- page fullscreen + external apps + trackpad swipes ---------------------

// Per-tab HTML5 fullscreen (src/shared/page-fullscreen.ts): the native
// side reports the WKWebView's fullscreen flips, and the frame tracks the
// active page's — an expanded video's chrome step-aside.
const fullscreenTabs = signal<Record<number, boolean>>({});

// Per-site answers to "open external apps" (Electron's per-site
// "Open external apps" switch): origin -> allowed. A site that has not
// answered yet asks; its answer persists.
const externalApps = signal<Record<string, boolean>>({});

// The pending ask: a non-page-safe scheme from a site without an answer.
const externalAsk = signal<{
  tabId: number;
  origin: string;
  host: string;
  url: string;
} | null>(null);

const setExternalAppChoice = (origin: string, allowed: boolean): void => {
  externalApps.update((current) => {
    const next = { ...current, [origin]: allowed };
    persist("surffish.externalapps", next);
    return next;
  });
};

/** Answer the pending ask: the site's choice persists, and an allowed
 *  site's link opens right away. */
const answerExternalAsk = (allowed: boolean): void => {
  const ask = externalAsk();
  if (!ask) return;
  externalAsk.set(null);
  setExternalAppChoice(ask.origin, allowed);
  if (allowed) openExternalUrl(ask.url);
};

const resetExternalApps = (): void => {
  externalApps.set({});
  persist("surffish.externalapps", {});
};

/** A navigation away from the asking page drops its ask (the permission
 *  bar's behaviour). */
const clearExternalAsk = (tabId: number): void => {
  if (externalAsk()?.tabId === tabId) externalAsk.set(null);
};

// The pending screen-share ask: a page's getDisplayMedia request waiting
// for the frame's Allow/Deny (Electron's per-prompt consent — the native
// side's wrapper reports the ask, and the system picker, not this bar,
// picks the source, as Electron's does on macOS 15+).
const screenShareAsk = signal<{
  tabId: number;
  id: number;
  host: string;
} | null>(null);

const clearScreenShareAsk = (tabId: number): void => {
  if (screenShareAsk()?.tabId === tabId) screenShareAsk.set(null);
};

// The swipe hint: the edge badge shown while a trackpad swipe runs
// (src/preload/mac-trackpad-swipe.ts's presentation half), and the count
// of committed swipe navigations (the diagnostics line).
const swipeHint = signal<{
  tabId: number;
  direction: "back" | "forward";
  progress: number;
} | null>(null);
const swipeCommits = signal(0);

/** A committed swipe navigates only when it went far enough to be on
 *  purpose (src/shared/swipe-intent.ts's minCommitProgress). */
const SWIPE_MIN_COMMIT_PROGRESS = 0.12;

// Feeds: an RSS/Atom reader in the shelf's feeds segment. The feed list
// (url + title) persists; items fetch on add and on demand, and opening
// one marks its link read.
interface FeedItem {
  title: string;
  link: string;
  summary: string;
  date: string;
}
interface FeedEntry {
  url: string;
  title: string;
  items: FeedItem[];
  loading?: boolean;
  error?: string;
  lastChecked?: number;
}
const feeds = signal<FeedEntry[]>([]);
const readLinks = signal<Record<string, number>>({});
const feedDraft = signal("");
// Per-feed refresh interval in minutes (default 60); the poll tick refreshes
// feeds whose interval has elapsed since their last check.
const feedIntervals = signal<Record<string, number>>({});
const FEED_INTERVAL_OPTIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 180, label: "3 hours" },
  { minutes: 720, label: "12 hours" },
];
const feedIntervalOf = (url: string): number =>
  FEED_INTERVAL_OPTIONS.some(
    (option) => option.minutes === feedIntervals()[url],
  )
    ? feedIntervals()[url]
    : 60;
const setFeedInterval = (url: string, minutes: number) => {
  feedIntervals.update((current) => ({ ...current, [url]: minutes }));
  persist("surffish.feedintervals", feedIntervals());
};
// Paused feeds keep their items but are skipped by the poll tick.
const feedPaused = signal<Record<string, boolean>>({});
const setFeedPaused = (url: string, paused: boolean) => {
  feedPaused.update((current) => ({ ...current, [url]: paused }));
  persist("surffish.feedpaused", feedPaused());
};
const unreadFeedCount = (feed: FeedEntry): number =>
  feed.items.filter((item) => !readLinks()[item.link]).length;

const decodeFeedEntities = (text: string): string =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

const feedTagText = (block: string, tag: string): string => {
  const match = block.match(
    new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"),
  );
  return match ? decodeFeedEntities(match[1].trim()) : "";
};

/** A tiny RSS/Atom reader: channel/entry titles, item links and dates. */
const parseFeed = (xml: string): { title: string; items: FeedItem[] } => {
  const blocks = [
    ...(xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? []),
    ...(xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? []),
  ];
  const items: FeedItem[] = [];
  for (const block of blocks.slice(0, 25)) {
    const title = feedTagText(block, "title");
    // RSS carries the link as text; Atom as an href attribute.
    let link = feedTagText(block, "link");
    if (!link) {
      const href = block.match(/<link[^>]*?href="([^"]*)"/i);
      link = href ? decodeFeedEntities(href[1]) : "";
    }
    const summary =
      feedTagText(block, "description") || feedTagText(block, "summary");
    const date =
      feedTagText(block, "pubDate") ||
      feedTagText(block, "updated") ||
      feedTagText(block, "date");
    if (title || link) {
      items.push({ title: title || link, link, summary, date });
    }
  }
  const channel = xml.match(/<channel(?:\s[^>]*)?>[\s\S]*?<\/channel>/i);
  return { title: feedTagText(channel?.[0] ?? xml, "title"), items };
};

const persistFeeds = (): void =>
  persist(
    "surffish.feeds",
    feeds().map((feed) => ({ url: feed.url, title: feed.title })),
  );

const refreshFeed = (url: string): void => {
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

const addFeed = (url: string): void => {
  const trimmed = url.trim();
  if (!trimmed || feeds().some((feed) => feed.url === trimmed)) return;
  feeds.update((current) => [
    ...current,
    { url: trimmed, title: "", items: [] },
  ]);
  feedDraft.set("");
  persistFeeds();
  refreshFeed(trimmed);
};

const removeFeed = (url: string): void => {
  feeds.update((current) => current.filter((feed) => feed.url !== url));
  persistFeeds();
};

// Feed discovery on the current page (Electron's discoverFeedsOnActivePage,
// fetched instead of live-DOM: the HTML is parsed for advertised
// <link rel="alternate"> feeds).
interface DiscoveredFeed {
  url: string;
  title: string;
}
const FEED_LINK_TYPES: Record<string, string> = {
  "application/rss+xml": "rss",
  "application/atom+xml": "atom",
  "application/feed+json": "json",
  "application/rdf+xml": "rss",
};
const discoverFeedLinks = (html: string, baseUrl: string): DiscoveredFeed[] => {
  const found: DiscoveredFeed[] = [];
  const seen = new Set<string>();
  const head = html.slice(0, 500_000);
  const tagPattern = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(head)) !== null) {
    const tag = match[0];
    const attr = (name: string): string => {
      const hit = tag.match(new RegExp(`${name}\s*=\s*"([^"]*)"`, "i"));
      return hit?.[1] ?? "";
    };
    const rel = attr("rel").toLowerCase().split(/\s+/);
    if (!rel.includes("alternate")) continue;
    const type = attr("type").toLowerCase().split(";")[0]?.trim() ?? "";
    const kind = FEED_LINK_TYPES[type];
    if (!kind) continue;
    if (kind === "json" && type.startsWith("application/json")) continue;
    const href = attr("href");
    if (!href) continue;
    let url: string;
    try {
      url = new URL(href, baseUrl).href;
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    found.push({
      url,
      title:
        attr("title") ||
        (kind === "atom"
          ? "Atom feed"
          : kind === "json"
            ? "JSON feed"
            : "RSS feed"),
    });
    if (found.length >= 20) break;
  }
  return found;
};
const discoveredFeeds = signal<DiscoveredFeed[]>([]);
const discoveringFeeds = signal(false);
const discoverFeedsForPage = (pageUrl: string) => {
  if (!/^https?:\/\//i.test(pageUrl) || discoveringFeeds()) return;
  discoveringFeeds.set(true);
  void fetch(pageUrl)
    .then((response) => response.text())
    .then((html) => {
      discoveredFeeds.set(discoverFeedLinks(html, pageUrl));
    })
    .catch(() => discoveredFeeds.set([]))
    .finally(() => discoveringFeeds.set(false));
};

const markFeedRead = (url: string): void => {
  const feed = feeds().find((entry) => entry.url === url);
  if (!feed) return;
  readLinks.update((current) => {
    const next = { ...current };
    for (const item of feed.items) next[item.link] = 1;
    return next;
  });
  persist("surffish.feedread", readLinks());
};

// Only status crosses the native bridge. The session ends when the app quits.
const quickUnlockArmed = signal(false);
const quickUnlockBusy = signal(false);
const quickUnlockStatus = signal("");
const forgetQuickUnlock = () => {
  WebExtensions.forgetBramble();
  quickUnlockArmed.set(false);
  quickUnlockStatus.set("");
};
const quickUnlockEnabled = signal(true);
const setQuickUnlockEnabled = (enabled: boolean) => {
  if (!enabled) forgetQuickUnlock();
  quickUnlockEnabled.set(enabled);
  persist("surffish.quickunlock.enabled", String(enabled));
};
const quickUnlockBiometryOnly = signal(true);
const setQuickUnlockBiometryOnly = (enabled: boolean) => {
  forgetQuickUnlock();
  quickUnlockBiometryOnly.set(enabled);
  persist("surffish.quickunlock.biometryonly", String(enabled));
};

// Glance: new-window link requests open in a floating sheet over the
// current tab instead of a real tab; one sheet at a time.
const glanceEnabled = signal(true);
const setGlanceEnabled = (enabled: boolean) => {
  glanceEnabled.set(enabled);
  persist("surffish.glance", enabled);
};
interface GlanceTarget {
  url: string;
  request: number;
}
const glanceTarget = signal<GlanceTarget | null>(null);

// Memory saver: idle tabs unload their page after this many minutes (0: off).
const SLEEP_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: "Off" },
  { minutes: 5, label: "5 minutes" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
];
// The active pane's share of the split width (0.25–0.75), dragged via the
// divider between the panes and persisted.
const splitRatio = signal(0.5);
const sleepMinutes = signal(0);
const setSleepMinutes = (minutes: number) => {
  sleepMinutes.set(minutes);
  persist("surffish.tabsleep", minutes);
};

// Tab archive (Electron's shared/tab-archive.ts): unused tabs close into
// the Archived list after a chosen idle period — never pinned, private,
// playing or non-web tabs — and a typed address can switch to an already
// open tab instead of navigating again. Off until the one-time prompt is
// answered.
type TabArchiveAfter = "off" | "12h" | "24h" | "7d";
const TAB_ARCHIVE_AFTER_MS: Record<Exclude<TabArchiveAfter, "off">, number> = {
  "12h": 12 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};
const TAB_ARCHIVE_AFTER_OPTIONS: { id: TabArchiveAfter; label: string }[] = [
  { id: "off", label: "Never" },
  { id: "12h", label: "After 12 hours" },
  { id: "24h", label: "After a day" },
  { id: "7d", label: "After a week" },
];
const tabArchiveAfter = signal<TabArchiveAfter>("off");
const tabArchivePrompted = signal(false);
const switchToOpenTab = signal(false);
const setTabArchiveSettings = (patch: {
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

type StartupId = "restore" | "newtab" | "homepage";
const STARTUPS: { id: StartupId; label: string }[] = [
  { id: "restore", label: "Restore session" },
  { id: "newtab", label: "New tab" },
  { id: "homepage", label: "Homepage" },
];
const homepage = signal(HOME);
const startup = signal<StartupId>("restore");
const setHomepage = (url: string) => {
  homepage.set(url);
  persist("surffish.homepage", url);
};
const setStartup = (id: StartupId) => {
  startup.set(id);
  persist("surffish.startup", id);
};

type ClockFormat = "auto" | "12h" | "24h";
const CLOCK_FORMATS: { id: ClockFormat; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "12h", label: "12-hour" },
  { id: "24h", label: "24-hour" },
];
/** Whether "auto" resolves to a 12-hour clock: the device's hour cycle. */
const devicePrefers12 = (): boolean => {
  try {
    const cycle = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
    }).resolvedOptions().hourCycle;
    return cycle === "h11" || cycle === "h12";
  } catch {
    return false;
  }
};
const effectiveUse12 = (): boolean =>
  clockFormat() === "12h" || (clockFormat() === "auto" && devicePrefers12());
const clockFormat = signal<ClockFormat>("24h");
const newTabSeconds = signal(false);
const newTabHideClock = signal(false);
const newTabHideDate = signal(false);
// Clock alignment, weight and greeting on the New Tab page.
type ClockPositionId = "center" | "left" | "right";
const newTabClockPosition = signal<ClockPositionId>("center");
const newTabClockWeight = signal("200");
const newTabGreeting = signal(false);
const setNewTabClockPosition = (id: ClockPositionId) => {
  newTabClockPosition.set(id);
  persist("surffish.newtab.clockposition", id);
};
const setNewTabClockWeight = (weight: string) => {
  newTabClockWeight.set(weight);
  persist("surffish.newtab.clockweight", weight);
};
const setNewTabGreeting = (enabled: boolean) => {
  newTabGreeting.set(enabled);
  persist("surffish.newtab.greeting", String(enabled));
};
// Date line format, AM/PM-only clock (minutes + period, no hour digits)
// and monospaced clock digits on the New Tab page.
type NewTabDateFormatId = "long" | "short" | "numeric" | "iso";
const newTabDateFormat = signal<NewTabDateFormatId>("long");
const newTabAmPmOnly = signal(false);
// Hide the AM/PM suffix on a 12-hour clock (Electron's "Show AM/PM").
const newTabShowAmPm = signal(true);
const setNewTabShowAmPm = (enabled: boolean) => {
  newTabShowAmPm.set(enabled);
  persist("surffish.newtab.showampm", String(enabled));
};
const newTabMonoDigits = signal(true);
const setNewTabDateFormat = (id: NewTabDateFormatId) => {
  newTabDateFormat.set(id);
  persist("surffish.newtab.dateformat", id);
};
const setNewTabAmPmOnly = (enabled: boolean) => {
  newTabAmPmOnly.set(enabled);
  persist("surffish.newtab.ampmonly", String(enabled));
};
const setNewTabMonoDigits = (enabled: boolean) => {
  newTabMonoDigits.set(enabled);
  persist("surffish.newtab.mono", String(enabled));
};
// User-pinned New Tab tiles (custom quick links), shown before bookmarks.
interface CustomQuickLink {
  url: string;
  title: string;
}
const customQuickLinks = signal<CustomQuickLink[]>([]);
const addCustomQuickLink = (url: string, title: string) => {
  const trimmed = url.trim();
  if (!trimmed || customQuickLinks().some((link) => link.url === trimmed))
    return;
  customQuickLinks.update((current) => [
    ...current,
    { url: trimmed, title: title.trim() || trimmed },
  ]);
  persist("surffish.newtab.customlinks", customQuickLinks());
};
const removeCustomQuickLink = (url: string) => {
  customQuickLinks.update((current) =>
    current.filter((link) => link.url !== url),
  );
  persist("surffish.newtab.customlinks", customQuickLinks());
};
const moveCustomQuickLink = (url: string, delta: -1 | 1) => {
  const current = customQuickLinks();
  const index = current.findIndex((link) => link.url === url);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= current.length) return;
  const next = [...current];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  customQuickLinks.set(next);
  persist("surffish.newtab.customlinks", customQuickLinks());
};
// Photo dimming on the New Tab page (0 = none, 0.6 = darkest).
const newTabPhotoDim = signal(0.3);
const setNewTabPhotoDim = (dim: number) => {
  newTabPhotoDim.set(dim);
  persist("surffish.newtab.photodim", dim);
};
// Photo blur on the New Tab page, in points (0 = sharp). Applied as a
// backdrop blur on the dim overlay, so the photo behind it softens.
const newTabPhotoBlur = signal(0);
const setNewTabPhotoBlur = (blur: number) => {
  newTabPhotoBlur.set(blur);
  persist("surffish.newtab.photoblur", blur);
};
// Primary time zone for the New Tab clock ("local" = the system zone) and
// whether world clocks show their offset from local time.
const newTabPrimaryTz = signal("local");
const newTabShowOffsets = signal(false);
// World clocks can show their difference from local time ("+5h").
const newTabShowDifferences = signal(false);
const setNewTabShowDifferences = (enabled: boolean) => {
  newTabShowDifferences.set(enabled);
  persist("surffish.newtab.showdifferences", String(enabled));
};
const setNewTabPrimaryTz = (tz: string) => {
  newTabPrimaryTz.set(tz);
  persist("surffish.newtab.primarytz", tz);
};
const setNewTabShowOffsets = (enabled: boolean) => {
  newTabShowOffsets.set(enabled);
  persist("surffish.newtab.showoffsets", String(enabled));
};
// Tile controls: labels, most-visited, icon size, links per row, and the
// column's vertical position on the page.
const newTabShowLabels = signal(false);
const newTabShowMostVisited = signal(true);
const newTabIconSize = signal(40);
const newTabLinksPerRow = signal(8);
type WeatherProviderId = "open-meteo" | "metnorway" | "wttrin" | "open-weather";
const newTabWeatherProvider = signal<WeatherProviderId>("open-meteo");
const setNewTabWeatherProvider = (provider: WeatherProviderId) => {
  newTabWeatherProvider.set(provider);
  persist("surffish.newtab.weatherprovider", provider);
};
// How many days the New Tab forecast shows (2–7).
const newTabForecastDays = signal(4);
const setNewTabForecastDays = (days: number) => {
  newTabForecastDays.set(days);
  persist("surffish.newtab.forecastdays", days);
};
/** The forecast-days setting, capped by what the provider returns
 *  (wttr.in 3, OpenWeather 5, the rest 7). */
const forecastDayLimit = (): number =>
  Math.min(
    newTabForecastDays(),
    newTabWeatherProvider() === "wttrin"
      ? 3
      : newTabWeatherProvider() === "open-weather"
        ? 5
        : 7,
  );
type WeatherPositionId = "below" | "corner";
const newTabWeatherPosition = signal<WeatherPositionId>("below");
const setNewTabWeatherPosition = (position: WeatherPositionId) => {
  newTabWeatherPosition.set(position);
  persist("surffish.newtab.weatherposition", position);
};
type WeatherSizeId = "small" | "normal" | "large";
const newTabWeatherSize = signal<WeatherSizeId>("normal");
const setNewTabWeatherSize = (size: WeatherSizeId) => {
  newTabWeatherSize.set(size);
  persist("surffish.newtab.weathersize", size);
};
const weatherFontSize = (): number =>
  newTabWeatherSize() === "small"
    ? 11
    : newTabWeatherSize() === "large"
      ? 14
      : 12;
const newTabWeatherEnabled = signal(true);
const newTabWeatherUnits = signal<"c" | "f">("c");
const setNewTabWeatherEnabled = (enabled: boolean) => {
  newTabWeatherEnabled.set(enabled);
  persist("surffish.newtab.weatherenabled", String(enabled));
};
const setNewTabWeatherUnits = (units: "c" | "f") => {
  newTabWeatherUnits.set(units);
  persist("surffish.newtab.weatherunits", units);
};
/** Display temperature: weather is fetched metric, converted here. */
const weatherTemp = (celsius: number): string =>
  newTabWeatherUnits() === "f"
    ? `${Math.round((celsius * 9) / 5 + 32)}°F`
    : `${Math.round(celsius)}°C`;
const newTabVerticalPosition = signal(50);
const setNewTabHideClock = (enabled: boolean) => {
  newTabHideClock.set(enabled);
  persist("surffish.newtab.hideclock", String(enabled));
};
const setNewTabHideDate = (enabled: boolean) => {
  newTabHideDate.set(enabled);
  persist("surffish.newtab.hidedate", String(enabled));
};
const setNewTabSeconds = (enabled: boolean) => {
  newTabSeconds.set(enabled);
  persist("surffish.newtab.seconds", String(enabled));
};
const setNewTabShowLabels = (enabled: boolean) => {
  newTabShowLabels.set(enabled);
  persist("surffish.newtab.showlabels", String(enabled));
};
const setNewTabShowMostVisited = (enabled: boolean) => {
  newTabShowMostVisited.set(enabled);
  persist("surffish.newtab.showmostvisited", String(enabled));
};
const setNewTabIconSize = (size: number) => {
  newTabIconSize.set(size);
  persist("surffish.newtab.iconsize", String(size));
};
const setNewTabLinksPerRow = (count: number) => {
  newTabLinksPerRow.set(count);
  persist("surffish.newtab.linksperrow", String(count));
};
// What a fresh tab (⌘T) opens: the built-in quick-links page, the
// online Bonjourr start page, or the search engine's homepage.
type NewTabPageId = "quick-links" | "bonjourr" | "search";
const newTabPage = signal<NewTabPageId>("quick-links");
const setNewTabPage = (id: NewTabPageId) => {
  newTabPage.set(id);
  persist("surffish.newtabpage", id);
};
// Clock vertical position, independent of the search/tiles column:
// the clock block moves within the free space above the column.
// Electron's default is 0 (top).
const newTabClockVerticalPosition = signal(0);
const setNewTabClockVerticalPosition = (percent: number) => {
  newTabClockVerticalPosition.set(Math.min(100, Math.max(0, percent)));
  persist("surffish.newtab.clockverticalposition", String(percent));
};
const setNewTabVerticalPosition = (percent: number) => {
  const clamped = Math.min(100, Math.max(0, percent));
  newTabVerticalPosition.set(clamped);
  persist("surffish.newtab.verticalposition", String(clamped));
};
// Speculative origin warm-up while typing (src/shared/preconnect.ts):
// default on, persisted.
const preconnectEnabled = signal(true);
// An OpenWeather API key switches New Tab weather from Open-Meteo to
// OpenWeather (Electron's provider); empty keeps Open-Meteo.
const openWeatherKey = signal("");
const setOpenWeatherKey = (key: string) => {
  openWeatherKey.set(key);
  persist("surffish.openweatherkey", key);
};
const setClockFormat = (id: ClockFormat) => {
  clockFormat.set(id);
  persist("surffish.clockformat", id);
};

// Page translation (Electron's shared/translation.ts): Google Translate's
// page-translation URL and the persisted target language.
const TRANSLATION_LANGUAGES: { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "it", label: "Italian" },
  { code: "pt", label: "Portuguese" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh-CN", label: "Chinese (Simplified)" },
  { code: "zh-TW", label: "Chinese (Traditional)" },
  { code: "ar", label: "Arabic" },
  { code: "hi", label: "Hindi" },
  { code: "ru", label: "Russian" },
  { code: "uk", label: "Ukrainian" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "tr", label: "Turkish" },
  { code: "vi", label: "Vietnamese" },
  { code: "th", label: "Thai" },
  { code: "id", label: "Indonesian" },
  { code: "sv", label: "Swedish" },
  { code: "el", label: "Greek" },
  { code: "he", label: "Hebrew" },
];
const translationTarget = signal("en");
const setTranslationTarget = (code: string) => {
  translationTarget.set(code);
  persist("surffish.translate", code);
};
const translationUrl = (value: string): string | null => {
  if (!/^https?:\/\//.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  if (
    !hostname.includes(".") ||
    /\.(?:localhost|local|lan|internal|home|test|invalid|onion)\.?$/.test(
      hostname,
    )
  ) {
    return null;
  }
  url.hash = "";
  const params = new URLSearchParams({
    sl: "auto",
    tl: translationTarget(),
    u: url.toString(),
  });
  return `https://translate.google.com/translate?${params.toString()}`;
};

// Appearance: the New Tab page's clock size, background theme and font.
type ClockScaleId = "50" | "75" | "100" | "125" | "150" | "175" | "200" | "250";
const CLOCK_SCALES: { id: ClockScaleId; label: string; scale: number }[] = [
  { id: "50", label: "50%", scale: 0.5 },
  { id: "75", label: "75%", scale: 0.75 },
  { id: "100", label: "100%", scale: 1 },
  { id: "125", label: "125%", scale: 1.25 },
  { id: "150", label: "150%", scale: 1.5 },
  { id: "175", label: "175%", scale: 1.75 },
  { id: "200", label: "200%", scale: 2 },
  { id: "250", label: "250%", scale: 2.5 },
];
const clockScale = signal<ClockScaleId>("100");
const setClockScale = (id: ClockScaleId) => {
  clockScale.set(id);
  persist("surffish.clockscale", id);
};
const clockScaleOf = (): number =>
  CLOCK_SCALES.find((entry) => entry.id === clockScale())?.scale ?? 1;

type NewTabThemeId = "card" | "dim" | "tint";
const NEW_TAB_THEMES: { id: NewTabThemeId; label: string }[] = [
  { id: "card", label: "Card" },
  { id: "dim", label: "Dim" },
  { id: "tint", label: "Tint" },
];
const newTabTheme = signal<NewTabThemeId>("card");
const setNewTabTheme = (id: NewTabThemeId) => {
  newTabTheme.set(id);
  persist("surffish.newtabtheme", id);
};
const newTabBackground = (): string =>
  newTabTheme() === "dim"
    ? pal().frame
    : newTabTheme() === "tint"
      ? pal().rowSelected
      : pal().card;
const newTabGlow = (): string => {
  const dark = theme() === "dark";
  if (newTabTheme() === "tint")
    return dark
      ? "radial-gradient(circle at 50% 10%, #799aff55, #17233100 75%)"
      : "radial-gradient(circle at 50% 10%, #849cff55, #ffffff00 75%)";
  if (newTabTheme() === "dim")
    return dark
      ? "radial-gradient(circle at 50% 5%, #7288a42b, #17233100 70%)"
      : "radial-gradient(circle at 50% 5%, #a8b8d04a, #ffffff00 70%)";
  return dark
    ? "radial-gradient(circle at 50% 10%, #769dd93a, #17233100 70%)"
    : "radial-gradient(circle at 50% 10%, #a9c5ff55, #ffffff00 70%)";
};

type UiFontId = "system" | "maple-mono";
const UI_FONTS: { id: UiFontId; label: string }[] = [
  { id: "system", label: "System" },
  { id: "maple-mono", label: "Maple Mono" },
];
const uiFont = signal<UiFontId>("system");
const setUiFont = (id: UiFontId) => {
  uiFont.set(id);
  persist("surffish.uifont", id);
};
// NSH's font styles sit on text, so the choice scopes to the New Tab
// page's typography; Maple Mono must be installed to show.
const newTabFont = (): string | undefined =>
  uiFont() === "maple-mono" ? "Maple Mono" : undefined;
const overviewOpen = signal(false);
const overviewQuery = signal("");
const notes = signal("");
const findOpen = signal(false);
const findQuery = signal("");
const findResult = signal<{ count: number; index: number }>({
  count: 0,
  index: -1,
});
// Per-pane find results, so split view can search both panes at once.
const findResults = signal<Record<number, { count: number; index: number }>>(
  {},
);
const paletteOpen = signal(false);
const commandPaletteEnabled = signal(true);
const setCommandPaletteEnabled = (enabled: boolean) => {
  commandPaletteEnabled.set(enabled);
  if (!enabled) paletteOpen.set(false);
  persist("surffish.commandpalette", String(enabled));
};
const paletteQuery = signal("");
const paletteIndex = signal(0);
// Entrance transitions: an overlay mounts hidden and flips visible a frame
// later, so its opacity/scale transition plays instead of snapping. One flip
// serves every overlay — they animate together when they share a screen.
const entranceFlip = signal(0);
const entranceStyle = (): Partial<ViewStyle> => ({
  opacity: entranceFlip() ? 1 : 0,
  transform: entranceFlip() ? "scale(1)" : "scale(0.97) translateY(-8px)",
  transitionProperty: "opacity, transform",
  transitionDuration: 160,
  transitionTimingFunction: "ease-out",
});
const zoomByOrigin = signal<Record<string, number>>({});

type RetentionId = "never" | "30d" | "90d" | "1y";
const RETENTIONS: Record<RetentionId, number> = {
  never: 0,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
  "1y": 365 * 86_400_000,
};
const retention = signal<RetentionId>("never");

// The app's notification permission (NSH's Notifications module); pages'
// Notification API rides the same system permission.
const notificationPermission = signal<NotificationPermission>("default");
const requestNotifications = () => {
  Notifications.requestPermission()
    .then((permission) => {
      notificationPermission.set(permission);
      if (permission === "granted") {
        void Notifications.show({
          id: "surffish-test",
          title: "Surffish",
          body: "Notifications work.",
        });
      }
    })
    .catch(() => notificationPermission.set("unavailable"));
};

// The update check (nsh/updater): nsh.json's github source. A development
// run has no source to update from, so it resolves to null — "up to date".
interface UpdateInfo {
  checking: boolean;
  update: AppUpdate | null;
  error: string;
}
const updateInfo = signal<UpdateInfo>({
  checking: false,
  update: null,
  error: "",
});
// The update channel: "beta" checks the package's declared `beta`
// channel manifest instead of the default source. Channels need a
// signing publicKey in nsh.json, which a maintainer adds with the first
// beta manifest; until then a beta check rejects and falls back to the
// default source, so the toggle is safe to ship first.
const updateChannel = signal<"stable" | "beta">("stable");
const setUpdateChannel = (channel: "stable" | "beta") => {
  updateChannel.set(channel);
  persist("surffish.updatechannel", channel);
};
const channelChip = (id: "stable" | "beta", label: string) => {
  const selected = updateChannel() === id;
  return (
    <View
      role="button"
      accessibilityLabel={`Update channel ${label}`}
      onPress={() => setUpdateChannel(id)}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      style={{
        height: 30,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? pal().accent : pal().hairline,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: selected ? pal().rowSelected : pal().field,
      }}
    >
      <Text
        style={{ fontSize: 12, color: selected ? pal().accent : pal().ink }}
      >
        {label}
      </Text>
    </View>
  );
};

// Periodic automatic update checks (app, Bramble, and installed extensions).
const AUTO_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const autoUpdateChecksEnabled = signal(true);
const setAutoUpdateChecksEnabled = (enabled: boolean) => {
  autoUpdateChecksEnabled.set(enabled);
  persist("surffish.autoupdatechecks", enabled);
};
const notifiedUpdateKeys = new Set<string>();
const dismissedUpdateKeys = signal<string[]>([]);
const notifyUpdateAvailable = (key: string, title: string, body: string) => {
  if (notifiedUpdateKeys.has(key)) return;
  notifiedUpdateKeys.add(key);
  void Notifications.show({
    id: `update:${key}`,
    title,
    body,
  }).catch(() => undefined);
};
const notifyAppUpdate = (update: AppUpdate | null) => {
  if (!update?.version) return;
  notifyUpdateAvailable(
    `app:${update.version}`,
    "Surffish update available",
    `Version ${update.version} is ready in Settings → About.`,
  );
};

const checkUpdates = () => {
  if (updateInfo().checking) return;
  updateInfo.set({ checking: true, update: null, error: "" });
  const attempt = (channel?: "beta") =>
    checkForUpdate(channel ? { channel } : undefined);
  const first =
    updateChannel() === "beta" ? attempt("beta") : attempt(undefined);
  first
    .then((update) => {
      updateInfo.set({ checking: false, update, error: "" });
      notifyAppUpdate(update);
    })
    .catch(() => {
      // The package declares no beta channel yet (or the check failed):
      // fall back to the default source once, then report the error.
      if (updateChannel() === "beta") {
        attempt(undefined)
          .then((update) => {
            updateInfo.set({ checking: false, update, error: "" });
            notifyAppUpdate(update);
          })
          .catch((error) =>
            updateInfo.set({
              checking: false,
              update: null,
              error: String(error),
            }),
          );
      } else {
        updateInfo.set({ checking: false, update: null, error: "" });
      }
    });
};

// ---- the SSH tunnel's state, the kill switch and the site routes ------------
//
// The frame owns these; the native side holds the tunnel (Electron's
// proxy-kill-switch.ts's job: while the kill switch is on, a tunnel that
// drops keeps its proxy configuration in force, so requests fail instead of
// leaking direct — and a site route's Direct host bypasses the proxy, as
// Electron's per-site Direct rules keep working while it blocks).
const sshTarget = signal(SshProxy.defaultTarget());
const sshPort = signal("1080");
// Last proxy probe result (Settings → Connection "Test connection").
const proxyTestResult = signal<string | null>(null);
const sshLan = signal(false);
const sshReconnect = signal(false);
const sshInputError = signal("");
const awaitingStartupProxy = signal(true);
const setSshReconnect = (enabled: boolean): void => {
  sshReconnect.set(enabled);
  persist("surffish.sshreconnect", enabled);
};
const sshStatus = signal<ProxyStatus>(SshProxy.status());
const proxyKill = signal(false);

/** Phases in which the tunnel is down or coming up. With the kill switch
 *  on, traffic is blocked through them (Electron's blocking states); a
 *  stopped tunnel is the proxy switched off, not down. */
const PROXY_DOWN_PHASES: ProxyPhase[] = ["connecting", "retrying", "failed"];

const proxyBlocked = (): boolean =>
  proxyKill() && PROXY_DOWN_PHASES.includes(sshStatus().phase);

/** The kill switch row's state line, as Electron's settings row shows it. */
const proxyKillStateHint = (): string => {
  if (!proxyKill()) return "";
  const phase = sshStatus().phase;
  if (phase === "stopped") return " Turns on when the SSH proxy is running.";
  if (proxyBlocked()) return " Proxy unreachable: traffic is blocked now.";
  if (phase === "connected") return " Watching: proxy reachable.";
  return " Checking the proxy…";
};

const setProxyKillEnabled = (enabled: boolean): void => {
  proxyKill.set(enabled);
  persist("surffish.proxykill", enabled);
  SshProxy.setKillSwitch(enabled);
};

// The banner's Retry: bring the tunnel up now. Electron's Retry probes
// immediately; the PoC's supervisor already retries on its own, so Retry
// restarts the tunnel instead — a reconnected supervisor resumes traffic
// the same way Electron's first good probe does.
const proxyRetryPending = signal(false);

const startSshTunnel = (remember = false): void => {
  sshInputError.set("");
  try {
    SshProxy.start(sshTarget(), sshPort(), sshLan());
    sshStatus.set(SshProxy.status());
    if (remember) setSshReconnect(true);
  } catch (error) {
    sshInputError.set(error instanceof Error ? error.message : String(error));
  }
};

const stopSshTunnel = (): void => {
  setSshReconnect(false);
  proxyRetryPending.set(false);
  SshProxy.stop();
};

const retrySshTunnel = (): void => {
  const phase = sshStatus().phase;
  if (phase === "stopped" || phase === "failed") {
    startSshTunnel();
    return;
  }
  proxyRetryPending.set(true);
  SshProxy.stop();
};

// ---- site routes (Electron's per-site proxy routing) ------------------------
//
// Host → route rules. A Direct site loads without the proxy — the native
// side excludes it from the SOCKS configuration, so it keeps working while
// the kill switch blocks — and everything else uses the SSH proxy. WebKit's
// proxy is store-global and its match is a domain suffix, so an exact-host
// rule also covers its subdomains: Electron's exact/wildcard distinction
// collapses here (the honest ◐ of this port).
interface SiteRoute {
  pattern: string;
  route: "proxy" | "direct";
}

const siteRoutes = signal<SiteRoute[]>([]);

/** Lower-case, no trailing dot, brackets off an IPv6 literal (Electron's
 *  normalizeHost). */
function normalizeRouteHost(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  while (value.endsWith(".")) value = value.slice(0, -1);
  return value;
}

function isLoopbackRouteHost(host: string): boolean {
  const value = normalizeRouteHost(host);
  return (
    value === "localhost" ||
    value.endsWith(".localhost") ||
    value === "::1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
  );
}

/** Normalise a typed rule pattern: `example.com`, `*.example.com`,
 *  `.example.com` or a pasted URL (Electron's normalizeRulePattern). Null
 *  when it isn't a usable host pattern. */
function normalizeSiteRoutePattern(raw: string): string | null {
  let value = raw.trim();
  let wildcard = false;
  if (value.startsWith("*.")) {
    wildcard = true;
    value = value.slice(2);
  } else if (value.startsWith(".")) {
    wildcard = true;
    value = value.slice(1);
  }
  if (value.includes("*")) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      return null;
    }
  } else {
    value = value.replace(/[/?#].*$/, "");
  }
  const host = normalizeRouteHost(value);
  if (!host) return null;
  if (host.includes(":"))
    return wildcard || !/^[0-9a-f:.]+$/.test(host) ? null : host;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return null;
  return wildcard ? `*.${host}` : host;
}

/** The domain suffix the native side matches against (Electron's wildcard
 *  collapses onto the suffix: `*.example.com` and `example.com` both match
 *  example.com and its subdomains natively). */
function siteRouteSuffix(pattern: string): string {
  return pattern.startsWith("*.") ? pattern.slice(2) : pattern;
}

/** Set (or with null, remove) the rule for one pattern, keeping order. */
function withSiteRouteForPattern(
  rules: SiteRoute[],
  pattern: string,
  route: "proxy" | "direct" | null,
): SiteRoute[] {
  const next = rules.filter((rule) => rule.pattern !== pattern);
  if (route) next.push({ pattern, route });
  return next;
}

/** A lenient parse of the persisted rules (bad entries drop, as Electron's
 *  parse does — a rule's route can only fail towards the proxy). */
function parseSiteRoutes(raw: unknown): SiteRoute[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const routes: SiteRoute[] = [];
  for (const entry of raw) {
    const record = entry as { pattern?: unknown; route?: unknown } | null;
    if (!record || typeof record.pattern !== "string") continue;
    const pattern = normalizeSiteRoutePattern(record.pattern);
    if (
      !pattern ||
      seen.has(pattern) ||
      isLoopbackRouteHost(pattern.replace(/^\*\./, ""))
    )
      continue;
    seen.add(pattern);
    routes.push({
      pattern,
      route: record.route === "direct" ? "direct" : "proxy",
    });
  }
  return routes;
}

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

const setSiteRoutes = (rules: SiteRoute[]): void => {
  siteRoutes.set(rules);
  persist("surffish.siteroutes", rules);
  applySiteRouteExclusions();
};

/** Add one rule from the row's input; the message is the row's error, or
 *  null when the rule landed. */
const addSiteRouteFrom = (
  raw: string,
  route: "proxy" | "direct",
): string | null => {
  const pattern = normalizeSiteRoutePattern(raw);
  if (!pattern)
    return `“${raw.trim() || "(blank)"}” isn't a site pattern. Use example.com or *.example.com.`;
  if (isLoopbackRouteHost(pattern.replace(/^\*\./, "")))
    return `${pattern}: local addresses always connect directly.`;
  if (siteRoutes().some((rule) => rule.pattern === pattern))
    return `${pattern} already has a rule.`;
  setSiteRoutes(withSiteRouteForPattern(siteRoutes(), pattern, route));
  return null;
};

function pruneHistory(entries: HistoryEntry[]): HistoryEntry[] {
  const ms = RETENTIONS[retention()];
  if (!ms) return entries;
  const cutoff = Date.now() - ms;
  return entries.filter((entry) => entry.at >= cutoff);
}

function persist(key: string, value: unknown): void {
  void Storage.setItem(key, JSON.stringify(value)).catch(() => undefined);
}

async function hydrate(): Promise<void> {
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
  const parse = <T,>(raw: string | null, fallback: T): T => {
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
  railPinned.set(parse(railRaw, false));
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
      parse(railWidthRaw, RAIL_PANEL_WIDTH),
      RAIL_MIN_WIDTH,
      RAIL_MAX_WIDTH,
    ),
  );
  glanceEnabled.set(parse(glanceRaw, true));
  commandPaletteEnabled.set(parse(commandPaletteRaw, true));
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
  preconnectEnabled.set(parse(preconnectRaw, true));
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
    nextSpaceId = Math.max(...loadedSpaces.map((space) => space.id)) + 1;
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
  quickUnlockEnabled.set(parse(quickUnlockEnabledRaw, true));
  quickUnlockBiometryOnly.set(parse(quickUnlockBiometryOnlyRaw, true));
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

type ToolbarButtonId =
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

interface ToolbarButtonDef {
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

const TOOLBAR_BUTTONS: Record<ToolbarButtonId, ToolbarButtonDef> = {
  back: {
    label: "Back",
    hint: "Back through the tab's history; right-click it for the history menu.",
    icon: "chevron.backward",
    side: "nav",
  },
  forward: {
    label: "Forward",
    hint: "Forward through the tab's history; right-click it for the history menu.",
    icon: "chevron.forward",
    side: "nav",
  },
  reload: {
    label: "Reload / stop",
    hint: "Reloads the page, or stops it while it loads.",
    icon: "arrow.clockwise",
    side: "nav",
  },
  home: {
    label: "Home",
    hint: "Opens the homepage (Settings → General).",
    icon: "house",
    side: "nav",
    hiddenByDefault: true,
  },
  reader: {
    label: "Reader mode",
    hint: "The richest article in a readable column; web pages only.",
    icon: "book",
    side: "nav",
    webOnly: true,
    hiddenByDefault: true,
  },
  speak: {
    label: "Read aloud",
    hint: "Reads the page aloud with the system voice; web pages only.",
    icon: "speaker.wave.2",
    side: "nav",
    webOnly: true,
    hiddenByDefault: true,
  },
  screenshot: {
    label: "Screenshot",
    hint: "Saves a snapshot of the page; web pages only.",
    icon: "camera",
    side: "nav",
    webOnly: true,
    hiddenByDefault: true,
  },
  reading: {
    label: "Reading list",
    hint: "Opens the shelf's reading list.",
    icon: "text.bookmarked",
    side: "actions",
    hiddenByDefault: true,
  },
  adshield: {
    label: "Ad blocker",
    hint: "Blocks ads for the active site; the global switch is in Settings → Extensions.",
    icon: "shield",
    side: "actions",
  },
  mute: {
    label: "Mute this tab",
    hint: "The PoC's Cast slot: mutes the active tab's media.",
    icon: "speaker.slash",
    side: "actions",
    hiddenByDefault: true,
    contextual: "audio",
  },
  history: {
    label: "History",
    hint: "Opens the shelf's history panel.",
    icon: "clock.arrow.circlepath",
    side: "actions",
    hiddenByDefault: true,
  },
  downloads: {
    label: "Downloads",
    hint: "Opens the shelf's downloads panel.",
    icon: "arrow.down.circle",
    side: "actions",
    hiddenByDefault: true,
    contextual: "downloads",
  },
  shelf: {
    label: "Shelf toggle",
    hint: "Pins the right shelf open.",
    icon: "sidebar.right",
    side: "actions",
    hiddenByDefault: true,
  },
  split: {
    label: "Split view",
    hint: "Shows a second tab beside the active one.",
    icon: "rectangle.split.2x1",
    side: "actions",
    hiddenByDefault: true,
  },
  settings: {
    label: "Settings",
    hint: "Opens Settings.",
    icon: "gearshape",
    side: "actions",
    // Folded into the ⋯ overflow so the band stays clean; reachable
    // there (and via the menu bar / ⌘,).
    hiddenByDefault: true,
  },
};

// The two clusters, in their default order; hidden buttons keep their slot.
const NAV_BUTTON_IDS: ToolbarButtonId[] = [
  "back",
  "forward",
  "reload",
  "home",
  "reader",
  "speak",
  "screenshot",
];
const ACTION_BUTTON_IDS: ToolbarButtonId[] = [
  "reading",
  "adshield",
  "mute",
  "history",
  "downloads",
  "shelf",
  "split",
  "settings",
];
const DEFAULT_HIDDEN_TOOLBAR_BUTTONS: ToolbarButtonId[] = (
  Object.keys(TOOLBAR_BUTTONS) as ToolbarButtonId[]
).filter((id) => TOOLBAR_BUTTONS[id].hiddenByDefault);

interface ToolbarLayoutState {
  version: number;
  /** Each side's buttons, left to right. */
  nav: ToolbarButtonId[];
  actions: ToolbarButtonId[];
  /** Buttons off the band; they keep their slot in the order. */
  hidden: ToolbarButtonId[];
}

const TOOLBAR_LAYOUT_VERSION = 5;

const cloneToolbarLayout = (
  layout: ToolbarLayoutState,
): ToolbarLayoutState => ({
  version: TOOLBAR_LAYOUT_VERSION,
  nav: [...layout.nav],
  actions: [...layout.actions],
  hidden: [...layout.hidden],
});

const DEFAULT_TOOLBAR_LAYOUT: ToolbarLayoutState = {
  version: TOOLBAR_LAYOUT_VERSION,
  nav: [...NAV_BUTTON_IDS],
  actions: [...ACTION_BUTTON_IDS],
  hidden: [...DEFAULT_HIDDEN_TOOLBAR_BUTTONS],
};

/**
 * Read a stored layout. Nothing stored, an unknown version or junk gives the
 * defaults; each side keeps the ids it knows, in the stored order, and ids
 * missing from it re-insert at their default position (after the id that
 * precedes them by default) — Electron's parseToolbarLayout, per side.
 */
function parseToolbarSideIds(
  value: unknown,
  defaults: ToolbarButtonId[],
): ToolbarButtonId[] {
  const order: ToolbarButtonId[] = [];
  if (Array.isArray(value))
    for (const entry of value) {
      if (
        typeof entry !== "string" ||
        !defaults.includes(entry as ToolbarButtonId) ||
        order.includes(entry as ToolbarButtonId)
      )
        continue;
      order.push(entry as ToolbarButtonId);
    }
  defaults.forEach((id, index) => {
    if (order.includes(id)) return;
    const before = defaults
      .slice(0, index)
      .reverse()
      .find((other) => order.includes(other));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id);
  });
  return order;
}

function parseToolbarLayoutState(value: unknown): ToolbarLayoutState {
  if (!value || typeof value !== "object")
    return cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT);
  const raw = value as {
    version?: unknown;
    nav?: unknown;
    actions?: unknown;
    hidden?: unknown;
  };
  if (raw.version !== undefined && raw.version !== TOOLBAR_LAYOUT_VERSION)
    return cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT);
  const known = [...NAV_BUTTON_IDS, ...ACTION_BUTTON_IDS];
  const hidden = Array.isArray(raw.hidden)
    ? raw.hidden.filter(
        (id): id is ToolbarButtonId =>
          typeof id === "string" && known.includes(id as ToolbarButtonId),
      )
    : [];
  return {
    version: TOOLBAR_LAYOUT_VERSION,
    nav: parseToolbarSideIds(raw.nav, NAV_BUTTON_IDS),
    actions: parseToolbarSideIds(raw.actions, ACTION_BUTTON_IDS),
    hidden: [...new Set(hidden)],
  };
}

function isDefaultToolbarLayout(layout: ToolbarLayoutState): boolean {
  return (
    layout.nav.every((id, index) => id === DEFAULT_TOOLBAR_LAYOUT.nav[index]) &&
    layout.actions.every(
      (id, index) => id === DEFAULT_TOOLBAR_LAYOUT.actions[index],
    ) &&
    DEFAULT_HIDDEN_TOOLBAR_BUTTONS.every((id) => layout.hidden.includes(id)) &&
    layout.hidden.every((id) => DEFAULT_HIDDEN_TOOLBAR_BUTTONS.includes(id))
  );
}

const toolbarLayout = signal<ToolbarLayoutState>(
  cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT),
);

const setToolbarLayoutState = (next: ToolbarLayoutState): void => {
  toolbarLayout.set(next);
  persist("surffish.toolbar", next);
};

/** Settings' ◀ ▶ and the right-click menu's Move items: one step within the
 *  button's side. Electron drags buttons to reorder; the band has no drag. */
const shiftToolbarButton = (
  side: "nav" | "actions",
  id: ToolbarButtonId,
  delta: -1 | 1,
): void => {
  const layout = toolbarLayout();
  const order = layout[side];
  const index = order.indexOf(id);
  const target = order[index + delta];
  if (index < 0 || !target) return;
  const next = order.filter((other) => other !== id);
  next.splice(next.indexOf(target) + (delta > 0 ? 1 : 0), 0, id);
  setToolbarLayoutState(
    side === "nav" ? { ...layout, nav: next } : { ...layout, actions: next },
  );
};

const toggleToolbarButtonHidden = (id: ToolbarButtonId): void => {
  const layout = toolbarLayout();
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((other) => other !== id)
    : [...layout.hidden, id];
  setToolbarLayoutState({ ...layout, hidden });
};

const resetToolbarLayout = (): void => {
  setToolbarLayoutState(cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT));
};

/** What a toolbar button draws and does right now. The frame builds these
 *  from live state; the layout picks which appear and in which order. */
interface ToolbarButtonSpec {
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

const SEARCH_URLS: Record<SearchEngineId, (query: string) => string> = {
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  brave: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
};

// ---- clean links (Electron's shared/clean-link.ts) -------------------------
//
// Clean links: drop click-tracking and share-attribution query parameters so
// a link carries only what the page needs. Unknown parameters are kept; the
// raw encoding of whatever survives is left exactly as it was.

// Tracking parameters removed on every site (compared lowercased).
const GLOBAL_TRACKING_PARAMS = new Set([
  // ad click ids
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "yclid",
  "twclid",
  "ttclid",
  "li_fat_id",
  "epik",
  "rdt_cid",
  "scclid",
  "irclickid",
  "srsltid",
  // email / marketing platforms
  "mc_eid",
  "mc_cid",
  "_hsenc",
  "_hsmi",
  "__hssc",
  "__hstc",
  "__hsfp",
  "hsctatracking",
  "mkt_tok",
  "oly_anon_id",
  "oly_enc_id",
  "vero_id",
  "vero_conv",
  "wickedid",
  "rb_clickid",
  "s_cid",
  "ml_subscriber",
  "ml_subscriber_hash",
  // analytics cross-domain linkers
  "_ga",
  "_gl",
  "_ke",
  "_kx",
  // social share attribution
  "igshid",
  "igsh",
  "ref_src",
  "ref_url",
]);

// Prefixes removed everywhere (utm_source, utm_medium, ... and Piwik/Matomo's pk_ / mtm_).
const GLOBAL_TRACKING_PREFIXES = ["utm_", "pk_", "mtm_"];

// Parameters that are only tracking on particular sites (elsewhere `si` or
// `t` can be real state).
const SITE_TRACKING_PARAMS: ReadonlyArray<{
  hosts: readonly string[];
  params: ReadonlySet<string>;
}> = [
  {
    hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
    params: new Set(["si", "feature", "pp"]),
  },
  {
    hosts: ["spotify.com", "spotify.link"],
    params: new Set(["si", "context", "nd"]),
  },
  { hosts: ["twitter.com", "x.com"], params: new Set(["s", "t"]) },
  { hosts: ["instagram.com"], params: new Set(["igsh", "img_index"]) },
  {
    hosts: ["tiktok.com"],
    params: new Set([
      "_r",
      "_t",
      "is_from_webapp",
      "sender_device",
      "is_copy_url",
      "share_app_id",
      "share_link_id",
    ]),
  },
  {
    hosts: ["linkedin.com"],
    params: new Set(["trk", "trkinfo", "lipi", "licu", "rcm"]),
  },
  { hosts: ["reddit.com"], params: new Set(["share_id", "rdt"]) },
  { hosts: ["facebook.com"], params: new Set(["mibextid", "sfnsn"]) },
  {
    hosts: [
      "amazon.com",
      "amazon.co.uk",
      "amazon.com.au",
      "amazon.de",
      "amazon.ca",
    ],
    params: new Set([
      "pd_rd_r",
      "pd_rd_w",
      "pd_rd_wg",
      "pf_rd_p",
      "pf_rd_r",
      "pd_rd_i",
      "content-id",
      "ref",
      "qid",
      "sr",
      "crid",
      "sprefix",
      "dib",
      "dib_tag",
    ]),
  },
];

function hostMatches(hostname: string, host: string): boolean {
  return hostname === host || hostname.endsWith(`.${host}`);
}

function isTrackingParam(name: string, hostname = ""): boolean {
  const key = name.toLowerCase();
  if (GLOBAL_TRACKING_PARAMS.has(key)) return true;
  if (GLOBAL_TRACKING_PREFIXES.some((prefix) => key.startsWith(prefix)))
    return true;
  const host = hostname.toLowerCase();
  return SITE_TRACKING_PARAMS.some(
    (site) =>
      site.params.has(key) &&
      site.hosts.some((candidate) => hostMatches(host, candidate)),
  );
}

function decodeParamName(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    return raw;
  }
}

/** Returns the link without tracking parameters; non-http(s) or unparsable input comes back unchanged. */
function cleanLinkUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return input;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return input;
  const query = url.search.startsWith("?") ? url.search.slice(1) : url.search;
  const kept = query
    ? query.split("&").filter((part) => {
        if (!part) return false;
        const name = decodeParamName(part.split("=", 1)[0] ?? "");
        return !isTrackingParam(name, url.hostname);
      })
    : [];
  const nextQuery = kept.join("&");
  // Some sites put utm params in the fragment (#utm_source=...); drop a
  // fragment made only of them.
  let stripFragment = false;
  if (url.hash.length > 1 && url.hash.includes("=")) {
    const parts = url.hash.slice(1).split("&");
    stripFragment = parts.every((part) =>
      isTrackingParam(
        decodeParamName(part.split("=", 1)[0] ?? ""),
        url.hostname,
      ),
    );
  }
  // Nothing to strip: keep the URL exactly as it was (no normalising an
  // untouched link into a different string, e.g. adding a trailing slash).
  if (nextQuery === query && !stripFragment) return input;
  url.search = nextQuery ? `?${nextQuery}` : "";
  if (stripFragment) url.hash = "";
  return url.toString();
}

// ---- search keywords (Electron's shared/search-keywords.ts) ----------------
//
// Custom omnibox keywords / search engines (Chrome's "site search" plus
// DuckDuckGo-style !bangs): `gh surffish` or `surffish !gh` routes to the
// engine's search URL with the query encoded; a bare `!gh` opens its home.

interface CustomSearchEngine {
  id: string;
  name: string;
  /** Lower-case, no spaces: typed as `keyword query` or `!keyword` anywhere in the query. */
  keyword: string;
  /** https URL with `%s` where the (URL-encoded) query goes. */
  urlTemplate: string;
}

interface KeywordSearchMatch {
  engine: CustomSearchEngine;
  query: string;
  via: "keyword" | "bang";
  /** Where to go: the template with the query, or the engine's home page for a bare `!bang`. */
  url: string;
}

const MAX_CUSTOM_SEARCH_ENGINES = 50;
const MAX_NAME_LENGTH = 60;
const MAX_KEYWORD_LENGTH = 24;
const MAX_TEMPLATE_LENGTH = 2048;
const KEYWORD_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

const DEFAULT_CUSTOM_SEARCH_ENGINES: readonly CustomSearchEngine[] = [
  {
    id: "google",
    name: "Google",
    keyword: "g",
    urlTemplate: "https://www.google.com/search?q=%s",
  },
  {
    id: "duckduckgo",
    name: "DuckDuckGo",
    keyword: "d",
    urlTemplate: "https://duckduckgo.com/?q=%s",
  },
  {
    id: "brave",
    name: "Brave Search",
    keyword: "b",
    urlTemplate: "https://search.brave.com/search?q=%s",
  },
  {
    id: "youtube",
    name: "YouTube",
    keyword: "yt",
    urlTemplate: "https://www.youtube.com/results?search_query=%s",
  },
  {
    id: "wikipedia",
    name: "Wikipedia",
    keyword: "w",
    urlTemplate: "https://en.wikipedia.org/wiki/Special:Search?search=%s",
  },
  {
    id: "github",
    name: "GitHub",
    keyword: "gh",
    urlTemplate: "https://github.com/search?q=%s",
  },
  {
    id: "npm",
    name: "npm",
    keyword: "npm",
    urlTemplate: "https://www.npmjs.com/search?q=%s",
  },
];

function normalizeSearchKeyword(value: unknown): string {
  return typeof value === "string"
    ? value.trim().replace(/^!+/, "").toLowerCase()
    : "";
}

/** Null when valid, otherwise a short message for the settings form. */
function validateSearchTemplate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "Enter a URL.";
  const template = value.trim();
  if (template.length > MAX_TEMPLATE_LENGTH) return "That URL is too long.";
  if (!template.includes("%s"))
    return "The URL must contain %s where the search terms go.";
  let url: URL;
  try {
    url = new URL(template.replaceAll("%s", "surffish"));
  } catch {
    return "That isn’t a valid URL.";
  }
  if (url.protocol !== "https:") return "Only https:// URLs are allowed.";
  if (!url.hostname || !url.hostname.includes("."))
    return "The URL needs a real host name.";
  if (url.username || url.password)
    return "The URL can’t contain a username or password.";
  return null;
}

function validateSearchKeyword(
  value: unknown,
  others: readonly CustomSearchEngine[],
  selfId?: string,
): string | null {
  const keyword = normalizeSearchKeyword(value);
  if (!keyword) return "Enter a keyword.";
  if (keyword.length > MAX_KEYWORD_LENGTH)
    return `Keywords are at most ${MAX_KEYWORD_LENGTH} characters.`;
  if (!KEYWORD_PATTERN.test(keyword))
    return "Use letters, numbers, - or _ (no spaces or dots).";
  if (
    others.some((engine) => engine.id !== selfId && engine.keyword === keyword)
  )
    return `“${keyword}” is already used by another engine.`;
  return null;
}

/** Null when the whole engine is valid against the rest of the list. */
function validateCustomSearchEngine(
  engine: Pick<CustomSearchEngine, "name" | "keyword" | "urlTemplate"> & {
    id?: string;
  },
  others: readonly CustomSearchEngine[],
): string | null {
  if (!engine.name.trim()) return "Enter a name.";
  if (engine.name.trim().length > MAX_NAME_LENGTH)
    return `Names are at most ${MAX_NAME_LENGTH} characters.`;
  return (
    validateSearchKeyword(engine.keyword, others, engine.id) ??
    validateSearchTemplate(engine.urlTemplate)
  );
}

/** Drop anything invalid or duplicated; a missing/garbled list falls back to the defaults. */
function parseCustomSearchEngines(value: unknown): CustomSearchEngine[] {
  if (!Array.isArray(value))
    return DEFAULT_CUSTOM_SEARCH_ENGINES.map((engine) => ({ ...engine }));
  const engines: CustomSearchEngine[] = [];
  const ids = new Set<string>();
  for (const candidate of value) {
    if (engines.length >= MAX_CUSTOM_SEARCH_ENGINES) break;
    if (typeof candidate !== "object" || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    if (
      typeof record.id !== "string" ||
      !record.id.trim() ||
      ids.has(record.id)
    )
      continue;
    if (
      typeof record.name !== "string" ||
      typeof record.urlTemplate !== "string"
    )
      continue;
    const engine: CustomSearchEngine = {
      id: record.id.trim().slice(0, 64),
      name: record.name.trim(),
      keyword: normalizeSearchKeyword(record.keyword),
      urlTemplate: record.urlTemplate.trim(),
    };
    if (validateCustomSearchEngine(engine, engines)) continue;
    ids.add(engine.id);
    engines.push(engine);
  }
  return engines;
}

/** Fill `%s` with the encoded query. */
function buildKeywordSearchUrl(template: string, query: string): string {
  return template.replaceAll("%s", encodeURIComponent(query));
}

function engineHomeUrl(template: string): string {
  try {
    return `${new URL(template.replaceAll("%s", "")).origin}/`;
  } catch {
    return template.replaceAll("%s", "");
  }
}

function findEngine(
  keyword: string,
  engines: readonly CustomSearchEngine[],
): CustomSearchEngine | undefined {
  const normalized = keyword.toLowerCase();
  return engines.find((engine) => engine.keyword === normalized);
}

/**
 * `yt cats` (keyword then a space) or `cats !yt` / `!yt cats` (a bang token
 * anywhere). Explicit URLs are never rewritten, so `https://x.test/#!g`
 * stays a URL.
 */
function parseKeywordSearch(
  input: string,
  engines: readonly CustomSearchEngine[],
): KeywordSearchMatch | null {
  const value = input.trim();
  if (!value || engines.length === 0) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/\s/.test(value)) return null;

  // Bang first: `!yt` wins even when the first word happens to be another keyword.
  const tokens = value.split(/\s+/);
  const bangIndex = tokens.findIndex(
    (token) =>
      /^![a-z0-9][a-z0-9_-]*$/i.test(token) &&
      findEngine(token.slice(1), engines),
  );
  if (bangIndex >= 0) {
    const engine = findEngine(tokens[bangIndex]!.slice(1), engines)!;
    const query = tokens
      .filter((_token, index) => index !== bangIndex)
      .join(" ")
      .trim();
    return {
      engine,
      query,
      via: "bang",
      url: query
        ? buildKeywordSearchUrl(engine.urlTemplate, query)
        : engineHomeUrl(engine.urlTemplate),
    };
  }

  const match = /^(\S+)\s+(\S[\s\S]*)$/.exec(value);
  if (!match) return null;
  const engine = findEngine(match[1]!, engines);
  if (!engine) return null;
  const query = match[2]!.trim();
  return {
    engine,
    query,
    via: "keyword",
    url: buildKeywordSearchUrl(engine.urlTemplate, query),
  };
}

/** New engine id from its name, unique within the list. */
function makeSearchEngineId(
  name: string,
  existing: readonly CustomSearchEngine[],
): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "engine";
  let id = base;
  for (let n = 2; existing.some((engine) => engine.id === id); n += 1)
    id = `${base}-${n}`;
  return id;
}

const searchKeywords = signal<CustomSearchEngine[]>(
  DEFAULT_CUSTOM_SEARCH_ENGINES.map((engine) => ({ ...engine })),
);

/** Null on success, otherwise the settings form's error message. */
function addSearchKeyword(
  name: string,
  keyword: string,
  urlTemplate: string,
): string | null {
  const current = searchKeywords();
  if (current.length >= MAX_CUSTOM_SEARCH_ENGINES)
    return `Up to ${MAX_CUSTOM_SEARCH_ENGINES} search engines.`;
  const id = makeSearchEngineId(name, current);
  const error = validateCustomSearchEngine(
    { id, name, keyword, urlTemplate },
    current,
  );
  if (error) return error;
  const next = [
    ...current,
    {
      id,
      name: name.trim(),
      keyword: normalizeSearchKeyword(keyword),
      urlTemplate: urlTemplate.trim(),
    },
  ];
  searchKeywords.set(next);
  persist("surffish.keywords", next);
  return null;
}

function removeSearchKeyword(id: string): void {
  const next = searchKeywords().filter((engine) => engine.id !== id);
  searchKeywords.set(next);
  persist("surffish.keywords", next);
}

// ---- HTTPS-only mode (Electron's shared/https-only.ts) --------------------
//
// When on, top-level http:// navigations load their https:// twin. Local
// and private hosts are never upgraded, explicit ports are left alone, and
// a per-site exception (a "Continue to HTTP" choice) opts a host out.

const MAX_HTTPS_EXCEPTIONS = 500;

function ipv4Parts(host: string): number[] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split(".").map(Number);
  return parts.every((part) => part >= 0 && part <= 255) ? parts : null;
}

/** Hosts that never get upgraded: loopback, LAN names, private and link-local addresses, single-label intranet names. */
function isLocalOrPrivateHost(hostnameInput: string): boolean {
  const host = hostnameInput
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa")
  )
    return true;
  const v4 = ipv4Parts(host);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    return (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(":")) {
    return (
      host === "::1" ||
      host === "::" ||
      /^f[cd][0-9a-f]{2}:/.test(host) ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:192.168.")
    );
  }
  // Single-label names ("nas", "router") are intranet hosts with no public certificate.
  return !host.includes(".");
}

function normalizeHttpsExceptions(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const hosts: string[] = [];
  for (const value of input) {
    if (typeof value !== "string") continue;
    const host = value.trim().toLowerCase();
    if (
      !host ||
      host.length > 253 ||
      /[\s/:@]/.test(host) ||
      hosts.includes(host)
    )
      continue;
    hosts.push(host);
  }
  return hosts.slice(-MAX_HTTPS_EXCEPTIONS);
}

/**
 * The https:// URL to load instead of `url`, or null to leave it alone.
 * Like Chrome's HTTPS upgrades, only default-port http URLs are upgraded,
 * and never local or excepted hosts.
 */
function httpsUpgradeTarget(
  url: string,
  exceptions: ReadonlySet<string>,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.port !== "" ||
    parsed.username ||
    parsed.password
  )
    return null;
  const host = parsed.hostname.toLowerCase();
  if (isLocalOrPrivateHost(host) || exceptions.has(host)) return null;
  // Swap only the scheme, preserving the rest of the URL exactly: an
  // upgraded link should not be normalised into a different string (e.g.
  // gaining a trailing slash), matching how the frame shows typed URLs.
  return url.trim().replace(/^http:/i, "https:");
}

/** The http:// URL an upgraded https:// URL came from. */
function httpFallbackUrl(httpsUrl: string): string | null {
  try {
    const parsed = new URL(httpsUrl);
    if (parsed.protocol !== "https:") return null;
    return httpsUrl.trim().replace(/^https:/i, "http:");
  } catch {
    return null;
  }
}

const httpsOnly = signal(false);
const httpsExceptions = signal<string[]>([]);

function setHttpsOnly(enabled: boolean): void {
  httpsOnly.set(enabled);
  persist("surffish.httpsonly", enabled);
}

function addHttpsException(host: string): void {
  const next = normalizeHttpsExceptions([...httpsExceptions(), host]);
  httpsExceptions.set(next);
  persist("surffish.httpsexceptions", next);
}

/** The https:// twin of an http:// navigation when the mode upgrades it; otherwise the URL itself. */
function upgradeForHttpsOnly(url: string): string {
  return httpsUpgradeTarget(url, new Set(httpsExceptions())) ?? url;
}

// ---- Cloudflare challenge round-host rewrite (src/shared/cloudflare-challenge.ts) ----
// Dead challenge-round hosts (brunhild/hagen have no working address) are
// rewritten onto the platform host. Electron disabled this by default —
// the probe showed the rewritten assets 404 — so it stays opt-in here too.
const CHALLENGE_PLATFORM_HOST = "challenges.cloudflare.com";
const CHALLENGE_ROUND_HOSTS = new Set([
  "brunhild.challenges.cloudflare.com",
  "hagen.challenges.cloudflare.com",
  "ca2-cdn-cfchl.cloudflarechallenges.com",
]);
const cloudflareRewrite = signal(false);

function setCloudflareRewrite(enabled: boolean): void {
  cloudflareRewrite.set(enabled);
  persist("surffish.cfrewrite", enabled);
}

function cloudflareChallengeTarget(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.port !== "" ||
    parsed.username ||
    parsed.password ||
    !CHALLENGE_ROUND_HOSTS.has(parsed.hostname.toLowerCase().replace(/\.$/, ""))
  )
    return null;
  parsed.host = CHALLENGE_PLATFORM_HOST;
  return parsed.toString();
}

/** Final navigation URL: HTTPS-only upgrade, then the opt-in Cloudflare rewrite. */
function rewriteNavigationUrl(url: string): string {
  const upgraded = upgradeForHttpsOnly(url);
  return cloudflareRewrite()
    ? (cloudflareChallengeTarget(upgraded) ?? upgraded)
    : upgraded;
}

// The http:// URL a tab's last upgrade came from: a site that bounces
// straight back to http is a redirect loop, not a site with HTTPS (the
// request gate in Electron does the same within a short window).
const httpsUpgrades = new Map<number, { httpUrl: string; at: number }>();

// ---- external-protocol routing (src/shared/navigation.ts) ------------------

/** Schemes never handed to the OS: they execute shell commands or reach
 *  local resources (file, shell, javascript, …), are browser-internal
 *  (chrome, surffish, devtools, …) or are dead ones Chromium no longer
 *  loads (ftp, ws, …) — Electron's hard denylist. */
const BLOCKED_EXTERNAL_SCHEMES = new Set([
  "about",
  "afp",
  "applescript",
  "blob",
  "chrome",
  "chrome-extension",
  "chrome-search",
  "chrome-untrusted",
  "data",
  "devtools",
  "disk",
  "disks",
  "edge",
  "file",
  "filesystem",
  "ftp",
  "gopher",
  "hcp",
  "http",
  "https",
  "ie.http",
  "intent",
  "jar",
  "javascript",
  "mk",
  "moz-extension",
  "ms-browser-extension",
  "ms-help",
  "ms-msdt",
  "nntp",
  "res",
  "shell",
  "smb",
  "surffish",
  "vbscript",
  "view-source",
  "vnd.ms.radio",
  "ws",
  "wss",
]);

/** Communication schemes a page may hand to the OS on a click, like
 *  Chrome's prompt-free mailto handling: opening a mail composer or
 *  dialer carries no surprise beyond the click itself. Every other app
 *  scheme needs the site's answer (Electron's per-site "Open external
 *  apps" switch; here the first non-mail link asks and the answer
 *  persists). */
const PAGE_SAFE_EXTERNAL_SCHEMES = new Set([
  "facetime",
  "mailto",
  "sms",
  "tel",
]);

function parseAbsoluteUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The external-app scheme of a fully-formed URL (mailto:, tel:, magnet:,
 *  spotify:, …), or null when the URL is a tab page, a blocked scheme or
 *  not a URL. Single-letter schemes are drive letters, never app schemes. */
function externalProtocolScheme(value: string): string | null {
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme.length < 2 || BLOCKED_EXTERNAL_SCHEMES.has(scheme)) return null;
  return scheme;
}

function isPageSafeExternalScheme(scheme: string): boolean {
  return PAGE_SAFE_EXTERNAL_SCHEMES.has(scheme.toLowerCase());
}

/** Address-bar input that names an external app handler (a typed mailto:,
 *  tel:, magnet: or any other app scheme), canonicalized for the OS, or
 *  null. Typing the scheme is the consent, as in Chrome's omnibox;
 *  host:port input (example.com:8443) is not a scheme, and input with
 *  whitespace is ordinary search text. */
function resolveExternalProtocolTarget(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value) || value.length > 4096) return null;
  const match = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(value);
  if (!match) return null;
  const scheme = match[1]!.toLowerCase();
  const rest = match[2]!;
  if (scheme.length < 2) return null;
  // tel:12345 reaches a phone number, not a port; every other scheme
  // followed by digits is a bare host:port address, which the normal
  // resolver handles.
  const bypassesPortGuard =
    scheme === "facetime" ||
    scheme === "magnet" ||
    scheme === "mailto" ||
    scheme === "sms" ||
    scheme === "tel";
  if (!bypassesPortGuard && /^\d+(?:[/?#]|$)/.test(rest)) return null;
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  const canonical = url.toString();
  return externalProtocolScheme(canonical) ? canonical : null;
}

/** Hand a validated external-app URL to the OS (mail, dialer, chat and
 *  meeting apps, …): NSH's `openUrl` is NSWorkspace on macOS. A missing
 *  handler resolves `opened: false` — the tab simply stays where it was. */
function openExternalUrl(url: string): void {
  void openUrl(url).catch(() => undefined);
}

// ---- frame primitives -----------------------------------------------------

function addressTarget(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  if (value.toLowerCase() === "about:blank") return "about:blank";
  if (/^(?:https?|file):\/\//i.test(value)) return value;
  // A keyword search routes to the engine: `gh surffish` or a `!gh` bang.
  const keyword = parseKeywordSearch(value, searchKeywords());
  if (keyword) return keyword.url;
  // A dotted host (or a local dev host) can include a port, path or query.
  if (
    !/\s/.test(value) &&
    /^(?:[\p{L}\d-]+(?:\.[\p{L}\d-]+)+|localhost)(?=[:/?#]|$)/iu.test(value)
  ) {
    return `https://${value}`;
  }
  // The tab only accepts WebKit page URLs; don't send other schemes to search.
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/\s/.test(value)) return null;
  return SEARCH_URLS[searchEngine()](value);
}

// ---- omnibox prerender (Electron's shared/omnibox-prerender.ts) -----------
//
// When Enter is certain to open a known page (the typed text resolves to
// exactly a History / Bookmark suggestion's URL), a hidden tab born in
// `tabs` loads it in the background; Enter activates it instead of
// starting a load. NSH mounts every tab's WebView once (keyed by tab id),
// so the prerendered page stays loaded through the swap — no remount.
// The scope is narrower than Electron's: only while the active tab is a
// New Tab page, because a fresh WebView has no Back history to restore
// into (Electron swaps into the tab's own session and preserves it).
// Path/query words that mean "this GET does something": never load these
// behind the user's back.
const PRERENDER_UNSAFE_WORDS =
  /(?:^|[/_\-.?&=+])(?:log-?out|log-?off|sign-?out|sign-?off|delete|remove|destroy|unsubscribe|revoke|deactivate|cancel|confirm|checkout|purchase|buy|pay|vote|like|follow|subscribe|reset|disconnect|uninstall|token|oauth|authorize|callback)(?:$|[/_\-.?&=+])/i;
const PRERENDER_FILE_EXTENSION =
  /\.(?:zip|dmg|pkg|exe|msi|appx|gz|tgz|bz2|xz|zst|7z|rar|iso|img|apk|deb|rpm|jar|pdf|mp4|mkv|mov|mp3|flac|wav|torrent)$/i;

/** Why a URL must not be prerendered, or null when it may be. */
function prerenderUrlSkip(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "not-http";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "not-http";
  if (url.username || url.password || !url.hostname) return "credentials";
  let path = url.pathname;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    // Keep the raw path.
  }
  if (
    PRERENDER_UNSAFE_WORDS.test(path) ||
    PRERENDER_UNSAFE_WORDS.test(url.search)
  )
    return "unsafe";
  if (PRERENDER_FILE_EXTENSION.test(path)) return "file";
  return null;
}

/** Same document address, parsed and normalized. */
function sameNavigationUrl(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

const SUGGESTION_GLYPHS: Record<Suggestion["kind"], string> = {
  url: "↗",
  search: "⌕",
  tab: "◎",
  bookmark: "★",
  history: "⏱",
};

function FrameTooltip(props: { label: string }) {
  return (
    <Tooltip
      style={{
        maxWidth: 320,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: pal().field,
      }}
    >
      <Text style={{ numberOfLines: 1, fontSize: 11, color: pal().ink }}>
        {props.label}
      </Text>
    </Tooltip>
  );
}

function FrameButton(props: {
  buttonRef?: (node: ViewRef) => void;
  label: string;
  glyph: string;
  /** An SF Symbol name; when set it is drawn instead of the glyph. */
  icon?: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** Explicit square size (overrides compact); the toolbar animates it
   *  between the slim and expanded sizes. */
  size?: number;
  quiet?: boolean;
  testID?: string;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onContextMenu?: (event: { pagePosition: { x: number; y: number } }) => void;
  dragValue?: unknown;
  onDrop?: (event: { value: unknown }) => void;
}) {
  return (
    <View
      ref={props.buttonRef}
      role="button"
      testID={props.testID}
      tooltip={<FrameTooltip label={props.label} />}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      dragValue={props.dragValue}
      onDrop={props.onDrop}
      onPress={props.onPress}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      onContextMenu={props.onContextMenu}
      disabled={props.disabled}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      focusVisibleStyle={{ backgroundColor: pal().rowHover }}
      style={{
        width: props.size ?? (props.compact ? TOOLBAR_BUTTON_SIZE : 30),
        height: props.size ?? (props.compact ? TOOLBAR_BUTTON_SIZE : 30),
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: props.selected
          ? props.quiet
            ? pal().chromeSelection
            : pal().rowSelected
          : "transparent",
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      {props.icon ? (
        <SymbolIcon
          name={props.icon}
          size={
            props.size ? Math.floor(props.size * 0.55) : props.compact ? 13 : 16
          }
          color={
            props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : props.quiet
                  ? pal().muted
                  : pal().ink
          }
          weight="medium"
          style={{
            width: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            height: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            // Decorative: the press belongs to the button around it, and
            // a native component's view would otherwise take the click on
            // its own rectangle (the icon sits at the button's centre).
            pointerEvents: "none",
          }}
        />
      ) : (
        <Text
          style={{
            fontSize: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            color: props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : props.quiet
                  ? pal().muted
                  : pal().ink,
          }}
        >
          {props.glyph}
        </Text>
      )}
    </View>
  );
}

/** One loaded extension's toolbar button: its action icon (a PNG data
 *  URI from WebKit) or the puzzle fallback. A press runs the action for
 *  the active tab; right-click manages it. */
function ExtensionButton(props: {
  buttonRef: (node: ViewRef) => void;
  info: ExtensionInfo;
  hasUpdate?: boolean;
  onPress: () => void;
  onContextMenu: (event: { pagePosition: { x: number; y: number } }) => void;
}) {
  return (
    <View
      ref={props.buttonRef}
      role="button"
      testID={`toolbar-extension-${props.info.identifier}`}
      tooltip={<FrameTooltip label={props.info.name} />}
      accessibilityLabel={
        props.hasUpdate
          ? `${props.info.name}, update available`
          : props.info.name
      }
      onPress={props.onPress}
      onContextMenu={props.onContextMenu}
      hitSlop={4}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      focusVisibleStyle={{ backgroundColor: pal().rowHover }}
      style={{
        position: "relative",
        width: 30,
        height: 30,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: "transparent",
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      {props.hasUpdate ? (
        <View
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: pal().accent,
            pointerEvents: "none",
          }}
        />
      ) : null}
      {props.info.identifier === BRAMBLE_ID ||
      props.info.name.toLowerCase().includes("bramble") ? (
        <Image
          testID={`toolbar-extension-icon-${props.info.identifier}`}
          src={brambleIcon()}
          style={{ width: 20, height: 20, pointerEvents: "none" }}
        />
      ) : props.info.icon ? (
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            backgroundColor: "rgba(255,255,255,0.92)",
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.35)",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Image
            testID={`toolbar-extension-icon-${props.info.identifier}`}
            src={props.info.icon}
            style={{ width: 18, height: 18, pointerEvents: "none" }}
          />
        </View>
      ) : (
        <Text style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}>
          {props.info.name.slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

// Pinned tabs cluster at the start of a strip; within each group the
// insertion order is kept. A tab group's members gather at the first
// member's position, so a group always draws as one contiguous run.
function orderedTabsOf(list: Tab[]): Tab[] {
  const pinnedFirst = list
    .map((tab, index) => ({ tab, index }))
    .sort(
      (a, b) =>
        Number(b.tab.pinned) - Number(a.tab.pinned) || a.index - b.index,
    )
    .map((entry) => entry.tab);
  const membersOf = new Map<string, Tab[]>();
  for (const tab of pinnedFirst) {
    if (tab.groupId) {
      const members = membersOf.get(tab.groupId) ?? [];
      members.push(tab);
      membersOf.set(tab.groupId, members);
    }
  }
  const out: Tab[] = [];
  const placed = new Set<number>();
  for (const tab of pinnedFirst) {
    if (placed.has(tab.id)) continue;
    if (tab.groupId) {
      for (const member of membersOf.get(tab.groupId) ?? []) {
        out.push(member);
        placed.add(member.id);
      }
    } else {
      out.push(tab);
      placed.add(tab.id);
    }
  }
  return out;
}

/** Host -> favicon URL from every open tab that has reported one; the
 *  New Tab tiles and history rows draw their real site icons from it. */
/** A named, coloured, collapsible run of tabs (Electron's
 *  shared/tab-groups.ts). Tabs carry a `groupId`; a group with no tabs
 *  is pruned. Pinned tabs are never grouped. */
interface TabGroup {
  id: string;
  /** May be empty: the strip then labels it "Blue group". */
  name: string;
  color: string;
  collapsed: boolean;
}
const tabGroups = signal<Record<string, TabGroup>>({});
const persistTabGroups = (): void => persist("surffish.tabgroups", tabGroups());
// Group rename prompt (no native prompt API, so an in-app overlay):
// the header's right-click menu opens it with the current name as draft.
const renamingGroup = signal<{ id: string; draft: string } | null>(null);
const openGroupRename = (id: string): void =>
  renamingGroup.set({ id, draft: tabGroups()[id]?.name ?? "" });
const submitGroupRename = (): void => {
  const target = renamingGroup();
  if (!target) return;
  tabGroups.update((current) => ({
    ...current,
    [target.id]: { ...current[target.id]!, name: target.draft.trim() },
  }));
  persistTabGroups();
  renamingGroup.set(null);
};
const groupLabel = (group: TabGroup): string => {
  if (group.name) return group.name;
  const entry = TAB_GROUP_COLORS.find((item) => item.color === group.color);
  return entry ? `${entry.name} group` : "Group";
};

// Persisted favicon cache: host → PNG data URI, so New Tab tiles and the
// rail keep real icons for sites whose tab is closed. Capped so a long
// browsing history cannot grow Storage without bound.
const faviconCache = signal<Record<string, string>>({});
const rememberFavicon = (url: string, dataUri: string): void => {
  if (!dataUri.startsWith("data:image/png;base64,")) return;
  let hostname = "";
  try {
    hostname = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return;
  }
  if (!hostname || faviconCache()[hostname] === dataUri) return;
  const next = { ...faviconCache(), [hostname]: dataUri };
  const keys = Object.keys(next);
  if (keys.length > 200) {
    for (const key of keys.slice(0, keys.length - 200)) delete next[key];
  }
  faviconCache.set(next);
  persist("surffish.favicons", next);
};

function faviconMapOf(tabs: Tab[]): Record<string, string> {
  const map: Record<string, string> = { ...faviconCache() };
  for (const tab of tabs) {
    if (!tab.favicon || tab.private) continue;
    try {
      const hostname = new URL(tab.url).hostname.replace(/^www\./, "");
      if (hostname) map[hostname] = tab.favicon;
    } catch {
      // A tab URL that does not parse (the built-in page) has no favicon.
    }
  }
  return map;
}

/** A tab with no declared icon shows its host's initial, or N for a new tab. */
function hostInitial(url: string): string {
  const host = url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/:?#]/)[0];
  const letter = host.match(/[a-z0-9]/i)?.[0];
  return letter ? letter.toUpperCase() : "N";
}

function TabMark(props: {
  tab: Pick<Tab, "url"> & Partial<Tab>;
  selected: boolean;
}) {
  return (
    <View
      style={{
        position: "relative",
        width: 20,
        height: 20,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.tab.page === "settings" ? (
        <SymbolIcon name="gearshape" size={16} color={pal().muted} />
      ) : props.tab.favicon?.startsWith("data:image/png;base64,") ? (
        <Image
          testID={`tab-favicon-${props.tab.id}`}
          src={props.tab.favicon}
          fadeDuration={120}
          style={{
            position: "absolute",
            left: 2,
            top: 2,
            width: 16,
            height: 16,
          }}
        />
      ) : (
        <Text
          style={{
            fontSize: 11,
            fontWeight: "700",
            color: props.selected ? pal().ink : pal().muted,
          }}
        >
          {hostInitial(props.tab.url)}
        </Text>
      )}
      {props.tab.loading ||
      props.tab.audio ||
      props.tab.private ||
      props.tab.screenShare ? (
        <Text
          testID={`tab-badge-${props.tab.id}`}
          style={{
            position: "absolute",
            right: -3,
            bottom: -3,
            fontSize: 9,
            color: pal().accent,
            backgroundColor: pal().field,
          }}
        >
          {props.tab.loading
            ? "◌"
            : props.tab.screenShare
              ? "⧉"
              : props.tab.audio
                ? "♪"
                : "○"}
        </Text>
      ) : null}
    </View>
  );
}

type StripRow =
  | { kind: "header"; groupId: string; count: number }
  | { kind: "tab"; tab: Tab };

function TabStrip(props: {
  tabsOf: () => Tab[];
  activeIdOf: () => number;
  selectedIdsOf: () => number[];
  orientation: "horizontal" | "vertical";
  onSelect: (
    id: number,
    event?: { modifiers: { platform: boolean; shift: boolean } },
  ) => void;
  onClose: (id: number) => void;
  onDropTab: (draggedId: number, targetId: number) => void;
  onGroupColor: (tabId: number, color: string | null) => void;
  onGroupColorAll: (groupId: string, color: string | null) => void;
  onToggleGroupCollapsed: (groupId: string) => void;
  onSplitWith: (tabId: number) => void;
  onPopOut: (tabId: number) => void;
  onSetVolume: (tabId: number, volume: number) => void;
  onToggleMute: (tabId: number) => void;
  onDuplicate: (tabId: number) => void;
  onPin: (tabId: number) => void;
  onReload: (tabId: number) => void;
  onBookmark: (tabId: number) => void;
  onCopyUrl: (tabId: number) => void;
  onCloseOthers: (tabId: number) => void;
  onArchive: (tabId: number) => void;
}) {
  const horizontal = () => props.orientation === "horizontal";
  // Pinned tabs cluster at the start; within each group the insertion
  // order is kept. Called inside the JSX so each read becomes a binding.
  const ordered = (): Tab[] => orderedTabsOf(props.tabsOf());
  // Group headers lead each contiguous run; a collapsed group's members
  // stay hidden until the header is pressed or a member is selected.
  const rows = (): StripRow[] => {
    const list = ordered();
    const groups = tabGroups();
    const out: StripRow[] = [];
    const emitted = new Set<string>();
    let hidden = false;
    for (const tab of list) {
      if (tab.groupId && groups[tab.groupId]) {
        if (!emitted.has(tab.groupId)) {
          emitted.add(tab.groupId);
          out.push({
            kind: "header",
            groupId: tab.groupId,
            count: list.filter((entry) => entry.groupId === tab.groupId).length,
          });
          hidden = groups[tab.groupId].collapsed;
        }
        if (!hidden) out.push({ kind: "tab", tab });
      } else {
        hidden = false;
        out.push({ kind: "tab", tab });
      }
    }
    return out;
  };
  return (
    // The strip's empty space is a window-drag region; rows keep their presses
    // (the runtime's drag walk stops at a pressable view before
    // consulting ancestors, and at the scroll's own touch handling
    // before the strip wrapper — so the flag goes on the scroll itself).
    <Scroll
      horizontal={horizontal()}
      desktop={{ windowDrag: true }}
      style={{ flex: 1, minWidth: 0, minHeight: 0 }}
    >
      <View
        role="tablist"
        style={{ flexDirection: horizontal() ? "row" : "column", gap: 2 }}
      >
        {/* Each attribute calls the row accessor again: NSH binds at
            JSX-expression granularity, so a captured value goes stale. */}
        <Each
          of={rows()}
          key={(row) =>
            row.kind === "header" ? `group:${row.groupId}` : row.tab.id
          }
        >
          {(row) =>
            row().kind === "header" ? (
              <GroupHeader
                groupId={
                  (row() as Extract<StripRow, { kind: "header" }>).groupId
                }
                count={(row() as Extract<StripRow, { kind: "header" }>).count}
                onToggle={() =>
                  props.onToggleGroupCollapsed(
                    (row() as Extract<StripRow, { kind: "header" }>).groupId,
                  )
                }
                onColor={(color) =>
                  props.onGroupColorAll(
                    (row() as Extract<StripRow, { kind: "header" }>).groupId,
                    color,
                  )
                }
              />
            ) : (
              <TabRow
                tab={(row() as Extract<StripRow, { kind: "tab" }>).tab}
                selected={
                  (row() as Extract<StripRow, { kind: "tab" }>).tab.id ===
                  props.activeIdOf()
                }
                multiSelected={props
                  .selectedIdsOf()
                  .includes(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )}
                horizontal={horizontal()}
                onSelect={(event) =>
                  props.onSelect(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    event,
                  )
                }
                onClose={() =>
                  props.onClose(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onDropTab={(draggedId) =>
                  props.onDropTab(
                    draggedId,
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onGroupColor={(color) =>
                  props.onGroupColor(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    color,
                  )
                }
                onSplitWith={() =>
                  props.onSplitWith(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onPopOut={() =>
                  props.onPopOut(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onSetVolume={(volume) =>
                  props.onSetVolume(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    volume,
                  )
                }
                onToggleMute={() =>
                  props.onToggleMute(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onDuplicate={() =>
                  props.onDuplicate(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onPin={() =>
                  props.onPin(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onReload={() =>
                  props.onReload(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onBookmark={() =>
                  props.onBookmark(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onCopyUrl={() =>
                  props.onCopyUrl(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onCloseOthers={() =>
                  props.onCloseOthers(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onArchive={() =>
                  props.onArchive(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
              />
            )
          }
        </Each>
      </View>
    </Scroll>
  );
}

/** A tab group's header row: colour dot, label, count, collapse chevron.
 *  Press toggles collapse; right-click recolours or ungroups. */
function GroupHeader(props: {
  groupId: string;
  count: number;
  onToggle: () => void;
  onColor: (color: string | null) => void;
}) {
  const group = (): TabGroup | undefined => tabGroups()[props.groupId];
  return (
    <View
      role="button"
      testID={`tab-group-${props.groupId}`}
      accessibilityLabel={`Group ${group() ? groupLabel(group()!) : ""} (${props.count} tabs)`}
      onPress={props.onToggle}
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Rename group…",
              onSelect: () => openGroupRename(props.groupId),
            },
            ...TAB_GROUP_COLORS.map((entry) => ({
              label:
                entry.color === group()?.color
                  ? `Colour: ${entry.name} ✓`
                  : `Colour: ${entry.name}`,
              onSelect: () => props.onColor(entry.color),
            })),
            {
              label: "Ungroup",
              onSelect: () => props.onColor(null),
            },
          ],
          event.pagePosition,
        )
      }
      hoverStyle={{ backgroundColor: pal().rowHover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: 28,
        paddingHorizontal: 9,
        borderRadius: 8,
      }}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: group()?.color ?? pal().muted,
        }}
      />
      <Text
        style={{
          flex: 1,
          numberOfLines: 1,
          fontSize: 12,
          fontWeight: "600",
          color: pal().ink,
        }}
      >
        {group() ? groupLabel(group()!) : "Group"}
      </Text>
      <Text style={{ fontSize: 11, color: pal().muted }}>{props.count}</Text>
      <Text style={{ fontSize: 10, color: pal().muted }}>
        {group()?.collapsed ? "▸" : "▾"}
      </Text>
    </View>
  );
}

function TabRow(props: {
  tab: Tab;
  selected: boolean;
  multiSelected: boolean;
  horizontal: boolean;
  onSelect: (event?: {
    modifiers: { platform: boolean; shift: boolean };
  }) => void;
  onClose: () => void;
  onDropTab: (draggedId: number) => void;
  onGroupColor: (color: string | null) => void;
  onSplitWith: () => void;
  onPopOut: () => void;
  onSetVolume: (volume: number) => void;
  onToggleMute: () => void;
  onDuplicate: () => void;
  onPin: () => void;
  onReload: () => void;
  onBookmark: () => void;
  onCopyUrl: () => void;
  onCloseOthers: () => void;
  onArchive: () => void;
}) {
  const hovered = signal(false);
  const title = () =>
    props.tab.title || props.tab.url.replace(/^https?:\/\//, "") || "New tab";
  return (
    <View
      dragValue={props.tab.id}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onDrop={(event) => {
        if (typeof event.value === "number") props.onDropTab(event.value);
      }}
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Open",
              onSelect: () => props.onSelect(),
            },
            {
              label: "Reload",
              onSelect: () => props.onReload(),
            },
            {
              label: "Duplicate",
              onSelect: () => props.onDuplicate(),
            },
            {
              label: props.tab.pinned ? "Unpin tab" : "Pin tab",
              onSelect: () => props.onPin(),
            },
            {
              label: bookmarks().some(
                (entry) => entry.url === cleanLinkUrl(props.tab.url),
              )
                ? "Remove bookmark"
                : "Bookmark this tab",
              onSelect: () => props.onBookmark(),
            },
            {
              label: "Copy link address",
              onSelect: () => props.onCopyUrl(),
            },
            ...TAB_GROUP_COLORS.map((entry) => ({
              label:
                entry.color === props.tab.groupColor
                  ? `Group: ${entry.name} ✓`
                  : `Group: ${entry.name}`,
              onSelect: () => props.onGroupColor(entry.color),
            })),
            {
              label: "No group",
              onSelect: () => props.onGroupColor(null),
            },
            {
              label: "Split with this tab",
              onSelect: () => props.onSplitWith(),
            },
            ...[0, 0.25, 0.5, 0.75, 1].map((level) => ({
              label:
                (tabVolumes()[props.tab.id] ?? 1) === level
                  ? `Volume: ${Math.round(level * 100)}% ✓`
                  : `Volume: ${Math.round(level * 100)}%`,
              onSelect: () => props.onSetVolume(level),
            })),
            {
              label: mutedTabs()[props.tab.id]
                ? "Unmute this tab"
                : "Mute this tab",
              onSelect: () => props.onToggleMute(),
            },
            {
              label: "Pop Out to Mini Window",
              onSelect: () => props.onPopOut(),
            },
            {
              label: "Archive tab",
              onSelect: () => props.onArchive(),
            },
            {
              label: "Close other tabs",
              onSelect: () => props.onCloseOthers(),
            },
            {
              label: "Close tab",
              onSelect: () => props.onClose(),
            },
          ],
          event.pagePosition,
        )
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        width: props.horizontal ? (props.tab.pinned ? 46 : 178) : undefined,
        paddingRight: 4,
        minHeight: 34,
        backgroundColor: props.multiSelected
          ? pal().chromeField
          : props.selected
            ? pal().chromeSelection
            : "transparent",
        borderRadius: 8,
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      <View
        role="tab"
        testID={props.tab.page === "settings" ? "settings-tab" : undefined}
        accessibilityLabel={title()}
        accessibilityState={{ selected: props.selected || props.multiSelected }}
        tooltip={<FrameTooltip label={props.tab.url || title()} />}
        onPress={(event) => props.onSelect(event)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        focusVisibleStyle={{ backgroundColor: pal().rowHover }}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          height: 34,
          paddingHorizontal: 9,
          borderRadius: 8,
        }}
      >
        {props.tab.groupColor ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: props.tab.groupColor,
            }}
          />
        ) : null}
        <TabMark tab={props.tab} selected={props.selected} />
        {props.tab.pinned ? null : (
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              numberOfLines: 1,
              fontSize: 13,
              fontWeight: props.selected ? "600" : "400",
              color: props.selected ? pal().ink : pal().muted,
            }}
          >
            {title()}
          </Text>
        )}
      </View>
      {(props.tab.audio ||
        mutedTabs()[props.tab.id] ||
        (tabVolumes()[props.tab.id] ?? 1) !== 1) && (
        <FrameButton
          testID={`tab-volume-${props.tab.id}`}
          compact
          glyph="♪"
          icon={
            mutedTabs()[props.tab.id]
              ? "speaker.slash"
              : (tabVolumes()[props.tab.id] ?? 1) < 0.5
                ? "speaker.wave.1"
                : "speaker.wave.2"
          }
          label={`Volume for ${title()}`}
          onPress={() =>
            void Menu.popup([
              ...[0, 0.25, 0.5, 0.75, 1].map((level) => ({
                label:
                  (tabVolumes()[props.tab.id] ?? 1) === level
                    ? `Volume: ${Math.round(level * 100)}% ✓`
                    : `Volume: ${Math.round(level * 100)}%`,
                onSelect: () => props.onSetVolume(level),
              })),
              {
                label: mutedTabs()[props.tab.id]
                  ? "Unmute this tab"
                  : "Mute this tab",
                onSelect: () => props.onToggleMute(),
              },
            ])
          }
        />
      )}
      {(props.selected || hovered()) &&
      !(props.tab.pinned && props.horizontal) ? (
        <FrameButton
          compact
          glyph="×"
          icon="xmark"
          label={`Close ${title()}`}
          onPress={props.onClose}
        />
      ) : null}
    </View>
  );
}

// ---- settings -------------------------------------------------------------

function formatClock(date: Date, timeZone?: string): string {
  if (newTabAmPmOnly() && effectiveUse12()) {
    // Minutes and the period only, no hour digits.
    try {
      const parts = new Intl.DateTimeFormat(undefined, {
        minute: "2-digit",
        ...(newTabSeconds() ? { second: "2-digit" } : {}),
        dayPeriod: "short",
        hour12: true,
        ...(timeZone ? { timeZone } : {}),
      }).formatToParts(date);
      const get = (type: string) =>
        parts.find((part) => part.type === type)?.value ?? "";
      return `${get("minute")}${newTabSeconds() ? `:${get("second")}` : ""}${newTabShowAmPm() ? ` ${get("dayPeriod")}` : ""}`;
    } catch {
      // An unknown zone falls through to local time.
    }
  }
  if (timeZone) {
    const manual = manualZoneClock(date, timeZone, newTabSeconds());
    if (manual !== null) return manual;
    try {
      return new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        ...(newTabSeconds() ? { second: "2-digit" } : {}),
        hour12: effectiveUse12(),
        timeZone,
      }).format(date);
    } catch {
      // An unknown zone falls through to local time.
    }
  }
  const use12 = effectiveUse12();
  let hours = date.getHours();
  let suffix = "";
  if (use12) {
    if (newTabShowAmPm()) suffix = hours >= 12 ? " PM" : " AM";
    hours = hours % 12 || 12;
  }
  const hh = use12 ? hours.toString() : hours.toString().padStart(2, "0");
  const mm = date.getMinutes().toString().padStart(2, "0");
  const ss = date.getSeconds().toString().padStart(2, "0");
  return `${hh}:${mm}${newTabSeconds() ? `:${ss}` : ""}${suffix}`;
}

/** The zone's offset from local time, e.g. "UTC+9" or "−4h". */
function zoneOffsetLabel(date: Date, timeZone: string): string {
  const manual = manualZoneOffset(timeZone, date);
  if (manual !== null) {
    const localOffset = -date.getTimezoneOffset();
    const delta = manual - localOffset;
    const sign = delta < 0 ? "−" : "+";
    return `${sign}${Math.abs(Math.round(delta / 60))}h`;
  }
  try {
    const local = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
    const zoned = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
    const toMinutes = (value: string): number => {
      const [hour, minute] = value.split(":").map(Number);
      return ((hour % 24) * 60 + minute) % 1440;
    };
    let delta = toMinutes(zoned) - toMinutes(local);
    if (delta > 720) delta -= 1440;
    if (delta < -720) delta += 1440;
    const sign = delta < 0 ? "−" : "+";
    const hours = Math.abs(Math.round(delta / 60));
    return `${sign}${hours}h`;
  } catch {
    return "";
  }
}

function formatDate(date: Date): string {
  const format = newTabDateFormat();
  const zone = newTabPrimaryTz() === "local" ? undefined : newTabPrimaryTz();
  // The date follows the clock's zone, like Electron: shift by the
  // computed offset for the zones Intl cannot name, else ask Intl.
  const offset = zone ? manualZoneOffset(zone, date) : null;
  const zoned =
    offset !== null ? new Date(date.getTime() + offset * 60_000) : date;
  const inZone = (options: Intl.DateTimeFormatOptions): string =>
    offset !== null
      ? zoned.toLocaleDateString(undefined, options)
      : zone
        ? new Intl.DateTimeFormat(undefined, {
            ...options,
            timeZone: zone,
          }).format(date)
        : date.toLocaleDateString(undefined, options);
  if (format === "iso") {
    const pad = (value: number) => String(value).padStart(2, "0");
    if (offset !== null) {
      return `${zoned.getUTCFullYear()}-${pad(zoned.getUTCMonth() + 1)}-${pad(zoned.getUTCDate())}`;
    }
    if (zone) {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          timeZone: zone,
        }).formatToParts(date);
        const get = (type: string) =>
          parts.find((part) => part.type === type)?.value ?? "00";
        return `${get("year")}-${get("month")}-${get("day")}`;
      } catch {
        // Fall through to local time below.
      }
    }
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  if (format === "numeric") {
    return inZone({ year: "numeric", month: "2-digit", day: "2-digit" });
  }
  return inZone({
    ...(format === "long" ? { weekday: "long" as const } : {}),
    month: format === "long" ? "long" : "short",
    day: "numeric",
  });
}

interface WeatherCity {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

const WEATHER_CITIES: WeatherCity[] = [
  { id: "london", name: "London", lat: 51.5, lon: -0.12 },
  { id: "new-york", name: "New York", lat: 40.71, lon: -74.01 },
  { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.69 },
  { id: "berlin", name: "Berlin", lat: 52.52, lon: 13.4 },
  { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21 },
  { id: "paris", name: "Paris", lat: 48.86, lon: 2.35 },
];

const WORLD_CLOCK_DEFAULTS = [
  { name: "London", tz: "Europe/London" },
  { name: "New York", tz: "America/New_York" },
  { name: "Tokyo", tz: "Asia/Tokyo" },
];
// The editable world-clock list (max 8); persisted on the New Tab page.
const worldClocks =
  signal<{ name: string; tz: string }[]>(WORLD_CLOCK_DEFAULTS);
const WORLD_CLOCK_OPTIONS = [
  ...WORLD_CLOCK_DEFAULTS,
  { name: "Los Angeles", tz: "America/Los_Angeles" },
  { name: "Paris", tz: "Europe/Paris" },
  { name: "Berlin", tz: "Europe/Berlin" },
  { name: "Singapore", tz: "Asia/Singapore" },
  { name: "Sydney", tz: "Australia/Sydney" },
];
const addWorldClock = (tz: string) => {
  if (worldClocks().length >= 8 || worldClocks().some((zone) => zone.tz === tz))
    return;
  const option = WORLD_CLOCK_OPTIONS.find((zone) => zone.tz === tz);
  if (!option) return;
  worldClocks.update((current) => [...current, option]);
  persist("surffish.newtab.worldclocks", worldClocks());
};
const removeWorldClock = (tz: string) => {
  worldClocks.update((current) => current.filter((zone) => zone.tz !== tz));
  persist("surffish.newtab.worldclocks", worldClocks());
};
const renameWorldClock = (tz: string, name: string) => {
  worldClocks.update((current) =>
    current.map((zone) =>
      zone.tz === tz ? { ...zone, name: name.trim() || zone.name } : zone,
    ),
  );
  persist("surffish.newtab.worldclocks", worldClocks());
};
const moveWorldClock = (tz: string, delta: -1 | 1) => {
  const current = worldClocks();
  const index = current.findIndex((zone) => zone.tz === tz);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= current.length) return;
  const next = [...current];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  worldClocks.set(next);
  persist("surffish.newtab.worldclocks", worldClocks());
};

function weatherGlyph(code: number): string {
  // OpenWeather condition ids (200–804) first, then WMO weathercodes.
  if (code >= 200 && code < 300) return "⛈";
  if (code >= 300 && code < 600) return "🌧";
  if (code >= 600 && code < 700) return "🌨";
  if (code >= 700 && code < 800) return "🌫";
  if (code === 800) return "☀️";
  if (code > 800) return "⛅";
  if (code === 0) return "☀️";
  if (code <= 3) return "⛅";
  if (code === 45 || code === 48) return "🌫";
  if (code >= 51 && code <= 67) return "🌧";
  if (code >= 71 && code <= 77) return "🌨";
  if (code >= 80 && code <= 82) return "🌦";
  if (code >= 95) return "⛈";
  return "🌡";
}

/** The UTC offset (minutes) of one of the offered zones, by its DST
 *  rule. The QuickJS runtime has no ICU zone database, so `Intl` with a
 *  `timeZone` silently answers in local time; these three zones are
 *  exactly the ones the New Tab offers, so their offsets are computed. */
function manualZoneOffset(tz: string, date: Date): number | null {
  const year = date.getUTCFullYear();
  const utc = date.getTime();
  const lastSunday = (month: number) => {
    const last = new Date(Date.UTC(year, month + 1, 0));
    return last.getUTCDate() - last.getUTCDay();
  };
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(year, month, 1));
    return 1 + ((7 - first.getUTCDay()) % 7) + (n - 1) * 7;
  };
  switch (tz) {
    case "Asia/Tokyo":
      return 540;
    case "Europe/London": {
      const start = Date.UTC(year, 2, lastSunday(2), 1);
      const end = Date.UTC(year, 9, lastSunday(9), 1);
      return utc >= start && utc < end ? 60 : 0;
    }
    case "America/New_York": {
      const start = Date.UTC(year, 2, nthSunday(2, 2), 7);
      const end = Date.UTC(year, 10, nthSunday(10, 1), 2);
      return utc >= start && utc < end ? -240 : -300;
    }
    case "America/Los_Angeles": {
      const start = Date.UTC(year, 2, nthSunday(2, 2), 10);
      const end = Date.UTC(year, 10, nthSunday(10, 1), 9);
      return utc >= start && utc < end ? -420 : -480;
    }
    case "Europe/Paris":
    case "Europe/Berlin": {
      const start = Date.UTC(year, 2, lastSunday(2), 1);
      const end = Date.UTC(year, 9, lastSunday(9), 1);
      return utc >= start && utc < end ? 120 : 60;
    }
    case "Asia/Singapore":
      return 480;
    case "Australia/Sydney": {
      // Southern hemisphere: DST runs from the first Sunday in
      // October to the first Sunday in April.
      const start = Date.UTC(year, 9, nthSunday(9, 1) - 1, 16);
      const end = Date.UTC(year, 3, nthSunday(3, 1) - 1, 16);
      return utc >= start || utc < end ? 660 : 600;
    }
    default:
      return null;
  }
}

/** Format a date in one of the manually-offset zones, or null. */
function manualZoneClock(
  date: Date,
  tz: string,
  withSeconds: boolean,
): string | null {
  const offset = manualZoneOffset(tz, date);
  if (offset === null) return null;
  const shifted = new Date(date.getTime() + offset * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  let hour = shifted.getUTCHours();
  const period =
    effectiveUse12() && newTabShowAmPm() ? (hour < 12 ? " AM" : " PM") : "";
  if (effectiveUse12()) hour = hour % 12 || 12;
  return `${pad(hour)}:${pad(shifted.getUTCMinutes())}${withSeconds ? `:${pad(shifted.getUTCSeconds())}` : ""}${period}`;
}

function zoneTime(date: Date, timeZone: string): string {
  const manual = manualZoneClock(date, timeZone, newTabSeconds());
  if (manual !== null) return manual;
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: effectiveUse12(),
      timeZone,
    }).format(date);
  } catch {
    // A runtime without the zone database still shows the local time.
    return formatClock(date);
  }
}

/** Short weekday/date for a zone, but only when it differs from the
 *  local calendar day (e.g. " · Wed 22 Dec" for Tokyo ahead of London). */
function zoneDayLabel(date: Date, timeZone: string): string {
  // Manually-offset zones: compare the shifted UTC calendar day
  // against the local one (QuickJS `Intl` cannot be trusted here).
  const offset = manualZoneOffset(timeZone, date);
  if (offset !== null) {
    const shifted = new Date(date.getTime() + offset * 60_000);
    const sameDay =
      shifted.getUTCFullYear() === date.getFullYear() &&
      shifted.getUTCMonth() === date.getMonth() &&
      shifted.getUTCDate() === date.getDate();
    if (sameDay) return "";
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return ` · ${weekdays[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${months[shifted.getUTCMonth()]}`;
  }
  try {
    const dayKey = (zone: string | undefined) =>
      new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        ...(zone ? { timeZone: zone } : {}),
      }).format(date);
    if (dayKey(timeZone) === dayKey(undefined)) return "";
    return ` · ${new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone,
    }).format(date)}`;
  } catch {
    return "";
  }
}

/** Difference from the primary time zone, e.g. "+5h" / "−4h" / "+5.5h". */
function zoneOffsetFor(date: Date, timeZone: string): number | null {
  const manual = manualZoneOffset(timeZone, date);
  if (manual !== null) return manual;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).formatToParts(date);
    const get = (type: string) =>
      Number(parts.find((part) => part.type === type)?.value ?? 0);
    const wall = Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      get("hour") % 24,
      get("minute"),
    );
    return Math.round((wall - date.getTime()) / 60_000);
  } catch {
    return null;
  }
}

function zoneDifferenceLabel(date: Date, timeZone: string): string {
  const zoneOffset = zoneOffsetFor(date, timeZone);
  if (zoneOffset === null) return "";
  const primary = newTabPrimaryTz();
  const reference =
    primary === "local"
      ? -date.getTimezoneOffset()
      : (zoneOffsetFor(date, primary) ?? -date.getTimezoneOffset());
  const delta = zoneOffset - reference;
  if (delta === 0) return "";
  const sign = delta < 0 ? "−" : "+";
  const hours = Math.abs(delta) / 60;
  return ` ${sign}${Number.isInteger(hours) ? hours : hours.toFixed(1)}h`;
}

/// The built-in New Tab page: a clock, a search box and quick links
/// (pinned bookmarks first, then recent history). Rendered by NSH, not WebKit.
/** The shelf's segment tabs: one horizontally scrollable row of
 *  icon + Capitalized-label pills, sized to their text instead of an
 *  even grid, so no label clips at any shelf width. */
const SHELF_SEGMENT_LABELS: Record<ShelfPanel, string> = {
  ai: "AI",
  notes: "Notes",
  bookmarks: "Bookmarks",
  history: "History",
  downloads: "Downloads",
  reading: "Reading",
  feeds: "Feeds",
};
const SHELF_SEGMENT_ICONS: Record<ShelfPanel, string> = {
  ai: "sparkles",
  notes: "note.text",
  bookmarks: "star",
  history: "clock.arrow.circlepath",
  downloads: "arrow.down.circle",
  reading: "text.bookmarked",
  feeds: "rss",
};
function ShelfSegmentTabs(props: {
  segments: ShelfPanel[];
  active: ShelfPanel;
  onSelect: (segment: ShelfPanel) => void;
}) {
  return (
    <Scroll horizontal style={{ height: 30, flexGrow: 0, flexShrink: 0 }}>
      <View style={{ flexDirection: "row", gap: 4 }}>
        <Each of={props.segments} key={(segment) => segment}>
          {(segment) => {
            const selected = props.active === segment();
            return (
              <View
                role="button"
                accessibilityLabel={`Segment ${segment()}`}
                onPress={() => props.onSelect(segment())}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                focusVisibleStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  height: 30,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingHorizontal: 10,
                  borderRadius: 15,
                  borderWidth: 1,
                  borderColor: selected ? pal().hairline : "transparent",
                  backgroundColor: selected ? pal().rowSelected : "transparent",
                  transitionProperty: "colors",
                  transitionDuration: 120,
                }}
              >
                <SymbolIcon
                  name={SHELF_SEGMENT_ICONS[segment()]}
                  size={13}
                  color={selected ? pal().accent : pal().muted}
                  weight="medium"
                  style={{ width: 13, height: 13, pointerEvents: "none" }}
                />
                <Text
                  style={{
                    numberOfLines: 1,
                    fontSize: 12,
                    fontWeight: selected ? "600" : "500",
                    color: selected ? pal().accent : pal().ink,
                  }}
                >
                  {SHELF_SEGMENT_LABELS[segment()]}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}

/** One row of Settings → Toolbar: the button's icon, label and hint, its
 *  hide/show toggle and its ◀ ▶ move buttons. Electron reorders by dragging
 *  the band's buttons (and pins by right-clicking them); the PoC's band has
 *  no drag, so Settings moves them — as Electron's own Settings panel does —
 *  and the right-click menu on the band carries the hide/move items. */
function ToolbarSettingsRow(props: {
  id: () => ToolbarButtonId;
  side: "nav" | "actions";
  layout: () => ToolbarLayoutState;
}) {
  const def = TOOLBAR_BUTTONS[props.id()];
  const hidden = (): boolean => props.layout().hidden.includes(props.id());
  const moveDisabledLeft = (): boolean =>
    props.layout()[props.side].indexOf(props.id()) <= 0;
  const moveDisabledRight = (): boolean =>
    props.layout()[props.side].indexOf(props.id()) >=
    props.layout()[props.side].length - 1;
  return (
    <View
      testID={`toolbar-setting-${props.id()}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 3,
      }}
    >
      {def.icon ? (
        <SymbolIcon
          name={def.icon}
          size={14}
          color={hidden() ? pal().muted : pal().ink}
          weight="medium"
          style={{ width: 14, height: 14, pointerEvents: "none" }}
        />
      ) : (
        <Text
          style={{ fontSize: 13, color: hidden() ? pal().muted : pal().ink }}
        >
          {def.glyph ?? "•"}
        </Text>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{ fontSize: 12, color: hidden() ? pal().muted : pal().ink }}
        >
          {def.label}
        </Text>
        <Text style={{ fontSize: 10, color: pal().muted }}>{def.hint}</Text>
      </View>
      <View
        role="button"
        testID={`toolbar-hide-${props.id()}`}
        accessibilityLabel={`${hidden() ? "Show" : "Hide"} ${def.label}`}
        onPress={() => toggleToolbarButtonHidden(props.id())}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor: pal().rowSelected,
        }}
      >
        <Text style={{ fontSize: 11, color: pal().accent }}>
          {hidden() ? "Show" : "Hide"}
        </Text>
      </View>
      <View
        role="button"
        testID={`toolbar-left-${props.id()}`}
        accessibilityLabel={`Move ${def.label} left`}
        disabled={moveDisabledLeft()}
        onPress={() => shiftToolbarButton(props.side, props.id(), -1)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          width: 22,
          height: 22,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: pal().field,
        }}
      >
        <Text style={{ fontSize: 10, color: pal().ink }}>◀</Text>
      </View>
      <View
        role="button"
        testID={`toolbar-right-${props.id()}`}
        accessibilityLabel={`Move ${def.label} right`}
        disabled={moveDisabledRight()}
        onPress={() => shiftToolbarButton(props.side, props.id(), 1)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          width: 22,
          height: 22,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: pal().field,
        }}
      >
        <Text style={{ fontSize: 10, color: pal().ink }}>▶</Text>
      </View>
    </View>
  );
}

/** One tab's row in Settings → Diagnostics: its title, then the frame's
 *  marks for it (active, loading, playing, pinned, slept, crashed, private,
 *  popped out, its space). Electron's task manager adds per-process CPU and
 *  memory here; WebKit exposes none to the frame. */
function DiagnosticsTabRow(props: {
  tab: () => Tab;
  activeId: () => number;
  spaceName: (id: number) => string;
}) {
  const detail = (): string => {
    const tab = props.tab();
    const parts: string[] = [];
    if (tab.title && tab.title !== tab.url) parts.push(tab.url);
    const marks: string[] = [];
    if (tab.id === props.activeId()) marks.push("active");
    if (tab.loading) marks.push("loading");
    if (tab.audio) marks.push("♪");
    if (tab.screenShare) marks.push("sharing screen");
    if (tab.pinned) marks.push("pinned");
    if (tab.sleeping) marks.push("slept");
    if (tab.crashed) marks.push("crashed");
    if (tab.private) marks.push("private");
    if (tab.mini) marks.push("mini window");
    if (tab.page === "newtab") marks.push("new tab");
    if (marks.length > 0) parts.push(marks.join(" · "));
    const space = props.spaceName(tab.spaceId);
    if (space) parts.push(space);
    return parts.join(" · ");
  };
  return (
    <View style={{ paddingLeft: 14 }}>
      <Text
        style={{
          fontSize: 11,
          color: props.tab().id === props.activeId() ? pal().accent : pal().ink,
        }}
      >
        {props.tab().title || props.tab().url}
      </Text>
      {detail() ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>{detail()}</Text>
      ) : null}
    </View>
  );
}

/** The swipe hint (src/preload/mac-trackpad-swipe.ts's presentation half):
 *  the edge card a trackpad swipe raises — an arrow, the direction and a
 *  progress bar that fills with the gesture. Electron's preload draws the
 *  same card (and can slide the page with it, as a setting; the PoC's
 *  page does not move). Hidden for tabs without a gesture in flight. The
 *  swipe signal is read per JSX attribute: a value computed in the body
 *  would go stale (the Each-row quirk). */
function SwipeHintBadge(props: { tabId: number }) {
  const shown = (): boolean => swipeHint()?.tabId === props.tabId;
  const back = (): boolean => swipeHint()?.direction === "back";
  const progress = (): number => swipeHint()?.progress ?? 0;
  return (
    <View
      testID={`swipe-hint-${props.tabId}`}
      accessibilityElementsHidden
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        ...(back() ? { left: 0 } : { right: 0 }),
        width: 88,
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        display: shown() ? "flex" : "none",
        opacity: Math.min(1, progress() * 1.8),
      }}
    >
      <View
        style={{
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 9,
          borderRadius: 16,
          ...glassSurface(8),
        }}
      >
        <Text style={{ fontSize: 24, color: pal().ink }}>
          {back() ? "←" : "→"}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: "500", color: pal().ink }}>
          {back() ? "Back" : "Forward"}
        </Text>
        <View
          style={{
            width: 32,
            height: 2,
            borderRadius: 2,
            overflow: "hidden",
            backgroundColor: pal().hairline,
          }}
        >
          <View
            testID={`swipe-hint-fill-${props.tabId}`}
            style={{
              width: `${Math.round(progress() * 100)}%`,
              height: 2,
              borderRadius: 2,
              backgroundColor: pal().accent,
            }}
          />
        </View>
      </View>
    </View>
  );
}

function NewTabView(props: {
  onSettings: () => void;
  bookmarks: Bookmark[];
  recent: HistoryEntry[];
  /** Host -> favicon URL, gathered from open tabs; tiles fall back to a
   *  monogram when their host has none yet. */
  favicons?: Record<string, string>;
  onOpen: (url: string) => void;
  onOpenNewTab: (url: string) => void;
}) {
  const now = signal(new Date());
  effect(() => {
    void Promise.all([
      Storage.getItem("surffish.newtab.hideclock"),
      Storage.getItem("surffish.newtab.hidedate"),
      Storage.getItem("surffish.newtab.seconds"),
      Storage.getItem("surffish.newtab.clockposition"),
      Storage.getItem("surffish.newtab.clockweight"),
      Storage.getItem("surffish.newtab.greeting"),
      Storage.getItem("surffish.newtab.primarytz"),
      Storage.getItem("surffish.newtab.showoffsets"),
      Storage.getItem("surffish.newtab.showlabels"),
      Storage.getItem("surffish.newtab.showmostvisited"),
      Storage.getItem("surffish.newtab.iconsize"),
      Storage.getItem("surffish.newtab.linksperrow"),
      Storage.getItem("surffish.newtab.verticalposition"),
      Storage.getItem("surffish.newtab.clockverticalposition"),
      Storage.getItem("surffish.newtab.dateformat"),
      Storage.getItem("surffish.newtab.ampmonly"),
      Storage.getItem("surffish.newtab.mono"),
      Storage.getItem("surffish.newtab.customlinks"),
      Storage.getItem("surffish.newtab.photodim"),
      Storage.getItem("surffish.newtab.photoblur"),
      Storage.getItem("surffish.newtab.weatherenabled"),
      Storage.getItem("surffish.newtab.weatherunits"),
      Storage.getItem("surffish.newtab.worldclocks"),
      Storage.getItem("surffish.newtab.showampm"),
      Storage.getItem("surffish.newtab.weatherprovider"),
      Storage.getItem("surffish.newtab.forecastdays"),
      Storage.getItem("surffish.newtab.showdifferences"),
      Storage.getItem("surffish.newtab.weatherposition"),
      Storage.getItem("surffish.newtab.weathersize"),
    ]).then(
      ([
        clock,
        date,
        seconds,
        position,
        weight,
        greeting,
        primaryTz,
        showOffsets,
        showLabels,
        showMostVisited,
        iconSize,
        linksPerRow,
        verticalPosition,
        clockVerticalPosition,
        dateFormat,
        amPmOnly,
        monoDigits,
        customLinksRaw,
        photoDimRaw,
        photoBlurRaw,
        weatherEnabledRaw,
        weatherUnitsRaw,
        worldClocksRaw,
        showAmPmRaw,
        weatherProviderRaw,
        forecastDaysRaw,
        showDifferencesRaw,
        weatherPositionRaw,
        weatherSizeRaw,
      ]) => {
        // persist() JSON-encodes, so stored booleans/numbers/enums
        // arrive quoted ("true", "37"); decode before comparing.
        const parse = <T,>(raw: string | null, fallback: T): T => {
          if (raw === null) return fallback;
          try {
            return JSON.parse(raw) as T;
          } catch {
            return fallback;
          }
        };
        const dWeatherPosition = parse<string>(weatherPositionRaw, "");
        if (dWeatherPosition === "below" || dWeatherPosition === "corner")
          newTabWeatherPosition.set(dWeatherPosition);
        const dWeatherSize = parse<string>(weatherSizeRaw, "");
        if (
          dWeatherSize === "small" ||
          dWeatherSize === "normal" ||
          dWeatherSize === "large"
        )
          newTabWeatherSize.set(dWeatherSize);
        const parsedDays = parse<number>(forecastDaysRaw, 0);
        if ([2, 4, 5, 7].includes(parsedDays))
          newTabForecastDays.set(parsedDays);
        newTabShowDifferences.set(parse(showDifferencesRaw, false));
        newTabShowAmPm.set(parse(showAmPmRaw, true));
        const dProvider = parse<string>(weatherProviderRaw, "");
        if (
          dProvider === "open-meteo" ||
          dProvider === "metnorway" ||
          dProvider === "wttrin" ||
          dProvider === "open-weather"
        )
          newTabWeatherProvider.set(dProvider);
        newTabHideClock.set(parse(clock, false));
        newTabHideDate.set(parse(date, false));
        newTabSeconds.set(parse(seconds, false));
        const dPosition = parse<string>(position, "");
        if (
          dPosition === "left" ||
          dPosition === "right" ||
          dPosition === "center"
        )
          newTabClockPosition.set(dPosition);
        const dWeight = parse<string>(weight, "");
        if (dWeight === "200" || dWeight === "400" || dWeight === "600")
          newTabClockWeight.set(dWeight);
        newTabGreeting.set(parse(greeting, false));
        const dDateFormat = parse<string>(dateFormat, "");
        if (
          dDateFormat === "long" ||
          dDateFormat === "short" ||
          dDateFormat === "numeric" ||
          dDateFormat === "iso"
        )
          newTabDateFormat.set(dDateFormat);
        newTabWeatherEnabled.set(parse(weatherEnabledRaw, true));
        try {
          const parsed = JSON.parse(worldClocksRaw ?? "null") as unknown;
          if (
            Array.isArray(parsed) &&
            parsed.every(
              (zone) =>
                typeof zone === "object" &&
                zone !== null &&
                typeof (zone as { name?: unknown }).name === "string" &&
                typeof (zone as { tz?: unknown }).tz === "string",
            )
          ) {
            worldClocks.set(
              parsed.slice(0, 8) as { name: string; tz: string }[],
            );
          }
        } catch {
          // Nothing stored yet: the three defaults stand.
        }
        const dUnits = parse<string>(weatherUnitsRaw, "");
        if (dUnits === "c" || dUnits === "f") newTabWeatherUnits.set(dUnits);
        newTabAmPmOnly.set(parse(amPmOnly, false));
        newTabMonoDigits.set(parse(monoDigits, true));
        let savedLinks: CustomQuickLink[] = [];
        try {
          const parsed: unknown = customLinksRaw
            ? JSON.parse(customLinksRaw)
            : [];
          if (Array.isArray(parsed)) savedLinks = parsed;
        } catch {
          savedLinks = [];
        }
        customQuickLinks.set(
          savedLinks.filter(
            (link) => typeof link.url === "string" && link.url.length > 0,
          ),
        );
        const parsedDim = parse<number>(photoDimRaw, 0);
        if (parsedDim >= 0 && parsedDim <= 0.7) newTabPhotoDim.set(parsedDim);
        const parsedBlur = parse<number>(photoBlurRaw, 0);
        if (parsedBlur >= 0 && parsedBlur <= 12)
          newTabPhotoBlur.set(parsedBlur);
        const dPrimaryTz = parse<string>(primaryTz, "local");
        if (
          dPrimaryTz === "local" ||
          worldClocks().some((zone) => zone.tz === dPrimaryTz)
        )
          newTabPrimaryTz.set(dPrimaryTz);
        newTabShowOffsets.set(parse(showOffsets, false));
        newTabShowLabels.set(parse(showLabels, false));
        newTabShowMostVisited.set(parse(showMostVisited, true));
        const parsedSize = parse<number>(iconSize, 0);
        if ([28, 36, 44, 52].includes(parsedSize))
          newTabIconSize.set(parsedSize);
        const parsedLinks = parse<number>(linksPerRow, 0);
        if ([3, 4, 6, 8, 12].includes(parsedLinks))
          newTabLinksPerRow.set(parsedLinks);
        const legacyPosition: Record<string, number> = {
          top: 0,
          center: 50,
          bottom: 100,
        };
        const parsedPosition = parse<number | string>(verticalPosition, "");
        if (
          typeof parsedPosition === "number" &&
          Number.isFinite(parsedPosition)
        )
          newTabVerticalPosition.set(
            Math.min(100, Math.max(0, parsedPosition)),
          );
        else if (
          typeof parsedPosition === "string" &&
          parsedPosition in legacyPosition
        )
          newTabVerticalPosition.set(legacyPosition[parsedPosition]!);
        const parsedClockPosition = parse<number | string>(
          clockVerticalPosition,
          0,
        );
        if (
          typeof parsedClockPosition === "number" &&
          Number.isFinite(parsedClockPosition)
        )
          newTabClockVerticalPosition.set(
            Math.min(100, Math.max(0, parsedClockPosition)),
          );
      },
    );
  });
  // Discovered Wikimedia Commons photos, cached in Storage. The bundled
  // offline photos always render first; a cached discovery extends the
  // 15-minute rotation, and a fresh discovery runs at most hourly.
  const remotePhotos = signal<
    {
      id: string;
      url: string;
      title: string;
      creator?: string;
      licenseName?: string;
    }[]
  >([]);
  // Manual refreshes bump this; the discovery effect re-runs and skips
  // the hourly throttle when forced.
  const photoRefreshNonce = signal(0);
  const discoverPhotos = (force: boolean) => {
    void Storage.getItem("surffish.newtab.photos").then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          at?: number;
          photos?: {
            id: string;
            url: string;
            title: string;
            creator?: string;
            licenseName?: string;
          }[];
        };
        if (Array.isArray(parsed.photos)) {
          remotePhotos.set(
            parsed.photos.filter(
              (photo) =>
                typeof photo.id === "string" &&
                typeof photo.url === "string" &&
                /^https:\/\/upload\.wikimedia\.org\//.test(photo.url) &&
                /\.(?:jpe?g|png|webp)$/i.test(photo.url),
            ),
          );
        }
      } catch {
        // Corrupt cache: keep the offline photos.
      }
    });
    void Storage.getItem("surffish.newtab.photos.at").then((raw) => {
      const last = Number(raw);
      if (!force && Number.isFinite(last) && Date.now() - last < 3_600_000)
        return;
      void Storage.setItem(
        "surffish.newtab.photos.at",
        String(Date.now()),
      ).catch(() => undefined);
      void fetch(
        "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=filetype:bitmap%20landscape&gsrlimit=12&gsrnamespace=6&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=1920&origin=*",
      )
        .then((response) => response.json())
        .then(
          (data: {
            query?: {
              pages?: Record<
                string,
                {
                  title: string;
                  imageinfo?: {
                    thumburl?: string;
                    extmetadata?: Record<
                      string,
                      { value?: string } | undefined
                    >;
                  }[];
                }
              >;
            };
          }) => {
            const discovered: {
              id: string;
              url: string;
              title: string;
              creator?: string;
              licenseName?: string;
            }[] = [];
            for (const page of Object.values(data.query?.pages ?? {})) {
              const info = page.imageinfo?.[0];
              const url = info?.thumburl ?? "";
              // Only photos with a stated licence are eligible — the
              // credit line must be honest.
              const license =
                info?.extmetadata?.LicenseShortName?.value?.trim();
              if (
                !license ||
                !/^https:\/\/upload\.wikimedia\.org\//.test(url) ||
                !/\.(?:jpe?g|png|webp)$/i.test(url)
              )
                continue;
              const artist = info?.extmetadata?.Artist?.value
                ?.replace(/<[^>]*>/g, "")
                .trim();
              discovered.push({
                id: `wikimedia-${encodeURIComponent(page.title)}`,
                url,
                title: page.title.replace(/^File:/, "").replace(/\.[^.]+$/, ""),
                creator: artist || "Wikimedia Commons",
                licenseName: license,
              });
            }
            if (discovered.length > 0) {
              remotePhotos.set(discovered);
              void Storage.setItem(
                "surffish.newtab.photos",
                JSON.stringify({ at: Date.now(), photos: discovered }),
              ).catch(() => undefined);
            }
          },
        )
        .catch(() => undefined);
    });
  };
  effect(() => {
    discoverPhotos(photoRefreshNonce() > 0);
  });
  // "Next photo" steps through the rotation without waiting for the
  // time-based cycle; session-only.
  const photoOffset = signal(0);
  const photoIndex = () => {
    const total = offlinePhotos.length + remotePhotos().length;
    if (total === 0) return 0;
    const base = getQuickLinkBackgroundIndex(now().getTime(), total);
    return (base + photoOffset()) % total;
  };
  const photoCredit = () => {
    const index = photoIndex();
    if (index < offlinePhotos.length)
      return OFFLINE_NEW_TAB_BACKGROUNDS[index]!;
    const remote = remotePhotos()[index - offlinePhotos.length]!;
    return {
      id: remote.id,
      title: remote.title,
      creator: remote.creator ?? "Wikimedia Commons",
      licenseName: remote.licenseName ?? "CC",
      licenseUrl: "https://creativecommons.org/licenses/",
      sourceUrl: "https://commons.wikimedia.org/",
    } as (typeof OFFLINE_NEW_TAB_BACKGROUNDS)[number];
  };
  const photoSrc = () => {
    const index = photoIndex();
    return index < offlinePhotos.length
      ? offlinePhotos[index]!
      : remotePhotos()[index - offlinePhotos.length]!.url;
  };
  effect(() => {
    // Seconds shown: tick every second; otherwise once a minute.
    const timer = setInterval(
      () => now.set(new Date()),
      newTabSeconds() ? 1_000 : 60_000,
    );
    return () => clearInterval(timer);
  });
  const newTabCustomizeOpen = signal(false);
  // Measured heights for the vertical-position percentage: the column
  // sits at percent% of the free space between root padding and column.
  const newTabRootHeight = signal(0);
  const newTabColumnHeight = signal(0);
  const newTabColumnMarginTop = (): number => {
    const free = newTabRootHeight() - newTabColumnHeight() - 48;
    return Math.max(0, (free * newTabVerticalPosition()) / 100);
  };
  const newTabClockHeight = signal(0);
  // The clock block floats above the column: its top is the clock
  // position as a share of the free space, clamped so the block never
  // overlaps the column (tops are relative to the root's outer edge,
  // hence the 24pt root padding).
  const newTabClockTop = (): number => {
    const free = Math.max(0, newTabRootHeight() - newTabClockHeight() - 48);
    const desired = 24 + (free * newTabClockVerticalPosition()) / 100;
    const ceiling = Math.max(
      24,
      24 + newTabColumnMarginTop() - newTabClockHeight(),
    );
    return Math.min(desired, ceiling);
  };
  // Weather: Open-Meteo current conditions for a persisted preset city.
  const city = signal<WeatherCity>(WEATHER_CITIES[0]);
  const weather = signal<{ temp: number; code: number } | null>(null);
  const forecast = signal<
    { day: string; max: number; min: number; code: number; precip?: number }[]
  >([]);
  const weatherFailed = signal(false);
  const cityQuery = signal("");
  const cityResults = signal<WeatherCity[]>([]);
  // The footer keeps weather quiet: the city picker opens only on demand.
  const cityPickerOpen = signal(false);
  const searchCities = (query: string) => {
    cityQuery.set(query);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      cityResults.set([]);
      return;
    }
    void fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=5&language=en&format=json`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          results?: {
            name: string;
            latitude: number;
            longitude: number;
            admin1?: string;
            country?: string;
          }[];
        }) => {
          cityResults.set(
            (data.results ?? []).map((result) => ({
              id: `custom:${result.latitude},${result.longitude}`,
              name: [result.name, result.admin1, result.country]
                .filter(Boolean)
                .join(", "),
              lat: result.latitude,
              lon: result.longitude,
            })),
          );
        },
      )
      .catch(() => cityResults.set([]));
  };
  // Locate the visitor by IP and load that city's weather.
  const locateWeather = () => {
    void fetch("https://ipapi.co/json/")
      .then((response) => response.json())
      .then(
        (data: {
          latitude?: number;
          longitude?: number;
          city?: string;
          country_name?: string;
        }) => {
          if (
            Number.isFinite(data.latitude) &&
            Number.isFinite(data.longitude)
          ) {
            loadWeather({
              id: `geo:${data.latitude},${data.longitude}`,
              name: [data.city, data.country_name].filter(Boolean).join(", "),
              lat: data.latitude!,
              lon: data.longitude!,
            });
          }
        },
      )
      .catch(() => undefined);
  };
  const loadWeather = (target: WeatherCity) => {
    city.set(target);
    cityResults.set([]);
    weatherFailed.set(false);
    const stored = WEATHER_CITIES.some((entry) => entry.id === target.id)
      ? target.id
      : JSON.stringify(target);
    void Storage.setItem("surffish.weather", stored).catch(() => undefined);
    if (newTabWeatherProvider() === "open-weather") {
      if (!openWeatherKey().trim()) {
        // OpenWeather needs a key; do not silently fall back to
        // another provider the user did not pick.
        weatherFailed.set(true);
        return;
      }
      // OpenWeather: current conditions plus a 5-day/3-hour forecast,
      // collapsed to daily max/min.
      const key = encodeURIComponent(openWeatherKey().trim());
      const base = `https://api.openweathermap.org/data/2.5`;
      void fetch(
        `${base}/weather?lat=${target.lat}&lon=${target.lon}&units=metric&appid=${key}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            main?: { temp: number };
            weather?: { main: string; id: number }[];
          }) => {
            if (data.main && data.weather?.[0]) {
              weather.set({ temp: data.main.temp, code: data.weather[0].id });
            } else {
              weatherFailed.set(true);
            }
          },
        )
        .catch(() => weatherFailed.set(true));
      void fetch(
        `${base}/forecast?lat=${target.lat}&lon=${target.lon}&units=metric&appid=${key}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            list?: {
              dt: number;
              main: { temp_max: number; temp_min: number };
              weather: { id: number }[];
              pop?: number;
            }[];
          }) => {
            const days = new Map<
              string,
              { max: number; min: number; code: number; precip: number }
            >();
            for (const entry of data.list ?? []) {
              const day = new Date(entry.dt * 1000).toLocaleDateString([], {
                weekday: "short",
              });
              const current = days.get(day);
              if (!current) {
                days.set(day, {
                  max: Math.round(entry.main.temp_max),
                  min: Math.round(entry.main.temp_min),
                  code: entry.weather[0]?.id ?? 0,
                  precip: Math.round((entry.pop ?? 0) * 100),
                });
              } else {
                current.max = Math.max(
                  current.max,
                  Math.round(entry.main.temp_max),
                );
                current.min = Math.min(
                  current.min,
                  Math.round(entry.main.temp_min),
                );
                current.precip = Math.max(
                  current.precip,
                  Math.round((entry.pop ?? 0) * 100),
                );
              }
            }
            forecast.set(
              [...days.entries()]
                .slice(0, forecastDayLimit())
                .map(([day, values]) => ({
                  day,
                  max: values.max,
                  min: values.min,
                  code: values.code,
                  precip: values.precip,
                })),
            );
          },
        )
        .catch(() => undefined);
      return;
    }
    if (newTabWeatherProvider() === "metnorway") {
      // Yr's compact forecast: hourly timeseries, symbols mapped into
      // the WMO codes the glyph/condition helpers already understand.
      const metCode = (symbol: string): number =>
        symbol.includes("clearsky")
          ? 0
          : symbol.includes("partlycloudy")
            ? 2
            : symbol.includes("cloudy")
              ? 3
              : symbol.includes("thunder")
                ? 95
                : symbol.includes("snow")
                  ? 71
                  : symbol.includes("fog")
                    ? 45
                    : symbol.includes("rain") || symbol.includes("sleet")
                      ? 61
                      : 3;
      void fetch(
        `https://api.met.no/weatherapi/locationforecast/2.0/compact.json?lat=${target.lat}&lon=${target.lon}`,
      )
        .then((response) => response.json())
        .then(
          (data: {
            properties?: {
              timeseries?: {
                time: string;
                data?: {
                  instant?: { details?: { air_temperature?: number } };
                  next_1_hours?: {
                    details?: {
                      symbol_code?: string;
                      precipitation_probability?: number;
                    };
                  };
                  next_6_hours?: {
                    details?: {
                      symbol_code?: string;
                      precipitation_probability?: number;
                    };
                  };
                };
              }[];
            };
          }) => {
            const series = data.properties?.timeseries ?? [];
            const first = series[0];
            const temp = first?.data?.instant?.details?.air_temperature;
            if (temp === undefined) {
              weatherFailed.set(true);
              return;
            }
            weather.set({
              temp,
              code: metCode(
                first?.data?.next_1_hours?.details?.symbol_code ??
                  first?.data?.next_6_hours?.details?.symbol_code ??
                  "cloudy",
              ),
            });
            const days = new Map<
              string,
              { max: number; min: number; code: number; precip: number }
            >();
            for (const entry of series) {
              const day = new Date(entry.time).toLocaleDateString([], {
                weekday: "short",
              });
              if (days.size >= forecastDayLimit() && !days.has(day)) break;
              const t = entry.data?.instant?.details?.air_temperature;
              if (t === undefined) continue;
              const current = days.get(day);
              const chance =
                entry.data?.next_1_hours?.details?.precipitation_probability ??
                entry.data?.next_6_hours?.details?.precipitation_probability ??
                0;
              if (!current) {
                days.set(day, {
                  max: Math.round(t),
                  min: Math.round(t),
                  code: metCode(
                    entry.data?.next_1_hours?.details?.symbol_code ??
                      entry.data?.next_6_hours?.details?.symbol_code ??
                      "cloudy",
                  ),
                  precip: chance,
                });
              } else {
                current.max = Math.max(current.max, Math.round(t));
                current.min = Math.min(current.min, Math.round(t));
                current.precip = Math.max(current.precip, chance);
              }
            }
            forecast.set(
              [...days.entries()].map(([day, values]) => ({
                day,
                ...values,
              })),
            );
          },
        )
        .catch(() => weatherFailed.set(true));
      return;
    }
    if (newTabWeatherProvider() === "wttrin") {
      // wttr.in's JSON: current_condition + daily weather blocks,
      // codes mapped into WMO space like the MET branch.
      const wttrCode = (code: string): number =>
        code === "113"
          ? 0
          : code === "116"
            ? 2
            : code === "122"
              ? 3
              : code === "143" || code === "248" || code === "260"
                ? 45
                : code === "200" || code === "386" || code === "389"
                  ? 95
                  : code.startsWith("3") || code.startsWith("4")
                    ? 71
                    : 61;
      const place = encodeURIComponent(target.name.split(",")[0] ?? "");
      void fetch(`https://wttr.in/${place}?format=j1`)
        .then((response) => response.json())
        .then(
          (data: {
            current_condition?: {
              temp_C?: string;
              weatherCode?: string;
            }[];
            weather?: {
              date: string;
              maxtempC?: string;
              mintempC?: string;
              hourly?: { weatherCode?: string; chanceofrain?: string }[];
            }[];
          }) => {
            const current = data.current_condition?.[0];
            const temp = Number(current?.temp_C);
            if (!Number.isFinite(temp)) {
              weatherFailed.set(true);
              return;
            }
            weather.set({
              temp,
              code: wttrCode(current?.weatherCode ?? "113"),
            });
            forecast.set(
              (data.weather ?? []).slice(0, forecastDayLimit()).map((day) => ({
                day: new Date(`${day.date}T12:00:00`).toLocaleDateString([], {
                  weekday: "short",
                }),
                max: Math.round(Number(day.maxtempC ?? 0)),
                min: Math.round(Number(day.mintempC ?? 0)),
                code: wttrCode(day.hourly?.[0]?.weatherCode ?? "113"),
                precip: Math.max(
                  0,
                  ...(day.hourly ?? []).map((hour) =>
                    Number(hour.chanceofrain ?? 0),
                  ),
                ),
              })),
            );
          },
        )
        .catch(() => weatherFailed.set(true));
      return;
    }
    void fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}&current_weather=true`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          current_weather?: { temperature: number; weathercode: number };
        }) => {
          const current = data.current_weather;
          if (current) {
            weather.set({
              temp: current.temperature,
              code: current.weathercode,
            });
          } else {
            weatherFailed.set(true);
          }
        },
      )
      .catch(() => weatherFailed.set(true));
    void fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=${forecastDayLimit()}&timezone=auto`,
    )
      .then((response) => response.json())
      .then(
        (data: {
          daily?: {
            time?: string[];
            temperature_2m_max?: number[];
            temperature_2m_min?: number[];
            weathercode?: number[];
            precipitation_probability_max?: number[];
          };
        }) => {
          const daily = data.daily;
          if (!daily?.time) return;
          forecast.set(
            daily.time.slice(0, forecastDayLimit()).map((day, index) => ({
              day: new Date(`${day}T12:00:00`).toLocaleDateString([], {
                weekday: "short",
              }),
              max: Math.round(daily.temperature_2m_max?.[index] ?? 0),
              min: Math.round(daily.temperature_2m_min?.[index] ?? 0),
              code: daily.weathercode?.[index] ?? 0,
              precip: daily.precipitation_probability_max?.[index],
            })),
          );
        },
      )
      .catch(() => undefined);
  };
  effect(() => {
    // Read the settings first so changing provider, days or the enable
    // toggle reloads weather on an already-open New Tab page.
    void newTabWeatherProvider();
    void newTabForecastDays();
    void openWeatherKey();
    const enabled = newTabWeatherEnabled();
    void Storage.getItem("surffish.weather").then((raw) => {
      let saved: WeatherCity | undefined = WEATHER_CITIES.find(
        (entry) => entry.id === raw,
      );
      if (!saved && raw) {
        try {
          const parsed = JSON.parse(raw) as WeatherCity;
          if (
            typeof parsed.name === "string" &&
            Number.isFinite(parsed.lat) &&
            Number.isFinite(parsed.lon)
          ) {
            saved = parsed;
          }
        } catch {
          // A preset id or nothing: fall through to the default.
        }
      }
      if (enabled) loadWeather(saved ?? WEATHER_CITIES[0]);
    });
  });
  // Two one-row groups, like Electron: custom tiles + pinned
  // bookmarks under "Pinned", then recent visits under "Most visited".
  // Each group is de-duplicated by host (www. stripped) and capped at
  // one row (`newTabLinksPerRow()`); Most visited is ranked by visit
  // count over `props.recent`, ties by first seen, and never repeats
  // a host already shown under Pinned. Called inside the JSX so the
  // read becomes a binding (a snapshot here would go stale).
  type TileLink = (Bookmark | HistoryEntry) & { pinned?: boolean };
  const pinnedTiles = (): TileLink[] => {
    const seen = new Set<string>();
    const tiles: TileLink[] = [];
    const push = (link: TileLink) => {
      const key = host(link.url);
      if (seen.has(key)) return;
      seen.add(key);
      tiles.push(link);
    };
    for (const link of customQuickLinks()) {
      push({ url: link.url, title: link.title, pinned: true });
    }
    for (const bookmark of props.bookmarks) {
      if (bookmark.pinned) push(bookmark);
    }
    return tiles.slice(0, newTabLinksPerRow());
  };
  const visitedTiles = (): TileLink[] => {
    if (!newTabShowMostVisited()) return [];
    const pinnedHosts = new Set(pinnedTiles().map((link) => host(link.url)));
    // Props arrive as signal accessors during hydration; unwrap if
    // `recent` is the accessor rather than the array itself, and
    // tolerate a not-yet-resolved binding by showing no visits.
    let recent: HistoryEntry[] = [];
    if (Array.isArray(props.recent)) recent = props.recent;
    else if (typeof props.recent === "function") {
      const resolved = (props.recent as unknown as () => HistoryEntry[])();
      if (Array.isArray(resolved)) recent = resolved;
    }
    const byHost = new Map<
      string,
      { link: TileLink; count: number; firstSeen: number }
    >();
    recent.forEach((entry, index) => {
      const key = host(entry.url);
      if (pinnedHosts.has(key)) return;
      const current = byHost.get(key);
      if (current) current.count += 1;
      else byHost.set(key, { link: entry, count: 1, firstSeen: index });
    });
    return [...byHost.values()]
      .sort((a, b) => b.count - a.count || a.firstSeen - b.firstSeen)
      .slice(0, newTabLinksPerRow())
      .map((entry) => entry.link);
  };

  const host = (url: string): string => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  // Stable tint for a host's monogram badge, so repeat visits keep
  // the same colour instead of the accent everywhere.
  const monogramTint = (url: string): string => {
    const tones = [
      "#5b8def",
      "#e07a5f",
      "#81b29a",
      "#d9a441",
      "#9b7ede",
      "#4fa3a5",
      "#c96f9e",
      "#7a9e7e",
    ];
    let hash = 0;
    for (const char of host(url)) hash = (hash * 31 + char.charCodeAt(0)) % 997;
    return tones[hash % tones.length] ?? tones[0]!;
  };
  const condition = (code: number): string => {
    // OpenWeather condition ids first.
    if (code >= 200 && code < 300) return "Thunderstorms";
    if (code >= 300 && code < 600) return "Rain";
    if (code >= 600 && code < 700) return "Snow";
    if (code >= 700 && code < 800) return "Fog";
    if (code === 800) return "Clear";
    if (code > 800) return "Cloudy";
    if (code === 0) return "Clear";
    if (code <= 3) return "Cloudy";
    if (code === 45 || code === 48) return "Fog";
    if (code >= 51 && code <= 67) return "Rain";
    if (code >= 71 && code <= 77) return "Snow";
    if (code >= 80 && code <= 82) return "Showers";
    if (code >= 95) return "Thunderstorms";
    return "Current conditions";
  };

  const tileLabel = (link: Bookmark | HistoryEntry): string =>
    link.title || host(link.url);
  // The "+ Add a site" form under Pinned: a minimal prompt-free
  // URL + label pair reusing the custom-tile store.
  const addSiteOpen = signal(false);
  const addSiteUrl = signal("");
  const addSiteTitle = signal("");
  const submitAddSite = () => {
    const raw = addSiteUrl().trim();
    if (!raw) return;
    addCustomQuickLink(
      raw.includes("://") ? raw : `https://${raw}`,
      addSiteTitle(),
    );
    addSiteUrl.set("");
    addSiteTitle.set("");
    addSiteOpen.set(false);
  };
  const renderTile = (tileLink: TileLink) => (
    <View
      role="button"
      accessibilityLabel={`Open ${tileLabel(tileLink)}`}
      onPress={() => props.onOpen(tileLink.url)}
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Open",
              onSelect: () => props.onOpen(tileLink.url),
            },
            {
              label: "Open in new tab",
              onSelect: () => props.onOpenNewTab(tileLink.url),
            },
            {
              label: "Copy link address",
              onSelect: () =>
                void Clipboard.writeText(tileLink.url).catch(() => undefined),
            },
            ...(tileLink.pinned
              ? [
                  {
                    label: "Remove",
                    onSelect: () =>
                      customQuickLinks().some(
                        (link) => link.url === tileLink.url,
                      )
                        ? removeCustomQuickLink(tileLink.url)
                        : bookmarks.update((current) => {
                            const next = current.filter(
                              (entry) => entry.url !== tileLink.url,
                            );
                            persist("surffish.bookmarks", next);
                            return next;
                          }),
                  },
                ]
              : [
                  {
                    label: "Pin site",
                    onSelect: () => {
                      bookmarks.update((current) => [
                        ...current,
                        {
                          url: tileLink.url,
                          title: tileLink.title || tileLink.url,
                          pinned: true,
                        },
                      ]);
                      persist("surffish.bookmarks", bookmarks());
                    },
                  },
                ]),
          ],
          event.pagePosition,
        )
      }
      hoverStyle={{ transform: "translateY(-2px)", opacity: 0.85 }}
      style={{
        width: Math.max(120, newTabIconSize() + 64),
        alignItems: "center",
        gap: 6,
        transitionProperty: "transform, opacity",
        transitionDuration: 150,
      }}
    >
      {props.favicons?.[host(tileLink.url)]?.startsWith(
        "data:image/png;base64,",
      ) ? (
        <Image
          src={props.favicons[host(tileLink.url)]}
          fadeDuration={120}
          style={{
            width: newTabIconSize(),
            height: newTabIconSize(),
          }}
        />
      ) : (
        // No rasterized favicon yet: a rounded host badge
        // (initial on a tinted square), not a bare letter.
        <View
          style={{
            width: newTabIconSize(),
            height: newTabIconSize(),
            borderRadius: Math.max(8, newTabIconSize() / 4),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: monogramTint(tileLink.url),
          }}
        >
          <Text
            style={{
              fontSize: Math.max(14, newTabIconSize() / 2.2),
              fontWeight: "700",
              color: "#ffffff",
              fontFamily: newTabFont(),
            }}
          >
            {(tileLabel(tileLink) || "?").slice(0, 1).toUpperCase()}
          </Text>
        </View>
      )}
      {newTabShowLabels() ? (
        <Text
          style={{
            numberOfLines: 1,
            textAlign: "center",
            fontSize: 12,
            color: pal().ink,
            textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" }],
            fontFamily: newTabFont(),
          }}
        >
          {tileLabel(tileLink)}
        </Text>
      ) : null}
    </View>
  );
  const renderTileGroup = (label: string, tiles: TileLink[]) => (
    <View style={{ alignItems: "center", gap: 10 }}>
      <Text
        style={{
          fontSize: 13,
          fontWeight: "600",
          letterSpacing: 0.5,
          color: pal().ink,
          textShadow: [{ x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" }],
          fontFamily: newTabFont(),
        }}
      >
        {label}
      </Text>
      <View
        style={{
          flexDirection: "row",
          gap: 22,
          justifyContent: "center",
          // Explicit width, not maxWidth: this layout engine ignores
          // maxWidth, so a maxWidth row stretches edge-to-edge on wide
          // windows and spreads the tiles out. Sized from the actual
          // tiles so the row packs and centres at any window width.
          width:
            tiles.length * Math.max(120, newTabIconSize() + 64) +
            Math.max(0, tiles.length - 1) * 22,
        }}
      >
        <Each of={tiles} key={(link) => link.url}>
          {(link) => renderTile(link())}
        </Each>
      </View>
    </View>
  );
  return (
    <View
      testID="newtab"
      onLayout={(event) => {
        if (newTabRootHeight() !== event.bounds.size.height)
          newTabRootHeight.set(event.bounds.size.height);
      }}
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "flex-start",
        padding: 24,
        backgroundColor: newTabBackground(),
      }}
    >
      <Image
        testID={`newtab-photo-${photoCredit().id}`}
        src={photoSrc()}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          pointerEvents: "none",
        }}
      />
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          pointerEvents: "none",
          backgroundColor:
            theme() === "dark"
              ? `rgba(11, 21, 43, ${newTabPhotoDim()})`
              : `rgba(255, 255, 255, ${newTabPhotoDim()})`,
          backgroundImage: newTabGlow(),
          // Blurs the photo behind the overlay, softening it without
          // touching the foreground text and tiles.
          backdropFilter:
            newTabPhotoBlur() > 0 ? `blur(${newTabPhotoBlur()}px)` : undefined,
        }}
      />
      {/* Photo credit: plain text, bottom-left (Electron's placement);
          the Refresh/Next controls stay bottom-right as bare text. */}
      <Text
        role="link"
        onPress={() => props.onOpen(photoCredit().sourceUrl)}
        style={{
          position: "absolute",
          left: 16,
          bottom: 12,
          maxWidth: "60%",
          numberOfLines: 1,
          color: "#ffffff",
          fontSize: 11,
          textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
        }}
      >
        {`${photoCredit().title} \u00b7 ${photoCredit().creator} \u00b7 ${photoCredit().licenseName}`}
      </Text>
      <View
        style={{
          position: "absolute",
          right: 16,
          bottom: 12,
          flexDirection: "row",
          gap: 16,
        }}
      >
        <View
          role="button"
          accessibilityLabel="Refresh New Tab photos"
          onPress={() => photoRefreshNonce.set(photoRefreshNonce() + 1)}
          hoverStyle={{ opacity: 0.7 }}
        >
          <Text
            style={{
              color: "#ffffff",
              fontSize: 11,
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            Refresh photos
          </Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Next New Tab photo"
          onPress={() => photoOffset.set(photoOffset() + 1)}
          hoverStyle={{ opacity: 0.7 }}
        >
          <Text
            style={{
              color: "#ffffff",
              fontSize: 11,
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            Next photo
          </Text>
        </View>
      </View>
      {/* Customize: an on-page panel for the everyday New Tab knobs,
          mirroring Electron's gear. Settings → Appearance has the rest. */}
      <View
        role="button"
        testID="newtab-customize"
        accessibilityLabel="Customize New Tab"
        onPress={() => newTabCustomizeOpen.set(!newTabCustomizeOpen())}
        hoverStyle={{ opacity: 0.7 }}
        style={{
          position: "absolute",
          right: 16,
          bottom: 84,
          width: 32,
          height: 32,
          borderRadius: 8,
          backgroundColor: "rgba(0,0,0,0.38)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 16, color: "#ffffff" }}>⚙</Text>
      </View>
      {newTabCustomizeOpen() ? (
        <View
          style={{
            position: "absolute",
            right: 16,
            bottom: 54,
            width: 260,
            padding: 14,
            gap: 10,
            borderRadius: 12,
            backgroundColor: "rgba(20,26,36,0.92)",
            borderWidth: 1,
            borderColor: pal().hairline,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: pal().ink }}>
              Customize
            </Text>
            <View
              role="button"
              accessibilityLabel="Close customize panel"
              onPress={() => newTabCustomizeOpen.set(false)}
              style={{ paddingHorizontal: 6, paddingVertical: 2 }}
            >
              <Text style={{ fontSize: 14, color: pal().ink }}>×</Text>
            </View>
          </View>
          <Each
            of={[
              {
                label: "Hide clock",
                value: newTabHideClock(),
                onChange: setNewTabHideClock,
              },
              {
                label: "Hide date",
                value: newTabHideDate(),
                onChange: setNewTabHideDate,
              },
              {
                label: "Seconds",
                value: newTabSeconds(),
                onChange: setNewTabSeconds,
              },
              {
                label: "Site labels",
                value: newTabShowLabels(),
                onChange: setNewTabShowLabels,
              },
            ]}
            key={(row) => row.label}
          >
            {(row) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ fontSize: 13, color: pal().ink }}>
                  {row().label}
                </Text>
                <StyledSwitch
                  checked={row().value}
                  accessibilityLabel={`Customize ${row().label}`}
                  onChange={(event) => row().onChange(event.checked)}
                />
              </View>
            )}
          </Each>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 13, color: pal().ink }}>Photo dim</Text>
            <Each of={[0, 0.3, 0.6, 0.7]} key={(value) => value}>
              {(value) => (
                <View
                  role="button"
                  accessibilityLabel={`Customize photo dim ${Math.round(value() * 100)} percent`}
                  onPress={() => setNewTabPhotoDim(value())}
                  style={{
                    height: 26,
                    paddingHorizontal: 8,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      newTabPhotoDim() === value()
                        ? pal().rowSelected
                        : pal().field,
                  }}
                >
                  <Text style={{ fontSize: 11, color: pal().ink }}>
                    {value() === 0 ? "Off" : `${Math.round(value() * 100)}%`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 13, color: pal().ink }}>Photo blur</Text>
            <Each of={[0, 4, 8, 12]} key={(value) => value}>
              {(value) => (
                <View
                  role="button"
                  accessibilityLabel={`Customize photo blur ${value()}px`}
                  onPress={() => setNewTabPhotoBlur(value())}
                  style={{
                    height: 26,
                    paddingHorizontal: 8,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      newTabPhotoBlur() === value()
                        ? pal().rowSelected
                        : pal().field,
                  }}
                >
                  <Text style={{ fontSize: 11, color: pal().ink }}>
                    {value() === 0 ? "Off" : `${value()}px`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
          <View
            testID="newtab-all-settings"
            role="button"
            accessibilityLabel="All New Tab settings"
            onPress={() => {
              newTabCustomizeOpen.set(false);
              props.onSettings();
            }}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            style={{
              height: 30,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: pal().hairline,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pal().field,
            }}
          >
            <Text style={{ fontSize: 12, color: pal().ink }}>
              All settings…
            </Text>
          </View>
        </View>
      ) : null}
      {/* Clock row: an absolute layer above the column, moved by
            its own vertical-position setting. The primary time leads,
            followed by one column per world clock, each with its name
            and (date/difference/offset) underneath. */}
      {newTabGreeting() ||
      !newTabHideClock() ||
      !newTabHideDate() ||
      worldClocks().length > 0 ? (
        <View
          onLayout={(event) => {
            if (newTabClockHeight() !== event.bounds.size.height)
              newTabClockHeight.set(event.bounds.size.height);
          }}
          style={{
            position: "absolute",
            top: newTabClockTop(),
            left: 0,
            right: 0,
            alignItems:
              newTabClockPosition() === "left"
                ? "flex-start"
                : newTabClockPosition() === "right"
                  ? "flex-end"
                  : "center",
            gap: 12,
            paddingHorizontal: 24,
          }}
        >
          {newTabGreeting() ? (
            <Text
              style={{
                fontSize: 18,
                color: pal().ink,
                textShadow: [
                  { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                ],
                fontFamily: newTabFont(),
              }}
            >
              {(() => {
                // Greeting follows the primary time zone, not local time.
                const primary = newTabPrimaryTz();
                const offset =
                  primary === "local" ? null : manualZoneOffset(primary, now());
                const hour =
                  offset === null
                    ? now().getHours()
                    : new Date(now().getTime() + offset * 60_000).getUTCHours();
                return hour < 12
                  ? "Good morning"
                  : hour < 18
                    ? "Good afternoon"
                    : "Good evening";
              })()}
            </Text>
          ) : null}
          <View
            style={{ flexDirection: "row", gap: 40, alignItems: "flex-start" }}
          >
            {!newTabHideClock() || !newTabHideDate() ? (
              <View style={{ alignItems: "center", gap: 6 }}>
                {!newTabHideClock() ? (
                  <Text
                    testID="newtab-clock"
                    style={{
                      fontSize: 64 * clockScaleOf(),
                      fontWeight: newTabClockWeight() as "200" | "400" | "600",
                      letterSpacing: -2,
                      color: pal().ink,
                      fontFamily: newTabMonoDigits() ? "SF Mono" : newTabFont(),
                    }}
                  >
                    {formatClock(
                      now(),
                      newTabPrimaryTz() === "local"
                        ? undefined
                        : newTabPrimaryTz(),
                    )}
                  </Text>
                ) : null}
                <Text
                  style={{
                    fontSize: 13,
                    letterSpacing: 0.4,
                    color: pal().ink,
                    textShadow: [
                      { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                    ],
                    fontFamily: newTabFont(),
                  }}
                >
                  {newTabPrimaryTz() === "local"
                    ? "Local"
                    : (WORLD_CLOCK_OPTIONS.find(
                        (zone) => zone.tz === newTabPrimaryTz(),
                      )?.name ?? newTabPrimaryTz())}
                </Text>
                {!newTabHideDate() ? (
                  <Text
                    style={{
                      fontSize: 14,
                      letterSpacing: 0.4,
                      color: pal().ink,
                      textShadow: [
                        { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                      ],
                      fontFamily: newTabFont(),
                    }}
                  >
                    {formatDate(now())}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <Each of={worldClocks()} key={(zone) => zone.tz}>
              {(zone) => {
                const current = zone();
                const detail = [
                  zoneDayLabel(now(), current.tz).replace(/^ \u00b7 /, ""),
                  newTabShowDifferences()
                    ? zoneDifferenceLabel(now(), current.tz).trim()
                    : "",
                  newTabShowOffsets()
                    ? `(${zoneOffsetLabel(now(), current.tz)})`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" \u00b7 ");
                return (
                  <View style={{ alignItems: "center", gap: 6 }}>
                    <Text
                      style={{
                        fontSize: 64 * clockScaleOf(),
                        fontWeight: newTabClockWeight() as
                          "200" | "400" | "600",
                        letterSpacing: -2,
                        color: pal().ink,
                        fontFamily: newTabMonoDigits()
                          ? "SF Mono"
                          : newTabFont(),
                      }}
                    >
                      {zoneTime(now(), current.tz)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 13,
                        letterSpacing: 0.4,
                        color: pal().ink,
                        textShadow: [
                          { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                        ],
                        fontFamily: newTabFont(),
                      }}
                    >
                      {current.name}
                    </Text>
                    {detail ? (
                      <Text
                        style={{
                          fontSize: 12,
                          letterSpacing: 0.4,
                          color: pal().ink,
                          textShadow: [
                            { x: 0, y: 1, blur: 8, color: "rgba(0,0,0,0.55)" },
                          ],
                          fontFamily: newTabFont(),
                        }}
                      >
                        {detail}
                      </Text>
                    ) : null}
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      ) : null}
      <View
        onLayout={(event) => {
          if (newTabColumnHeight() !== event.bounds.size.height)
            newTabColumnHeight.set(event.bounds.size.height);
        }}
        style={{
          width: "100%",
          marginTop: newTabColumnMarginTop(),
          // No maxWidth: this layout engine ignores it, and the
          // children now carry explicit widths, so alignItems centres
          // them at any window width.
          alignItems:
            newTabClockPosition() === "left"
              ? "flex-start"
              : newTabClockPosition() === "right"
                ? "flex-end"
                : "center",
          gap: 18,
        }}
      >
        {/* Weather, "below" position: a translucent card row under
            the clock — current conditions, then one card per forecast
            day — instead of footer text strips. */}
        {newTabWeatherEnabled() && newTabWeatherPosition() === "below" ? (
          <View
            style={{
              flexDirection: "row",
              gap: 12,
              justifyContent: "center",
              alignItems: "stretch",
              // Explicit width (current card + forecast cards): this
              // layout engine ignores maxWidth, so an unconstrained
              // row stretches edge-to-edge on wide windows.
              width:
                (1 + forecast().length) * 132 +
                Math.max(0, forecast().length) * 12,
            }}
          >
            <View
              style={{
                width: 132,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: pal().hairline,
                backgroundColor:
                  theme() === "dark"
                    ? "rgba(23,35,49,0.55)"
                    : "rgba(255,255,255,0.55)",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 22, fontFamily: newTabFont() }}>
                {weatherFailed()
                  ? "—"
                  : weather()
                    ? weatherGlyph(weather()!.code)
                    : "🌡"}
              </Text>
              <Text
                style={{
                  fontSize: weatherFontSize() + 2,
                  fontWeight: "600",
                  color: pal().ink,
                  fontFamily: newTabFont(),
                  textShadow: [
                    { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                  ],
                }}
              >
                {weatherFailed()
                  ? "Weather unavailable"
                  : weather()
                    ? `${weatherTemp(weather()!.temp)} · ${condition(weather()!.code)}`
                    : "Weather…"}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  color: pal().ink,
                  fontFamily: newTabFont(),
                  textShadow: [
                    { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                  ],
                }}
              >
                {city().name}
              </Text>
              <View
                role="button"
                accessibilityLabel="Change weather city"
                onPress={() => cityPickerOpen.set(!cityPickerOpen())}
                hoverStyle={{ opacity: 0.7 }}
              >
                <Text style={{ fontSize: 11, color: pal().accent }}>
                  Change city
                </Text>
              </View>
            </View>
            <Each of={forecast()} key={(entry) => entry.day}>
              {(entry) => (
                <View
                  style={{
                    width: 132,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    backgroundColor:
                      theme() === "dark"
                        ? "rgba(23,35,49,0.55)"
                        : "rgba(255,255,255,0.55)",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: pal().ink,
                      fontFamily: newTabFont(),
                      textShadow: [
                        { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                      ],
                    }}
                  >
                    {entry().day}
                  </Text>
                  <Text style={{ fontSize: 20, fontFamily: newTabFont() }}>
                    {weatherGlyph(entry().code)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: pal().ink,
                      fontFamily: newTabFont(),
                      textShadow: [
                        { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                      ],
                    }}
                  >
                    {`${weatherTemp(entry().max)} / ${weatherTemp(entry().min)}`}
                  </Text>
                  {entry().precip !== undefined ? (
                    <Text
                      style={{
                        fontSize: 11,
                        color: pal().ink,
                        fontFamily: newTabFont(),
                        textShadow: [
                          { x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" },
                        ],
                      }}
                    >
                      {`${entry().precip}% rain`}
                    </Text>
                  ) : null}
                </View>
              )}
            </Each>
          </View>
        ) : null}
        {newTabWeatherEnabled() && cityPickerOpen() ? (
          <View style={{ alignItems: "center", gap: 6 }}>
            <View
              role="button"
              accessibilityLabel="Use my location for weather"
              onPress={locateWeather}
              hoverStyle={{ opacity: 0.7 }}
            >
              <Text style={{ fontSize: 12, color: pal().accent }}>
                Use my location
              </Text>
            </View>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: 12,
              }}
            >
              <Each of={WEATHER_CITIES} key={(entry) => entry.id}>
                {(entry) => (
                  <View
                    role="button"
                    accessibilityLabel={`Weather city ${entry().name}`}
                    onPress={() => loadWeather(entry())}
                    hoverStyle={{ opacity: 0.7 }}
                    style={{
                      paddingVertical: 2,
                      opacity: city().id === entry().id ? 1 : 0.55,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        color:
                          city().id === entry().id ? pal().accent : pal().ink,
                        fontFamily: newTabFont(),
                      }}
                    >
                      {entry().name}
                    </Text>
                  </View>
                )}
              </Each>
              <Input
                accessibilityLabel="Search weather city"
                placeholder="Search a city…"
                value={cityQuery()}
                onChange={(event) => searchCities(event.value)}
                style={{
                  width: 180,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: pal().field,
                  color: pal().ink,
                  fontSize: 11,
                }}
              />
            </View>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: 12,
              }}
            >
              <Each of={cityResults()} key={(entry) => entry.id}>
                {(entry) => (
                  <View
                    role="button"
                    accessibilityLabel={`Weather city ${entry().name}`}
                    onPress={() => {
                      cityQuery.set("");
                      cityPickerOpen.set(false);
                      loadWeather(entry());
                    }}
                    hoverStyle={{ opacity: 0.7 }}
                    style={{ paddingVertical: 2 }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        color: pal().accent,
                        fontFamily: newTabFont(),
                      }}
                    >
                      {entry().name}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        ) : null}
        {/* Quick links: bare app icons with a label, no containers,
            in two separate labelled one-row groups. */}
        {pinnedTiles().length > 0
          ? renderTileGroup("Pinned", pinnedTiles())
          : null}
        {addSiteOpen() ? (
          <View
            style={{
              flexDirection: "row",
              gap: 8,
              padding: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: pal().hairline,
              backgroundColor:
                theme() === "dark"
                  ? "rgba(23,35,49,0.7)"
                  : "rgba(255,255,255,0.7)",
              alignItems: "center",
            }}
          >
            <Input
              testID="newtab-add-site-url"
              value={addSiteUrl()}
              placeholder="https://example.org"
              accessibilityLabel="New site URL"
              onChange={(event) => addSiteUrl.set(event.value)}
              onSubmit={() => submitAddSite()}
              style={{
                width: 220,
                height: 32,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: pal().field,
                color: pal().ink,
                fontSize: 12,
              }}
            />
            <Input
              testID="newtab-add-site-title"
              value={addSiteTitle()}
              placeholder="Label"
              accessibilityLabel="New site label"
              onChange={(event) => addSiteTitle.set(event.value)}
              onSubmit={() => submitAddSite()}
              style={{
                width: 120,
                height: 32,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: pal().field,
                color: pal().ink,
                fontSize: 12,
              }}
            />
            <View
              role="button"
              testID="newtab-add-site-submit"
              accessibilityLabel="Add site"
              onPress={submitAddSite}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 32,
                paddingHorizontal: 14,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: pal().accent,
              }}
            >
              <Text
                style={{ fontSize: 12, fontWeight: "600", color: "#ffffff" }}
              >
                Add
              </Text>
            </View>
          </View>
        ) : (
          <View
            role="button"
            testID="newtab-add-site"
            accessibilityLabel="Add a site"
            onPress={() => addSiteOpen.set(true)}
            hoverStyle={{ opacity: 0.85 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 7,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: pal().hairline,
              backgroundColor:
                theme() === "dark"
                  ? "rgba(23,35,49,0.55)"
                  : "rgba(255,255,255,0.55)",
            }}
          >
            <Text
              style={{
                fontSize: 13,
                color: pal().ink,
                textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.5)" }],
                fontFamily: newTabFont(),
              }}
            >
              + Add a site
            </Text>
          </View>
        )}
        {visitedTiles().length > 0
          ? renderTileGroup("Most visited", visitedTiles())
          : null}
      </View>
      {newTabWeatherEnabled() && newTabWeatherPosition() === "corner" ? (
        <View
          style={{
            position: "absolute",
            top: 52,
            right: 16,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            pointerEvents: "auto",
          }}
        >
          <Text
            style={{
              fontSize: weatherFontSize(),
              color: pal().muted,
              fontFamily: newTabFont(),
              textShadow: [{ x: 0, y: 1, blur: 6, color: "rgba(0,0,0,0.55)" }],
            }}
          >
            {weatherFailed()
              ? "Weather unavailable"
              : weather()
                ? `${weatherGlyph(weather()!.code)} ${weatherTemp(weather()!.temp)} ${condition(weather()!.code)} · ${city().name}`
                : "Weather…"}
          </Text>
          <View
            role="button"
            accessibilityLabel="Change weather city"
            onPress={() => {
              const index = WEATHER_CITIES.findIndex(
                (entry) => entry.id === city().id,
              );
              loadWeather(WEATHER_CITIES[(index + 1) % WEATHER_CITIES.length]!);
            }}
            hoverStyle={{ opacity: 0.7 }}
          >
            <Text style={{ fontSize: 12, color: pal().accent }}>
              Change city
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function SettingRow(props: {
  label: string;
  hint?: string;
  children: JSX.Element;
}) {
  return (
    <View
      style={{
        gap: 6,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: pal().hairline,
      }}
    >
      <Text style={{ fontSize: 14, color: pal().ink }}>{props.label}</Text>
      <View style={{ width: "100%" }}>{props.children}</View>
      {props.hint ? (
        <Text style={{ fontSize: 12, color: pal().muted }}>{props.hint}</Text>
      ) : null}
    </View>
  );
}

/** A Switch with the frame's standard track/thumb, so the harness
 *  (and the eye) can press it. */
function StyledSwitch(props: {
  checked: boolean;
  accessibilityLabel: string;
  onChange: (event: { checked: boolean }) => void;
}) {
  return (
    <Switch
      checked={props.checked}
      accessibilityLabel={props.accessibilityLabel}
      onChange={props.onChange}
      trackStyle={{
        width: 28,
        height: 16,
        borderRadius: 8,
        backgroundColor: props.checked ? pal().accent : pal().field,
      }}
      thumbStyle={{
        width: 12,
        height: 12,
        margin: 2,
        borderRadius: 6,
        backgroundColor: pal().ink,
        transform: [{ translateX: props.checked ? 12 : 0 }],
      }}
    />
  );
}

// ---- site data & browser import (Settings) ----------------------------------

/** One site's row of the website data store (the native side's answer). */
interface SiteDataRow {
  host: string;
  cookies: number;
  classes: string[];
}

/** One browser profile the native side found (BrowserImport.sources). */
interface ImportSource {
  id: string;
  browser: string;
  label: string;
  profile: string;
  hasBookmarks: boolean;
  hasHistory: boolean;
}

/** A bookmark or folder of another browser (BrowserImport.bookmarks). */
interface ImportedNode {
  title: string;
  url?: string;
  children?: ImportedNode[];
}

/** One imported history entry (BrowserImport.history). */
interface ImportedHistoryEntry {
  url: string;
  title: string;
  visitedAt: number;
}

/** What the import preview found in a source. */
interface ImportPreview {
  found: number;
  folders: number;
  duplicates: number;
  skipped: number;
  history: number | null;
  samples: string[];
}

function parseSiteDataList(raw: string): SiteDataRow[] {
  try {
    const parsed = JSON.parse(raw) as { sites?: SiteDataRow[] };
    return Array.isArray(parsed.sites)
      ? parsed.sites.filter(
          (site) =>
            !!site &&
            typeof site.host === "string" &&
            Array.isArray(site.classes),
        )
      : [];
  } catch {
    return [];
  }
}

function parseImportSources(raw: string): ImportSource[] {
  try {
    const parsed = JSON.parse(raw) as ImportSource[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (source) =>
            !!source &&
            typeof source.id === "string" &&
            typeof source.label === "string",
        )
      : [];
  } catch {
    return [];
  }
}

function parseImportTree(raw: string): ImportedNode[] {
  try {
    const parsed = JSON.parse(raw) as ImportedNode[];
    return Array.isArray(parsed)
      ? parsed.filter((node) => !!node && typeof node.title === "string")
      : [];
  } catch {
    return [];
  }
}

function parseImportHistory(raw: string): ImportedHistoryEntry[] {
  try {
    const parsed = JSON.parse(raw) as ImportedHistoryEntry[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry) =>
            !!entry &&
            typeof entry.url === "string" &&
            Number.isFinite(entry.visitedAt),
        )
      : [];
  } catch {
    return [];
  }
}

function importErrorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * Merges an imported tree into the library, as Electron's importBookmark
 * does: everything lands under an "Imported from …" folder (its source
 * folders as " / "-joined path segments, the library being flat), URLs
 * already bookmarked anywhere — or repeated within the import — are
 * skipped, and a folder with nothing landing in it is never created.
 * Addresses store the clean link, like every other bookmark here.
 */
function mergeImportedBookmarks(
  nodes: readonly ImportedNode[],
  sourceLabel: string,
  current: readonly Bookmark[],
  currentFolders: readonly string[],
): {
  bookmarks: Bookmark[];
  folders: string[];
  added: number;
  folderCount: number;
  duplicates: number;
  skipped: number;
  folderTitle: string;
} {
  const folderTitle = `Imported from ${sourceLabel}`;
  const existing = new Set(current.map((entry) => entry.url));
  const folders = new Set(currentFolders);
  const next: Bookmark[] = current.map((entry) => ({ ...entry }));
  const landed = new Set<string>();
  let added = 0;
  let duplicates = 0;
  let skipped = 0;
  const countLeaves = (list: readonly ImportedNode[]): number =>
    list.reduce(
      (sum, node) => sum + (node.children ? countLeaves(node.children) : 1),
      0,
    );
  const visit = (
    list: readonly ImportedNode[],
    path: readonly string[],
    depth: number,
  ): void => {
    for (const node of list) {
      if (node.children) {
        if (depth >= 20) {
          skipped += countLeaves(node.children);
          continue;
        }
        visit(
          node.children,
          [...path, node.title || "Untitled folder"],
          depth + 1,
        );
        continue;
      }
      const url = node.url ? cleanLinkUrl(node.url) : "";
      if (!/^https?:\/\//i.test(url)) {
        skipped++;
        continue;
      }
      if (existing.has(url)) {
        duplicates++;
        continue;
      }
      existing.add(url);
      const folder = [folderTitle, ...path].join(" / ");
      if (!landed.has(folder)) {
        landed.add(folder);
        folders.add(folder);
      }
      next.push({ url, title: node.title || url, pinned: false, folder });
      added++;
    }
  };
  visit(nodes, [], 0);
  return {
    bookmarks: next,
    folders: [...folders],
    added,
    folderCount: landed.size,
    duplicates,
    skipped,
    folderTitle,
  };
}

/**
 * Merges imported history, as Electron's importBrowsingHistory does:
 * (time, url) pairs already here are skipped, the rest sort in newest
 * first, and the library's cap keeps the newest entries.
 */
function mergeImportedHistory(
  entries: readonly ImportedHistoryEntry[],
  current: readonly HistoryEntry[],
): { history: HistoryEntry[]; added: number; found: number } {
  const seen = new Set(current.map((entry) => `${entry.at}\n${entry.url}`));
  const added: HistoryEntry[] = [];
  for (const entry of entries) {
    const url = entry.url ? cleanLinkUrl(entry.url) : "";
    if (!/^https?:\/\//i.test(url) || !Number.isFinite(entry.visitedAt))
      continue;
    const key = `${entry.visitedAt}\n${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    added.push({ url, title: entry.title.trim() || url, at: entry.visitedAt });
  }
  if (added.length === 0)
    return { history: [...current], added: 0, found: entries.length };
  const addedKeys = new Set(added.map((entry) => `${entry.at}\n${entry.url}`));
  const merged = [...current, ...added]
    .sort((a, b) => b.at - a.at)
    .slice(0, HISTORY_LIMIT);
  const kept = merged.filter((entry) =>
    addedKeys.has(`${entry.at}\n${entry.url}`),
  ).length;
  return { history: merged, added: kept, found: entries.length };
}

/** The first leaves' titles, for the import preview's examples. */
function sampleImportTitles(
  nodes: readonly ImportedNode[],
  limit: number,
): string[] {
  const samples: string[] = [];
  const visit = (list: readonly ImportedNode[]): void => {
    for (const node of list) {
      if (samples.length >= limit) return;
      if (node.children) visit(node.children);
      else samples.push(node.title || node.url || "Untitled");
    }
  };
  visit(nodes);
  return samples;
}

/** src/shared/browsing-data.ts's storage formatter. */
function formatStorageBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "storage unknown";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function describeSiteData(site: {
  cookies: number;
  classes: string[];
  /** The page's own estimate for this host, when the frame asked it
   *  (null bytes: asked, unknown — "storage unknown", as Electron). */
  storage: { bytes: number | null } | null;
}): string {
  const parts = [
    `${site.cookies} ${site.cookies === 1 ? "cookie" : "cookies"}`,
  ];
  if (site.classes.length > 0) parts.push(site.classes.join(", "));
  if (site.storage !== null)
    parts.push(
      site.storage.bytes === null
        ? formatStorageBytes(null)
        : `${formatStorageBytes(site.storage.bytes)} stored`,
    );
  return parts.join(" · ");
}

/** Saved per-site choices (zoom, ad-block exception, external-app consent,
 *  HTTPS exception) for a host, from the same maps the frame applies. */
function savedChoicesForHost(host: string): string[] {
  const origins = [`https://${host}`, `http://${host}`];
  const choices: string[] = [];
  for (const origin of origins) {
    const zoom = zoomByOrigin()[origin];
    if (zoom && zoom !== 1) choices.push(`zoom ${Math.round(zoom * 100)}%`);
    if (adExceptions()[origin] === false) choices.push("ads allowed");
    if (externalApps()[origin] === true) choices.push("external apps allowed");
  }
  if (httpsExceptions().includes(host)) choices.push("HTTPS exception");
  return choices;
}

/** One site's row of Settings → Cookies and site data (extracted: `Each`
 *  rows track the signal reads made in JSX attribute expressions). */
function SiteDataRowView(props: {
  host: string;
  cookies: number;
  classes: string[];
  storage: { bytes: number | null } | null;
  onClear: (host: string) => void;
}) {
  const choices = savedChoicesForHost(props.host);
  return (
    <View style={{ paddingVertical: 2, gap: 2 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text
          style={{
            fontSize: 11,
            color: pal().ink,
            flex: 1,
            minWidth: 0,
            numberOfLines: 1,
          }}
        >
          {props.host}
        </Text>
        <Text style={{ fontSize: 10, color: pal().muted }}>
          {describeSiteData(props)}
        </Text>
        <View
          role="button"
          accessibilityLabel={`Clear site data for ${props.host}`}
          onPress={() => props.onClear(props.host)}
          hoverStyle={{ backgroundColor: pal().rowHover }}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: pal().rowSelected,
          }}
        >
          <Text style={{ fontSize: 11, color: pal().accent }}>Clear</Text>
        </View>
      </View>
      {choices.length > 0 ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>
          Saved: {choices.join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

/** One site route's row (same `Each` rule): the pattern and its route,
 *  with a remove. */
function SiteRouteRowView(props: {
  rule: SiteRoute;
  onRemove: (pattern: string) => void;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 2,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          color: pal().ink,
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
        }}
      >
        {`${props.rule.pattern} · ${
          props.rule.route === "direct" ? "Direct" : "Proxy (SSH)"
        }`}
      </Text>
      <FrameButton
        glyph="×"
        icon="xmark"
        label={`Remove route ${props.rule.pattern}`}
        onPress={() => props.onRemove(props.rule.pattern)}
      />
    </View>
  );
}

/** One browser profile's row of the import panel (same `Each` rule). */
function ImportSourceRowView(props: {
  label: string;
  profile: string;
  hasBookmarks: boolean;
  hasHistory: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const marks = [
    props.hasBookmarks ? null : "no bookmarks",
    props.hasHistory ? null : "no history",
  ]
    .filter((mark): mark is string => mark !== null)
    .join(", ");
  return (
    <View
      role="button"
      accessibilityLabel={`Import from ${props.label} — ${props.profile}`}
      onPress={props.onSelect}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: props.selected ? pal().rowSelected : pal().field,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          color: props.selected ? pal().accent : pal().ink,
        }}
      >
        {`${props.label} — ${props.profile}`}
      </Text>
      {marks ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>({marks})</Text>
      ) : null}
    </View>
  );
}

// The settings sections in display order; the nav chips reveal each one.
const SETTINGS_SECTIONS: { id: string; label: string; group: string }[] = [
  { id: "general", label: "General", group: "Browsing" },
  { id: "appearance", label: "Appearance", group: "Browsing" },
  { id: "privacy", label: "Privacy", group: "Privacy" },
  { id: "extensions", label: "Extensions", group: "Privacy" },
  { id: "connection", label: "Connection", group: "Network" },
  { id: "diagnostics", label: "Diagnostics", group: "About & help" },
  { id: "about", label: "About", group: "About & help" },
];
// Nav groups in display order; the sidebar renders one header per group
// with that group's sections beneath it.
const SETTINGS_GROUPS = [
  "Browsing",
  "Privacy",
  "Network",
  "About & help",
] as const;

// A jump request: open Settings at one section (the palette's Diagnostics
// entry and Shift+Esc raise it; the panel reveals and forgets each request).
const settingsJump = signal<{ section: string; at: number } | null>(null);
let settingsJumpSeq = 0;

function SettingsPanel(props: {
  onClose: () => void;
  installedExtensions: () => InstalledExtension[];
  extensionInfos: () => ExtensionInfo[];
  extensionUpdates: () => ExtensionUpdateResult[];
  extensionUpdateStatus: () => string;
  extensionBusy: () => boolean;
  installExtension: () => void;
  storeDraft: () => string;
  setStoreDraft: (value: string) => void;
  storeError: () => string | null;
  storeStatus: () => string;
  installFromStore: () => void;
  browseStore: (store: Store) => void;
  removeExtension: (identifier: string) => void;
  setEnabledExtension: (identifier: string, enabled: boolean) => void;
  checkExtensionUpdates: () => void;
  updateExtension: (identifier: string) => void;
  quickUnlockSetup: () => void;
  quickUnlockUnlock: () => void;
  blocking: () => boolean;
  setBlocking: (enabled: boolean) => void;
  clearHistory: () => void;
  setRetention: (id: RetentionId) => void;
  translatePage: () => void;
  toggleAdRule: (index: number) => void;
  addCustomAdRule: (pattern: string) => void;
  removeCustomAdRule: (pattern: string) => void;
  addAdSubscription: (url: string) => void;
  removeAdSubscription: (url: string) => void;
  checkDefaultBrowser: () => void;
  makeDefaultBrowser: () => void;
  exportLibrary: () => void;
  exportBookmarksHtml: () => void;
  importLibrary: () => void;
  importElectronProfile: () => void;
  openMiniWindowWithDefault: () => void;
  exportNetworkHar: () => void;
  /** Forgetting a site also drops the frame's own records for it (zoom,
   *  the ad exception, the external-app choice), as Electron's does. */
  forgetSite: (host: string) => void;
  /** The Diagnostics section lists every tab and its state. */
  testProxyConnection: () => void;
  tabs: () => Tab[];
  activeTabId: () => number;
  spaces: () => Space[];
  activeSpaceId: () => number;
  renameSpace: (id: number, name: string) => void;
  deleteSpace: (id: number) => void;
  newSpace: () => void;
  switchSpace: (id: number) => void;
  /** Ask the active page's host for the system's read-aloud voices. */
  requestSpeechVoices: () => void;
}) {
  const target = sshTarget;
  const port = sshPort;
  const lan = sshLan;
  const status = sshStatus;
  const customAdRuleDraft = signal("");
  const subscriptionDraft = signal("");
  const customTileUrlDraft = signal("");
  const customTileLabelDraft = signal("");
  // The site routes row's editing state.
  const routePattern = signal("");
  const routeChoice = signal<"proxy" | "direct">("direct");
  const routeMessage = signal("");
  const addRoute = () => {
    const message = addSiteRouteFrom(routePattern(), routeChoice());
    routeMessage.set(message ?? "");
    if (message === null) routePattern.set("");
  };
  const removeRoute = (pattern: string) => {
    routeMessage.set("");
    setSiteRoutes(withSiteRouteForPattern(siteRoutes(), pattern, null));
  };
  const adRulesOpen = signal(false);
  const refreshSiteData = () => {
    void SiteData.list()
      .then((raw) => siteDataSites.set(parseSiteDataList(raw)))
      .catch(() => siteDataSites.set([]));
  };
  effect(() => {
    queueMicrotask(refreshSiteData);
  });
  effect(() => {
    queueMicrotask(props.requestSpeechVoices);
  });
  const siteDataQuery = signal("");
  const clearSiteData = (host: string) => {
    void SiteData.clearSite(host)
      .then((raw) => {
        siteDataSites.set(parseSiteDataList(raw));
        props.forgetSite(host);
        siteDataMessage.set(`Forgot ${host}. Reload the page to start fresh.`);
      })
      .catch(() => siteDataMessage.set("Could not clear this site's data."));
  };
  const clearAllSiteData = () => {
    void SiteData.clearAll()
      .then((raw) => {
        siteDataSites.set(parseSiteDataList(raw));
        siteDataMessage.set(
          "Cleared every site's data. Reload pages to start fresh.",
        );
      })
      .catch(() => siteDataMessage.set("Could not clear the site data."));
  };
  // Time-ranged clear: history is filtered by its timestamp; zoom levels
  // and site data (cookies/cache) have no per-entry timestamps, so those
  // categories always clear entirely. Downloads carry no timestamp and
  // permission choices are prompt-only, so neither is offered here.
  const clearRange = signal<"hour" | "day" | "week" | "month" | "all">("all");
  const clearHistoryChecked = signal(true);
  const clearZoomChecked = signal(false);
  const clearSiteChecked = signal(false);
  const clearMessage = signal("");
  const runClearBrowsingData = () => {
    const rangeMs: Record<string, number | null> = {
      hour: 3_600_000,
      day: 86_400_000,
      week: 604_800_000,
      month: 2_419_200_000,
      all: null,
    };
    const ms = rangeMs[clearRange()];
    const cutoff = ms === null ? 0 : Date.now() - ms;
    if (clearHistoryChecked()) {
      history.update((current) => {
        const next = current.filter((entry) => entry.at >= cutoff);
        persist("surffish.history", next);
        return next;
      });
    }
    if (clearZoomChecked()) {
      zoomByOrigin.set({});
      persist("surffish.zoom", {});
    }
    if (clearSiteChecked()) {
      void SiteData.clearAll()
        .then((raw) => {
          siteDataSites.set(parseSiteDataList(raw));
          clearMessage.set("Cleared the selected browsing data.");
        })
        .catch(() => clearMessage.set("Could not clear the site data."));
      return;
    }
    clearMessage.set("Cleared the selected browsing data.");
  };
  // Settings → General: importing another browser's bookmarks and history.
  const loadImportSources = () => {
    // The previous list stays while a re-scan runs (the opening effect
    // keys off `null`, so Refresh must not blank it).
    void BrowserImport.sources()
      .then((raw) => {
        const sources = parseImportSources(raw);
        importSources.set(sources);
        importSelected.set(sources.length > 0 ? sources[0]!.id : "");
      })
      .catch(() => importSources.set([]));
  };
  const toggleImportPanel = () => {
    importOpen.set(!importOpen());
  };
  // The panel loads its sources when it opens, whoever opened it (the row's
  // button, the palette's entry); Refresh scans again.
  effect(() => {
    if (importOpen() && importSources() === null)
      queueMicrotask(loadImportSources);
  });
  const selectImportSource = (id: string) => {
    importSelected.set(id);
    importPreview.set(null);
    importMessage.set("");
  };
  const selectedImportSource = (): ImportSource | null =>
    importSources()?.find((source) => source.id === importSelected()) ?? null;
  /** The label an import folder carries: the profile joins the name only
   *  when the machine has several profiles of that browser (Electron's). */
  const importLabelFor = (source: ImportSource): string => {
    const sameBrowser = (importSources() ?? []).filter(
      (candidate) => candidate.browser === source.browser,
    ).length;
    return sameBrowser > 1
      ? `${source.label} (${source.profile})`
      : source.label;
  };
  /** Reads the selected source's tree and history for the chosen checkboxes. */
  const readImportData = async (): Promise<{
    tree: ImportedNode[] | null;
    entries: ImportedHistoryEntry[] | null;
    errors: string[];
  }> => {
    const source = selectedImportSource();
    const errors: string[] = [];
    if (!source) {
      errors.push("No browser profile is selected.");
      return { tree: null, entries: null, errors };
    }
    const wantBookmarks = importWithBookmarks() && source.hasBookmarks;
    const wantHistory = importWithHistory() && source.hasHistory;
    if (!wantBookmarks && !wantHistory)
      errors.push("Choose Bookmarks, History or both.");
    const results = await Promise.allSettled([
      wantBookmarks ? BrowserImport.bookmarks(source.id) : Promise.resolve(""),
      wantHistory ? BrowserImport.history(source.id) : Promise.resolve(""),
    ]);
    let tree: ImportedNode[] | null = null;
    let entries: ImportedHistoryEntry[] | null = null;
    if (wantBookmarks) {
      const result = results[0]!;
      if (result.status === "fulfilled") tree = parseImportTree(result.value);
      else errors.push(importErrorMessage(result.reason));
    }
    if (wantHistory) {
      const result = results[1]!;
      if (result.status === "fulfilled")
        entries = parseImportHistory(result.value);
      else errors.push(importErrorMessage(result.reason));
    }
    return { tree, entries, errors };
  };
  const previewImport = () => {
    if (importBusy()) return;
    importBusy.set(true);
    importMessage.set("");
    void readImportData().then(({ tree, entries, errors }) => {
      importBusy.set(false);
      if (tree === null && entries === null) {
        importPreview.set(null);
        importMessage.set(errors.join(" ") || "Nothing to preview.");
        return;
      }
      const source = selectedImportSource();
      const merged = tree
        ? mergeImportedBookmarks(
            tree,
            source ? importLabelFor(source) : "browser",
            bookmarks(),
            bookmarkFolders(),
          )
        : null;
      importPreview.set({
        found: merged ? merged.added + merged.duplicates + merged.skipped : 0,
        folders: merged?.folderCount ?? 0,
        duplicates: merged?.duplicates ?? 0,
        skipped: merged?.skipped ?? 0,
        history: entries ? entries.length : null,
        samples: tree ? sampleImportTitles(tree, 3) : [],
      });
      // A half-readable source says why now, not only after importing.
      importMessage.set(errors.join(" "));
    });
  };
  const runImport = () => {
    if (importBusy()) return;
    const source = selectedImportSource();
    if (!source) {
      importMessage.set("No browser profile is selected.");
      return;
    }
    importBusy.set(true);
    void readImportData().then(({ tree, entries, errors }) => {
      importBusy.set(false);
      const lines: string[] = [];
      if (tree) {
        const merged = mergeImportedBookmarks(
          tree,
          importLabelFor(source),
          bookmarks(),
          bookmarkFolders(),
        );
        bookmarks.set(merged.bookmarks);
        persist("surffish.bookmarks", merged.bookmarks);
        bookmarkFolders.set(merged.folders);
        persist("surffish.bookmarkfolders", merged.folders);
        const extras = [
          merged.duplicates
            ? `${merged.duplicates} duplicate${merged.duplicates === 1 ? "" : "s"} skipped`
            : "",
          merged.skipped ? `${merged.skipped} unsupported skipped` : "",
        ]
          .filter(Boolean)
          .join(", ");
        lines.push(
          merged.added > 0
            ? `Added ${merged.added} ${merged.added === 1 ? "bookmark" : "bookmarks"}${
                merged.folderCount
                  ? ` in ${merged.folderCount} ${merged.folderCount === 1 ? "folder" : "folders"}`
                  : ""
              } to “${merged.folderTitle}”${extras ? ` (${extras})` : ""}.`
            : `No new bookmarks${extras ? ` (${extras})` : ""}.`,
        );
      }
      if (entries) {
        const merged = mergeImportedHistory(entries, history());
        history.set(merged.history);
        persist("surffish.history", merged.history);
        lines.push(
          merged.found === 0
            ? "No history found."
            : `Added ${merged.added} of ${merged.found.toLocaleString()} history entries (Surffish keeps the newest ${HISTORY_LIMIT}).`,
        );
      }
      importPreview.set(null);
      importMessage.set([...lines, ...errors].join(" "));
    });
  };
  // The search-keyword form: a name, a keyword and a %s URL template.
  const keywordDraft = signal("");
  const keywordNameDraft = signal("");
  const keywordTemplateDraft = signal("");
  const keywordError = signal("");
  const addKeywordFromForm = () => {
    const error = addSearchKeyword(
      keywordNameDraft(),
      keywordDraft(),
      keywordTemplateDraft(),
    );
    keywordError.set(error ?? "");
    if (error === null) {
      keywordDraft.set("");
      keywordNameDraft.set("");
      keywordTemplateDraft.set("");
    }
  };
  // Ask the native side whether Surffish opens http/https links.
  effect(() => {
    props.checkDefaultBrowser();
  });
  const active = () => !["stopped", "failed"].includes(status().phase);
  const query = signal("");
  const q = () => query().trim().toLowerCase();
  // Search filters rows by their labels/keywords, in both directions.
  const shows = (...keywords: string[]) => {
    const needle = q();
    if (!needle) return true;
    return keywords.some(
      (keyword) =>
        keyword.toLowerCase().includes(needle) ||
        needle.includes(keyword.toLowerCase()),
    );
  };

  // Section navigation: each header holds a ref; a sidebar row reveals
  // it, scrolling the settings pane to that section. Clearing the
  // search first guarantees the target header is mounted (search
  // filters rows out of the pane).
  const sectionRefs: Record<string, ViewRef | undefined> = {};
  const activeSettingsSection = signal("general");
  const jumpToSection = (id: string) => {
    activeSettingsSection.set(id);
    query.set("");
    sectionRefs[id]?.reveal();
  };

  // A jump request (the palette's Diagnostics entry, Shift+Esc) reveals its
  // section once the panel has mounted it.
  let handledJump: number | null = null;
  effect(() => {
    const jump = settingsJump();
    if (!jump || jump.at === handledJump) return;
    handledJump = jump.at;
    queueMicrotask(() => jumpToSection(jump.section));
  });

  // The Diagnostics section's rows: the frame's own signals, read where they
  // render. WebKit exposes no per-process metrics, so this is the frame's
  // state, not a task manager's CPU/memory numbers.
  const diagnosticsAppLine = (): string => {
    const info = appInfo();
    const version = info.version ?? "?";
    const build = info.build === null ? "?" : String(info.build);
    return `${info.name ?? "Surffish NSH"} · version ${version} · build ${build}${info.development ? " · development build" : ""}`;
  };
  const diagnosticsTabsLine = (): string => {
    const list = props.tabs();
    const loading = list.filter((tab) => tab.loading).length;
    const playing = list.filter((tab) => tab.audio).length;
    const pinned = list.filter((tab) => tab.pinned).length;
    const slept = list.filter((tab) => tab.sleeping).length;
    const crashed = list.filter((tab) => tab.crashed).length;
    return `Tabs · ${list.length} ${list.length === 1 ? "tab" : "tabs"} · ${loading} loading · ${playing} playing · ${pinned} pinned · ${slept} slept · ${crashed} crashed`;
  };
  const diagnosticsConnectionLine = (): string => {
    const state = status();
    const parts = [`SSH proxy ${state.phase}`];
    if (proxyKill())
      parts.push(proxyBlocked() ? "kill switch blocking" : "kill switch on");
    if (state.endpoint) parts.push(state.endpoint);
    if (state.message) parts.push(state.message);
    return `Connection · ${parts.join(" · ")}`;
  };
  const diagnosticsAdBlockLine = (): string =>
    `Ad blocking · ${props.blocking() ? "on" : "off"} · ${AD_RULES.length - disabledRules().length} of ${AD_RULES.length} rules active · ${Object.keys(adExceptions()).length} per-site exceptions`;
  const diagnosticsDownloadsLine = (): string => {
    const list = downloads();
    const running = list.filter((item) => item.state === "downloading").length;
    const done = list.filter((item) => item.state === "done").length;
    const failed = list.filter((item) => item.state === "failed").length;
    return `Downloads · ${list.length} · ${running} in flight · ${done} done · ${failed} failed`;
  };
  const diagnosticsLibraryLine = (): string =>
    `Library · ${bookmarks().length} bookmarks (${bookmarkFolders().length} folders) · ${history().length} history entries · ${reading().length} reading list · ${archivedTabs().length} archived`;
  const diagnosticsFeedsLine = (): string => {
    const items = feeds().reduce((sum, feed) => sum + feed.items.length, 0);
    return `Feeds & watchers · ${feeds().length} feeds (${items} items) · ${Object.keys(watchers()).length} watched pages`;
  };
  const diagnosticsSwipesLine = (): string =>
    `Swipes · ${swipeCommits()} committed trackpad navigations`;

  return (
    <View
      testID="settings"
      style={{ flex: 1, minWidth: 0, padding: 24, gap: 14, overflow: "hidden" }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 22, fontWeight: "600", color: pal().ink }}>
          Settings
        </Text>
        <FrameButton
          glyph="×"
          icon="xmark"
          label="Close settings"
          testID="settings-close"
          onPress={props.onClose}
        />
      </View>
      <Input
        testID="settings-search"
        value={query()}
        placeholder="Search settings"
        accessibilityLabel="Search settings"
        autoCorrect={false}
        onChange={(event) => query.set(event.value)}
        style={{
          height: 34,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: pal().hairline,
          paddingHorizontal: 12,
          backgroundColor: pal().field,
          color: pal().ink,
          fontSize: 13,
        }}
      />
      <View style={{ flex: 1, flexDirection: "row", gap: 20, minHeight: 0 }}>
        <Scroll style={{ width: 176, flexGrow: 0, flexShrink: 0 }}>
          <View style={{ gap: 14 }}>
            <Each of={SETTINGS_GROUPS} key={(group) => group}>
              {(group) => (
                <View style={{ gap: 4 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      letterSpacing: 0.6,
                      color: pal().muted,
                      textTransform: "uppercase",
                      marginBottom: 2,
                      paddingHorizontal: 10,
                    }}
                  >
                    {group()}
                  </Text>
                  <Each
                    of={SETTINGS_SECTIONS.filter(
                      (section) => section.group === group(),
                    )}
                    key={(section) => section.id}
                  >
                    {(section) => {
                      const selected = activeSettingsSection() === section().id;
                      return (
                        <View
                          role="button"
                          accessibilityLabel={`Section ${section().label}`}
                          onPress={() => jumpToSection(section().id)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 32,
                            alignItems: "flex-start",
                            justifyContent: "center",
                            paddingHorizontal: 10,
                            borderRadius: 8,
                            backgroundColor: selected
                              ? pal().rowSelected
                              : "transparent",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: selected ? "600" : "500",
                              color: selected ? pal().accent : pal().ink,
                            }}
                          >
                            {section().label}
                          </Text>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
        <Scroll style={{ flex: 1, minWidth: 0 }}>
          <View selectable style={{ gap: 0, maxWidth: 640 }}>
            {shows(
              "search engine",
              "engine",
              "omnibox",
              "default",
              "bookmark bar",
              "bar",
            ) ? (
              <View
                ref={(node) => {
                  sectionRefs.general = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-general"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  General
                </Text>
              </View>
            ) : null}
            {shows("search engine", "engine", "omnibox", "default") ? (
              <SettingRow label="Search engine">
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={Object.keys(SEARCH_URLS) as SearchEngineId[]}
                    key={(id) => id}
                  >
                    {(id) => (
                      <View
                        role="button"
                        accessibilityLabel={`Search engine ${id()}`}
                        onPress={() => {
                          searchEngine.set(id());
                          persist("surffish.search", id());
                        }}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            searchEngine() === id()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {id()}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "search keywords",
              "keyword",
              "bang",
              "omnibox",
              "engine",
            ) ? (
              <SettingRow
                label="Search keywords"
                hint="Type a keyword before a query in the address bar (e.g. gh surffish), or a !keyword anywhere (e.g. surffish !gh); a bare !keyword opens the engine."
              >
                <View style={{ gap: 6 }}>
                  <View
                    style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
                  >
                    <Each of={searchKeywords()} key={(engine) => engine.id}>
                      {(engine) => (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 6,
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            {`${engine().keyword} — ${engine().name}`}
                          </Text>
                          <View
                            role="button"
                            testID={`keyword-remove-${engine().id}`}
                            accessibilityLabel={`Remove keyword ${engine().keyword}`}
                            onPress={() => removeSearchKeyword(engine().id)}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              width: 16,
                              height: 16,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 8,
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 10, color: pal().muted }}>
                              ×
                            </Text>
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Input
                      value={keywordDraft()}
                      onChange={(event) => keywordDraft.set(event.value)}
                      testID="keyword-input"
                      accessibilityLabel="New keyword"
                      placeholder="keyword"
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{
                        width: 72,
                        backgroundColor: pal().field,
                        borderRadius: 8,
                        color: pal().ink,
                        fontSize: 13,
                        paddingHorizontal: 10,
                        height: 32,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                      }}
                    />
                    <Input
                      value={keywordNameDraft()}
                      onChange={(event) => keywordNameDraft.set(event.value)}
                      testID="keyword-name-input"
                      accessibilityLabel="New keyword name"
                      placeholder="name"
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{
                        width: 90,
                        backgroundColor: pal().field,
                        borderRadius: 8,
                        color: pal().ink,
                        fontSize: 13,
                        paddingHorizontal: 10,
                        height: 32,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                      }}
                    />
                    <Input
                      value={keywordTemplateDraft()}
                      onChange={(event) =>
                        keywordTemplateDraft.set(event.value)
                      }
                      testID="keyword-template-input"
                      accessibilityLabel="New keyword URL"
                      placeholder="https://…%s"
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{
                        width: 180,
                        backgroundColor: pal().field,
                        borderRadius: 8,
                        color: pal().ink,
                        fontSize: 13,
                        paddingHorizontal: 10,
                        height: 32,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                      }}
                    />
                    <View
                      role="button"
                      testID="keyword-add"
                      accessibilityLabel="Add search keyword"
                      onPress={addKeywordFromForm}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Add
                      </Text>
                    </View>
                  </View>
                  {keywordError() !== "" ? (
                    <Text style={{ fontSize: 11, color: pal().muted }}>
                      {keywordError()}
                    </Text>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows("default browser", "links", "open") ? (
              <SettingRow
                label="Default browser"
                hint="Whether Surffish opens the system's http/https links."
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Text style={{ fontSize: 12, color: pal().muted }}>
                    {defaultBrowserState() === null
                      ? "Checking…"
                      : defaultBrowserState()
                        ? "Surffish opens links"
                        : "Not the default"}
                  </Text>
                  <View
                    role="button"
                    accessibilityLabel="Make default browser"
                    onPress={props.makeDefaultBrowser}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Make default
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("spaces", "workspaces") ? (
              <SettingRow
                label="Spaces"
                hint="Separate tab sets. Rename a space, switch to it, or delete it (its tabs move to the first remaining space)."
              >
                <View style={{ gap: 6 }}>
                  <Each of={props.spaces()} key={(space) => space.id}>
                    {(space) => (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <Input
                          testID={`space-name-${space().id}`}
                          accessibilityLabel={`Rename space ${space().name}`}
                          value={space().name}
                          onChange={(event) =>
                            props.renameSpace(space().id, event.value)
                          }
                          style={{
                            flex: 1,
                            height: 30,
                            paddingHorizontal: 10,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            borderRadius: 8,
                            backgroundColor: pal().field,
                            color: pal().ink,
                            fontSize: 13,
                          }}
                        />
                        {space().id === props.activeSpaceId() ? (
                          <Text style={{ fontSize: 12, color: pal().accent }}>
                            Active
                          </Text>
                        ) : (
                          <View
                            role="button"
                            accessibilityLabel={`Switch to space ${space().name}`}
                            onPress={() => props.switchSpace(space().id)}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 30,
                              paddingHorizontal: 12,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: pal().hairline,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: pal().field,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().ink }}>
                              Switch
                            </Text>
                          </View>
                        )}
                        <View
                          role="button"
                          accessibilityLabel={`Delete space ${space().name}`}
                          onPress={() => props.deleteSpace(space().id)}
                          disabled={props.spaces().length <= 1}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            Delete
                          </Text>
                        </View>
                      </View>
                    )}
                  </Each>
                  <View
                    role="button"
                    accessibilityLabel="New space"
                    onPress={props.newSpace}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      alignSelf: "flex-start",
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      + New space
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("glance", "peek", "sheet", "shift click") ? (
              <SettingRow
                label="Glance"
                hint="Links that ask for a new window open in a floating sheet over the page instead of a tab; Esc closes it, its button promotes the sheet to a real tab."
              >
                <Switch
                  checked={glanceEnabled()}
                  accessibilityLabel="Glance setting"
                  onChange={(event) => setGlanceEnabled(event.checked)}
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: glanceEnabled()
                      ? pal().accent
                      : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: glanceEnabled() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("command palette", "palette", "⌘k") ? (
              <SettingRow
                label="Command palette"
                hint="⌘K opens the command palette to run any action by name."
              >
                <Switch
                  checked={commandPaletteEnabled()}
                  accessibilityLabel="Command palette setting"
                  onChange={(event) => setCommandPaletteEnabled(event.checked)}
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: commandPaletteEnabled()
                      ? pal().accent
                      : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [
                      { translateX: commandPaletteEnabled() ? 12 : 0 },
                    ],
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("sleep", "memory", "idle", "tabs sleep") ? (
              <SettingRow
                label="Sleep tabs"
                hint="Idle tabs unload their page to save memory; selecting one wakes it and it reloads."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={SLEEP_OPTIONS} key={(entry) => entry.minutes}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Sleep tabs ${entry().label}`}
                        onPress={() => setSleepMinutes(entry().minutes)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            sleepMinutes() === entry().minutes
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("watch", "watchers", "page change") &&
            Object.keys(watchers()).length > 0 ? (
              <SettingRow
                label="Page watchers"
                hint="Pages checked for changes (live tabs on the poll tick, closed ones by fetch). A change notifies and lands in the history below."
              >
                <View style={{ gap: 4 }}>
                  <Each of={Object.keys(watchers()).sort()} key={(url) => url}>
                    {(url) => {
                      const history = watcherHistory()[url()];
                      return (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              color: pal().ink,
                              flex: 1,
                              numberOfLines: 1,
                            }}
                          >
                            {url()}
                            {history
                              ? ` — last changed ${new Date(history.lastChanged).toLocaleTimeString()} (${history.digests.length} recorded)`
                              : " — not checked yet"}
                          </Text>
                          <View
                            role="button"
                            accessibilityLabel={`Check now ${url()}`}
                            onPress={() => checkClosedWatcher(url(), true)}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 6,
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: pal().accent }}>
                              Check now
                            </Text>
                          </View>
                          <View
                            role="button"
                            accessibilityLabel={`${watcherPaused()[url()] ? "Resume" : "Pause"} watching ${url()}`}
                            onPress={() =>
                              setWatcherPaused(url(), !watcherPaused()[url()])
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 6,
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: pal().accent }}>
                              {watcherPaused()[url()] ? "Resume" : "Pause"}
                            </Text>
                          </View>
                          <View
                            role="button"
                            accessibilityLabel={`Stop watching ${url()}`}
                            onPress={() => toggleWatch(url())}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 6,
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: pal().accent }}>
                              Stop
                            </Text>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {!tabArchivePrompted() && tabArchiveAfter() === "off" ? (
              <View
                style={{
                  padding: 12,
                  gap: 8,
                  borderRadius: 8,
                  backgroundColor: pal().field,
                }}
              >
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  Tidy up automatically? Tabs you haven't opened for a day close
                  into the Archived list in the sidebar, where you can search
                  and restore them.
                </Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel="Turn on auto-archive"
                    onPress={() =>
                      setTabArchiveSettings({ after: "24h", prompted: true })
                    }
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().accent,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: "#fff" }}>Turn on</Text>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel="Decline auto-archive"
                    onPress={() => setTabArchiveSettings({ prompted: true })}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      No thanks
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}
            {shows("archive", "archived", "idle", "tabs archive") ? (
              <SettingRow
                label="Archive unused tabs"
                hint="Closes tabs you haven't opened in a while into Archived (pinned, private, playing and non-web tabs are never archived)."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={TAB_ARCHIVE_AFTER_OPTIONS}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Archive unused tabs ${entry().label}`}
                        onPress={() =>
                          setTabArchiveSettings({
                            after: entry().id,
                            prompted: true,
                          })
                        }
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            tabArchiveAfter() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("archive", "archived", "switch", "open tab", "duplicate") ? (
              <SettingRow
                label="Switch to open tab"
                hint="Typing the address of an already open tab switches to that tab instead of navigating again."
              >
                <Switch
                  checked={switchToOpenTab()}
                  accessibilityLabel="Switch to open tab"
                  onChange={(event) =>
                    setTabArchiveSettings({ switchToOpen: event.checked })
                  }
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: switchToOpenTab()
                      ? pal().accent
                      : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: switchToOpenTab() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("read aloud", "speech", "voice") ? (
              <SettingRow
                label="Read-aloud voice"
                hint="The voice used when reading a page aloud; “System default” uses macOS's choice."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel="Read-aloud voice"
                    onPress={() =>
                      void Menu.popup([
                        {
                          label: speechVoice()
                            ? "System default"
                            : "System default ✓",
                          onSelect: () => setSpeechVoice(""),
                        },
                        ...speechVoicesList().map((voice) => ({
                          label:
                            voice.identifier === speechVoice()
                              ? `${voice.name} (${voice.language}) ✓`
                              : `${voice.name} (${voice.language})`,
                          onSelect: () => setSpeechVoice(voice.identifier),
                        })),
                      ])
                    }
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      {speechVoice()
                        ? (speechVoicesList().find(
                            (voice) => voice.identifier === speechVoice(),
                          )?.name ?? "Custom voice")
                        : "System default"}
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("read aloud", "speech", "voice", "rate", "speed") ? (
              <SettingRow
                label="Read-aloud speed"
                hint="How fast pages are read aloud, as a multiple of the normal pace."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={[0.5, 0.75, 1, 1.25, 1.5, 2]} key={(rate) => rate}>
                    {(rate) => (
                      <View
                        role="button"
                        accessibilityLabel={`Read-aloud speed ${rate()}×`}
                        onPress={() => setSpeechRate(rate())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            speechRate() === rate()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {rate()}×
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("translate", "translation", "language", "google") ? (
              <SettingRow
                label="Translate"
                hint="Translates the current page in place via Google Translate; the target language persists."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel="Translation language"
                    onPress={() =>
                      void Menu.popup(
                        TRANSLATION_LANGUAGES.map((entry) => ({
                          label:
                            entry.code === translationTarget()
                              ? `${entry.label} ✓`
                              : entry.label,
                          onSelect: () => setTranslationTarget(entry.code),
                        })),
                      )
                    }
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      {TRANSLATION_LANGUAGES.find(
                        (entry) => entry.code === translationTarget(),
                      )?.label ?? "English"}
                    </Text>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel="Translate page"
                    onPress={props.translatePage}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Translate page
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("homepage", "home", "startup", "on startup") ? (
              <SettingRow
                label="Homepage"
                hint="The address the toolbar's Home button opens."
              >
                <Input
                  value={homepage()}
                  onChange={(event) => setHomepage(event.value)}
                  accessibilityLabel="Homepage"
                  placeholder="https://example.com"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={{
                    backgroundColor: pal().field,
                    borderRadius: 8,
                    color: pal().ink,
                    fontSize: 13,
                    paddingHorizontal: 10,
                    height: 32,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    width: 220,
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("startup", "on startup", "restore", "new tab") ? (
              <SettingRow
                label="On startup"
                hint="What Surffish opens when it launches."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={STARTUPS} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Startup ${entry().label}`}
                        onPress={() => setStartup(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            startup() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("bookmark bar", "bar", "favourites") ? (
              <SettingRow
                label="Bookmark bar"
                hint="Chips for your bookmarks under the toolbar (mod+shift+b)."
              >
                <Switch
                  checked={bookmarkBar()}
                  onChange={(event) => setBookmarkBarEnabled(event.checked)}
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: bookmarkBar() ? pal().accent : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: bookmarkBar() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}

            {shows(
              "import",
              "browser",
              "migration",
              "chrome",
              "firefox",
              "safari",
            ) ? (
              <SettingRow
                label="Import from a browser"
                hint="Another browser's bookmarks and history, copied into an “Imported from …” folder; addresses you already have are skipped. Passwords stay in Bramble."
              >
                <View style={{ gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel={
                      importOpen()
                        ? "Hide browser import"
                        : "Import from a browser"
                    }
                    onPress={toggleImportPanel}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      alignSelf: "flex-start",
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      {importOpen() ? "Hide import" : "Import…"}
                    </Text>
                  </View>
                  {importOpen() ? (
                    <View style={{ gap: 6 }}>
                      {importSources() === null ? (
                        <Text style={{ fontSize: 11, color: pal().muted }}>
                          Looking for browsers…
                        </Text>
                      ) : importSources()!.length === 0 ? (
                        <Text style={{ fontSize: 11, color: pal().muted }}>
                          No other browsers found.
                        </Text>
                      ) : (
                        <Each of={importSources()!} key={(source) => source.id}>
                          {(source) => (
                            <ImportSourceRowView
                              label={source().label}
                              profile={source().profile}
                              hasBookmarks={source().hasBookmarks}
                              hasHistory={source().hasHistory}
                              selected={importSelected() === source().id}
                              onSelect={() => selectImportSource(source().id)}
                            />
                          )}
                        </Each>
                      )}
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <View
                          role="button"
                          accessibilityLabel="Import bookmarks"
                          onPress={() => {
                            importWithBookmarks.set(!importWithBookmarks());
                            importPreview.set(null);
                          }}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: importWithBookmarks()
                              ? pal().rowSelected
                              : pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            {importWithBookmarks()
                              ? "✓ Bookmarks"
                              : "Bookmarks"}
                          </Text>
                        </View>
                        <View
                          role="button"
                          accessibilityLabel="Import history"
                          onPress={() => {
                            importWithHistory.set(!importWithHistory());
                            importPreview.set(null);
                          }}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: importWithHistory()
                              ? pal().rowSelected
                              : pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            {importWithHistory() ? "✓ History" : "History"}
                          </Text>
                        </View>
                      </View>
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <View
                          role="button"
                          accessibilityLabel="Preview import"
                          onPress={previewImport}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            Preview
                          </Text>
                        </View>
                        <View
                          role="button"
                          accessibilityLabel="Import now"
                          onPress={runImport}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().rowSelected,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().accent }}>
                            Import
                          </Text>
                        </View>
                        <View
                          role="button"
                          accessibilityLabel="Refresh browser list"
                          onPress={loadImportSources}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            Refresh
                          </Text>
                        </View>
                      </View>
                      {importPreview() !== null ? (
                        <View style={{ gap: 2 }}>
                          <Text style={{ fontSize: 11, color: pal().muted }}>
                            {`Found ${importPreview()!.found.toLocaleString()} ${
                              importPreview()!.found === 1
                                ? "bookmark"
                                : "bookmarks"
                            }${
                              importPreview()!.folders
                                ? ` in ${importPreview()!.folders} ${
                                    importPreview()!.folders === 1
                                      ? "folder"
                                      : "folders"
                                  }`
                                : ""
                            }${
                              importPreview()!.duplicates
                                ? ` · ${importPreview()!.duplicates} already bookmarked`
                                : ""
                            }${
                              importPreview()!.skipped
                                ? ` · ${importPreview()!.skipped} unsupported`
                                : ""
                            }${
                              importPreview()!.history !== null
                                ? ` · ${importPreview()!.history!.toLocaleString()} ${
                                    importPreview()!.history === 1
                                      ? "history entry"
                                      : "history entries"
                                  }`
                                : ""
                            }`}
                          </Text>
                          {importPreview()!.samples.length > 0 ? (
                            <Text style={{ fontSize: 11, color: pal().muted }}>
                              {`Examples: ${importPreview()!.samples.join(", ")}`}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                      {importMessage() ? (
                        <Text style={{ fontSize: 11, color: pal().accent }}>
                          {importMessage()}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}

            {shows("theme", "dark", "tint", "appearance") ? (
              <View
                ref={(node) => {
                  sectionRefs.appearance = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-appearance"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  Appearance
                </Text>
              </View>
            ) : null}
            {shows("theme", "dark", "tint", "appearance") ? (
              <SettingRow
                label="Theme"
                hint="The frame's tint; pages keep their own."
              >
                {/* Dark only: light mode is disabled, so the row shows
                  the selected chip and offers no way to switch. */}
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    accessibilityLabel="Theme dark"
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>dark</Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}

            {shows("toolbar", "buttons", "reorder", "customize", "arrange") ? (
              <SettingRow
                label="Toolbar"
                hint="Show, hide and reorder the toolbar's buttons; right-click a toolbar button for the same. A hidden button keeps its slot, so showing it again restores where it was."
              >
                <View style={{ gap: 2 }}>
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: "700",
                      color: pal().muted,
                    }}
                  >
                    NAVIGATION
                  </Text>
                  <Each of={toolbarLayout().nav} key={(id) => id}>
                    {(id) => (
                      <ToolbarSettingsRow
                        id={id}
                        side="nav"
                        layout={toolbarLayout}
                      />
                    )}
                  </Each>
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: "700",
                      color: pal().muted,
                      marginTop: 6,
                    }}
                  >
                    RIGHT SIDE
                  </Text>
                  <Each of={toolbarLayout().actions} key={(id) => id}>
                    {(id) => (
                      <ToolbarSettingsRow
                        id={id}
                        side="actions"
                        layout={toolbarLayout}
                      />
                    )}
                  </Each>
                  <View
                    role="button"
                    testID="toolbar-reset"
                    accessibilityLabel="Reset toolbar layout"
                    disabled={isDefaultToolbarLayout(toolbarLayout())}
                    onPress={resetToolbarLayout}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      alignSelf: "flex-start",
                      marginTop: 6,
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        color: isDefaultToolbarLayout(toolbarLayout())
                          ? pal().muted
                          : pal().accent,
                      }}
                    >
                      Reset to defaults
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}

            {shows("clock", "time", "24", "12", "format") ? (
              <SettingRow
                label="Clock"
                hint="The New Tab and world clocks' time format."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={CLOCK_FORMATS} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Clock format ${entry().label}`}
                        onPress={() => setClockFormat(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            clockFormat() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("clock size", "scale", "big clock") ? (
              <SettingRow label="Clock size" hint="The New Tab clock's size.">
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={CLOCK_SCALES} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Clock size ${entry().label}`}
                        onPress={() => setClockScale(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            clockScale() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("clock", "seconds", "hide clock", "hide date") ? (
              <SettingRow
                label="New Tab clock"
                hint="Show seconds, or hide the clock and date on the New Tab page."
              >
                <View
                  style={{
                    flexDirection: "row",
                    gap: 12,
                    alignItems: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Seconds
                  </Text>
                  <StyledSwitch
                    checked={newTabSeconds()}
                    accessibilityLabel="Show seconds"
                    onChange={(event) => {
                      newTabSeconds.set(event.checked);
                      persist("surffish.newtab.seconds", String(event.checked));
                    }}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Hide clock
                  </Text>
                  <StyledSwitch
                    checked={newTabHideClock()}
                    accessibilityLabel="Hide clock"
                    onChange={(event) => {
                      newTabHideClock.set(event.checked);
                      persist(
                        "surffish.newtab.hideclock",
                        String(event.checked),
                      );
                    }}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Hide date
                  </Text>
                  <StyledSwitch
                    checked={newTabHideDate()}
                    accessibilityLabel="Hide date"
                    onChange={(event) => {
                      newTabHideDate.set(event.checked);
                      persist(
                        "surffish.newtab.hidedate",
                        String(event.checked),
                      );
                    }}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Greeting
                  </Text>
                  <StyledSwitch
                    checked={newTabGreeting()}
                    accessibilityLabel="New Tab greeting"
                    onChange={(event) => setNewTabGreeting(event.checked)}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    AM/PM only
                  </Text>
                  <StyledSwitch
                    checked={newTabAmPmOnly()}
                    accessibilityLabel="AM/PM only clock"
                    onChange={(event) => setNewTabAmPmOnly(event.checked)}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Show AM/PM
                  </Text>
                  <StyledSwitch
                    checked={newTabShowAmPm()}
                    accessibilityLabel="Show AM/PM on clock"
                    onChange={(event) => setNewTabShowAmPm(event.checked)}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Monospaced digits
                  </Text>
                  <StyledSwitch
                    checked={newTabMonoDigits()}
                    accessibilityLabel="Monospaced clock digits"
                    onChange={(event) => setNewTabMonoDigits(event.checked)}
                  />
                </View>
              </SettingRow>
            ) : null}
            {shows("date format", "date") ? (
              <SettingRow
                label="New Tab date format"
                hint="How the date line under the New Tab clock is written."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "long" as NewTabDateFormatId, label: "Long" },
                      { id: "short" as NewTabDateFormatId, label: "Short" },
                      { id: "numeric" as NewTabDateFormatId, label: "Numeric" },
                      { id: "iso" as NewTabDateFormatId, label: "ISO" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New Tab date format ${entry().label}`}
                        onPress={() => setNewTabDateFormat(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabDateFormat() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("clock", "position", "weight", "alignment") ? (
              <SettingRow
                label="New Tab clock layout"
                hint="Where the clock sits on the New Tab page and how heavy its type is."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "center" as ClockPositionId, label: "Center" },
                      { id: "left" as ClockPositionId, label: "Left" },
                      { id: "right" as ClockPositionId, label: "Right" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Clock position ${entry().label}`}
                        onPress={() => setNewTabClockPosition(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabClockPosition() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                  <Each
                    of={[
                      { id: "200", label: "Light" },
                      { id: "400", label: "Regular" },
                      { id: "600", label: "Semibold" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Clock weight ${entry().label}`}
                        onPress={() => setNewTabClockWeight(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabClockWeight() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("preconnect", "preload", "pages") ? (
              <SettingRow
                label="Preload pages"
                hint="Warm a likely destination's connection while you type, so the page starts sooner. Only the origin is contacted."
              >
                <Switch
                  checked={preconnectEnabled()}
                  accessibilityLabel="Preload pages"
                  onChange={(event) => {
                    preconnectEnabled.set(event.checked);
                    persist("surffish.preconnect", String(event.checked));
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("world clocks", "world clock", "footer clocks") ? (
              <SettingRow
                label="New Tab world clocks"
                hint="The small clocks in the New Tab footer (up to 8). Rename a clock inline, reorder with ▲▼, remove with ×, or add a zone below."
              >
                <View style={{ gap: 6 }}>
                  <Each of={worldClocks()} key={(zone) => zone.tz}>
                    {(zone) => (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <Input
                          value={zone().name}
                          accessibilityLabel={`Rename world clock ${zone().tz}`}
                          onChange={(event) =>
                            renameWorldClock(zone().tz, event.value)
                          }
                          style={{
                            flex: 1,
                            height: 28,
                            paddingHorizontal: 8,
                            borderRadius: 7,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            backgroundColor: pal().field,
                            fontSize: 12,
                            color: pal().ink,
                          }}
                        />
                        <Each of={["▲", "▼"]} key={(glyph) => glyph}>
                          {(glyph) => (
                            <View
                              role="button"
                              accessibilityLabel={`${glyph() === "▲" ? "Move up" : "Move down"} world clock ${zone().name}`}
                              onPress={() =>
                                moveWorldClock(
                                  zone().tz,
                                  glyph() === "▲" ? -1 : 1,
                                )
                              }
                              hoverStyle={{ backgroundColor: pal().rowHover }}
                              style={{
                                height: 26,
                                paddingHorizontal: 8,
                                borderRadius: 7,
                                borderWidth: 1,
                                borderColor: pal().hairline,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: pal().field,
                              }}
                            >
                              <Text style={{ fontSize: 10, color: pal().ink }}>
                                {glyph()}
                              </Text>
                            </View>
                          )}
                        </Each>
                        <View
                          role="button"
                          accessibilityLabel={`Remove world clock ${zone().name}`}
                          onPress={() => removeWorldClock(zone().tz)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 26,
                            paddingHorizontal: 10,
                            borderRadius: 7,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            ×
                          </Text>
                        </View>
                      </View>
                    )}
                  </Each>
                  <View
                    style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
                  >
                    <Each
                      of={WORLD_CLOCK_OPTIONS.filter(
                        (zone) =>
                          !worldClocks().some(
                            (current) => current.tz === zone.tz,
                          ),
                      )}
                      key={(zone) => zone.tz}
                    >
                      {(zone) => (
                        <View
                          role="button"
                          accessibilityLabel={`Add world clock ${zone().name}`}
                          onPress={() => addWorldClock(zone().tz)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 26,
                            paddingHorizontal: 10,
                            borderRadius: 7,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            + {zone().name}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("time zone", "timezone", "world clock", "offset") ? (
              <SettingRow
                label="New Tab time zone"
                hint="The zone the big New Tab clock shows; world clocks can also show their offset from local time."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "local", label: "Local" },
                      ...WORLD_CLOCK_OPTIONS.map((zone) => ({
                        id: zone.tz,
                        label: zone.name,
                      })),
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Time zone ${entry().label}`}
                        onPress={() => setNewTabPrimaryTz(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabPrimaryTz() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 8,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Offsets
                    </Text>
                    <Switch
                      checked={newTabShowOffsets()}
                      accessibilityLabel="Show world-clock offsets"
                      onChange={(event) => setNewTabShowOffsets(event.checked)}
                    />
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Differences
                    </Text>
                    <StyledSwitch
                      checked={newTabShowDifferences()}
                      accessibilityLabel="Show world-clock differences"
                      onChange={(event) =>
                        setNewTabShowDifferences(event.checked)
                      }
                    />
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("tiles", "quick links", "most visited", "icon size") ? (
              <SettingRow
                label="New Tab tiles"
                hint="Labels, most-visited tiles, icon size and how many fit per row."
              >
                <View
                  style={{
                    flexDirection: "row",
                    gap: 12,
                    alignItems: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().ink }}>Labels</Text>
                  <Switch
                    checked={newTabShowLabels()}
                    accessibilityLabel="Show tile labels"
                    onChange={(event) => setNewTabShowLabels(event.checked)}
                  />
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    Most visited
                  </Text>
                  <Switch
                    checked={newTabShowMostVisited()}
                    accessibilityLabel="Show most-visited tiles"
                    onChange={(event) =>
                      setNewTabShowMostVisited(event.checked)
                    }
                  />
                  <Each of={[28, 36, 44, 52]} key={(size) => size}>
                    {(size) => (
                      <View
                        role="button"
                        accessibilityLabel={`Icon size ${size()} pixels`}
                        onPress={() => setNewTabIconSize(size())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabIconSize() === size()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {size()}px
                        </Text>
                      </View>
                    )}
                  </Each>
                  <Each of={[3, 4, 6, 8, 12]} key={(count) => count}>
                    {(count) => (
                      <View
                        role="button"
                        accessibilityLabel={`Links per row ${count()}`}
                        onPress={() => setNewTabLinksPerRow(count())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabLinksPerRow() === count()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {count()}/row
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("custom tiles", "quick links", "tiles") ? (
              <SettingRow
                label="New Tab custom tiles"
                hint="Your own tiles, shown before bookmarks. Add a URL and an optional label."
              >
                <View style={{ gap: 6 }}>
                  <Each of={customQuickLinks()} key={(link) => link.url}>
                    {(link) => (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <Text
                          style={{ fontSize: 12, color: pal().ink, flex: 1 }}
                        >
                          {link().title} — {link().url}
                        </Text>
                        <View
                          role="button"
                          accessibilityLabel={`Move custom tile ${link().title} up`}
                          onPress={() => moveCustomQuickLink(link().url, -1)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                            borderRadius: 6,
                            backgroundColor: pal().rowSelected,
                          }}
                        >
                          <Text style={{ fontSize: 11, color: pal().accent }}>
                            ▲
                          </Text>
                        </View>
                        <View
                          role="button"
                          accessibilityLabel={`Move custom tile ${link().title} down`}
                          onPress={() => moveCustomQuickLink(link().url, 1)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                            borderRadius: 6,
                            backgroundColor: pal().rowSelected,
                          }}
                        >
                          <Text style={{ fontSize: 11, color: pal().accent }}>
                            ▼
                          </Text>
                        </View>
                        <View
                          role="button"
                          accessibilityLabel={`Remove custom tile ${link().title}`}
                          onPress={() => removeCustomQuickLink(link().url)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                            borderRadius: 6,
                            backgroundColor: pal().rowSelected,
                          }}
                        >
                          <Text style={{ fontSize: 11, color: pal().accent }}>
                            Remove
                          </Text>
                        </View>
                      </View>
                    )}
                  </Each>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Input
                      testID="custom-tile-url"
                      value={customTileUrlDraft()}
                      placeholder="https://example.org"
                      accessibilityLabel="Custom tile URL"
                      onChange={(event) => customTileUrlDraft.set(event.value)}
                    />
                    <Input
                      testID="custom-tile-label"
                      value={customTileLabelDraft()}
                      placeholder="Label"
                      accessibilityLabel="Custom tile label"
                      onChange={(event) =>
                        customTileLabelDraft.set(event.value)
                      }
                    />
                    <View
                      role="button"
                      accessibilityLabel="Add custom tile"
                      onPress={() =>
                        addCustomQuickLink(
                          customTileUrlDraft(),
                          customTileLabelDraft(),
                        )
                      }
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Add
                      </Text>
                    </View>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("photo dim", "dim", "background") ? (
              <SettingRow
                label="New Tab photo dim"
                hint="How much the photo background is dimmed behind the clock and tiles."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[0, 0.15, 0.3, 0.45, 0.6, 0.7]}
                    key={(value) => value}
                  >
                    {(value) => (
                      <View
                        role="button"
                        accessibilityLabel={`New Tab photo dim ${Math.round(value() * 100)} percent`}
                        onPress={() => setNewTabPhotoDim(value())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabPhotoDim() === value()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {Math.round(value() * 100)}%
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("photo blur", "blur", "background") ? (
              <SettingRow
                label="New Tab photo blur"
                hint="How much the photo background is blurred behind the clock and tiles."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={[0, 2, 4, 6, 8, 10, 12]} key={(value) => value}>
                    {(value) => (
                      <View
                        role="button"
                        accessibilityLabel={`New Tab photo blur ${value()} points`}
                        onPress={() => setNewTabPhotoBlur(value())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabPhotoBlur() === value()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {value() === 0 ? "Off" : `${value()}px`}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "new tab page",
              "new tab opens",
              "bonjourr",
              "quick-links",
            ) ? (
              <SettingRow
                label="New tab opens"
                hint="What a fresh tab (⌘T) opens: the built-in quick-links page, the online Bonjourr start page, or the search engine's homepage."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "quick-links" as const, label: "Quick links" },
                      { id: "bonjourr" as const, label: "Bonjourr (online)" },
                      { id: "search" as const, label: "Search homepage" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New tab opens ${entry().label}`}
                        onPress={() => setNewTabPage(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabPage() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("vertical position", "tiles position", "layout") ? (
              <SettingRow
                label="New Tab tiles vertical position"
                hint="Where the clock, search and quick-link tiles sit on the New Tab page."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: 0, label: "Top" },
                      { id: 25, label: "25%" },
                      { id: 50, label: "Center" },
                      { id: 75, label: "75%" },
                      { id: 100, label: "Bottom" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New Tab vertical position ${entry().label}`}
                        onPress={() => setNewTabVerticalPosition(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabVerticalPosition() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("clock vertical position", "clock position vertical") ? (
              <SettingRow
                label="New Tab clock vertical position"
                hint="Where the clock sits independently of the search and quick-link tiles."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: 0, label: "Top" },
                      { id: 25, label: "25%" },
                      { id: 50, label: "Center" },
                      { id: 75, label: "75%" },
                      { id: 100, label: "Bottom" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New Tab clock vertical position ${entry().label}`}
                        onPress={() =>
                          setNewTabClockVerticalPosition(entry().id)
                        }
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabClockVerticalPosition() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "weather layout",
              "weather position",
              "weather size",
              "corner",
            ) ? (
              <SettingRow
                label="New Tab weather layout"
                hint="Below sits in the footer with the world clocks; Corner pins the weather to the top-right of the page."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "below" as const, label: "Below" },
                      { id: "corner" as const, label: "Corner" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Weather position ${entry().label}`}
                        onPress={() => setNewTabWeatherPosition(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabWeatherPosition() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                  <Each
                    of={[
                      { id: "small" as const, label: "Small" },
                      { id: "normal" as const, label: "Normal" },
                      { id: "large" as const, label: "Large" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Weather size ${entry().label}`}
                        onPress={() => setNewTabWeatherSize(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabWeatherSize() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("forecast days", "forecast length") ? (
              <SettingRow
                label="New Tab forecast days"
                hint="How many days of forecast the footer shows."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={[2, 4, 5, 7]} key={(days) => days}>
                    {(days) => (
                      <View
                        role="button"
                        accessibilityLabel={`Forecast days ${days()}`}
                        onPress={() => setNewTabForecastDays(days())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabForecastDays() === days()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {days()}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "weather provider",
              "weather source",
              "met norway",
              "wttr",
            ) ? (
              <SettingRow
                label="New Tab weather provider"
                hint="Where the footer forecast comes from. OpenWeather needs the API key below."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={[
                      { id: "open-meteo" as const, label: "Open-Meteo" },
                      { id: "metnorway" as const, label: "MET Norway" },
                      { id: "wttrin" as const, label: "wttr.in" },
                      { id: "open-weather" as const, label: "OpenWeather" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Weather provider ${entry().label}`}
                        onPress={() => setNewTabWeatherProvider(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabWeatherProvider() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("weather", "openweather", "api key") ? (
              <SettingRow
                label="New Tab weather"
                hint="Show the weather and forecast in the New Tab footer."
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Show weather
                    </Text>
                    <Switch
                      checked={newTabWeatherEnabled()}
                      accessibilityLabel="Show New Tab weather"
                      onChange={(event) =>
                        setNewTabWeatherEnabled(event.checked)
                      }
                    />
                  </View>
                  <Each
                    of={[
                      { id: "c" as const, label: "°C" },
                      { id: "f" as const, label: "°F" },
                    ]}
                    key={(entry) => entry.id}
                  >
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Weather units ${entry().label}`}
                        onPress={() => setNewTabWeatherUnits(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabWeatherUnits() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("weather", "openweather", "api key") ? (
              <SettingRow
                label="OpenWeather API key"
                hint="Optional. When set, New Tab weather uses OpenWeather instead of Open-Meteo; leave empty for Open-Meteo."
              >
                <Input
                  accessibilityLabel="OpenWeather API key"
                  placeholder="OpenWeather API key (optional)"
                  value={openWeatherKey()}
                  onChange={(event) => setOpenWeatherKey(event.value)}
                  style={{
                    width: 320,
                    paddingHorizontal: 10,
                    height: 32,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                    borderRadius: 8,
                    backgroundColor: pal().field,
                    color: pal().ink,
                    fontSize: 13,
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("transparency", "transparent", "blur", "desktop") ? (
              <SettingRow
                label="Frame transparency"
                hint="How much the desktop shows through the frame's backdrop. Lower values are more see-through."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={[1, 0.85, 0.7, 0.55]} key={(value) => value}>
                    {(value) => (
                      <View
                        role="button"
                        accessibilityLabel={`Frame transparency ${Math.round(value() * 100)} percent`}
                        onPress={() => setFrameOpacity(value())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            frameOpacity() === value()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {Math.round(value() * 100)}%
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("mini", "pop out", "floating") ? (
              <SettingRow
                label="Mini window opacity"
                hint="How opaque a popped-out mini window is; lower values let the desktop show through it."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={[1, 0.9, 0.8, 0.65]} key={(value) => value}>
                    {(value) => (
                      <View
                        role="button"
                        accessibilityLabel={`Mini window opacity ${Math.round(value() * 100)} percent`}
                        onPress={() => setMiniOpacity(value())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            miniOpacity() === value()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {Math.round(value() * 100)}%
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("mini", "pop out", "floating", "default page") ? (
              <SettingRow
                label="Mini window default page"
                hint="The page a fresh mini window opens. Empty: pop out the current tab instead. The toggle shortcut works while Surffish is frontmost; a system-wide global shortcut and tray icon are not available in this build."
              >
                <View
                  style={{ flexDirection: "row", gap: 6, alignItems: "center" }}
                >
                  <Input
                    accessibilityLabel="Mini window default page"
                    placeholder="https://…"
                    value={miniDefaultUrl()}
                    onChange={(event) => setMiniDefaultUrl(event.value)}
                    style={{
                      width: 260,
                      paddingHorizontal: 10,
                      height: 32,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      borderRadius: 8,
                      backgroundColor: pal().field,
                      color: pal().ink,
                      fontSize: 13,
                    }}
                  />
                  <Input
                    accessibilityLabel="Mini window shortcut"
                    placeholder="mod+shift+m"
                    value={miniShortcut()}
                    onChange={(event) => setMiniShortcut(event.value)}
                    style={{
                      width: 120,
                      paddingHorizontal: 10,
                      height: 32,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      borderRadius: 8,
                      backgroundColor: pal().field,
                      color: pal().ink,
                      fontSize: 13,
                    }}
                  />
                  <View
                    role="button"
                    accessibilityLabel="Open mini window"
                    onPress={() => props.openMiniWindowWithDefault()}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Open mini window
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("new tab", "background", "theme", "dim", "tint") ? (
              <SettingRow
                label="New tab background"
                hint="The New Tab page's backdrop."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={NEW_TAB_THEMES} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New tab background ${entry().label}`}
                        onPress={() => setNewTabTheme(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            newTabTheme() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("font", "maple", "mono", "typeface") ? (
              <SettingRow
                label="New tab font"
                hint="The New Tab page's typography; Maple Mono must be installed."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each of={UI_FONTS} key={(entry) => entry.id}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`New tab font ${entry().label}`}
                        onPress={() => setUiFont(entry().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            uiFont() === entry().id
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {entry().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "bramble",
              "extension",
              "ads",
              "ad block",
              "blocking",
              "firefox",
              "store",
            ) ? (
              <View
                ref={(node) => {
                  sectionRefs.extensions = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-extensions"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  Extensions
                </Text>
              </View>
            ) : null}
            {shows(
              "extension",
              "install",
              "store",
              "chrome",
              "firefox",
              "add-ons",
              "browse",
            ) ? (
              <SettingRow
                label="Get extensions"
                hint="Browse either store in a tab and choose Add to Surffish above the listing. Or paste a listing URL or Chrome ID here."
              >
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Each of={Object.keys(STORES) as Store[]} key={(id) => id}>
                      {(id) => (
                        <View
                          role="button"
                          testID={`store-${id()}`}
                          accessibilityLabel={`Open ${STORES[id()]}`}
                          onPress={() => props.browseStore(id())}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            flex: 1,
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            height: 34,
                            borderRadius: 8,
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            {STORES[id()]}
                          </Text>
                          <SymbolIcon
                            name="arrow.up.right"
                            size={12}
                            color={pal().muted}
                          />
                        </View>
                      )}
                    </Each>
                  </View>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Input
                      testID="store-id-input"
                      value={props.storeDraft()}
                      placeholder="Store link or Chrome extension ID"
                      accessibilityLabel="Extension store link or Chrome ID"
                      autoCorrect={false}
                      onChange={(event) => props.setStoreDraft(event.value)}
                      onSubmit={() => props.installFromStore()}
                      style={{
                        flex: 1,
                        height: 32,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        paddingHorizontal: 10,
                        fontSize: 13,
                        color: pal().ink,
                        backgroundColor: pal().field,
                      }}
                    />
                    <View
                      role="button"
                      testID="install-from-store"
                      accessibilityLabel="Install from store link"
                      onPress={() => props.installFromStore()}
                      disabled={props.extensionBusy()}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 32,
                        paddingHorizontal: 14,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        {storeExtensionId(props.storeDraft())?.startsWith(
                          "amo-slug:",
                        )
                          ? "Install from Firefox"
                          : storeExtensionId(props.storeDraft())
                            ? "Install from Chrome"
                            : "Install"}
                      </Text>
                    </View>
                  </View>
                  {props.storeError() ? (
                    <Text style={{ fontSize: 12, color: "#c0392b" }}>
                      {props.storeError()}
                    </Text>
                  ) : props.storeStatus() ? (
                    <Text style={{ fontSize: 12, color: pal().muted }}>
                      {props.storeStatus()}
                    </Text>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "extension",
              "bramble",
              "firefox",
              "chrome",
              "install",
              "load",
              "update",
              "remove",
            ) ? (
              <SettingRow
                label="Installed extensions"
                hint={
                  props.installedExtensions().length === 0
                    ? "None installed. Load a folder or ZIP holding a manifest.json."
                    : "Check for available updates, then choose which extensions to update."
                }
              >
                <View style={{ gap: 8 }}>
                  {props.extensionUpdateStatus() ? (
                    <Text
                      testID="extension-update-status"
                      style={{ fontSize: 13, color: pal().ink }}
                    >
                      {props.extensionUpdateStatus()}
                    </Text>
                  ) : null}
                  <Each
                    of={props.installedExtensions()}
                    key={(entry) => entry.identifier}
                  >
                    {(entry) => {
                      const info = () =>
                        props
                          .extensionInfos()
                          .find(
                            (item) => item.identifier === entry().identifier,
                          );
                      const icon = () =>
                        entry().identifier === BRAMBLE_ID
                          ? brambleIcon()
                          : info()?.icon;
                      const update = () =>
                        props
                          .extensionUpdates()
                          .find(
                            (item) => item.identifier === entry().identifier,
                          );
                      const versionLine = () => {
                        const loaded = info();
                        const version = loaded?.version || entry().version;
                        const state = loaded
                          ? "loaded"
                          : entry().enabled === false
                            ? "disabled"
                            : "not loaded";
                        return version ? `v${version} · ${state}` : state;
                      };
                      const updateLine = () => {
                        const result = update();
                        if (result?.error)
                          return `Update check failed. ${result.error}`;
                        if (result?.updateAvailable)
                          return `Version ${result.latest} available${info() ? "" : " · enable to update"}`;
                        return result?.latest ? "Up to date" : "";
                      };
                      const siteAccess = () =>
                        info()?.hosts.includes("<all_urls>")
                          ? "Site access · All sites"
                          : "";
                      const copyLabel = signal("Copy details");
                      const copyDetails = async () => {
                        const details = [
                          entry().name,
                          extensionSource(entry().identifier),
                          versionLine(),
                          siteAccess(),
                          ...(info()?.warnings ?? []),
                          updateLine(),
                          props.extensionUpdateStatus(),
                        ]
                          .filter(Boolean)
                          .join("\n");
                        try {
                          await Clipboard.writeText(details);
                          copyLabel.set("Copied");
                        } catch {
                          copyLabel.set("Copy failed");
                        }
                        setTimeout(() => copyLabel.set("Copy details"), 2000);
                      };
                      return (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                            paddingVertical: 6,
                          }}
                        >
                          {icon() ? (
                            <Image
                              src={icon()!}
                              style={{ width: 24, height: 24 }}
                            />
                          ) : (
                            <SymbolIcon
                              name="puzzlepiece.extension"
                              size={16}
                              color={pal().accent}
                              weight="medium"
                              style={{
                                width: 16,
                                height: 16,
                                pointerEvents: "none",
                              }}
                            />
                          )}
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text
                              style={{
                                fontSize: 13,
                                fontWeight: "600",
                                color: pal().ink,
                              }}
                            >
                              {entry().name}
                            </Text>
                            <Text style={{ fontSize: 12, color: pal().muted }}>
                              {versionLine()} ·{" "}
                              {extensionSource(entry().identifier)}
                            </Text>
                            {siteAccess() ? (
                              <Text
                                style={{ fontSize: 12, color: pal().muted }}
                              >
                                {siteAccess()}
                              </Text>
                            ) : null}
                            {updateLine() ? (
                              <Text style={{ fontSize: 12, color: pal().ink }}>
                                {updateLine()}
                              </Text>
                            ) : null}
                            {info()?.warnings?.length ? (
                              <Text
                                style={{ fontSize: 12, color: pal().muted }}
                              >
                                Compatibility · {info()?.warnings?.join(" · ")}
                              </Text>
                            ) : null}
                            <View
                              role="button"
                              accessibilityLabel={`Copy ${entry().name} details`}
                              onPress={copyDetails}
                              style={{
                                alignSelf: "flex-start",
                                paddingVertical: 3,
                              }}
                            >
                              <Text
                                style={{ fontSize: 12, color: pal().accent }}
                              >
                                {copyLabel()}
                              </Text>
                            </View>
                          </View>
                          {update()?.updateAvailable && info() ? (
                            <View
                              role="button"
                              accessibilityLabel={`Update ${entry().name}`}
                              onPress={() =>
                                props.updateExtension(entry().identifier)
                              }
                              disabled={props.extensionBusy()}
                              hoverStyle={{ backgroundColor: pal().rowHover }}
                              style={{
                                height: 30,
                                paddingHorizontal: 12,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: pal().hairline,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: pal().rowSelected,
                              }}
                            >
                              <Text
                                style={{ fontSize: 12, color: pal().accent }}
                              >
                                Update to {update()?.latest}
                              </Text>
                            </View>
                          ) : null}
                          <View
                            role="button"
                            accessibilityLabel={
                              entry().enabled === false
                                ? `Enable ${entry().name}`
                                : `Disable ${entry().name}`
                            }
                            onPress={() =>
                              props.setEnabledExtension(
                                entry().identifier,
                                entry().enabled === false,
                              )
                            }
                            disabled={props.extensionBusy()}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 30,
                              paddingHorizontal: 12,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: pal().hairline,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: pal().field,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().ink }}>
                              {entry().enabled === false ? "Enable" : "Disable"}
                            </Text>
                          </View>
                          <View
                            role="button"
                            accessibilityLabel={`Remove ${entry().name}`}
                            onPress={() =>
                              props.removeExtension(entry().identifier)
                            }
                            disabled={props.extensionBusy()}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 30,
                              paddingHorizontal: 12,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: pal().hairline,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: pal().field,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().ink }}>
                              Remove
                            </Text>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View
                      role="button"
                      testID="load-extension"
                      accessibilityLabel="Load unpacked extension"
                      onPress={props.installExtension}
                      disabled={props.extensionBusy()}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Load unpacked extension…
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel="Check for extension updates"
                      onPress={props.checkExtensionUpdates}
                      disabled={props.extensionBusy()}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().field,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().ink }}>
                        Check for updates
                      </Text>
                    </View>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("bramble", "extension", "quick unlock", "touch id") &&
            props
              .installedExtensions()
              .some((entry) => entry.identifier === BRAMBLE_ID) ? (
              <SettingRow
                label="Bramble quick unlock"
                hint={
                  quickUnlockStatus() ||
                  (quickUnlockArmed()
                    ? "Ready until quit. Use the toolbar key when Bramble locks."
                    : "Lock Bramble first. Setup remembers your master password in memory until quit. Turn off Touch ID only to allow your Mac password.")
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Quick unlock
                    </Text>
                    <Switch
                      checked={quickUnlockEnabled()}
                      accessibilityLabel="Quick unlock enabled"
                      onChange={(event) => setQuickUnlockEnabled(event.checked)}
                      trackStyle={{
                        width: 28,
                        height: 16,
                        borderRadius: 8,
                        backgroundColor: quickUnlockEnabled()
                          ? pal().accent
                          : pal().field,
                      }}
                      thumbStyle={{
                        width: 12,
                        height: 12,
                        margin: 2,
                        borderRadius: 6,
                        backgroundColor: pal().ink,
                        transform: [
                          { translateX: quickUnlockEnabled() ? 12 : 0 },
                        ],
                      }}
                    />
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Touch ID only
                    </Text>
                    <Switch
                      checked={quickUnlockBiometryOnly()}
                      accessibilityLabel="Quick unlock Touch ID only"
                      onChange={(event) =>
                        setQuickUnlockBiometryOnly(event.checked)
                      }
                      trackStyle={{
                        width: 28,
                        height: 16,
                        borderRadius: 8,
                        backgroundColor: quickUnlockBiometryOnly()
                          ? pal().accent
                          : pal().field,
                      }}
                      thumbStyle={{
                        width: 12,
                        height: 12,
                        margin: 2,
                        borderRadius: 6,
                        backgroundColor: pal().ink,
                        transform: [
                          { translateX: quickUnlockBiometryOnly() ? 12 : 0 },
                        ],
                      }}
                    />
                  </View>
                  {!quickUnlockEnabled() ? (
                    <Text style={{ fontSize: 12, color: pal().muted }}>
                      Disabled
                    </Text>
                  ) : !quickUnlockArmed() ? (
                    <FrameButton
                      compact
                      glyph="🔑"
                      icon="key.fill"
                      testID="quick-unlock-setup"
                      label={
                        quickUnlockBusy()
                          ? "Waiting…"
                          : "Set up for this session"
                      }
                      onPress={props.quickUnlockSetup}
                    />
                  ) : (
                    <FrameButton
                      compact
                      glyph="🔓"
                      icon="lock.open"
                      testID="quick-unlock"
                      label="Unlock Bramble"
                      onPress={props.quickUnlockUnlock}
                    />
                  )}
                </View>
              </SettingRow>
            ) : null}
            {shows("ad", "ads", "ad block", "blocking", "rules") ? (
              <SettingRow
                label="Ad blocking"
                hint={`Curated WKContentRuleList (${adblockRules.length} rules); the toolbar shield toggles it per site (${Object.keys(adExceptions()).length} exceptions).`}
              >
                <Switch
                  checked={props.blocking()}
                  accessibilityLabel="Ad blocking setting"
                  onChange={(event) => props.setBlocking(event.checked)}
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: props.blocking()
                      ? pal().accent
                      : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: props.blocking() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("rules", "list", "filter", "manage") ? (
              <SettingRow
                label="Ad rules"
                hint={`${AD_RULES.length - disabledRules().length} of ${AD_RULES.length} rules active; toggling recompiles the WKContentRuleList.`}
              >
                <View style={{ gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel={
                      adRulesOpen() ? "Hide ad rules" : "Manage ad rules"
                    }
                    onPress={() => adRulesOpen.set(!adRulesOpen())}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      alignSelf: "flex-start",
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      {adRulesOpen() ? "Hide rules" : "Manage rules"}
                    </Text>
                  </View>
                  {adRulesOpen() ? (
                    <View style={{ gap: 2 }}>
                      <Each of={AD_RULES} key="index">
                        {(rule, index) => (
                          <View
                            role="button"
                            accessibilityLabel={`Rule ${index() + 1}`}
                            onPress={() => props.toggleAdRule(index())}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                              paddingVertical: 3,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                color: disabledRules().includes(index())
                                  ? pal().muted
                                  : pal().accent,
                              }}
                            >
                              {disabledRules().includes(index()) ? "○" : "●"}
                            </Text>
                            <Text
                              style={{
                                flex: 1,
                                fontSize: 10,
                                color: disabledRules().includes(index())
                                  ? pal().muted
                                  : pal().ink,
                              }}
                            >
                              {adRuleLabel(rule())}
                            </Text>
                          </View>
                        )}
                      </Each>
                      <View style={{ gap: 2, marginTop: 6 }}>
                        <Text style={{ fontSize: 11, color: pal().muted }}>
                          Your rules (a domain, or any URL substring):
                        </Text>
                        <Each of={customAdRules()} key={(pattern) => pattern}>
                          {(pattern) => (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 11,
                                  color: pal().accent,
                                  flex: 1,
                                }}
                              >
                                ● {pattern()}
                              </Text>
                              <View
                                role="button"
                                accessibilityLabel={`Remove custom ad rule ${pattern()}`}
                                onPress={() =>
                                  props.removeCustomAdRule(pattern())
                                }
                                hoverStyle={{ backgroundColor: pal().rowHover }}
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 6,
                                  backgroundColor: pal().rowSelected,
                                }}
                              >
                                <Text
                                  style={{ fontSize: 11, color: pal().accent }}
                                >
                                  Remove
                                </Text>
                              </View>
                            </View>
                          )}
                        </Each>
                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <Input
                            testID="custom-ad-rule-input"
                            value={customAdRuleDraft()}
                            placeholder="ads.example.com"
                            accessibilityLabel="Custom ad rule"
                            onChange={(event) =>
                              customAdRuleDraft.set(event.value)
                            }
                            onSubmit={() =>
                              props.addCustomAdRule(customAdRuleDraft())
                            }
                          />
                          <View
                            role="button"
                            accessibilityLabel="Add custom ad rule"
                            onPress={() =>
                              props.addCustomAdRule(customAdRuleDraft())
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 30,
                              paddingHorizontal: 12,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: pal().hairline,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().accent }}>
                              Add
                            </Text>
                          </View>
                        </View>
                      </View>
                      <View style={{ gap: 2, marginTop: 6 }}>
                        <Text style={{ fontSize: 11, color: pal().muted }}>
                          Filter-list subscriptions (domain, URL and CSS rules;
                          refreshed every 6 hours):
                        </Text>
                        <Each of={adSubscriptions()} key={(entry) => entry.url}>
                          {(entry) => (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 11,
                                  color: pal().ink,
                                  flex: 1,
                                }}
                              >
                                {entry().url} ({entry().rules.length} rules)
                              </Text>
                              <View
                                role="button"
                                accessibilityLabel={`Refresh subscription ${entry().url}`}
                                onPress={() => refreshSubscription(entry().url)}
                                hoverStyle={{ backgroundColor: pal().rowHover }}
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 6,
                                  backgroundColor: pal().rowSelected,
                                }}
                              >
                                <Text
                                  style={{ fontSize: 11, color: pal().accent }}
                                >
                                  Refresh
                                </Text>
                              </View>
                              <View
                                role="button"
                                accessibilityLabel={`Remove subscription ${entry().url}`}
                                onPress={() =>
                                  props.removeAdSubscription(entry().url)
                                }
                                hoverStyle={{ backgroundColor: pal().rowHover }}
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 6,
                                  backgroundColor: pal().rowSelected,
                                }}
                              >
                                <Text
                                  style={{ fontSize: 11, color: pal().accent }}
                                >
                                  Remove
                                </Text>
                              </View>
                            </View>
                          )}
                        </Each>
                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <Input
                            testID="ad-subscription-input"
                            value={subscriptionDraft()}
                            placeholder="https://…/easylist.txt"
                            accessibilityLabel="Ad-block subscription URL"
                            onChange={(event) =>
                              subscriptionDraft.set(event.value)
                            }
                            onSubmit={() =>
                              props.addAdSubscription(subscriptionDraft())
                            }
                          />
                          <View
                            role="button"
                            accessibilityLabel="Add ad-block subscription"
                            onPress={() =>
                              props.addAdSubscription(subscriptionDraft())
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 30,
                              paddingHorizontal: 12,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: pal().hairline,
                              alignItems: "center",
                              justifyContent: "center",
                              backgroundColor: pal().rowSelected,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().accent }}>
                              Add
                            </Text>
                          </View>
                        </View>
                      </View>
                    </View>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows("local ai", "ai", "model", "chat", "llm") ? (
              <SettingRow
                label="Local AI"
                hint="The shelf's AI answers through an OpenAI-compatible server."
              >
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Each of={AI_PROVIDERS} key={(entry) => entry.id}>
                      {(entry) => (
                        <View
                          role="button"
                          accessibilityLabel={`AI provider ${entry().label}`}
                          onPress={() =>
                            setAiSettings({ provider: entry().id })
                          }
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            height: 30,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: pal().hairline,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor:
                              aiSettings().provider === entry().id
                                ? pal().rowSelected
                                : pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().ink }}>
                            {entry().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                  {aiSettings().provider === "openai" ? (
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Input
                        value={aiSettings().baseUrl}
                        onChange={(event) =>
                          setAiSettings({ baseUrl: event.value })
                        }
                        accessibilityLabel="AI server URL"
                        placeholder="http://127.0.0.1:1234/v1"
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={{
                          flex: 1,
                          backgroundColor: pal().field,
                          borderRadius: 8,
                          color: pal().ink,
                          fontSize: 13,
                          paddingHorizontal: 10,
                          height: 32,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                        }}
                      />
                      <Input
                        value={aiSettings().model}
                        onChange={(event) =>
                          setAiSettings({ model: event.value })
                        }
                        accessibilityLabel="AI model"
                        placeholder="model (optional)"
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={{
                          width: 120,
                          backgroundColor: pal().field,
                          borderRadius: 8,
                          color: pal().ink,
                          fontSize: 13,
                          paddingHorizontal: 10,
                          height: 32,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                        }}
                      />
                    </View>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}

            {shows(
              "privacy",
              "history",
              "retention",
              "data",
              "cookies",
              "clear",
              "https",
              "secure",
              "upgrade",
            ) ? (
              <View
                ref={(node) => {
                  sectionRefs.privacy = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-privacy"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  Privacy
                </Text>
              </View>
            ) : null}
            {shows("https", "https-only", "upgrade", "secure", "encryption") ? (
              <SettingRow
                label="HTTPS-only mode"
                hint="http:// pages load as https://; local hosts stay http, and a failed https site can opt out per site (Continue to HTTP)."
              >
                <Switch
                  checked={httpsOnly()}
                  accessibilityLabel="HTTPS-only setting"
                  onChange={(event) => setHttpsOnly(event.checked)}
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: httpsOnly() ? pal().accent : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: httpsOnly() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}
            {shows("cloudflare", "challenge", "turnstile") ? (
              <SettingRow
                label="Cloudflare challenge rewrite"
                hint="Rewrite dead challenge-round hosts (brunhild, hagen) onto challenges.cloudflare.com. Off by default: a probe showed the rewritten assets 404 there."
              >
                <Switch
                  checked={cloudflareRewrite()}
                  accessibilityLabel="Cloudflare challenge rewrite"
                  onChange={(event) => setCloudflareRewrite(event.checked)}
                />
              </SettingRow>
            ) : null}
            {shows("history", "retention", "never", "30d", "90d", "1y") ? (
              <SettingRow
                label="History retention"
                hint="Older visits are dropped."
              >
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Each
                    of={Object.keys(RETENTIONS) as RetentionId[]}
                    key={(id) => id}
                  >
                    {(id) => (
                      <View
                        role="button"
                        accessibilityLabel={`Retention ${id()}`}
                        onPress={() => props.setRetention(id())}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          height: 30,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: pal().hairline,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor:
                            retention() === id()
                              ? pal().rowSelected
                              : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {id()}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </SettingRow>
            ) : null}
            {shows("notifications", "notify", "permission", "badge") ? (
              <SettingRow
                label="Notifications"
                hint="The app's system notification permission; pages' Notification API rides it too."
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Text style={{ fontSize: 12, color: pal().muted }}>
                    {notificationPermission()}
                  </Text>
                  <View
                    role="button"
                    accessibilityLabel="Allow notifications"
                    onPress={requestNotifications}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      {notificationPermission() === "granted"
                        ? "Test notification"
                        : "Allow"}
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows("external", "apps", "mailto", "scheme", "deep link") ? (
              <SettingRow
                label="External apps"
                hint="Pages open mail, phone and similar links directly; other app links ask once per site, and each site's answer persists."
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Text style={{ fontSize: 12, color: pal().muted }}>
                    {`${
                      Object.values(externalApps()).filter(Boolean).length
                    } sites allowed`}
                  </Text>
                  {Object.keys(externalApps()).length > 0 ? (
                    <View
                      role="button"
                      accessibilityLabel="Reset external app choices"
                      onPress={resetExternalApps}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Reset
                      </Text>
                    </View>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows("library", "export", "import", "migrate", "data") ? (
              <SettingRow
                label="Library"
                hint="Export the bookmarks, folders, notes, reading list and history as one JSON file; importing one replaces the library."
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <View
                    role="button"
                    accessibilityLabel="Export library"
                    onPress={props.exportLibrary}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Export
                    </Text>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel="Export bookmarks as HTML"
                    onPress={props.exportBookmarksHtml}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Export HTML
                    </Text>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel="Import library"
                    onPress={props.importLibrary}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Import
                    </Text>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel="Import Electron profile"
                    onPress={props.importElectronProfile}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Electron profile
                    </Text>
                  </View>
                  {exportedLibrary() !== null ? (
                    <Text style={{ fontSize: 11, color: pal().muted }}>
                      Saved to {exportedLibrary() ?? ""}
                    </Text>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows("clear", "browsing data", "cookies", "clear history") ? (
              <SettingRow
                label="Clear browsing data"
                hint="Bookmarks and notes stay. History clears by time range; zoom levels and cookies/cache clear entirely, as they carry no per-entry timestamps."
              >
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Each
                      of={
                        [
                          { id: "hour", label: "Last hour", ms: 3_600_000 },
                          { id: "day", label: "Last 24 hours", ms: 86_400_000 },
                          { id: "week", label: "Last 7 days", ms: 604_800_000 },
                          {
                            id: "month",
                            label: "Last 4 weeks",
                            ms: 2_419_200_000,
                          },
                          { id: "all", label: "All time", ms: null },
                        ] as const
                      }
                      key={(entry) => entry.id}
                    >
                      {(entry) => (
                        <View
                          role="button"
                          accessibilityLabel={`Clear range ${entry().label}`}
                          onPress={() => clearRange.set(entry().id)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 6,
                            backgroundColor:
                              clearRange() === entry().id
                                ? pal().rowSelected
                                : undefined,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              color:
                                clearRange() === entry().id
                                  ? pal().accent
                                  : pal().ink,
                            }}
                          >
                            {entry().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 12,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      History (in range)
                    </Text>
                    <Switch
                      checked={clearHistoryChecked()}
                      accessibilityLabel="Clear history in range"
                      onChange={(event) =>
                        clearHistoryChecked.set(event.checked)
                      }
                    />
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Zoom levels
                    </Text>
                    <Switch
                      checked={clearZoomChecked()}
                      accessibilityLabel="Clear zoom levels"
                      onChange={(event) => clearZoomChecked.set(event.checked)}
                    />
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Cookies &amp; cache
                    </Text>
                    <Switch
                      checked={clearSiteChecked()}
                      accessibilityLabel="Clear cookies and cache"
                      onChange={(event) => clearSiteChecked.set(event.checked)}
                    />
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 10,
                      alignItems: "center",
                    }}
                  >
                    <View
                      role="button"
                      accessibilityLabel="Clear selected browsing data"
                      onPress={runClearBrowsingData}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Clear selected data
                      </Text>
                    </View>
                    {clearMessage() ? (
                      <Text style={{ fontSize: 12, color: pal().muted }}>
                        {clearMessage()}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "site data",
              "cookies",
              "storage",
              "cache",
              "indexeddb",
              "website data",
            ) ? (
              <SettingRow
                label="Cookies and site data"
                hint="What each site keeps on this device — cookies, storage, caches, IndexedDB — and forgetting it; clearing a site's data asks for a reload. Private tabs' data stays in memory and is wiped when they close."
              >
                <View style={{ gap: 4 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Input
                      accessibilityLabel="Search sites"
                      placeholder="Search hosts…"
                      value={siteDataQuery()}
                      onChange={(event) => siteDataQuery.set(event.value)}
                      style={{
                        width: 180,
                        paddingHorizontal: 10,
                        height: 32,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        borderRadius: 8,
                        backgroundColor: pal().field,
                        color: pal().ink,
                        fontSize: 13,
                      }}
                    />
                    <Text style={{ fontSize: 11, color: pal().muted }}>
                      {siteDataSites() === null
                        ? "Reading the website data store…"
                        : `${siteDataSites()!.length} ${
                            siteDataSites()!.length === 1 ? "site" : "sites"
                          } with data`}
                    </Text>
                    <View
                      role="button"
                      accessibilityLabel="Refresh site data"
                      onPress={refreshSiteData}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().field,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().ink }}>
                        Refresh
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel="Clear all site data"
                      onPress={clearAllSiteData}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Clear all
                      </Text>
                    </View>
                  </View>
                  {siteDataSites() !== null ? (
                    <Each
                      of={siteDataSites()!.filter((site) =>
                        site.host
                          .toLowerCase()
                          .includes(siteDataQuery().trim().toLowerCase()),
                      )}
                      key={(site) => site.host}
                    >
                      {(site) => (
                        <SiteDataRowView
                          host={site().host}
                          cookies={site().cookies}
                          classes={site().classes}
                          storage={
                            siteStorage() !== null &&
                            siteStorage()!.host === site().host
                              ? { bytes: siteStorage()!.bytes }
                              : site().host in siteStorageByHost()
                                ? { bytes: siteStorageByHost()[site().host] }
                                : null
                          }
                          onClear={clearSiteData}
                        />
                      )}
                    </Each>
                  ) : null}
                  {siteDataMessage() ? (
                    <Text style={{ fontSize: 11, color: pal().accent }}>
                      {siteDataMessage()}
                    </Text>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}

            {shows(
              "ssh",
              "proxy",
              "socks",
              "connection",
              "lan",
              "network",
              "port",
              "reconnect",
              "startup",
              "launch",
            ) ? (
              <View
                ref={(node) => {
                  sectionRefs.connection = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-connection"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  Connection
                </Text>
              </View>
            ) : null}
            {shows(
              "ssh",
              "proxy",
              "socks",
              "connection",
              "lan",
              "network",
              "port",
            ) ? (
              <SettingRow
                label="SSH proxy"
                hint={
                  sshInputError() ||
                  [status().message || "SSH proxy stopped", status().endpoint]
                    .filter(Boolean)
                    .join(" · ")
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    flexWrap: "wrap",
                  }}
                >
                  <Input
                    value={target()}
                    onChange={(event) => {
                      target.set(event.value);
                      persist("surffish.sshtarget", event.value);
                    }}
                    readonly={active()}
                    autoCapitalize="none"
                    autoCorrect={false}
                    accessibilityLabel="SSH target"
                    placeholder="SSH alias or user@host"
                    style={{
                      backgroundColor: pal().field,
                      borderRadius: 8,
                      color: pal().ink,
                      fontSize: 13,
                      paddingHorizontal: 10,
                      height: 32,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      width: 180,
                    }}
                  />
                  <Input
                    value={port()}
                    onChange={(event) => {
                      port.set(event.value);
                      persist("surffish.sshport", event.value);
                    }}
                    readonly={active()}
                    accessibilityLabel="SOCKS port"
                    placeholder="Port"
                    style={{
                      backgroundColor: pal().field,
                      borderRadius: 8,
                      color: pal().ink,
                      fontSize: 13,
                      paddingHorizontal: 10,
                      height: 32,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      width: 60,
                    }}
                  />
                  <Switch
                    checked={lan()}
                    disabled={active()}
                    onChange={(event) => {
                      lan.set(event.checked);
                      persist("surffish.sshlan", event.checked);
                    }}
                    trackStyle={{
                      width: 28,
                      height: 16,
                      borderRadius: 8,
                      backgroundColor: lan() ? pal().accent : pal().field,
                    }}
                    thumbStyle={{
                      width: 12,
                      height: 12,
                      margin: 2,
                      borderRadius: 6,
                      backgroundColor: pal().ink,
                      transform: [{ translateX: lan() ? 12 : 0 }],
                    }}
                  />
                  <Text style={{ fontSize: 12, color: pal().muted }}>
                    Share on LAN
                  </Text>
                  <View
                    role="button"
                    accessibilityLabel="Test SSH proxy connection"
                    onPress={props.testProxyConnection}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      Test connection
                    </Text>
                  </View>
                  {proxyTestResult() ? (
                    <Text style={{ fontSize: 12, color: pal().muted }}>
                      {proxyTestResult()}
                    </Text>
                  ) : null}
                  <View
                    role="button"
                    accessibilityLabel={
                      active() ? "Stop SSH proxy" : "Start SSH proxy"
                    }
                    onPress={
                      active() ? stopSshTunnel : () => startSshTunnel(true)
                    }
                    disabled={status().phase === "stopping"}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      {active() ? "Stop" : "Start"}
                    </Text>
                  </View>
                </View>
              </SettingRow>
            ) : null}

            {shows(
              "ssh",
              "proxy",
              "connection",
              "reconnect",
              "startup",
              "launch",
            ) ? (
              <SettingRow
                label="Reconnect on launch"
                hint="Start the SSH proxy when Surffish opens. Start turns this on and Stop turns it off."
              >
                <StyledSwitch
                  checked={sshReconnect()}
                  accessibilityLabel="Reconnect SSH proxy on launch"
                  onChange={(event) => setSshReconnect(event.checked)}
                />
              </SettingRow>
            ) : null}

            {shows(
              "kill switch",
              "kill",
              "blocked",
              "traffic",
              "proxy down",
            ) ? (
              <SettingRow
                label="Kill switch"
                hint={`Blocks proxied traffic if the proxy stops answering.${proxyKillStateHint()}${
                  siteRoutes().some((rule) => rule.route === "direct")
                    ? " Sites with a Direct rule still load."
                    : ""
                }`}
              >
                <Switch
                  checked={proxyKill()}
                  onChange={(event) => setProxyKillEnabled(event.checked)}
                  accessibilityLabel="Proxy kill switch"
                  trackStyle={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: proxyKill() ? pal().accent : pal().field,
                  }}
                  thumbStyle={{
                    width: 12,
                    height: 12,
                    margin: 2,
                    borderRadius: 6,
                    backgroundColor: pal().ink,
                    transform: [{ translateX: proxyKill() ? 12 : 0 }],
                  }}
                />
              </SettingRow>
            ) : null}

            {shows(
              "site routes",
              "routes",
              "routing",
              "direct",
              "per-site proxy",
            ) ? (
              <SettingRow
                label="Site routes"
                hint="Sites with a Direct rule load without the SSH proxy — they keep working while the kill switch blocks; everything else uses it. The native match is a domain suffix, so a rule also covers its subdomains."
              >
                <View style={{ gap: 6, flex: 1, minWidth: 0 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <Input
                      testID="site-route-input"
                      value={routePattern()}
                      onChange={(event) => routePattern.set(event.value)}
                      accessibilityLabel="Site route pattern"
                      placeholder="example.com or *.example.com"
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{
                        backgroundColor: pal().field,
                        borderRadius: 8,
                        color: pal().ink,
                        fontSize: 13,
                        paddingHorizontal: 10,
                        height: 32,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        width: 180,
                      }}
                    />
                    <View
                      role="button"
                      accessibilityLabel="Site route choice"
                      onPress={() =>
                        void Menu.popup([
                          {
                            label:
                              routeChoice() === "direct"
                                ? "Direct ✓"
                                : "Direct",
                            onSelect: () => routeChoice.set("direct"),
                          },
                          {
                            label:
                              routeChoice() === "proxy" ? "Proxy ✓" : "Proxy",
                            onSelect: () => routeChoice.set("proxy"),
                          },
                        ])
                      }
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().field,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().ink }}>
                        {routeChoice() === "direct" ? "Direct" : "Proxy (SSH)"}
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel="Add site route"
                      onPress={addRoute}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Add route
                      </Text>
                    </View>
                  </View>
                  <Each of={siteRoutes()} key={(rule) => rule.pattern}>
                    {(rule) => (
                      <SiteRouteRowView rule={rule()} onRemove={removeRoute} />
                    )}
                  </Each>
                  {routeMessage() ? (
                    <Text style={{ fontSize: 11, color: pal().accent }}>
                      {routeMessage()}
                    </Text>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}

            {shows("diagnostics", "health", "status", "task manager") ? (
              <View
                ref={(node) => {
                  sectionRefs.diagnostics = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-diagnostics"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  Diagnostics
                </Text>
              </View>
            ) : null}
            {shows(
              "diagnostics",
              "health",
              "status",
              "task manager",
              "tabs",
            ) ? (
              <View style={{ gap: 6, paddingVertical: 4 }}>
                <Text style={{ fontSize: 11, color: pal().muted }}>
                  What the frame can see of itself. WebKit exposes no
                  per-process CPU or memory, so this reports the frame's own
                  state rather than a task manager's numbers.
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsAppLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsTabsLine()}
                </Text>
                <Each of={props.tabs()} key={(tab) => tab.id}>
                  {(tab) => (
                    <DiagnosticsTabRow
                      tab={tab}
                      activeId={props.activeTabId}
                      spaceName={spaceNameOf}
                    />
                  )}
                </Each>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsConnectionLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsAdBlockLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsDownloadsLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsLibraryLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsFeedsLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {diagnosticsSwipesLine()}
                </Text>
                <Text style={{ fontSize: 12, color: pal().ink }}>
                  {`Spaces · ${spaces().length} · the active one is ${activeSpaceName()}`}
                </Text>
              </View>
            ) : null}

            {shows("network", "har", "requests", "log") ? (
              <View style={{ gap: 6, paddingVertical: 4 }}>
                <Text style={{ fontSize: 11, color: pal().muted }}>
                  Main-document navigation only: WKWebView has no per-resource
                  delegate, so sub-resource requests, overrides and mocks are
                  not possible here. Export writes a HAR 1.2 file to Downloads.
                </Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    role="button"
                    accessibilityLabel="Export network log as HAR"
                    onPress={() => props.exportNetworkHar()}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Export HAR
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, color: pal().ink }}>
                    {`${networkLog().length} entries`}
                  </Text>
                </View>
                <Each
                  of={networkLog().slice(-25).reverse()}
                  key={(entry) => `${entry.at}-${entry.url}`}
                >
                  {(entry) => (
                    <Text
                      style={{
                        fontSize: 11,
                        color:
                          entry().status === "loaded" ? pal().ink : "#e5534b",
                        fontFamily: "monospace",
                        numberOfLines: 1,
                      }}
                    >
                      {`${new Date(entry().at).toLocaleTimeString()}  ${entry().status === "loaded" ? "200" : "ERR"}  ${entry().url}${entry().error ? ` — ${entry().error}` : ""}`}
                    </Text>
                  )}
                </Each>
              </View>
            ) : null}

            {shows("about", "version", "poc") ? (
              <View
                ref={(node) => {
                  sectionRefs.about = node;
                }}
                style={{ marginTop: 20 }}
                testID="section-about"
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}
                >
                  About
                </Text>
              </View>
            ) : null}
            {shows("about", "version", "poc") ? (
              <Text style={{ fontSize: 12, color: pal().muted }}>
                Surffish NSH — a WebKit shell PoC on NSH. macOS only.
              </Text>
            ) : null}
            {shows("update", "updates", "version", "check") ? (
              <SettingRow
                label="Updates"
                hint="Checks for a newer build on the selected channel. Beta uses the package's beta manifest once one is published."
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().muted }}>
                    {updateInfo().checking
                      ? "Checking…"
                      : updateInfo().error
                        ? updateInfo().error
                        : updateInfo().update
                          ? `${updateInfo().update?.version ?? ""} available`
                          : "Up to date"}
                  </Text>
                  <View
                    role="button"
                    accessibilityLabel="Check for updates"
                    onPress={checkUpdates}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      height: 30,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: pal().hairline,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Check for updates
                    </Text>
                  </View>
                  {channelChip("stable", "Stable")}
                  {channelChip("beta", "Beta")}
                  {updateInfo().update?.canInstall ? (
                    <View
                      role="button"
                      accessibilityLabel="Install update"
                      onPress={() => {
                        void installAndRestart().catch(() => undefined);
                      }}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        height: 30,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        Install
                      </Text>
                    </View>
                  ) : null}
                </View>
              </SettingRow>
            ) : null}
            {shows(
              "update",
              "updates",
              "auto",
              "automatic",
              "notify",
              "notification",
              "bramble",
            ) ? (
              <SettingRow
                label="Automatic update checks"
                hint="Checks for Surffish, Bramble, and extension updates at launch and every 6 hours, and sends a notification when one is ready."
              >
                <StyledSwitch
                  checked={autoUpdateChecksEnabled()}
                  accessibilityLabel="Automatic update checks"
                  onChange={({ checked }) =>
                    setAutoUpdateChecksEnabled(checked)
                  }
                />
              </SettingRow>
            ) : null}
            {updateInfo().update?.notes ? (
              <View
                testID="release-notes"
                style={{
                  gap: 6,
                  padding: 12,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: pal().hairline,
                  backgroundColor: pal().field,
                }}
              >
                <Text
                  style={{ fontSize: 12, fontWeight: "600", color: pal().ink }}
                >
                  {`What's new in ${updateInfo().update?.version ?? ""}`}
                </Text>
                <Text style={{ fontSize: 12, color: pal().muted }}>
                  {updateInfo().update?.notes ?? ""}
                </Text>
              </View>
            ) : null}
          </View>
        </Scroll>
      </View>
    </View>
  );
}

// ---- the app --------------------------------------------------------------

function App() {
  let nextTabId = 1;
  // The singleton Settings tab lives outside the session's web tab IDs.
  const settingsId = -1;
  const newTab = (
    url = HOME,
    request?: number,
    isPrivate = false,
    page: Tab["page"] = "web",
    pinned = false,
    prerender = false,
  ): Tab => ({
    id: page === "settings" ? settingsId : nextTabId++,
    initial: { url, request, private: isPrivate },
    url,
    title: page === "settings" ? "Settings" : "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    private: isPrivate,
    page,
    pinned,
    audio: false,
    sleeping: false,
    crashed: false,
    lastActiveAt: Date.now(),
    spaceId: activeSpaceId(),
    mini: false,
    prerender,
  });
  // The default page is the New Tab page, not a loaded site: a fresh
  // launch (no session to restore) lands here until the user navigates.
  const first = newTab("", undefined, false, "newtab");
  const tabs = signal<Tab[]>([first]);
  const activeId = signal(first.id);
  const draft = signal<string | null>(null);
  const addressFocused = signal(false);
  // The address bar is a small host pill until it is used: focused, typed
  // into, or the page is loading. ⌘L (or pressing the pill) expands it.
  const addressExpanded = signal(false);
  // Static band: the address pill width, button sizes and pill fill
  // all key off this fixed mid-point progress (0.5 = halfway between
  // the old slim and expanded modes). The band never expands or
  // collapses; ⌘L only focuses the address.
  const toolbarProgress = signal(0.5);
  const toolbarBandHeight = (): number => TOOLBAR_HEIGHT;
  const toolbarButtonSize = (): number =>
    TOOLBAR_BUTTON_SIZE + 6 * toolbarProgress();
  const focusAddress = () => {
    addressExpanded.set(true);
    queueMicrotask(() => {
      addressRef?.focus();
      addressRef?.setSelection(0, address().length);
    });
  };
  // Split view: the partner tab shown beside the active one (null = off).
  const splitWith = signal<number | null>(null);
  const setSplitRatio = (ratio: number) => {
    const clamped = Math.min(0.75, Math.max(0.25, ratio));
    if (splitRatio() !== clamped) {
      splitRatio.set(clamped);
      persist("surffish.splitratio", clamped);
    }
  };
  const splitBounds = signal({ x: 0, width: 0 });
  const paneFlex = (id: number): number =>
    splitActive() && id === activeId()
      ? splitRatio() * 100
      : splitActive() && id === splitWith()
        ? (1 - splitRatio()) * 100
        : 1;
  let splitDrag = false;
  const splitResizeFrom = (x: number) => {
    const bounds = splitBounds();
    if (bounds.width > 0) setSplitRatio((x - bounds.x) / bounds.width);
  };
  const shelfOpenSig = signal(false);
  const shelfHoverSig = signal(false);
  const shelfPanel = signal<ShelfPanel>("ai");
  const historyQuery = signal("");
  // Installed extensions: the registry is Surffish's source of truth
  // (identifier → source path); `extensionInfos` mirrors what WebKit
  // actually loaded, with icons. Bramble is just one entry, seeded
  // from the bundled folder on first run.
  const installedExtensions = signal<InstalledExtension[]>([]);
  const extensionInfos = signal<ExtensionInfo[]>([]);
  const pinKey = "surffish.toolbar.extensionPins";
  const extensionPins = signal<Record<string, boolean>>({});
  const isExtensionPinned = (info: ExtensionInfo) =>
    extensionPins()[info.identifier] ?? Boolean(info.has_popup);
  const pinItem = (info: ExtensionInfo): MenuItem => {
    const pinned = isExtensionPinned(info);
    return {
      label: pinned
        ? `Hide ${info.name} from toolbar`
        : `Show ${info.name} on toolbar`,
      onSelect: () => {
        const pins = { ...extensionPins(), [info.identifier]: !pinned };
        extensionPins.set(pins);
        persist(pinKey, pins);
      },
    };
  };
  const extensionUpdates = signal<ExtensionUpdateResult[]>([]);
  const extensionUpdateStatus = signal("");
  const extensionBusy = signal(false);
  const persistInstalledExtensions = () =>
    persist("surffish.installedExtensions", installedExtensions());
  const refreshExtensionInfos = async () => {
    try {
      extensionInfos.set(
        JSON.parse(await WebExtensions.list()) as ExtensionInfo[],
      );
    } catch {
      extensionInfos.set([]);
    }
  };
  const loadInstalledExtension = async (entry: InstalledExtension) => {
    if (entry.enabled === false) return;
    if (extensionInfos().some((info) => info.identifier === entry.identifier))
      return;
    try {
      // Pin the registry identifier: store installs keyed on the
      // store ID must not reload under a slug of the display name.
      const result = JSON.parse(
        await WebExtensions.loadAs(entry.sourcePath, entry.identifier),
      ) as ExtensionInfo;
      installedExtensions.update((current) =>
        current.map((item) =>
          item.identifier === entry.identifier
            ? { ...item, name: result.name, version: result.version }
            : item,
        ),
      );
      persistInstalledExtensions();
    } catch {
      // A source that no longer loads stays in the registry so it can
      // be retried or removed from Settings; it just does not run.
    }
  };
  const loadAllInstalledExtensions = async () => {
    for (const entry of installedExtensions()) {
      await loadInstalledExtension(entry);
    }
    await refreshExtensionInfos();
  };
  const installExtension = async () => {
    if (extensionBusy()) return;
    extensionBusy.set(true);
    try {
      const path = await WebExtensions.pick();
      if (!path) return;
      // Re-picking an installed extension re-points its registry
      // entry at the new folder (same identifier, e.g. Bramble's
      // pinned one) instead of leaving the old path behind.
      const result = JSON.parse(
        await WebExtensions.load(path),
      ) as ExtensionInfo;
      const known = installedExtensions().find(
        (entry) => entry.identifier === result.identifier,
      );
      if (known) {
        installedExtensions.update((current) =>
          current.map((entry) =>
            entry.identifier === result.identifier
              ? {
                  ...entry,
                  name: result.name,
                  version: result.version,
                  sourcePath: path,
                  enabled: true,
                }
              : entry,
          ),
        );
      } else {
        installedExtensions.update((current) => [
          ...current,
          {
            identifier: result.identifier,
            name: result.name,
            version: result.version,
            sourcePath: path,
          },
        ]);
      }
      persistInstalledExtensions();
      await refreshExtensionInfos();
    } catch (error) {
      // The load failed: the panel stays as it was.
      void error;
    } finally {
      extensionBusy.set(false);
    }
  };
  const storeDraft = signal("");
  const storeError = signal<string | null>(null);
  const installTarget = signal("");
  const storeStatus = signal("");
  const installStoreId = async (identifier: string): Promise<boolean> => {
    if (extensionBusy()) return false;
    extensionBusy.set(true);
    installTarget.set(identifier);
    storeError.set(null);
    storeStatus.set("Installing extension…");
    try {
      const result = JSON.parse(
        await WebExtensions.installFromStore(
          identifier,
          JSON.stringify(installedExtensions()),
        ),
      ) as ExtensionInfo;
      // Re-installing refreshes the entry (new package, enabled)
      // instead of silently keeping the stale one.
      const listing = identifier.startsWith("amo-slug:")
        ? identifier
        : undefined;
      const known = installedExtensions().some(
        (entry) => entry.identifier === result.identifier,
      );
      installedExtensions.update((current) =>
        known
          ? current.map((entry) =>
              entry.identifier === result.identifier
                ? {
                    ...entry,
                    name: result.name,
                    version: result.version,
                    sourcePath: result.sourcePath ?? entry.sourcePath,
                    listing,
                    enabled: true,
                  }
                : entry,
            )
          : [
              ...current,
              {
                identifier: result.identifier,
                listing,
                name: result.name,
                version: result.version,
                sourcePath: result.sourcePath ?? "",
              },
            ],
      );
      persistInstalledExtensions();
      await refreshExtensionInfos();
      storeStatus.set(
        `${result.name} installed from ${extensionSource(result.identifier)}.`,
      );
      storeDraft.set("");
      return true;
    } catch (error) {
      storeStatus.set("");
      storeError.set(String(error));
      return false;
    } finally {
      extensionBusy.set(false);
    }
  };
  const installFromStore = async () => {
    const identifier = storeExtensionId(storeDraft());
    if (!identifier) {
      installTarget.set("");
      storeError.set(
        "Paste a Firefox Add-ons link, Chrome Web Store link or 32-character Chrome ID.",
      );
      return;
    }
    await installStoreId(identifier);
  };
  const setEnabledExtension = async (identifier: string, enabled: boolean) => {
    if (extensionBusy()) return;
    extensionBusy.set(true);
    try {
      if (enabled) {
        const entry = installedExtensions().find(
          (item) => item.identifier === identifier,
        );
        if (!entry?.sourcePath) return;
        if (extensionInfos().some((info) => info.identifier === identifier))
          return;
        await WebExtensions.loadAs(entry.sourcePath, identifier);
      } else {
        // Disabling is best-effort: a context that is not loaded
        // (e.g. headless) has nothing to unload, but the flag must
        // still record the user's choice.
        if (identifier === BRAMBLE_ID) forgetQuickUnlock();
        await WebExtensions.unload(identifier).catch(() => undefined);
      }
      installedExtensions.update((current) =>
        current.map((item) =>
          item.identifier === identifier ? { ...item, enabled } : item,
        ),
      );
      persistInstalledExtensions();
      await refreshExtensionInfos();
    } catch {
      // Enable load failed: the registry flag stays as it was.
    } finally {
      extensionBusy.set(false);
    }
  };
  const removeExtension = async (identifier: string) => {
    if (extensionBusy()) return;
    extensionBusy.set(true);
    // Unloading is best-effort: a disabled extension has no live
    // context, but removing it from the registry must still work.
    if (identifier === BRAMBLE_ID) forgetQuickUnlock();
    await WebExtensions.unload(identifier).catch(() => undefined);
    installedExtensions.update((current) =>
      current.filter((entry) => entry.identifier !== identifier),
    );
    persistInstalledExtensions();
    await refreshExtensionInfos();
    extensionBusy.set(false);
  };
  let autoExtensionCheckInFlight = false;
  const checkExtensionUpdates = async (options?: { automatic?: boolean }) => {
    const automatic = options?.automatic === true;
    if (automatic) {
      if (
        extensionBusy() ||
        autoExtensionCheckInFlight ||
        installedExtensions().length === 0
      )
        return;
      autoExtensionCheckInFlight = true;
    } else {
      if (extensionBusy()) return;
      extensionBusy.set(true);
      extensionUpdateStatus.set("Checking for extension updates…");
    }
    try {
      const results = JSON.parse(
        await WebExtensions.checkUpdates(JSON.stringify(installedExtensions())),
      ) as ExtensionUpdateResult[];
      extensionUpdates.set(results);
      for (const result of results) {
        if (!result.updateAvailable || !result.latest) continue;
        if (result.identifier === BRAMBLE_ID) {
          notifyUpdateAvailable(
            `bramble:${result.latest}`,
            "Bramble update available",
            `Version ${result.latest} is ready in Settings → Extensions.`,
          );
        } else {
          notifyUpdateAvailable(
            `ext:${result.identifier}:${result.latest}`,
            `${result.name} update available`,
            `Version ${result.latest} is ready in Settings → Extensions.`,
          );
        }
      }
      if (automatic) {
        if (results.some((result) => result.updateAvailable)) {
          extensionUpdateStatus.set(
            "Updates available. See the extension details below.",
          );
        }
      } else {
        extensionUpdateStatus.set(
          results.length === 0
            ? "No installed extensions with an update source."
            : results.some((result) => result.error)
              ? "Some update checks failed. See the extension details below."
              : results.some((result) => result.updateAvailable)
                ? "Updates available. See the extension details below."
                : "All checked extensions are up to date.",
        );
      }
    } catch (error) {
      if (!automatic) {
        extensionUpdates.set([]);
        extensionUpdateStatus.set(`Update check failed. ${String(error)}`);
      }
    } finally {
      if (automatic) autoExtensionCheckInFlight = false;
      else extensionBusy.set(false);
    }
  };
  const updateExtension = async (identifier: string) => {
    if (extensionBusy()) return;
    extensionBusy.set(true);
    extensionUpdateStatus.set("Downloading extension update…");
    try {
      const result = JSON.parse(
        await WebExtensions.update(identifier),
      ) as ExtensionInfo;
      installedExtensions.update((current) =>
        current.map((entry) =>
          entry.identifier === identifier
            ? {
                ...entry,
                name: result.name,
                version: result.version,
                ...(result.sourcePath ? { sourcePath: result.sourcePath } : {}),
              }
            : entry,
        ),
      );
      persistInstalledExtensions();
      extensionUpdates.set(
        extensionUpdates().filter((update) => update.identifier !== identifier),
      );
      await refreshExtensionInfos();
      extensionUpdateStatus.set(`${result.name} updated to ${result.version}.`);
    } catch (error) {
      extensionUpdateStatus.set(`Update failed. ${String(error)}`);
      await refreshExtensionInfos();
    } finally {
      extensionBusy.set(false);
    }
  };
  // Restore the registry and load every installed extension on startup.
  // First run seeds the bundled Bramble folder; thereafter the registry
  // alone decides what loads, so a removed extension stays removed.
  effect(() => {
    void (async () => {
      try {
        try {
          const pins = JSON.parse((await Storage.getItem(pinKey)) ?? "{}");
          if (pins && typeof pins === "object") extensionPins.set(pins);
        } catch {
          // A damaged pin preference must not prevent extension loading.
        }
        const raw = await Storage.getItem("surffish.installedExtensions");
        if (raw) {
          const parsed = JSON.parse(raw) as InstalledExtension[];
          installedExtensions.set(
            parsed.filter(
              (entry) =>
                typeof entry?.identifier === "string" &&
                typeof entry?.sourcePath === "string",
            ),
          );
        } else {
          installedExtensions.set([
            {
              identifier: BRAMBLE_ID,
              name: "Bramble",
              version: "",
              sourcePath: "extensions/bramble",
            },
          ]);
          persistInstalledExtensions();
        }
        await loadAllInstalledExtensions();
      } catch {
        // A malformed registry leaves the browser extension-free.
      }
    })();
  });
  const blocking = signal(true);
  // Restore the persisted ad-block toggle (native defaults to on).
  effect(() => {
    void Storage.getItem("surffish.blocking").then((raw) => {
      let stored = true;
      try {
        stored = JSON.parse(raw ?? "true") as boolean;
      } catch {
        stored = raw === "false";
      }
      if (stored === false) {
        blocking.set(false);
        command("setBlocking", { enabled: false });
        for (const tab of tabs()) applySiteBlocking(tab.id, tab.url);
      }
    });
  });
  const closedTabs = signal<Tab[]>([]);
  const tabRefs = new Map<number, NativeComponentRef>();
  // Last viewport bitmap per tab, for the slept placeholder's backdrop.
  const tabBitmaps = signal<Record<number, string>>({});
  let addressRef: InputRef | undefined;
  let shelfHideTimer: ReturnType<typeof setTimeout> | undefined;
  let railHideTimer: ReturnType<typeof setTimeout> | undefined;
  let railAnimTimer: ReturnType<typeof setInterval> | undefined;
  let unbindEscape: (() => void) | undefined;
  let unbindSuggestionKeys: (() => void) | undefined;
  let unbindPaletteKeys: (() => void) | undefined;

  const activeShelf = (): ShelfPanel => shelfPanel();
  const shelfOpen = (): boolean => shelfOpenSig() || shelfHoverSig();

  const activeTab = () => tabs().find((tab) => tab.id === activeId());
  const currentListing = computed(() => {
    const tab = activeTab();
    if (tab?.page !== "web" || !tab.url.startsWith("https://")) return null;
    return storeExtensionId(tab.url);
  });
  const listingInstalled = () =>
    installedExtensions().some(
      (item) =>
        item.identifier === currentListing() ||
        item.listing === currentListing(),
    );
  const hasSettingsTab = computed(() =>
    tabs().some((tab) => tab.page === "settings"),
  );
  const settingsOpen = () => activeId() === settingsId;
  const settingsOpener = signal<number | null>(null);
  const contentTabId = () =>
    settingsOpen() ? (settingsOpener() ?? activeId()) : activeId();
  const openSettings = (section?: string) => {
    const existing = tabs().find((tab) => tab.page === "settings");
    if (!existing) {
      const tab = newTab("", undefined, false, "settings");
      tabs.update((current) => [...current, tab]);
    } else if (existing.spaceId !== activeSpaceId()) {
      updateTab(existing.id, { spaceId: activeSpaceId() });
    }
    if (!settingsOpen()) selectTab(settingsId);
    if (section) settingsJump.set({ section, at: ++settingsJumpSeq });
  };
  // The omnibox shows the clean link: no tracking parameters.
  const address = () => draft() ?? cleanLinkUrl(activeTab()?.url ?? "");
  // Commands ride the active tab's TabWeb; the New Tab page has none, so
  // fall back to any mounted web tab (extension actions act on the
  // most recently activated tab natively regardless).
  const command = (name: string, args?: Record<string, unknown>) => {
    const target = tabRefs.get(contentTabId()) ?? tabRefs.values().next().value;
    target?.command(name, args);
  };
  const updateTab = (id: number, changes: Partial<Tab>) => {
    // No-op guard: the media poll reports the same audio/progress state
    // every tick, and rebuilding the tabs array on each report re-rendered
    // the whole frame. Only write when a value actually changes.
    const current = tabs().find((tab) => tab.id === id);
    if (!current) return;
    if (
      Object.entries(changes).every(
        ([key, value]) => current[key as keyof Tab] === value,
      )
    )
      return;
    tabs.update((list) =>
      list.map((tab) => (tab.id === id ? { ...tab, ...changes } : tab)),
    );
  };
  const reloadTabs = () => {
    for (const tab of tabRefs.values()) tab.command("reload");
  };

  const recordHistory = (url: string, title: string) => {
    if (!/^https?:/.test(url)) return;
    // History stores the clean link: no tracking parameters.
    const clean = cleanLinkUrl(url);
    history.update((current) => {
      const next = pruneHistory(
        [
          { url: clean, title, at: Date.now() },
          ...current.filter((entry) => entry.url !== clean),
        ].slice(0, HISTORY_LIMIT),
      );
      persist("surffish.history", next);
      return next;
    });
  };

  const originOf = (url: string): string => {
    try {
      return new URL(url).origin;
    } catch {
      return "";
    }
  };
  const applyZoom = (url: string) => {
    const factor = zoomByOrigin()[originOf(url)] ?? 1;
    command("zoom", { factor });
  };
  const setZoom = (factor: number) => {
    const url = activeTab()?.url ?? "";
    const clamped = Math.min(3, Math.max(0.25, factor));
    const current = zoomByOrigin()[originOf(url)] ?? 1;
    const ratio = clamped / current;
    zoomByOrigin.update((map) => {
      const next = { ...map, [originOf(url)]: clamped };
      // In split view the partner pane zooms by the same ratio, on its
      // own origin, instead of inheriting the active pane's factor.
      if (splitActive() && splitWith() !== null) {
        const partner = tabs().find((tab) => tab.id === splitWith());
        if (partner) {
          const partnerOrigin = originOf(partner.url);
          const partnerCurrent = map[partnerOrigin] ?? 1;
          next[partnerOrigin] = Math.min(
            3,
            Math.max(0.25, partnerCurrent * ratio),
          );
        }
      }
      persist("surffish.zoom", next);
      return next;
    });
    command("zoom", { factor: clamped });
    if (splitActive() && splitWith() !== null) {
      const partner = tabs().find((tab) => tab.id === splitWith());
      if (partner) {
        tabRefs.get(partner.id)?.command("zoom", {
          factor: zoomByOrigin()[originOf(partner.url)] ?? 1,
        });
      }
    }
  };

  const cancelAddress = () => {
    draft.set(null);
    addressRef?.blur();
  };

  // ---- speculative preconnect (src/shared/preconnect.ts) -------------------
  // While typing, after a quiet 150 ms, warm the likely destination's
  // origin (DNS + TCP + TLS only — nothing is fetched). At most once per
  // origin per 10 s, per session key (private tabs get their own).
  const preconnectSeen = new Map<string, number>();
  let preconnectTimer: ReturnType<typeof setTimeout> | undefined;
  const schedulePreconnect = () => {
    if (preconnectTimer) clearTimeout(preconnectTimer);
    preconnectTimer = setTimeout(() => {
      if (!preconnectEnabled()) return;
      const query = (draft() ?? "").trim();
      if (query.length < 2) return;
      const target = suggestions()[0]?.url ?? addressTarget(query) ?? null;
      if (!target) return;
      let origin: string;
      try {
        const url = new URL(target);
        if (url.protocol !== "https:" && url.protocol !== "http:") return;
        if (url.username || url.password || !url.hostname) return;
        origin = url.origin;
      } catch {
        return;
      }
      const key = `${activeTab()?.private ? "private" : "regular"}\n${origin}`;
      const now = Date.now();
      if (now - (preconnectSeen.get(key) ?? -Infinity) < 10_000) return;
      preconnectSeen.set(key, now);
      if (preconnectSeen.size > 256) {
        const oldest = preconnectSeen.keys().next().value;
        if (oldest !== undefined) preconnectSeen.delete(oldest);
      }
      command("preconnect", { origin });
    }, 150);
  };

  const testProxyConnection = () => {
    proxyTestResult.set("Testing…");
    const parsed = Number.parseInt(sshPort(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      proxyTestResult.set("No valid SOCKS port set.");
      return;
    }
    command("proxyTest", { port: parsed });
  };

  // ---- omnibox suggestions -------------------------------------------------

  const suggestionIndex = signal(0);
  const suggestions = (): Suggestion[] => {
    if (!addressFocused()) return [];
    const query = (draft() ?? "").trim();
    if (!query) return [];
    const q = query.toLowerCase();
    const out: Suggestion[] = [];
    const direct = addressTarget(query);
    if (direct && (direct === query || direct === `https://${query}`)) {
      out.push({
        kind: "url",
        label: direct,
        detail: "Open address",
        url: direct,
      });
    }
    // A keyword or !bang match routes the search row to its engine.
    const keyword = parseKeywordSearch(query, searchKeywords());
    out.push(
      keyword
        ? {
            kind: "search",
            label: `Search ${keyword.engine.name} for "${keyword.query}"`,
            detail: `!${keyword.engine.keyword}`,
            url: keyword.url,
          }
        : {
            kind: "search",
            label: `Search ${searchEngine()} for "${query}"`,
            detail: searchEngine(),
            url: SEARCH_URLS[searchEngine()](query),
          },
    );
    const matches = (url: string, title: string) =>
      url.toLowerCase().includes(q) || title.toLowerCase().includes(q);
    const seen = new Set<string>();
    for (const tab of tabs()) {
      // Prerendered pages are not open tabs yet: no tab suggestion.
      if (tab.prerender) continue;
      if (tab.page !== "web" || !tab.url || !matches(tab.url, tab.title))
        continue;
      seen.add(tab.url);
      out.push({
        kind: "tab",
        label: tab.title || tab.url,
        detail: tab.url,
        url: tab.url,
        tabId: tab.id,
      });
    }
    for (const entry of bookmarks()) {
      if (seen.has(entry.url) || !matches(entry.url, entry.title)) continue;
      seen.add(entry.url);
      out.push({
        kind: "bookmark",
        label: entry.title,
        detail: entry.url,
        url: entry.url,
      });
    }
    for (const entry of history()) {
      if (seen.has(entry.url) || !matches(entry.url, entry.title)) continue;
      seen.add(entry.url);
      out.push({
        kind: "history",
        label: entry.title || entry.url,
        detail: entry.url,
        url: entry.url,
      });
    }
    return out.slice(0, 8);
  };
  const highlightedSuggestion = (): Suggestion | undefined => {
    const list = suggestions();
    if (list.length === 0) return undefined;
    return list[Math.min(suggestionIndex(), list.length - 1)];
  };
  const selectedSuggestionKey = (): string => {
    const chosen = highlightedSuggestion();
    return chosen ? `${chosen.kind}:${chosen.url}` : "";
  };
  // Omnibox prerender: one hidden tab at a time, created in `tabs` so
  // its WebView mounts once and stays loaded through the swap.
  let prerenderTabId = 0;
  let prerenderTimer: ReturnType<typeof setTimeout> | undefined;
  const prerenderCandidate = (): string | null => {
    if (!preconnectEnabled() || !addressFocused()) return null;
    const active = activeTab();
    // Only from a New Tab page: a fresh WebView has no Back history to
    // restore, so web tabs keep the normal navigate-in-place path.
    if (!active || active.page !== "newtab" || active.private) return null;
    const draftText = (draft() ?? "").trim();
    if (draftText.length < 3) return null;
    const resolved = addressTarget(draftText);
    if (!resolved || prerenderUrlSkip(resolved)) return null;
    const match = suggestions().find(
      (suggestion) =>
        (suggestion.kind === "bookmark" || suggestion.kind === "history") &&
        sameNavigationUrl(suggestion.url, resolved),
    );
    return match ? new URL(resolved).href : null;
  };
  const dropPrerender = () => {
    if (!prerenderTabId) return;
    const id = prerenderTabId;
    prerenderTabId = 0;
    tabRefs.delete(id);
    tabs.update((current) => current.filter((tab) => tab.id !== id));
  };
  const startPrerender = (url: string) => {
    dropPrerender();
    const tab = newTab(
      rewriteNavigationUrl(url),
      undefined,
      false,
      "web",
      false,
      true,
    );
    prerenderTabId = tab.id;
    tabs.update((current) => [...current, tab]);
  };
  const reconcilePrerender = () => {
    const candidate = prerenderCandidate();
    const current = tabs().find((tab) => tab.id === prerenderTabId);
    if (!candidate) {
      if (current) dropPrerender();
      return;
    }
    if (current && sameNavigationUrl(current.url, candidate)) return;
    startPrerender(candidate);
  };
  const activatePrerender = (url: string): boolean => {
    const target = tabs().find(
      (tab) => tab.prerender && sameNavigationUrl(tab.url, url) && !tab.private,
    );
    if (!target) return false;
    const previous = activeTab();
    prerenderTabId = 0;
    updateTab(target.id, { prerender: false });
    selectTab(target.id);
    // The New Tab page the guess came from is disposable now.
    if (previous && previous.page === "newtab" && previous.id !== target.id) {
      tabRefs.delete(previous.id);
      tabs.update((current) => current.filter((tab) => tab.id !== previous.id));
    }
    return true;
  };
  // Re-arm the debounce whenever the guess inputs change; the timer
  // reconciles against the candidate current at fire time.
  effect(() => {
    void prerenderCandidate();
    if (prerenderTimer !== undefined) clearTimeout(prerenderTimer);
    prerenderTimer = setTimeout(reconcilePrerender, 250);
  });
  const openSuggestion = (suggestion: Suggestion) => {
    // A prerendered page for this URL swaps in instead of loading again.
    if (
      (suggestion.kind === "bookmark" || suggestion.kind === "history") &&
      activatePrerender(suggestion.url)
    ) {
      return;
    }
    if (
      suggestion.kind === "tab" &&
      suggestion.tabId !== undefined &&
      suggestion.tabId !== activeId()
    ) {
      selectTab(suggestion.tabId);
    } else {
      const url = rewriteNavigationUrl(suggestion.url);
      // Switch to an already open tab for this URL instead of loading
      // it again (Electron's switch-to-open-tab).
      if (switchToOpenTab()) {
        const bare = (value: string) => value.replace(/\/$/, "");
        const existing = tabs().find(
          (tab) => tab.id !== activeId() && bare(tab.url) === bare(url),
        );
        if (existing) {
          selectTab(existing.id);
          cancelAddress();
          return;
        }
      }
      navigateTo(suggestion.url);
    }
    cancelAddress();
  };
  // Settings → Diagnostics (the palette entry and Shift+Esc, as Electron's
  // task manager): open Settings and reveal its Diagnostics section.
  const openDiagnostics = () => {
    openSettings("diagnostics");
  };
  keymap.bind("mod+l", focusAddress, { when: "always" });
  keymap.bind("mod+f", () => findOpen.set(true), { when: "always" });
  keymap.bind(
    "mod+plus",
    () =>
      setZoom((zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) * 1.25),
    { when: "always" },
  );
  keymap.bind(
    "mod+minus",
    () =>
      setZoom((zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) / 1.25),
    { when: "always" },
  );
  keymap.bind("mod+0", () => setZoom(1), { when: "always" });
  keymap.bind("mod+shift+p", () => togglePinTab(), { when: "always" });
  keymap.bind("mod+k", () => openPalette(), { when: "always" });
  keymap.bind("mod+shift+a", () => openOverview(), { when: "always" });
  // ⌘1…⌘9 switch spaces (the ones that exist).
  for (let index = 1; index <= 9; index++) {
    keymap.bind(`mod+${index}`, () => switchSpace(index), {
      when: "always",
    });
  }
  keymap.bind("mod+shift+b", () => setBookmarkBarEnabled(!bookmarkBar()), {
    when: "always",
  });
  keymap.bind("mod+shift+s", () => pinActiveSite(), { when: "always" });
  keymap.bind("mod+shift+e", () => archiveTab(activeId()), {
    when: "always",
  });
  // Shift+Esc opens Diagnostics, as Electron's task manager does.
  keymap.bind("shift+escape", openDiagnostics, { when: "always" });
  cleanup(() => {
    unbindEscape?.();
    unbindSuggestionKeys?.();
    unbindPaletteKeys?.();
    if (shelfHideTimer) clearTimeout(shelfHideTimer);
    if (railHideTimer) clearTimeout(railHideTimer);
    if (railAnimTimer !== undefined) clearInterval(railAnimTimer);
  });

  const submitAddress = (text: string) => {
    // A typed app scheme (mailto:, tel:, a chat/meeting deep link, …)
    // opens the external app and leaves the tab where it is, like
    // Chrome's omnibox: typed input is the consent. Checked before the
    // suggestions — the first one stays highlighted while typing.
    const external = resolveExternalProtocolTarget(text);
    if (external) {
      openExternalUrl(external);
      cancelAddress();
      return;
    }
    // A prerendered page for the resolved address swaps in instead of
    // loading again (the top suggestion is the synthetic "url" row, so
    // this has to run before the suggestion path).
    const resolved = addressTarget(text);
    if (resolved && activatePrerender(resolved)) return;
    const chosen = highlightedSuggestion();
    if (chosen) {
      openSuggestion(chosen);
      return;
    }
    const url = addressTarget(text);
    if (url) {
      // A prerendered page for this URL swaps in instead of loading again.
      if (activatePrerender(url)) return;
      // Switch to an already open tab for this URL instead of navigating
      // again (Electron's switch-to-open-tab).
      if (switchToOpenTab()) {
        const bare = (value: string) => value.replace(/\/$/, "");
        const existing = tabs().find(
          (tab) => tab.id !== activeId() && bare(tab.url) === bare(url),
        );
        if (existing) {
          selectTab(existing.id);
          cancelAddress();
          return;
        }
      }
      // openInTab also switches a New Tab page to a web tab.
      openInTab(activeId(), url);
    }
    cancelAddress();
  };

  const selectTab = (id: number) => {
    const leaving = activeTab();
    if (leaving && leaving.id !== id && leaving.page === "web") {
      // Wake snapshot: capture the leaving page's scroll and form state
      // before it can sleep or unmount — Electron snapshots a tab when it
      // leaves the screen, and the NSH frame gets no system-sleep hook it
      // could use instead (WebKit's tabs survive system sleep).
      tabRefs.get(leaving.id)?.command("captureState");
      // The "last picture": a viewport bitmap for the slept placeholder,
      // taken now while the page is still mounted (a snapshot requested
      // at sleep time would race the unmount).
      tabRefs.get(leaving.id)?.command("snapshotBitmap");
    }
    const entering = tabs().find((tab) => tab.id === id);
    if (entering?.page === "settings" && leaving?.id !== id)
      settingsOpener.set(leaving?.id ?? null);
    activeId.set(id);
    // Selecting a tab in a collapsed group reveals it (group reveal).
    if (entering?.groupId && tabGroups()[entering.groupId]?.collapsed) {
      const groupId = entering.groupId;
      tabGroups.update((current) => ({
        ...current,
        [groupId]: { ...current[groupId], collapsed: false },
      }));
      persistTabGroups();
    }
    if (
      entering &&
      entering.page !== "settings" &&
      spaceSelections()[entering.spaceId] !== id
    ) {
      spaceSelections.update((current) => ({
        ...current,
        [entering.spaceId]: id,
      }));
      persist("surffish.spaceselections", spaceSelections());
    }
    // Waking a slept tab remounts its page; the active tab never sleeps.
    updateTab(id, { sleeping: false, lastActiveAt: Date.now() });
    // A crashed tab selected again is auto-reloaded — capped so a page that
    // crashes on load cannot loop (tab-crash.ts). A crashed tab woken from
    // sleep reloads on its own through the remount, so it only clears.
    if (entering?.crashed && !entering.sleeping) {
      const record = crashRecords()[entering.id] ?? emptyCrashRecord();
      const now = Date.now();
      if (canAutoReload(record, now)) {
        crashRecords.update((current) => ({
          ...current,
          [entering.id]: recordAutoReload(record, now),
        }));
        updateTab(entering.id, { crashed: false });
        tabRefs.get(entering.id)?.command("reload");
      }
      // Over the cap: the crash screen stays, now saying the frame stopped
      // retrying on its own.
    }
    cancelAddress();
  };
  // The strips show the active space's tabs (minus popped-out ones and
  // hidden prerenders, which stay mounted but unseen).
  const visibleTabs = (): Tab[] =>
    tabs().filter(
      (tab) => tab.spaceId === activeSpaceId() && !tab.mini && !tab.prerender,
    );
  const switchSpace = (id: number) => {
    if (!spaces().some((space) => space.id === id)) return;
    activeSpaceId.set(id);
    persist("surffish.space", id);
    const own = tabs().filter((tab) => tab.spaceId === id);
    const remembered = spaceSelections()[id];
    const rememberedTab = own.find((tab) => tab.id === remembered);
    if (rememberedTab) {
      selectTab(rememberedTab.id);
    } else if (own.length > 0) {
      selectTab(own[own.length - 1].id);
    } else {
      // An empty space opens with a new tab.
      addTabPage();
    }
  };
  const newSpace = () => {
    const space = { id: nextSpaceId, name: `Space ${nextSpaceId}` };
    nextSpaceId += 1;
    spaces.update((current) => [...current, space]);
    persist("surffish.spaces", spaces());
    switchSpace(space.id);
  };
  const renameSpace = (id: number, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    spaces.update((current) =>
      current.map((space) =>
        space.id === id ? { ...space, name: trimmed } : space,
      ),
    );
    persist("surffish.spaces", spaces());
  };
  const deleteSpace = (id: number) => {
    if (spaces().length <= 1) return;
    const fallback = spaces().find((space) => space.id !== id);
    if (!fallback) return;
    for (const tab of tabs()) {
      if (tab.spaceId === id) updateTab(tab.id, { spaceId: fallback.id });
    }
    spaces.update((current) => current.filter((space) => space.id !== id));
    persist("surffish.spaces", spaces());
    if (activeSpaceId() === id) switchSpace(fallback.id);
  };
  // Mini windows: a tab pops out of the strip into a small window of its
  // own. It keeps its place in the tab list, flagged `mini`, until the
  // window closes and hands it back. The page area mounts every tab but
  // the popped-out ones (the mini window mounts its own).
  // Wait for native routing to settle before mounting restored web views.
  const pageTabs = (): Tab[] =>
    tabs().filter(
      (tab) =>
        !tab.mini &&
        tab.page !== "settings" &&
        (tab.page !== "web" || !awaitingStartupProxy()),
    );
  const miniWindowRefs = new Map<number, WindowRef>();
  const miniWindowBody = (id: number): JSX.Element => {
    const tab = () => tabs().find((entry) => entry.id === id);
    return (
      <View
        style={{
          flex: 1,
          flexDirection: "column",
          backgroundColor: pal().frame,
          opacity: miniOpacity(),
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 8,
            ...glassSurface(0, false),
          }}
        >
          <Text
            style={{
              flex: 1,
              numberOfLines: 1,
              fontSize: 12,
              color: pal().ink,
            }}
          >
            {tab()?.title || tab()?.url || "Mini window"}
          </Text>
          <FrameButton
            compact
            glyph="⏎"
            icon="return"
            testID="mini-return"
            label="Return to browser"
            onPress={() => miniWindowRefs.get(id)?.close()}
          />
          <FrameButton
            compact
            glyph="×"
            icon="xmark"
            testID="mini-close"
            label="Close this tab"
            onPress={() => {
              closeTab(id);
              miniWindowRefs.get(id)?.close();
            }}
          />
        </View>
        {tab()?.page === "newtab" ? (
          <View style={{ flex: 1, position: "relative" }}>
            <NewTabView
              onSettings={() => openSettings("appearance")}
              bookmarks={bookmarks()}
              recent={history()}
              favicons={faviconMapOf(tabs())}
              onOpen={(url) => openInTab(id, url)}
              onOpenNewTab={(url) => addTab(url)}
            />
          </View>
        ) : (
          <View style={{ flex: 1, position: "relative" }}>
            <TabWeb
              testID={`mini-page-${id}`}
              initial={
                tab()?.page === "web"
                  ? {
                      ...(tab()?.initial ?? { url: "" }),
                      url: tab()?.url ?? "",
                    }
                  : (tab()?.initial ?? { url: "" })
              }
              active={true}
              style={{ flex: 1, width: "100%", height: "100%" }}
              onNavigation={(navigation) => {
                const url = upgradeNavigation(id, navigation.url);
                updateTab(id, { ...navigation, url });
                resolveTabVolume(id, url);
                const miniTab = tabs().find((entry) => entry.id === id);
                if (
                  !navigation.loading &&
                  !miniTab?.private &&
                  !miniTab?.prerender
                )
                  recordHistory(url, navigation.title);
                if (!navigation.loading)
                  recordNetwork({
                    url,
                    title: navigation.title ?? "",
                    status: "loaded",
                    at: Date.now(),
                  });
                // A navigation commits into a fresh page: any crash ends.
                // (The wake snapshot waits for the tab's return to the
                // browser — the mini window's web view takes no commands.)
                if (navigation.loading) {
                  clearCrashed(id);
                  clearScreenShareAsk(id);
                  updateTab(id, { screenShare: false });
                }
              }}
              onFavicon={(event) => {
                updateTab(id, { favicon: event.url || undefined });
                if (event.url)
                  rememberFavicon(
                    tabs().find((t) => t.id === id)?.url ?? "",
                    event.url,
                  );
              }}
              onOpenTab={(event) => {
                // Glance applies from the mini window too: the sheet
                // floats over the main window's page.
                if (glanceEnabled() && glanceTarget() === null) {
                  glanceTarget.set({
                    url: event.url,
                    request: event.request,
                  });
                  return;
                }
                addTab(event.url, false, event.request);
              }}
              onOpenExtensionPage={(event) => addTab(event.url)}
              onDownload={(item) => recordDownload(item)}
              onDownloadProgress={(event) =>
                recordDownloadProgress(event.id, event.progress)
              }
              onFailed={(event) => {
                failTab(id, event.url, event.message);
                recordNetwork({
                  url: event.url,
                  title: "",
                  status: "failed",
                  at: Date.now(),
                  error: event.message,
                });
              }}
              onCrashed={() => crashTab(id)}
              onWakeState={(event) => {
                const state = parseWakeState(event.state, event.url);
                if (state) updateTab(id, { wakeState: state });
              }}
              onBitmap={(event) =>
                tabBitmaps.update((current) => ({
                  ...current,
                  [id]: event.data,
                }))
              }
              onAudio={(event) => updateTab(id, { audio: event.playing })}
              onProgress={(event) =>
                updateTab(id, { progress: event.progress })
              }
              onPermission={(event) => queuePermission(id, event)}
              onScreenShare={(event) => handleScreenShare(id, event)}
              onHistory={(event) =>
                backForward.update((current) => ({
                  ...current,
                  [id]: event,
                }))
              }
              onPageDigest={(event) =>
                recordDigest(tab()?.url ?? "", event.digest)
              }
              onSelectionText={(event) => {
                selectionWaiters.get(tab()?.id ?? -1)?.(event.text);
              }}
              onExternalLink={(event) => handleExternalLink(id, event.url)}
              onFullscreen={(event) => setPageFullscreen(id, event.entering)}
              onSwipe={(event) => handleSwipe(id, event)}
            />
            <SwipeHintBadge tabId={id} />
          </View>
        )}
      </View>
    );
  };
  const openMiniWindow = (id: number) => {
    const windowId = `mini-${id}`;
    const existing = Window.get(windowId);
    if (existing) {
      existing.focus();
      return;
    }
    const win = Window.open(() => miniWindowBody(id), {
      id: windowId,
      title: tabs().find((entry) => entry.id === id)?.title || "Mini window",
      defaultSize: { width: 460, height: 620 },
      defaultPosition: "center",
      restoreBounds: true,
    });
    miniWindowRefs.set(id, win);
    win.on("close", () => {
      miniWindowRefs.delete(id);
      // The tab whose window closed returns to the strip.
      if (tabs().some((entry) => entry.id === id && entry.mini)) {
        updateTab(id, { mini: false, sleeping: false });
        selectTab(id);
      }
    });
  };
  const popOutTab = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab || tab.mini || tab.page === "settings") return;
    // Wake snapshot: the popped-out tab's page area unmounts (the mini
    // window mounts its own), so capture what it holds while it still does.
    // The mini window's own browsing does not re-snapshot — a documented
    // shallowness.
    if (tab.page === "web") tabRefs.get(id)?.command("captureState");
    updateTab(id, { mini: true, sleeping: false });
    if (splitWith() === id) splitWith.set(null);
    if (activeId() === id) {
      const rest = visibleTabs();
      if (rest.length > 0) selectTab(rest[rest.length - 1].id);
    }
    openMiniWindow(id);
  };
  // The mini shortcut: focus an open mini window, or open a fresh one
  // on the default page when none is open.
  const toggleMiniWindow = () => {
    const openId = tabs().find(
      (entry) => entry.mini && miniWindowRefs.has(entry.id),
    )?.id;
    if (openId !== undefined) {
      miniWindowRefs.get(openId)?.focus();
      return;
    }
    openMiniWindowWithDefault();
  };
  // A fresh mini window opens the configured default page (or the home
  // page when none is set) instead of popping out the current tab.
  const openMiniWindowWithDefault = () => {
    const url = miniDefaultUrl().trim();
    if (!url) {
      // Empty default: pop out the current tab instead; with no web
      // tab to pop, a fresh mini opens a New Tab page.
      const active = activeTab();
      if (active && active.page === "web" && !active.mini) {
        popOutTab(active.id);
        return;
      }
      const tab = newTab("", undefined, false, "newtab");
      tabs.update((current) => [...current, tab]);
      updateTab(tab.id, { mini: true, sleeping: false });
      openMiniWindow(tab.id);
      return;
    }
    const tab = newTab(rewriteNavigationUrl(url), undefined, false, "web");
    tabs.update((current) => [...current, tab]);
    updateTab(tab.id, { mini: true, sleeping: false });
    openMiniWindow(tab.id);
  };
  const addTab = (
    url = HOME,
    isPrivate = false,
    request?: number,
    pinned = false,
  ) => {
    const tab = newTab(
      rewriteNavigationUrl(url),
      request,
      isPrivate,
      "web",
      pinned,
    );
    tabs.update((current) => [...current, tab]);
    selectTab(tab.id);
  };
  const browseStore = (store: Store) => addTab(STORE_URLS[store]);
  const addTabPage = () => {
    if (newTabPage() === "bonjourr") {
      addTab("https://online.bonjourr.fr/");
      return;
    }
    if (newTabPage() === "search") {
      addTab(SEARCH_URLS[searchEngine()](""));
      return;
    }
    const tab = newTab("", undefined, false, "newtab");
    tabs.update((current) => [...current, tab]);
    selectTab(tab.id);
  };
  const togglePinTab = () => {
    const tab = activeTab();
    if (tab) updateTab(tab.id, { pinned: !tab.pinned });
  };
  const moveTab = (draggedId: number, targetId: number) => {
    if (draggedId === targetId) return;
    tabs.update((current) => {
      const from = current.findIndex((tab) => tab.id === draggedId);
      const to = current.findIndex((tab) => tab.id === targetId);
      if (from < 0 || to < 0) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };
  const nextGroupColor = (): string => {
    const used = new Set(
      Object.values(tabGroups()).map((group) => group.color),
    );
    return (
      TAB_GROUP_COLORS.find((entry) => !used.has(entry.color))?.color ??
      TAB_GROUP_COLORS[0].color
    );
  };
  const createTabGroup = (color: string): TabGroup => {
    const group: TabGroup = {
      id: `group-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      name: "",
      color,
      collapsed: false,
    };
    tabGroups.update((current) => ({ ...current, [group.id]: group }));
    persistTabGroups();
    return group;
  };
  /** Colour a tab: pinned tabs are never grouped. Colouring joins a
   *  new group of that colour; null drops the tab out of its group. */
  const setTabGroupColor = (tabId: number, color: string | null) => {
    const tab = tabs().find((entry) => entry.id === tabId);
    if (!tab || tab.pinned) return;
    if (!color) {
      updateTab(tabId, { groupColor: undefined, groupId: undefined });
      return;
    }
    if (tab.groupId && tabGroups()[tab.groupId]?.color === color) return;
    const group = createTabGroup(color);
    updateTab(tabId, { groupColor: color, groupId: group.id });
  };
  const toggleGroupCollapsed = (groupId: string) => {
    const group = tabGroups()[groupId];
    if (!group) return;
    tabGroups.update((current) => ({
      ...current,
      [groupId]: { ...group, collapsed: !group.collapsed },
    }));
    persistTabGroups();
  };
  /** Recolour a whole group, or ungroup it (null). */
  const setGroupColorAll = (groupId: string, color: string | null) => {
    const group = tabGroups()[groupId];
    if (!group) return;
    if (!color) {
      ungroup(groupId);
      return;
    }
    tabGroups.update((current) => ({
      ...current,
      [groupId]: { ...group, color },
    }));
    persistTabGroups();
    for (const tab of tabs()) {
      if (tab.groupId === groupId)
        updateTab(tab.id, { groupColor: color, groupId });
    }
  };
  const ungroup = (groupId: string) => {
    tabGroups.update((current) => {
      const next = { ...current };
      delete next[groupId];
      return next;
    });
    persistTabGroups();
    for (const tab of tabs()) {
      if (tab.groupId === groupId)
        updateTab(tab.id, { groupColor: undefined, groupId: undefined });
    }
  };
  // Multi-select (Cmd-click toggles, Shift-click takes a range, plain
  // click clears and opens) — the panel's selection bar groups the set.
  const selectedTabIds = signal<number[]>([]);
  const selectionAnchor = signal<number | null>(null);
  const clickTab = (
    id: number,
    event?: { modifiers: { platform: boolean; shift: boolean } },
  ) => {
    const order = orderedTabsOf(visibleTabs()).map((tab) => tab.id);
    if (!order.includes(id)) return;
    const mods = event?.modifiers;
    if (!mods?.platform && !mods?.shift) {
      selectedTabIds.set([]);
      selectTab(id);
      return;
    }
    const base =
      selectedTabIds().length > 0
        ? selectedTabIds()
        : order.includes(activeId())
          ? [activeId()]
          : [];
    if (mods.shift) {
      const anchor =
        selectionAnchor() !== null && order.includes(selectionAnchor()!)
          ? selectionAnchor()!
          : activeId();
      const from = order.indexOf(anchor);
      const to = order.indexOf(id);
      const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
      const next = mods.platform
        ? order.filter((tabId) => base.includes(tabId) || range.includes(tabId))
        : range;
      selectedTabIds.set(next.length > 1 ? next : []);
      selectionAnchor.set(anchor);
      return;
    }
    const next = new Set(base);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedTabIds.set(
      next.size > 1 ? order.filter((tabId) => next.has(tabId)) : [],
    );
    selectionAnchor.set(id);
  };
  /** Group a selection under one new group (or drop them all out). */
  const setTabGroupColors = (ids: number[], color: string | null) => {
    const targets = tabs().filter((tab) => ids.includes(tab.id) && !tab.pinned);
    if (targets.length === 0) return;
    if (!color) {
      for (const tab of targets)
        updateTab(tab.id, { groupColor: undefined, groupId: undefined });
      return;
    }
    const group = createTabGroup(color);
    for (const tab of targets)
      updateTab(tab.id, { groupColor: color, groupId: group.id });
  };
  const splitActive = (): boolean => splitWith() !== null;
  /** Every pane of a split shares one group (Electron's rule): the
   *  partner takes the active tab's group, if any. */
  const unifySplitGroup = (partnerId: number) => {
    const active = activeTab();
    const partner = tabs().find((tab) => tab.id === partnerId);
    if (!active || !partner || partner.pinned) return;
    if (active.groupId && partner.groupId !== active.groupId) {
      updateTab(partnerId, {
        groupColor: active.groupColor,
        groupId: active.groupId,
      });
    } else if (!active.groupId && partner.groupId) {
      updateTab(partnerId, { groupColor: undefined, groupId: undefined });
    }
  };
  // Swap the two panes: the partner becomes the primary (active) tab
  // and the old primary takes the side slot.
  const swapSplitPanes = () => {
    const partner = splitWith();
    if (partner !== null) selectTab(partner);
  };
  const toggleSplitView = () => {
    if (settingsOpen()) return;
    if (splitWith() !== null) {
      splitWith.set(null);
      return;
    }
    const list = visibleTabs().filter((tab) => tab.page !== "settings");
    if (list.length < 2) return;
    const activeIndex = list.findIndex((tab) => tab.id === activeId());
    const partner = list[(activeIndex + 1) % list.length];
    splitWith.set(partner ? partner.id : null);
    if (partner) unifySplitGroup(partner.id);
  };
  const splitWithTab = (id: number) => {
    if (id === activeId() || id === settingsId || settingsOpen()) return;
    splitWith.set(id);
    unifySplitGroup(id);
  };
  const openOverview = () => {
    overviewQuery.set("");
    overviewOpen.set(true);
  };
  const overviewMatches = (): Tab[] => {
    const needle = overviewQuery().trim().toLowerCase();
    const list = tabs();
    if (!needle) return list;
    return list.filter((tab) =>
      `${tab.title} ${tab.url}`.toLowerCase().includes(needle),
    );
  };
  const closeTab = (id: number) => {
    const current = tabs();
    const index = current.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const closing = current[index];
    const remaining = current.filter((tab) => tab.id !== id);
    if (remaining.length === 0) remaining.push(newTab());
    tabRefs.delete(id);
    closedTabs.update((stack) =>
      closing.private || closing.page === "settings"
        ? stack
        : [closing, ...stack].slice(0, REOPEN_LIMIT),
    );
    tabs.set(remaining);
    if (activeId() === id) {
      const opener =
        closing.page === "settings"
          ? remaining.find(
              (tab) =>
                tab.id === settingsOpener() &&
                !tab.mini &&
                tab.spaceId === activeSpaceId(),
            )
          : undefined;
      selectTab(
        opener?.id ?? remaining[Math.min(index, remaining.length - 1)].id,
      );
    }
    if (closing.page === "settings") settingsJump.set(null);
  };
  const reopenClosedTab = () => {
    const stack = closedTabs();
    if (stack.length === 0) return;
    const [restored, ...rest] = stack;
    closedTabs.set(rest);
    addTab(
      restored.url,
      restored.private,
      restored.initial.request,
      restored.pinned,
    );
  };
  const archiveTab = (id: number) => {
    const current = tabs();
    const index = current.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const archived = current[index];
    const page = archived.page;
    if (page === "settings") return closeTab(id);
    const remaining = current.filter((tab) => tab.id !== id);
    if (remaining.length === 0) remaining.push(newTab());
    tabRefs.delete(id);
    // A private tab closes without entering the persisted archive.
    if (!archived.private) {
      archivedTabs.update((stack) => {
        const next = [
          {
            url: archived.url,
            title: archived.title,
            page,
            private: archived.private,
            pinned: archived.pinned,
            spaceId: archived.spaceId,
            groupColor: archived.groupColor,
            wakeState: archived.wakeState,
          },
          ...stack,
        ].slice(0, 500);
        persist("surffish.archived", next);
        return next;
      });
    }
    tabs.set(remaining);
    if (activeId() === id) {
      selectTab(remaining[Math.min(index, remaining.length - 1)].id);
    }
  };
  const restoreArchived = (url: string) => {
    const stack = archivedTabs();
    const index = stack.findIndex((entry) => entry.url === url);
    if (index < 0) return;
    const entry = stack[index];
    if (!entry) return;
    const rest = stack.filter((_, position) => position !== index);
    archivedTabs.set(rest);
    persist("surffish.archived", rest);
    if (entry.page === "newtab") {
      addTabPage();
    } else {
      const tab = newTab(
        entry.url,
        undefined,
        entry.private,
        "web",
        entry.pinned,
      );
      if (entry.spaceId !== undefined && entry.spaceId !== activeSpaceId())
        tab.spaceId = entry.spaceId;
      if (entry.groupColor) tab.groupColor = entry.groupColor;
      if (entry.wakeState) tab.wakeState = entry.wakeState;
      tabs.update((current) => [...current, tab]);
      if (entry.spaceId !== undefined && entry.spaceId !== activeSpaceId())
        switchSpace(entry.spaceId);
      selectTab(tab.id);
      // Keep the archived title until the page's own navigation reports one.
      updateTab(tab.id, { title: entry.title });
    }
  };
  const duplicateTab = () => {
    const tab = activeTab();
    if (tab?.page === "settings") return;
    if (tab) addTab(tab.url, tab.private, tab.initial.request, tab.pinned);
  };
  // Per-tab variants of the active-tab actions, for the tab right-click
  // menu: they act on the row that was right-clicked, not the active tab.
  const duplicateTabById = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab) return;
    if (tab.page === "settings") return openSettings();
    if (tab.page === "newtab") {
      addTabPage();
      return;
    }
    addTab(tab.url, tab.private, tab.initial.request, tab.pinned);
  };
  const pinTabById = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (tab) updateTab(id, { pinned: !tab.pinned });
  };
  const reloadTabById = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab) return;
    // A sleeping tab has no mounted page: waking it reloads it.
    if (tab.sleeping) {
      updateTab(id, { sleeping: false, lastActiveAt: Date.now() });
      return;
    }
    tabRefs.get(id)?.command("reload");
  };
  const bookmarkTabById = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab || !/^https?:/.test(tab.url)) return;
    const url = cleanLinkUrl(tab.url);
    bookmarks.update((current) =>
      current.some((entry) => entry.url === url)
        ? current.filter((entry) => entry.url !== url)
        : [...current, { url, title: tab.title || url, pinned: false }],
    );
    persist("surffish.bookmarks", bookmarks());
  };
  const copyTabUrl = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (tab && tab.url)
      void Clipboard.writeText(tab.url).catch(() => undefined);
  };
  const closeOtherTabs = (id: number) => {
    const target = tabs().find((entry) => entry.id === id);
    if (!target) return;
    const remaining = tabs().filter(
      (entry) =>
        entry.id === id || entry.spaceId !== target.spaceId || entry.mini,
    );
    const closed = tabs().filter((entry) => !remaining.includes(entry));
    for (const tab of closed) {
      tabRefs.delete(tab.id);
      if (!tab.private && tab.page !== "settings") {
        closedTabs.update((stack) => [tab, ...stack].slice(0, REOPEN_LIMIT));
      }
    }
    tabs.set(remaining);
    selectTab(id);
  };

  const toggleShelfOpen = () => shelfOpenSig.set(!shelfOpenSig());
  const enterShelf = () => {
    if (shelfHideTimer) {
      clearTimeout(shelfHideTimer);
      shelfHideTimer = undefined;
    }
    shelfHoverSig.set(true);
  };
  const leaveShelf = () => {
    if (shelfHideTimer) clearTimeout(shelfHideTimer);
    shelfHideTimer = setTimeout(() => {
      shelfHoverSig.set(false);
      shelfHideTimer = undefined;
    }, SHELF_GRACE_MS);
  };
  // A toolbar button that opens a shelf segment (the near-miss buttons):
  // select the segment and pin the shelf open, as the palette's entries do.
  const openShelfPanel = (panel: ShelfPanel) => {
    shelfPanel.set(panel);
    shelfOpenSig.set(true);
  };

  // ---- toolbar buttons (Electron's toolbar customization) -----------------
  //
  // The spec factory reads live state; the toolbar calls it per button, so
  // each button's own scope tracks what it draws. Right-clicking a button
  // offers the layout's own items (hide/show, move) — Electron pins by
  // right-click and reorders by dragging; the band has no drag, so the menu
  // and Settings → Toolbar carry the moves.
  const toolbarButtonMenu =
    (id: ToolbarButtonId) =>
    (event: { pagePosition: { x: number; y: number } }) => {
      const layout = toolbarLayout();
      const def = TOOLBAR_BUTTONS[id];
      const order = layout[def.side];
      const index = order.indexOf(id);
      const items: MenuItem[] = [
        {
          label: layout.hidden.includes(id)
            ? `Show ${def.label}`
            : `Hide ${def.label}`,
          onSelect: () => toggleToolbarButtonHidden(id),
        },
        {
          label: "Move left",
          disabled: index <= 0,
          onSelect: () => shiftToolbarButton(def.side, id, -1),
        },
        {
          label: "Move right",
          disabled: index >= order.length - 1,
          onSelect: () => shiftToolbarButton(def.side, id, 1),
        },
      ];
      void Menu.popup(items, event.pagePosition);
    };
  const toolbarSpecs = (): Record<ToolbarButtonId, ToolbarButtonSpec> => {
    const loading = !!activeTab()?.loading;
    const readerOn = !!readerTabs()[activeId()];
    const speechOn = !!speechTabs()[activeId()];
    const siteBlocked = siteAdBlocked(activeTab()?.url ?? "");
    const split = splitActive();
    const mutedNow = !!mutedTabs()[activeId()];
    return {
      back: {
        label: "Back",
        glyph: "‹",
        icon: "chevron.backward",
        testID: "toolbar-back",
        disabled: !activeTab()?.canGoBack,
        onPress: () => command("back"),
        onContextMenu: (event) => openHistoryMenu("back", event),
      },
      forward: {
        label: "Forward",
        glyph: "›",
        icon: "chevron.forward",
        testID: "toolbar-forward",
        disabled: !activeTab()?.canGoForward,
        onPress: () => command("forward"),
        onContextMenu: (event) => openHistoryMenu("forward", event),
      },
      reload: {
        label: loading ? "Stop loading" : "Reload",
        glyph: loading ? "×" : "⟳",
        icon: loading ? "xmark" : "arrow.clockwise",
        testID: "toolbar-reload",
        onPress: () => command(loading ? "stop" : "reload"),
        onContextMenu: toolbarButtonMenu("reload"),
      },
      home: {
        label: "Home",
        glyph: "⌂",
        icon: "house",
        testID: "toolbar-home",
        onPress: () => navigateTo(homepage()),
        onContextMenu: toolbarButtonMenu("home"),
      },
      reader: {
        label: readerOn ? "Turn off reader mode" : "Turn on reader mode",
        glyph: "📖",
        icon: "book",
        testID: "toolbar-reader",
        selected: readerOn,
        onPress: toggleReader,
        onContextMenu: toolbarButtonMenu("reader"),
      },
      speak: {
        label: speechOn ? "Stop reading aloud" : "Read aloud",
        glyph: "🔈",
        icon: "speaker.wave.2",
        testID: "toolbar-speak",
        selected: speechOn,
        onPress: () =>
          speechOn
            ? command("stopSpeak")
            : command("speak", { voice: speechVoice(), rate: speechRate() }),
        onContextMenu: toolbarButtonMenu("speak"),
      },
      screenshot: {
        label: "Screenshot",
        glyph: "📸",
        icon: "camera",
        testID: "toolbar-screenshot",
        onPress: () => command("screenshot"),
        onContextMenu: toolbarButtonMenu("screenshot"),
      },
      reading: {
        label: "Reading list",
        glyph: "📚",
        icon: "text.bookmarked",
        testID: "toolbar-reading",
        onPress: () => openShelfPanel("reading"),
        onContextMenu: toolbarButtonMenu("reading"),
      },
      adshield: {
        label: siteBlocked ? "Site ads blocked" : "Site ads allowed",
        glyph: "🛡",
        icon: "shield",
        testID: "site-ad-shield",
        selected: siteBlocked,
        onPress: toggleSiteAdBlocking,
        onContextMenu: toolbarButtonMenu("adshield"),
      },
      mute: {
        label: mutedNow ? "Unmute this tab" : "Mute this tab",
        glyph: mutedNow ? "🔇" : "🔉",
        icon: mutedNow ? "speaker.slash.fill" : "speaker.slash",
        testID: "toolbar-mute",
        selected: mutedNow,
        onPress: toggleMute,
        onContextMenu: toolbarButtonMenu("mute"),
      },
      history: {
        label: "History",
        glyph: "🕘",
        icon: "clock.arrow.circlepath",
        testID: "toolbar-history",
        onPress: () => openShelfPanel("history"),
        onContextMenu: toolbarButtonMenu("history"),
      },
      downloads: {
        label: "Downloads",
        glyph: "⬇",
        icon: "arrow.down.circle",
        testID: "toolbar-downloads",
        onPress: () => openShelfPanel("downloads"),
        onContextMenu: toolbarButtonMenu("downloads"),
      },
      shelf: {
        label: "Toggle shelf",
        glyph: "❏",
        icon: "sidebar.right",
        testID: "shelf-toggle",
        selected: shelfOpenSig(),
        onPress: toggleShelfOpen,
        onMouseEnter: enterShelf,
        onMouseLeave: leaveShelf,
        onContextMenu: toolbarButtonMenu("shelf"),
      },
      split: {
        label: split ? "Close split view" : "Open split view",
        glyph: "⇋",
        icon: "rectangle.split.2x1",
        testID: "split-toggle",
        selected: split,
        onPress: toggleSplitView,
        onContextMenu: toolbarButtonMenu("split"),
      },
      settings: {
        label: "Settings",
        glyph: "⚙",
        icon: "gearshape",
        testID: "toolbar-settings",
        selected: settingsOpen(),
        onPress: () => openSettings(),
        onContextMenu: toolbarButtonMenu("settings"),
      },
    };
  };
  /** A hidden button's `auto` placement: on the band while it matters. */
  const isContextuallyVisible = (id: ToolbarButtonId): boolean => {
    if (TOOLBAR_BUTTONS[id].contextual === "downloads") {
      return (
        downloads().some((entry) => entry.state === "downloading") ||
        Date.now() - lastDownloadFinishedAt() < 60_000
      );
    }
    if (TOOLBAR_BUTTONS[id].contextual === "audio") {
      return activeTab()?.audio === true;
    }
    return false;
  };
  /** The side's visible buttons, in the layout's order: hidden ones drop
   *  out (unless their `auto` placement is showing), and the web-only
   *  trio needs a web page. */
  const toolbarSideButtons = (side: "nav" | "actions"): ToolbarButtonId[] => {
    const layout = toolbarLayout();
    const web = activeTab()?.page === "web";
    return layout[side].filter(
      (id) =>
        (!layout.hidden.includes(id) || isContextuallyVisible(id)) &&
        (!TOOLBAR_BUTTONS[id].webOnly || web),
    );
  };
  /** One toolbar button, drawn from its spec. NSH tracks signal reads at
   *  JSX-expression granularity, so every attribute asks the spec factory
   *  again: each expression becomes its own binding and the button updates
   *  when any of the state it reads changes. */
  const moveToolbarButton = (
    side: "nav" | "actions",
    dragged: ToolbarButtonId,
    target: ToolbarButtonId,
  ) => {
    if (dragged === target) return;
    const layout = toolbarLayout();
    const order = layout[side];
    const from = order.indexOf(dragged);
    const to = order.indexOf(target);
    if (from < 0 || to < 0) return;
    const next = [...order];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setToolbarLayoutState(
      side === "nav" ? { ...layout, nav: next } : { ...layout, actions: next },
    );
  };
  const toolbarButtonView = (
    id: () => ToolbarButtonId,
    side: "nav" | "actions",
  ): JSX.Element => {
    const spec = (): ToolbarButtonSpec => toolbarSpecs()[id()];
    return (
      <FrameButton
        label={spec().label}
        glyph={spec().glyph}
        icon={spec().icon}
        testID={spec().testID}
        selected={spec().selected}
        disabled={spec().disabled}
        size={toolbarButtonSize()}
        quiet
        dragValue={{ side, id: id() }}
        onDrop={(event) => {
          const value = event.value as {
            side: string;
            id: ToolbarButtonId;
          } | null;
          if (value?.side === side) moveToolbarButton(side, value.id, id());
        }}
        onPress={spec().onPress}
        onMouseEnter={spec().onMouseEnter}
        onMouseLeave={spec().onMouseLeave}
        onContextMenu={spec().onContextMenu}
      />
    );
  };

  // The vertical-tabs rail: an always-visible icon column whose panel
  // slides out on hover (with a grace period) or stays with its pin.
  const railHover = signal(false);
  // 0 = collapsed to the icon rail, 1 = panel fully open. The lane, panel
  // and page all interpolate off this, eased on a 16ms interval like the
  // toolbar's slide, so opening and closing glide instead of snapping.
  const railProgress = signal(0);
  // The last target requested. The availability effect below re-runs
  // whenever railProgress moves (it reads the progress through this
  // function's `from`), so an already-running slide toward the same
  // target must not restart from the current value — that would creep
  // forever without settling.
  let railAnimGoal: boolean | undefined;
  const animateRailTo = (open: boolean) => {
    if (open === railAnimGoal) return;
    railAnimGoal = open;
    if (railAnimTimer !== undefined) clearInterval(railAnimTimer);
    const from = railProgress();
    const to = open ? 1 : 0;
    const started = Date.now();
    const duration = 380;
    railAnimTimer = setInterval(() => {
      const t = Math.min(1, (Date.now() - started) / duration);
      // Ease in and out: a slow, even slide with a gentle settle.
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      railProgress.set(from + (to - from) * eased);
      if (t >= 1 && railAnimTimer !== undefined) {
        clearInterval(railAnimTimer);
        railAnimTimer = undefined;
        railProgress.set(to);
      }
    }, 16);
  };
  const railArchiveOpen = signal(false);
  const railOpen = (): boolean => railHover() || railPinned();
  // Page fullscreen (page-fullscreen.ts's chrome half): an expanded page's
  // video overlaps the frame's floating overlays and steals their clicks,
  // so the rail and the shelf step aside while the active page is
  // fullscreen — Electron collapses its sidebar the same way. The toolbar
  // stays, as Electron's does for an in-page expanded video.
  const pageFullscreen = (): boolean => !!fullscreenTabs()[activeId()];
  const setPageFullscreen = (id: number, entering: boolean) => {
    fullscreenTabs.update((current) =>
      !!current[id] === entering ? current : { ...current, [id]: entering },
    );
  };
  const railAvailable = (): boolean => !pageFullscreen();
  const railVisible = (): boolean => railOpen() && railAvailable();
  // Slide the panel as fullscreen, pin or hover state changes.
  effect(() => {
    animateRailTo(railVisible());
  });
  // The interpolated lane width: RAIL_WIDTH collapsed, the panel's width
  // fully open. The lane itself and every docked bar use this, so they
  // all slide together. Page fullscreen keeps just the frame inset.
  const railLaneWidth = (): number =>
    railAvailable()
      ? RAIL_WIDTH + (railPanelWidth() - RAIL_WIDTH) * railProgress()
      : FRAME_INSET;
  // The page (and the bars above it) dock against the lane: the left
  // lane is a sibling in the row below the band, so the page resizes as
  // the panel opens.
  const pageLeft = (): number => railLaneWidth();
  const frameWidth = signal(1100);
  // The address pill is centred in the band, so its width and the
  // suggestions' geometry follow frameWidth and the pill's own width.
  const addressPillWidth = (): number =>
    200 +
    (Math.min(560, Math.max(200, frameWidth() - 460)) - 200) *
      toolbarProgress();
  // The pill keeps its filled, bordered look at the static midpoint
  // progress; focus or typing (⌘L) just selects its contents.
  // Fit the layout's buttons around the address lane; excess buttons
  // move into the overflow menu. The address pill itself is centred in
  // the band (see addressPillWidth), so this only sizes the clusters.
  const toolbarGeometry = () => {
    const nav = toolbarSideButtons("nav");
    const actions = toolbarSideButtons("actions");
    const available =
      frameWidth() - WINDOW_CONTROLS_WIDTH - FRAME_INSET - 2 * TOOLBAR_GAP;
    const slots = Math.max(
      1,
      Math.floor((available - ADDRESS_MIN_WIDTH) / TOOLBAR_BUTTON_SIZE),
    );
    const direct = nav.length + actions.length > slots ? slots - 1 : slots;
    const visibleNav = nav.slice(0, direct);
    const visibleActions = actions.slice(
      0,
      Math.max(0, direct - visibleNav.length),
    );
    return {
      nav: visibleNav,
      actions: visibleActions,
      overflow: [
        ...nav.slice(visibleNav.length),
        ...actions.slice(visibleActions.length),
      ],
    };
  };
  /** Run an extension's toolbar action (its popup). Direct module
   *  call, so it works from the New Tab page. Popups anchor to a real
   *  WKWebView, so on a fresh launch with no web tab yet, materialize
   *  a blank web tab first and dispatch once it has mounted. */
  const extensionButtons = new Map<string, ViewRef>();
  let extensionsMenuButton: ViewRef | undefined;
  let extensionActionPending = false;
  const performExtensionAction = (
    identifier: string,
    quickUnlock?: (x: number, y: number) => Promise<void>,
  ) => {
    if (!extensionInfos().some((info) => info.identifier === identifier)) {
      return;
    }
    if (extensionActionPending) return;
    const dispatch = async () => {
      const button = extensionButtons.get(identifier);
      const anchor =
        (await button?.measure()) ?? (await extensionsMenuButton?.measure());
      const x = anchor
        ? anchor.pagePosition.x + anchor.bounds.size.width / 2
        : -1;
      const y = anchor ? anchor.pagePosition.y + anchor.bounds.size.height : -1;
      if (quickUnlock) return quickUnlock(x, y);
      const perform = () => WebExtensions.performAction(identifier, x, y);
      await perform().catch(() => perform().catch(() => undefined));
    };
    // Dispatch directly only when the ACTIVE tab is a web tab. A
    // background web tab is display:none and cannot anchor a popup
    // (native present_popup refuses host/background anchors), so on
    // a New Tab page always materialize a fresh blank web tab first.
    const active = activeTab();
    if (active?.page === "web" && !active.mini) {
      dispatch();
      return;
    }
    extensionActionPending = true;
    const before = new Set(tabs().map((tab) => tab.id));
    addTab("about:blank");
    const freshId = tabs().find(
      (tab) => tab.page === "web" && !tab.mini && !before.has(tab.id),
    )?.id;
    // Dispatch only once the new TabWeb is mounted (its ref is set on
    // mount, before/at native page creation); a fixed 400 ms raced the
    // mount on slower real clicks and the popup anchored to nothing.
    const deadline = Date.now() + 3000;
    const attempt = () => {
      if (freshId === undefined || tabRefs.has(freshId)) {
        extensionActionPending = false;
        dispatch();
        return;
      }
      if (Date.now() >= deadline) {
        extensionActionPending = false;
        dispatch();
        return;
      }
      setTimeout(attempt, 50);
    };
    setTimeout(attempt, 50);
  };
  const manageExtensions = () => {
    openSettings("extensions");
  };
  const openExtension = (info: ExtensionInfo) => {
    if (info.has_popup) performExtensionAction(info.identifier);
    else if (info.has_options_page)
      command("extensionOptions", { identifier: info.identifier });
  };
  const extensionOverflowMenu = () => {
    const active = extensionInfos();
    const available = extensionUpdates().filter(
      (update) => update.updateAvailable && update.latest,
    );
    const items: MenuItem[] = [
      { label: `Extensions · ${active.length} active`, disabled: true },
    ];
    if (available.length > 0) {
      for (const update of available) {
        items.push({
          label: `${update.identifier === BRAMBLE_ID ? "Bramble" : update.name} ${update.latest} available`,
          symbol: "arrow.down.circle",
          onSelect: manageExtensions,
        });
      }
      items.push({ type: "separator" });
    }
    for (const info of active) {
      items.push({
        label: info.name,
        disabled: !info.has_popup && !info.has_options_page,
        onSelect: () => openExtension(info),
      });
    }
    const actions = active.filter(
      (info) => info.has_popup || info.has_options_page,
    );
    if (actions.length)
      items.push({ type: "separator" }, ...actions.map(pinItem));
    items.push(
      { type: "separator" },
      {
        label: STORES.firefox,
        symbol: "arrow.up.right",
        onSelect: () => browseStore("firefox"),
      },
      {
        label: STORES.chrome,
        symbol: "arrow.up.right",
        onSelect: () => browseStore("chrome"),
      },
      {
        label: "Check for updates",
        onSelect: () => {
          manageExtensions();
          void checkExtensionUpdates();
        },
      },
      {
        label: "Manage extensions…",
        symbol: "gearshape",
        onSelect: manageExtensions,
      },
    );
    void Menu.popup(items);
  };
  const extensionButtonMenu = (
    info: ExtensionInfo,
    pagePosition: { x: number; y: number },
  ) => {
    const { identifier, name } = info;
    void Menu.popup(
      [
        pinItem(info),
        info.has_popup && {
          label: `Open ${name} popup`,
          onSelect: () => performExtensionAction(identifier),
        },
        info.has_options_page && {
          label: `Open ${name} options`,
          onSelect: () => command("extensionOptions", { identifier }),
        },
        {
          label: "Check for updates",
          onSelect: () => {
            manageExtensions();
            void checkExtensionUpdates();
          },
        },
        {
          label: "Manage extensions…",
          onSelect: manageExtensions,
        },
        {
          label: `Remove ${name}`,
          onSelect: () => {
            void removeExtension(identifier);
          },
        },
      ],
      pagePosition,
    );
  };
  const libraryCommands = {
    history: {
      shortcut: "mod+y",
      onSelect: () => openShelfPanel("history"),
    },
    downloads: {
      shortcut: "mod+shift+j",
      onSelect: () => openShelfPanel("downloads"),
    },
  };
  const openToolbarOverflow = () => {
    const specs = toolbarSpecs();
    const layout = toolbarLayout();
    const folded = toolbarGeometry().overflow;
    const items: MenuItem[] = [];
    const section = (rows: MenuItem[]) => {
      if (!rows.length) return;
      if (items.length) items.push({ type: "separator" });
      items.push(...rows);
    };
    const action = (id: ToolbarButtonId): MenuItem => ({
      label: specs[id].label,
      symbol: specs[id].icon,
      disabled: specs[id].disabled || (id === "split" && settingsOpen()),
      onSelect: specs[id].onPress,
    });
    const available = (id: ToolbarButtonId) =>
      folded.includes(id) ||
      (layout.hidden.includes(id) && !isContextuallyVisible(id));
    section([
      {
        label: "Bookmarks",
        symbol: "bookmark",
        onSelect: () => openShelfPanel("bookmarks"),
      },
      ...(["history", "downloads"] as const).filter(available).map((id) => ({
        label: specs[id].label,
        symbol: specs[id].icon,
        ...libraryCommands[id],
      })),
      ...(available("reading") ? [action("reading")] : []),
    ]);
    section(
      layout.nav
        .filter(
          (id) =>
            available(id) &&
            (!TOOLBAR_BUTTONS[id].webOnly || activeTab()?.page === "web"),
        )
        .map(action),
    );
    section(
      layout.actions
        .filter(
          (id) =>
            available(id) &&
            ["adshield", "mute", "shelf", "split"].includes(id),
        )
        .map(action),
    );
    section([
      {
        label: "Pin to toolbar",
        symbol: "pin",
        submenu: [...layout.nav, ...layout.actions].map((id) => ({
          label: TOOLBAR_BUTTONS[id].label,
          symbol: TOOLBAR_BUTTONS[id].icon,
          checked: !layout.hidden.includes(id),
          onSelect: () => toggleToolbarButtonHidden(id),
        })),
      },
      {
        label: "Customize toolbar…",
        symbol: "slider.horizontal.3",
        onSelect: () => openSettings("appearance"),
      },
      {
        label: "Settings",
        symbol: "gearshape",
        shortcut: "mod+,",
        onSelect: () => openSettings(),
      },
    ]);
    void Menu.popup(items);
  };
  const shelfVisible = (): boolean => shelfOpen() && !pageFullscreen();
  const enterRail = () => {
    if (railHideTimer) {
      clearTimeout(railHideTimer);
      railHideTimer = undefined;
    }
    railHover.set(true);
    animateRailTo(railAvailable());
  };
  const leaveRail = () => {
    if (railHideTimer) clearTimeout(railHideTimer);
    railHideTimer = setTimeout(() => {
      railHover.set(false);
      railHideTimer = undefined;
      // A pinned panel stays open; only an unpinned one slides away.
      if (!railPinned()) animateRailTo(false);
    }, SHELF_GRACE_MS);
  };
  const collapseRail = () => {
    if (railHideTimer) {
      clearTimeout(railHideTimer);
      railHideTimer = undefined;
    }
    railHover.set(false);
    setRailPinned(false);
    animateRailTo(false);
  };
  // Pin / unpin through the animation too: the target is whatever the
  // panel should show after the toggle (hover still holds it open when
  // unpinned mid-hover), gated on availability.
  const toggleRailPin = () => {
    const next = !railPinned();
    setRailPinned(next);
    animateRailTo((railHover() || next) && railAvailable());
  };

  const siteAdBlocked = (url: string): boolean =>
    blocking() && !adExceptions()[originOf(url)];
  const applySiteBlocking = (tabId: number, url: string) => {
    tabRefs.get(tabId)?.command("setSiteBlocking", {
      enabled: siteAdBlocked(url),
    });
  };
  const toggleSiteAdBlocking = () => {
    const url = activeTab()?.url ?? "";
    const origin = originOf(url);
    if (!origin) return;
    adExceptions.update((current) => {
      const next = { ...current, [origin]: !current[origin] };
      persist("surffish.adexceptions", next);
      return next;
    });
    applySiteBlocking(activeId(), url);
  };
  const setBlockingEnabled = (enabled: boolean) => {
    command("setBlocking", { enabled });
    blocking.set(enabled);
    persist("surffish.blocking", String(enabled));
    for (const tab of tabs()) applySiteBlocking(tab.id, tab.url);
  };

  // Forgetting a site (Settings → Cookies and site data) also drops the
  // frame's own records for it — its zoom, its ad-block exception and its
  // external-app choice — as Electron's Forget does, and puts its open
  // pages back on their defaults.
  const forgetSiteRecords = (host: string) => {
    const matches = (url: string): boolean => {
      const origin = originOf(url);
      if (!origin) return false;
      try {
        return new URL(origin).hostname.toLowerCase() === host;
      } catch {
        return false;
      }
    };
    const drop = <T,>(record: Record<string, T>): Record<string, T> =>
      Object.fromEntries(
        Object.entries(record).filter(([origin]) => {
          try {
            return new URL(origin).hostname.toLowerCase() !== host;
          } catch {
            return true;
          }
        }),
      );
    zoomByOrigin.update((current) => {
      const next = drop(current);
      persist("surffish.zoom", next);
      return next;
    });
    adExceptions.update((current) => {
      const next = drop(current);
      persist("surffish.adexceptions", next);
      return next;
    });
    externalApps.update((current) => {
      const next = drop(current);
      persist("surffish.externalapps", next);
      return next;
    });
    for (const tab of tabs()) {
      if (!matches(tab.url)) continue;
      applyZoom(tab.url);
      applySiteBlocking(tab.id, tab.url);
    }
  };

  // The site-data row's storage figure: ask the page behind Settings for
  // its own navigator.storage.estimate, as Electron does for the page it
  // opened Settings from.
  effect(() => {
    if (!settingsOpen()) return;
    const tab = tabs().find((entry) => entry.id === settingsOpener());
    if (!tab || tab.page !== "web" || !/^https?:/.test(tab.url)) return;
    queueMicrotask(() => {
      siteStorage.set(null);
      tabRefs.get(tab.id)?.command("storageEstimate");
    });
  });

  const bookmarked = (): boolean => {
    const url = activeTab()?.url;
    // Bookmarks store the clean link: no tracking parameters.
    return (
      !!url && bookmarks().some((entry) => entry.url === cleanLinkUrl(url))
    );
  };
  const toggleBookmark = () => {
    const tab = activeTab();
    if (!tab || tab.page === "settings") return;
    const url = cleanLinkUrl(tab.url);
    bookmarks.update((current) => {
      const next = current.some((entry) => entry.url === url)
        ? current.filter((entry) => entry.url !== url)
        : [...current, { url, title: tab.title || url, pinned: false }];
      persist("surffish.bookmarks", next);
      return next;
    });
  };

  const togglePin = (url: string) => {
    bookmarks.update((current) => {
      const next = current.map((entry) =>
        entry.url === url ? { ...entry, pinned: !entry.pinned } : entry,
      );
      persist("surffish.bookmarks", next);
      return next;
    });
  };
  const removeBookmark = (url: string) => {
    bookmarks.update((current) => {
      const next = current.filter((entry) => entry.url !== url);
      persist("surffish.bookmarks", next);
      return next;
    });
  };

  const sitePinned = (url: string): boolean =>
    pinnedSites().some((site) => site.url === cleanLinkUrl(url));
  const togglePinnedSite = (url: string, title: string) => {
    // Pinned sites store the clean link: no tracking parameters.
    const clean = cleanLinkUrl(url);
    pinnedSites.update((current) => {
      const next = current.some((site) => site.url === clean)
        ? current.filter((site) => site.url !== clean)
        : [...current, { url: clean, title: title || clean }];
      persist("surffish.pinnedsites", next);
      return next;
    });
  };
  const pinActiveSite = () => {
    const tab = activeTab();
    if (tab) togglePinnedSite(tab.url, tab.title || tab.url);
  };

  const newBookmarkFolder = () => {
    bookmarkFolders.update((current) => {
      let index = current.length + 1;
      let name = `Folder ${index}`;
      while (current.includes(name)) {
        index += 1;
        name = `Folder ${index}`;
      }
      const next = [...current, name];
      persist("surffish.bookmarkfolders", next);
      return next;
    });
  };
  const moveBookmarkTo = (url: string, folder: string) => {
    bookmarks.update((current) => {
      const next = current.map((entry) =>
        entry.url === url ? { ...entry, folder: folder || undefined } : entry,
      );
      persist("surffish.bookmarks", next);
      return next;
    });
  };
  // Root bookmarks first, then every folder (empty ones show as a header so
  // they are visible right after being created), for the shelf view.
  const bookmarksByFolder = (): { folder: string; entries: Bookmark[] }[] => {
    const root = bookmarks().filter((entry) => !entry.folder);
    const groups: { folder: string; entries: Bookmark[] }[] = [];
    if (root.length > 0) groups.push({ folder: "", entries: root });
    for (const folder of bookmarkFolders()) {
      groups.push({
        folder,
        entries: bookmarks().filter((entry) => entry.folder === folder),
      });
    }
    return groups;
  };
  const filteredHistory = (): HistoryEntry[] => {
    const query = historyQuery().toLowerCase();
    const list = history();
    if (!query) return list;
    return list.filter(
      (entry) =>
        entry.url.toLowerCase().includes(query) ||
        entry.title.toLowerCase().includes(query),
    );
  };

  const hostOf = (url: string): string => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  };
  // History grouped by host, hosts ordered by their most recent visit —
  // the shelf's "per-host" view.
  const historyByHost = (): { host: string; entries: HistoryEntry[] }[] => {
    const order: string[] = [];
    const map = new Map<string, HistoryEntry[]>();
    for (const entry of filteredHistory()) {
      const host = hostOf(entry.url);
      const bucket = map.get(host);
      if (bucket) {
        bucket.push(entry);
      } else {
        map.set(host, [entry]);
        order.push(host);
      }
    }
    return order.map((host) => ({ host, entries: map.get(host) ?? [] }));
  };

  // HTTPS-only: a committed http:// navigation loads (and is recorded as)
  // its https:// twin. A bounce back to the same http URL within a short
  // window is a redirect loop, so the http page stays (Electron's request
  // gate does the same).
  const upgradeNavigation = (id: number, url: string): string => {
    const target = rewriteNavigationUrl(url);
    if (target === url) return url;
    const previous = httpsUpgrades.get(id);
    if (
      previous &&
      previous.httpUrl === url &&
      Date.now() - previous.at < 10_000
    )
      return url;
    httpsUpgrades.set(id, { httpUrl: url, at: Date.now() });
    tabRefs.get(id)?.command("load", { url: target });
    return target;
  };
  const navigateTo = (url: string) => {
    const tab = activeTab();
    if (!tab) return;
    if (tab.page === "settings") addTab(url);
    else openInTab(tab.id, url);
  };
  // Opening a feed item marks its link read and opens it in a new tab.
  const openFeedItem = (item: FeedItem) => {
    if (!readLinks()[item.link]) {
      readLinks.update((current) => ({ ...current, [item.link]: 1 }));
      persist("surffish.feedread", readLinks());
    }
    if (item.link) addTab(item.link, false);
  };
  const openInTab = (id: number, url: string) => {
    // A tab whose page has not mounted yet (a New Tab page) takes the URL
    // as its creation URL; a mounted one loads it as a command.
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab) return;
    const target = rewriteNavigationUrl(url);
    updateTab(id, {
      url: target,
      page: "web",
      initial: { ...tab.initial, url: target },
    });
    tabRefs.get(id)?.command("load", { url: target });
  };
  const translatePage = () => {
    const tab = tabs().find((entry) => entry.id === contentTabId());
    if (!tab) return;
    const url = translationUrl(tab.url);
    if (!url) return;
    if (settingsOpen()) selectTab(tab.id);
    navigateTo(url);
  };
  // Translate the active page's current selection: ask the web view
  // for it (native selectionText command), then open Google Translate
  // for the text. Electron translates in place; WKWebView's native
  // context menu cannot be injected, so the new-tab form is the honest
  // port.
  const selectionWaiters = new Map<number, (text: string) => void>();
  const translateSelection = () => {
    const tab = activeTab();
    if (!tab || tab.page !== "web") return;
    const ref = tabRefs.get(tab.id);
    if (!ref) return;
    selectionWaiters.set(tab.id, (text) => {
      selectionWaiters.delete(tab.id);
      const trimmed = text.trim();
      if (!trimmed) return;
      addTab(
        `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(translationTarget())}&text=${encodeURIComponent(trimmed)}&op=translate`,
      );
    });
    ref.command("selectionText", {});
  };
  const toggleMute = () => {
    const id = activeId();
    const next = !mutedTabs()[id];
    mutedTabs.update((current) => ({ ...current, [id]: next }));
    tabRefs.get(id)?.command("setMuted", { muted: next });
  };
  const toggleTabMute = (id: number) => {
    const next = !mutedTabs()[id];
    mutedTabs.update((current) => ({ ...current, [id]: next }));
    tabRefs.get(id)?.command("setMuted", { muted: next });
  };
  /** Pushes a volume level to the tab's web view (and records it). */
  const setTabVolume = (id: number, volume: number) => {
    const normalized = normalizeTabVolume(volume) ?? 1;
    recordTabVolume(id, normalized);
    tabRefs.get(id)?.command("setTabVolume", { volume: normalized });
  };
  /** On a navigation: a new origin takes that site's saved level. */
  const resolveTabVolume = (id: number, url: string) => {
    const origin = originOf(url);
    if (!origin || tabVolumeOrigins()[id] === origin) return;
    tabVolumeOrigins.update((current) => ({ ...current, [id]: origin }));
    setTabVolume(id, savedSiteVolumes()[origin] ?? 1);
  };
  const promoteGlance = () => {
    const target = glanceTarget();
    if (!target) return;
    glanceTarget.set(null);
    addTab(target.url, false);
  };
  // Esc closes the Glance sheet while one is open.
  effect(() => {
    if (glanceTarget() === null) return;
    const unbind = keymap.bind("escape", () => glanceTarget.set(null), {
      when: "always",
    });
    return () => unbind();
  });
  const compileCustomAdRule = (pattern: string): AdRule => {
    const isDomain = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(pattern);
    return {
      trigger: isDomain
        ? { "url-filter": pattern, "if-domain": [pattern] }
        : { "url-filter": pattern },
      action: { type: "block" },
    } as AdRule;
  };
  const pushAdRules = () => {
    const rules = [
      ...AD_RULES.filter((_, position) => !disabledRules().includes(position)),
      ...customAdRules().map(compileCustomAdRule),
      ...adSubscriptions().flatMap((entry) => entry.rules),
    ];
    for (const tab of tabRefs.values()) {
      tab.command("setRules", { rules: JSON.stringify(rules) });
    }
  };
  const toggleAdRule = (index: number) => {
    const next = disabledRules().includes(index)
      ? disabledRules().filter((entry) => entry !== index)
      : [...disabledRules(), index];
    disabledRules.set(next);
    persist("surffish.adrules", next);
    pushAdRules();
  };
  const addCustomAdRule = (pattern: string) => {
    const trimmed = pattern.trim();
    if (!trimmed || customAdRules().includes(trimmed)) return;
    customAdRules.update((current) => [...current, trimmed]);
    persist("surffish.customadrules", customAdRules());
    pushAdRules();
  };
  const removeCustomAdRule = (pattern: string) => {
    customAdRules.update((current) =>
      current.filter((entry) => entry !== pattern),
    );
    persist("surffish.customadrules", customAdRules());
    pushAdRules();
  };
  const addAdSubscription = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed || adSubscriptions().some((entry) => entry.url === trimmed))
      return;
    adSubscriptions.update((current) => [
      ...current,
      { url: trimmed, rules: [] },
    ]);
    persist("surffish.adsubscriptions", adSubscriptions());
    refreshSubscription(trimmed);
  };
  const removeAdSubscription = (url: string) => {
    adSubscriptions.update((current) =>
      current.filter((entry) => entry.url !== url),
    );
    persist("surffish.adsubscriptions", adSubscriptions());
    pushAdRules();
  };
  // A subscription's rules landing recompiles the live list.
  effect(() => {
    void adSubscriptionsVersion();
    if (adSubscriptions().some((entry) => entry.rules.length > 0)) {
      pushAdRules();
    }
  });
  const checkDefaultBrowser = () => {
    for (const tab of tabRefs.values()) tab.command("defaultBrowser");
  };
  // Ask the native side whether Reduce Transparency is on, once the
  // first tab's web view exists; the frame then renders opaque.
  let reduceTransparencyQueried = false;
  effect(() => {
    if (reduceTransparencyQueried || tabs().length === 0) return;
    if (tabRefs.size === 0) return;
    reduceTransparencyQueried = true;
    for (const tab of tabRefs.values()) tab.command("reduceTransparency");
  });
  const makeDefaultBrowser = () => {
    for (const tab of tabRefs.values()) tab.command("makeDefaultBrowser");
    // LaunchServices confirms a moment later; re-check after it settles.
    setTimeout(checkDefaultBrowser, 500);
  };
  const exportLibrary = () => {
    for (const tab of tabRefs.values()) {
      tab.command("exportLibrary", {
        json: JSON.stringify({
          version: 1,
          bookmarks: bookmarks(),
          bookmarkFolders: bookmarkFolders(),
          notes: notes(),
          reading: reading(),
          history: history(),
        }),
      });
    }
  };
  // Netscape bookmark file (the format every browser imports): folders
  // become <DL> groups, each bookmark an <A HREF> with an ADD_DATE.
  const exportNetworkHar = () => {
    for (const tab of tabRefs.values()) {
      tab.command("exportHar", { har: buildHar() });
    }
  };
  const exportBookmarksHtml = () => {
    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const addDate = Math.floor(Date.now() / 1000);
    const lines = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      "<TITLE>Bookmarks</TITLE>",
      "<H1>Bookmarks</H1>",
      "<DL><p>",
    ];
    const writeBookmark = (bookmark: Bookmark) => {
      lines.push(
        `    <DT><A HREF="${escapeHtml(bookmark.url)}" ADD_DATE="${addDate}">${escapeHtml(bookmark.title || bookmark.url)}</A>`,
      );
    };
    for (const bookmark of bookmarks().filter((entry) => !entry.folder)) {
      writeBookmark(bookmark);
    }
    for (const folder of bookmarkFolders()) {
      lines.push(
        `    <DT><H3 ADD_DATE="${addDate}">${escapeHtml(folder)}</H3>`,
      );
      lines.push("    <DL><p>");
      for (const bookmark of bookmarks().filter(
        (entry) => entry.folder === folder,
      )) {
        writeBookmark(bookmark);
      }
      lines.push("    </DL><p>");
    }
    lines.push("</DL><p>");
    for (const tab of tabRefs.values()) {
      tab.command("exportBookmarksHtml", { html: lines.join("\n") + "\n" });
    }
  };
  // Import the Electron Surffish profile's surffish.db directly (the
  // native side reads a copy via sqlite3): bookmarks keep their folder
  // paths and row order, history and the reading list merge in.
  const importElectronProfile = () => {
    void BrowserImport.electronProfile()
      .then((raw) => {
        const data = JSON.parse(raw) as {
          bookmarks?: Bookmark[];
          bookmarkFolders?: string[];
          history?: HistoryEntry[];
          reading?: ReadingItem[];
          spaces?: { id: number; name: string }[];
        };
        if (Array.isArray(data.bookmarks)) {
          bookmarks.set(data.bookmarks);
          persist("surffish.bookmarks", data.bookmarks);
        }
        if (Array.isArray(data.bookmarkFolders)) {
          bookmarkFolders.set(data.bookmarkFolders);
          persist("surffish.bookmarkfolders", data.bookmarkFolders);
        }
        if (Array.isArray(data.history)) {
          history.set(data.history.slice(0, HISTORY_LIMIT));
          persist("surffish.history", data.history.slice(0, HISTORY_LIMIT));
        }
        if (Array.isArray(data.reading)) {
          reading.set(data.reading);
          persist("surffish.reading", data.reading);
        }
        if (Array.isArray(data.spaces) && data.spaces.length > 0) {
          spaces.set(data.spaces);
          persist("surffish.spaces", data.spaces);
          nextSpaceId = Math.max(...data.spaces.map((space) => space.id)) + 1;
        }
      })
      .catch(() => undefined);
  };
  const importLibrary = () => {
    void Picker.pickFiles({
      filters: [
        { name: "JSON", extensions: ["json"] },
        { name: "Netscape bookmarks", extensions: ["html", "htm"] },
      ],
    })
      .then(async (files) => {
        const file = files[0]?.file;
        if (!file) return;
        const text = await file.text();
        // A Netscape bookmark file (the export format above) replaces
        // just the bookmarks and folders; JSON replaces the whole library.
        if (text.includes("<!DOCTYPE NETSCAPE") || text.includes("<H3")) {
          const unescapeHtml = (value: string) =>
            value
              .replace(/&quot;/g, '"')
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/&amp;/g, "&");
          const parsed: Bookmark[] = [];
          const folders: string[] = [];
          let currentFolder: string | undefined;
          const folderStack: string[] = [];
          for (const match of text.matchAll(
            /<H3[^>]*>([^<]*)<\/H3>|<A\s+HREF="([^"]*)"[^>]*>([^<]*)<\/A>|<\/DL>/gi,
          )) {
            if (match[1] !== undefined) {
              currentFolder = unescapeHtml(match[1]);
              folderStack.push(currentFolder);
              if (!folders.includes(currentFolder)) folders.push(currentFolder);
            } else if (match[2] !== undefined) {
              parsed.push({
                url: unescapeHtml(match[2]),
                title: unescapeHtml(match[3] ?? ""),
                pinned: false,
                ...(currentFolder ? { folder: currentFolder } : {}),
              });
            } else if (folderStack.length > 0) {
              folderStack.pop();
              currentFolder = folderStack.at(-1);
            }
          }
          bookmarks.set(parsed);
          persist("surffish.bookmarks", parsed);
          bookmarkFolders.set(folders);
          persist("surffish.bookmarkfolders", folders);
          return;
        }
        const data = JSON.parse(text) as Partial<{
          bookmarks: Bookmark[];
          bookmarkFolders: string[];
          notes: string;
          reading: ReadingItem[];
          history: HistoryEntry[];
        }>;
        // Validate the whole file before touching any state: a malformed
        // field aborts the import instead of leaving a half-replaced
        // library behind.
        const isEntry = (value: unknown): value is { url: unknown } =>
          typeof value === "object" &&
          value !== null &&
          typeof (value as { url?: unknown }).url === "string";
        const valid =
          (data.bookmarks === undefined ||
            (Array.isArray(data.bookmarks) && data.bookmarks.every(isEntry))) &&
          (data.bookmarkFolders === undefined ||
            (Array.isArray(data.bookmarkFolders) &&
              data.bookmarkFolders.every(
                (folder) => typeof folder === "string",
              ))) &&
          (data.notes === undefined || typeof data.notes === "string") &&
          (data.reading === undefined ||
            (Array.isArray(data.reading) && data.reading.every(isEntry))) &&
          (data.history === undefined ||
            (Array.isArray(data.history) && data.history.every(isEntry)));
        if (!valid) return;
        bookmarks.set(data.bookmarks ?? []);
        persist("surffish.bookmarks", data.bookmarks ?? []);
        bookmarkFolders.set(data.bookmarkFolders ?? []);
        persist("surffish.bookmarkfolders", data.bookmarkFolders ?? []);
        notes.set(data.notes ?? "");
        persist("surffish.notes", data.notes ?? "");
        reading.set(data.reading ?? []);
        persist("surffish.reading", data.reading ?? []);
        history.set(data.history ?? []);
        persist("surffish.history", data.history ?? []);
      })
      .catch(() => undefined);
  };
  const addCurrentToReading = () => {
    const tab = activeTab();
    if (!tab || !/^https?:/.test(tab.url)) return;
    // The reading list stores the clean link: no tracking parameters.
    const url = cleanLinkUrl(tab.url);
    reading.update((current) => {
      const next = [
        {
          url,
          title: tab.title || url,
          read: false,
          at: Date.now(),
        },
        ...current.filter((entry) => entry.url !== url),
      ].slice(0, 200);
      persist("surffish.reading", next);
      return next;
    });
  };
  const toggleReadingRead = (url: string) => {
    reading.update((current) => {
      const next = current.map((entry) =>
        entry.url === url ? { ...entry, read: !entry.read } : entry,
      );
      persist("surffish.reading", next);
      return next;
    });
  };
  const removeReading = (url: string) => {
    reading.update((current) => {
      const next = current.filter((entry) => entry.url !== url);
      persist("surffish.reading", next);
      return next;
    });
  };
  const clearHistory = () => {
    history.set([]);
    persist("surffish.history", []);
  };
  const setRetention = (id: RetentionId) => {
    retention.set(id);
    persist("surffish.retention", id);
    history.update((current) => {
      const next = pruneHistory(current);
      persist("surffish.history", next);
      return next;
    });
  };

  // ---- command palette ------------------------------------------------------

  const openPalette = () => {
    if (!commandPaletteEnabled()) return;
    paletteQuery.set("");
    paletteIndex.set(0);
    paletteOpen.set(true);
  };
  const paletteActions = (): {
    label: string;
    keywords: string;
    run: () => void;
  }[] => [
    { label: "New tab", keywords: "new tab page", run: () => addTabPage() },
    {
      label: "New space",
      keywords: "space spaces workspace tabs set",
      run: () => newSpace(),
    },
    ...spaces().map((space) => ({
      label: `Go to ${space.name}`,
      keywords: "space switch workspace",
      run: () => switchSpace(space.id),
    })),
    {
      label: "New private tab",
      keywords: "private",
      run: () => addTab(HOME, true),
    },
    { label: "Close tab", keywords: "close", run: () => closeTab(activeId()) },
    {
      label: "Reopen closed tab",
      keywords: "reopen undo",
      run: () => reopenClosedTab(),
    },
    {
      label: "Duplicate tab",
      keywords: "duplicate",
      run: () => duplicateTab(),
    },
    {
      label: activeTab()?.pinned ? "Unpin tab" : "Pin tab",
      keywords: "pin",
      run: () => togglePinTab(),
    },
    {
      label: bookmarked() ? "Remove bookmark" : "Bookmark this tab",
      keywords: "bookmark star",
      run: () => toggleBookmark(),
    },
    {
      label: "Reload",
      keywords: "reload refresh",
      run: () => command("reload"),
    },
    {
      label: "Go home",
      keywords: "home",
      run: () => retryTab(activeId(), HOME),
    },
    {
      label: "Toggle shelf",
      keywords: "shelf library extensions notes bookmarks history downloads",
      run: () => toggleShelfOpen(),
    },
    {
      label: "Open local AI",
      keywords: "ai chat assistant llm prompt local",
      run: () => {
        shelfPanel.set("ai");
        shelfOpenSig.set(true);
      },
    },
    {
      label: railPinned() ? "Unpin tabs panel" : "Pin tabs panel",
      keywords: "sidebar rail tabs",
      run: () => toggleRailPin(),
    },
    {
      label: blocking() ? "Ad block: off" : "Ad block: on",
      keywords: "ad blocking",
      run: () => setBlockingEnabled(!blocking()),
    },
    {
      label: "Find in page",
      keywords: "find search",
      run: () => findOpen.set(true),
    },
    {
      label: readerTabs()[activeId()]
        ? "Turn off reader mode"
        : "Turn on reader mode",
      keywords: "reader article",
      run: () => toggleReader(),
    },
    {
      label: "Certificate…",
      keywords: "certificate security tls trust",
      run: () => certificateOpen.set(true),
    },
    {
      label: speechTabs()[activeId()] ? "Stop reading aloud" : "Read aloud",
      keywords: "read aloud speech speak voice",
      run: () =>
        speechTabs()[activeId()]
          ? command("stopSpeak")
          : command("speak", { voice: speechVoice(), rate: speechRate() }),
    },
    {
      label: "Screenshot",
      keywords: "screenshot capture snapshot shot",
      run: () => command("screenshot"),
    },
    {
      label: "Scrolling screenshot",
      keywords:
        "screenshot capture full page scrolling whole page snapshot shot",
      run: () => command("scrollingScreenshot"),
    },
    {
      label: "Tab overview",
      keywords: "overview tabs grid windows",
      run: () => openOverview(),
    },
    {
      label: splitActive() ? "Close split view" : "Open split view",
      keywords: "split view panes side by side",
      run: () => toggleSplitView(),
    },
    {
      label: "Swap split panes",
      keywords: "split swap panes focus",
      run: () => swapSplitPanes(),
    },
    ...(splitActive()
      ? [
          {
            label: "Pop out split pane",
            keywords: "split pane pop out mini window",
            run: () => {
              if (splitWith() !== null) popOutTab(splitWith()!);
            },
          },
        ]
      : []),
    {
      label: "Translate page",
      keywords: "translate translation language google",
      run: () => translatePage(),
    },
    {
      label: "Translate selection",
      keywords: "translate selection highlighted text google",
      run: () => translateSelection(),
    },
    {
      label: isWatching(activeTab()?.url)
        ? "Stop watching this page"
        : "Watch this page",
      keywords: "watch page watcher changes notify",
      run: () => {
        const url = activeTab()?.url;
        if (url) toggleWatch(url);
      },
    },
    {
      label: mutedTabs()[activeId()] ? "Unmute this tab" : "Mute this tab",
      keywords: "mute unmute volume sound media cast",
      run: () => toggleMute(),
    },
    {
      label: "Pop Out to Mini Window",
      keywords: "mini window pop out detach floating",
      run: () => popOutTab(activeId()),
    },
    {
      label: "Open Feeds",
      keywords: "feeds rss atom reader shelf",
      run: () => {
        shelfPanel.set("feeds");
        shelfOpenSig.set(true);
      },
    },
    {
      label: bookmarkBar() ? "Hide bookmark bar" : "Show bookmark bar",
      keywords: "bookmark bar favourites",
      run: () => setBookmarkBarEnabled(!bookmarkBar()),
    },
    {
      label: "Zoom in",
      keywords: "zoom bigger",
      run: () =>
        setZoom((zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) * 1.25),
    },
    {
      label: "Zoom out",
      keywords: "zoom smaller",
      run: () =>
        setZoom((zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) / 1.25),
    },
    { label: "Actual size", keywords: "zoom reset", run: () => setZoom(1) },
    {
      label: "Diagnostics",
      keywords: "diagnostics health status task manager tabs info",
      run: openDiagnostics,
    },
    {
      label: "Import from a browser",
      keywords: "import chrome firefox safari migration bookmarks history",
      run: () => {
        openSettings("general");
        importOpen.set(true);
      },
    },
    {
      label: "Settings",
      keywords: "settings preferences",
      run: () => openSettings(),
    },
    {
      label: "Clear history",
      keywords: "clear history privacy",
      run: () => clearHistory(),
    },
  ];
  const paletteMatches = () => {
    const actions = paletteActions();
    const needle = paletteQuery().trim().toLowerCase();
    if (!needle) return actions;
    return actions.filter((action) =>
      `${action.label} ${action.keywords}`.toLowerCase().includes(needle),
    );
  };
  const selectedActionLabel = (): string => {
    const list = paletteMatches();
    if (list.length === 0) return "";
    return list[Math.min(paletteIndex(), list.length - 1)].label;
  };
  const recordDownload = (item: DownloadItem) => {
    if (item.state !== "downloading") lastDownloadFinishedAt.set(Date.now());
    downloads.update((current) => {
      const existing = current.find((entry) => entry.id === item.id);
      const next = existing
        ? current.map((entry) =>
            entry.id === item.id ? { ...entry, ...item } : entry,
          )
        : [item, ...current];
      return next.slice(0, 50);
    });
  };
  const recordDownloadProgress = (id: number, progress: number) => {
    const entry = downloads().find((item) => item.id === id);
    if (!entry || entry.state !== "downloading" || entry.progress === progress)
      return;
    downloads.update((current) =>
      current.map((item) => (item.id === id ? { ...item, progress } : item)),
    );
  };
  const revealDownload = (item: DownloadItem) => {
    if (!item.path) return;
    command("openPath", { path: item.path });
  };
  const cancelDownload = (item: DownloadItem) => {
    command("cancelDownload", { id: item.id });
    recordDownload({ ...item, state: "failed", path: "cancelled" });
  };
  const removeDownload = (id: number) => {
    downloads.update((current) => current.filter((item) => item.id !== id));
  };
  // Clear finished entries only: a live download keeps its row.
  const clearFinishedDownloads = () => {
    downloads.update((current) =>
      current.filter((item) => item.state === "downloading"),
    );
  };
  const openDownloadsFolder = () => {
    command("openDownloadsFolder", {});
  };
  const removeHistoryEntry = (url: string) => {
    history.update((current) => {
      const next = current.filter((entry) => entry.url !== url);
      persist("surffish.history", next);
      return next;
    });
  };
  const failTab = (id: number, url: string, message: string) => {
    failedLoads.update((current) => ({
      ...current,
      [id]: { url, message },
    }));
  };
  const clearFailed = (id: number) => {
    failedLoads.update((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const retryTab = (id: number, url?: string) => {
    const tab = tabs().find((entry) => entry.id === id);
    const target = upgradeForHttpsOnly(url ?? tab?.url ?? HOME);
    clearFailed(id);
    updateTab(id, { url: target, page: "web" });
    tabRefs.get(id)?.command("load", { url: target });
  };
  // The crash screen's actions (tab-crash.ts): a reload or a jump back into
  // the tab's own history both end the crash. A new navigation commits clear
  // the flag on their own.
  const clearCrashed = (id: number) => {
    const tab = tabs().find((entry) => entry.id === id);
    if (!tab?.crashed) return;
    updateTab(id, { crashed: false });
  };
  const reloadCrashedTab = (id: number) => {
    clearCrashed(id);
    tabRefs.get(id)?.command("reload");
  };
  const goBackFromCrash = (id: number) => {
    clearCrashed(id);
    tabRefs.get(id)?.command("back");
  };
  /** The crash event: record the crash (pruned to the loop window) and mark
   *  the tab crashed. The record survives the flag — the auto-reload cap
   *  counts across the tab's crashes. WebKit reports no reason with the
   *  termination, so the screen's label is the bare "crashed" one. */
  const crashTab = (id: number) => {
    const record = crashRecords()[id] ?? emptyCrashRecord();
    crashRecords.update((current) => ({
      ...current,
      [id]: recordCrash(record, Date.now()),
    }));
    updateTab(id, { crashed: true });
  };
  /** The wake snapshot: apply the tab's captured scroll and form state to
   *  its freshly loaded page, then drop it (a snapshot is shown once). */
  const applyWakeState = (id: number) => {
    const state = tabs().find((entry) => entry.id === id)?.wakeState;
    if (!state) return;
    const current = tabs().find((entry) => entry.id === id)?.url ?? "";
    if (!sameWakePage(state.url, current)) return;
    tabRefs.get(id)?.command("restoreState", { state });
    updateTab(id, { wakeState: undefined });
  };
  // The http:// twin a failed https:// load offers ("Continue to HTTP"); the
  // host joins the exceptions so the mode stops upgrading it, exactly like
  // Electron's. Local hosts and explicit ports have no http twin to offer.
  const continueToHttpUrl = (url: string): string | null => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || parsed.port !== "") return null;
    if (isLocalOrPrivateHost(parsed.hostname)) return null;
    return httpFallbackUrl(url);
  };
  const continueToHttp = (id: number) => {
    const url = failedLoads()[id]?.url ?? "";
    const httpUrl = continueToHttpUrl(url);
    if (!httpUrl) return;
    try {
      if (httpsOnly()) addHttpsException(new URL(url).hostname.toLowerCase());
    } catch {
      // The load itself is what matters.
    }
    retryTab(id, httpUrl);
  };
  const toggleReader = () => {
    const tab = activeTab();
    if (!tab || tab.page !== "web") return;
    const on = !(readerTabs()[tab.id] ?? false);
    readerTabs.update((current) => ({ ...current, [tab.id]: on }));
    command("reader", { on });
  };
  const clearReader = (id: number) => {
    readerTabs.update((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const queuePermission = (
    id: number,
    prompt: { id: number; host: string; kind: string },
  ) => {
    permissionPrompts.update((current) => ({
      ...current,
      [id]: [...(current[id] ?? []), prompt],
    }));
  };
  const clearPermissions = (id: number) => {
    permissionPrompts.update((current) => {
      if (!current[id]?.length) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const decidePermission = (allow: boolean) => {
    const tab = activeTab();
    if (!tab) return;
    const queue = permissionPrompts()[tab.id] ?? [];
    const next = queue[0];
    if (!next) return;
    command("permissionDecision", { id: next.id, allow });
    permissionPrompts.update((current) => ({
      ...current,
      [tab.id]: queue.slice(1),
    }));
  };

  // ---- screen sharing ------------------------------------------------------
  // The page's getDisplayMedia wrapper reports its ask, the share starting
  // and ending; the bar's answer goes back as the tab's decision command.
  // Electron's semantics: the ask is per-prompt (nothing is remembered),
  // and the picker — not the bar — chooses what is shared.
  const answerScreenShare = (allow: boolean) => {
    const ask = screenShareAsk();
    if (!ask) return;
    screenShareAsk.set(null);
    command("screenShareDecision", { id: ask.id, allow });
  };
  const handleScreenShare = (
    tabId: number,
    event: { host: string; phase: string; id: number },
  ) => {
    if (event.phase === "ask") {
      screenShareAsk.set({ tabId, id: event.id, host: event.host });
      return;
    }
    if (screenShareAsk()?.tabId === tabId) screenShareAsk.set(null);
    updateTab(tabId, { screenShare: event.phase === "sharing" });
  };

  // ---- external-protocol routing -------------------------------------------
  // The native side cancels a navigation whose scheme is not a page scheme
  // and reports it; the frame applies the per-scheme policy (Electron's
  // navigation.ts): communication schemes open on the click itself, every
  // other app scheme needs the site's persisted answer (the first one
  // asks), and a blocked scheme never opens.
  const handleExternalLink = (tabId: number, url: string) => {
    const scheme = externalProtocolScheme(url);
    if (!scheme) return;
    if (isPageSafeExternalScheme(scheme)) {
      openExternalUrl(url);
      return;
    }
    const tab = tabs().find((entry) => entry.id === tabId);
    const origin = originOf(tab?.url ?? "");
    const answer = externalApps()[origin];
    if (answer === true) {
      openExternalUrl(url);
    } else if (answer === undefined) {
      externalAsk.set({ tabId, origin, host: hostOf(origin), url });
    }
  };

  // ---- trackpad swipes ------------------------------------------------------
  // The native gesture's phases: the hint badge rides begin/progress, and
  // a committed swipe past the minimum progress navigates the tab's own
  // history (Electron re-checks the history before navigating too).
  const handleSwipe = (tabId: number, event: SwipeEvent) => {
    if (event.phase === "begin") {
      swipeHint.set({ tabId, direction: event.direction, progress: 0 });
      return;
    }
    if (event.phase === "progress") {
      swipeHint.update((current) =>
        current && current.tabId === tabId
          ? { ...current, progress: event.progress ?? current.progress }
          : current,
      );
      return;
    }
    swipeHint.update((current) => (current?.tabId === tabId ? null : current));
    if (!event.committed) return;
    if ((event.peak ?? 0) < SWIPE_MIN_COMMIT_PROGRESS) return;
    const tab = tabs().find((entry) => entry.id === tabId);
    if (!tab || tab.page !== "web") return;
    const canNavigate =
      event.direction === "back" ? tab.canGoBack : tab.canGoForward;
    if (!canNavigate) return;
    swipeCommits.update((count) => count + 1);
    tabRefs.get(tabId)?.command(event.direction);
  };

  const openHistoryMenu = (
    which: "back" | "forward",
    event: { pagePosition: { x: number; y: number } },
  ) => {
    const state = backForward()[activeId()];
    const items = state?.[which] ?? [];
    if (items.length === 0) return;
    void Menu.popup(
      items.map((item, index) => ({
        label: item.title || item.url,
        onSelect: () => command("goBackForward", { list: which, index }),
      })),
      event.pagePosition,
    );
  };

  const runQuickUnlock = (enroll: boolean) => {
    if (!quickUnlockEnabled() || quickUnlockBusy() || extensionActionPending)
      return;
    if (!extensionInfos().some((info) => info.identifier === BRAMBLE_ID)) {
      quickUnlockStatus.set("Load Bramble before setting up quick unlock.");
      return;
    }
    performExtensionAction(BRAMBLE_ID, async (x, y) => {
      if (!quickUnlockEnabled() || quickUnlockBusy()) return;
      quickUnlockBusy.set(true);
      quickUnlockStatus.set(
        enroll
          ? "Unlock with your master password in Bramble."
          : "Authenticating…",
      );
      try {
        const result = await WebExtensions.brambleUnlock(
          enroll,
          quickUnlockBiometryOnly(),
          x,
          y,
        );
        if (result === "expired") {
          quickUnlockArmed.set(false);
          quickUnlockStatus.set("Session ended. Set up quick unlock again.");
        } else {
          quickUnlockArmed.set(result === "armed" || result === "unlocked");
          quickUnlockStatus.set("");
        }
      } catch (error) {
        quickUnlockStatus.set(String(error));
      } finally {
        quickUnlockBusy.set(false);
      }
    });
  };
  const setupQuickUnlock = () => runQuickUnlock(true);
  const unlockBramble = () => runQuickUnlock(false);

  // Persisted-library hydration + the SSH quit hook + the menu bar.
  /** The stable projection of a menu spec: everything a built bar shows. */
  const menuSpecKey = (
    items: readonly (MenuItem | null | undefined | false)[],
  ): string =>
    JSON.stringify(
      items.map((item) =>
        item && "type" in item
          ? ["separator"]
          : item
            ? [
                item.label ?? null,
                item.shortcut ?? null,
                item.checked ?? null,
                item.disabled ?? null,
                item.role ?? null,
                item.submenu ? menuSpecKey(item.submenu) : null,
              ]
            : null,
      ),
    );

  const menuItems = (): MenuItem[] => [
    {
      label: "Surffish",
      submenu: [
        {
          label: "Settings…",
          shortcut: "mod+,",
          onSelect: () => openSettings(),
        },
        { type: "separator" },
        { role: "hide" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "New Tab", shortcut: "mod+t", onSelect: () => addTabPage() },
        {
          label: "New Private Tab",
          shortcut: "mod+shift+n",
          onSelect: () => addTab(HOME, true),
        },
        { type: "separator" },
        {
          label: "Close Tab",
          shortcut: "mod+w",
          onSelect: () => closeTab(activeId()),
        },
        {
          label: "Reopen Closed Tab",
          shortcut: "mod+shift+t",
          onSelect: reopenClosedTab,
        },
        {
          label: "Duplicate Tab",
          disabled: settingsOpen(),
          onSelect: duplicateTab,
        },
        {
          label: activeTab()?.pinned ? "Unpin Tab" : "Pin Tab",
          shortcut: "mod+shift+p",
          onSelect: togglePinTab,
        },
        {
          label:
            activeTab() && sitePinned(activeTab()?.url ?? "")
              ? "Unpin Site"
              : "Pin Site",
          shortcut: "mod+shift+s",
          onSelect: pinActiveSite,
        },
        {
          label: "Archive Tab",
          shortcut: "mod+shift+e",
          onSelect: () => archiveTab(activeId()),
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "Bookmarks",
      submenu: [
        {
          label: bookmarked() ? "Remove Bookmark" : "Bookmark This Tab",
          shortcut: "mod+d",
          onSelect: toggleBookmark,
        },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "History", ...libraryCommands.history },
        { label: "Downloads", ...libraryCommands.downloads },
        { type: "separator" },
        {
          label: "Command Palette…",
          shortcut: "mod+k",
          onSelect: () => openPalette(),
        },
        { type: "separator" },
        {
          label: "Find…",
          shortcut: "mod+f",
          onSelect: () => findOpen.set(true),
        },
        {
          label: "Reader Mode",
          onSelect: () => toggleReader(),
        },
        {
          label: "Certificate…",
          onSelect: () => certificateOpen.set(true),
        },
        {
          label: "Tab Overview",
          shortcut: "mod+shift+a",
          onSelect: () => openOverview(),
        },
        {
          label: "Split View",
          checked: splitActive(),
          onSelect: () => toggleSplitView(),
        },
        {
          label: "Swap Split Panes",
          disabled: !splitActive(),
          onSelect: () => swapSplitPanes(),
        },
        {
          label: "Pop Out Split Pane",
          disabled: !splitActive() || splitWith() === null,
          onSelect: () => {
            if (splitWith() !== null) popOutTab(splitWith()!);
          },
        },
        {
          label: "Pop Out to Mini Window",
          onSelect: () => popOutTab(activeId()),
        },
        {
          label: "Toggle Mini Window",
          shortcut: miniShortcut(),
          onSelect: toggleMiniWindow,
        },
        {
          label: "Read Aloud",
          onSelect: () =>
            speechTabs()[activeId()]
              ? command("stopSpeak")
              : command("speak", {
                  voice: speechVoice(),
                  rate: speechRate(),
                }),
        },
        {
          label: "Screenshot",
          onSelect: () => command("screenshot"),
        },
        {
          label: "Scrolling Screenshot",
          onSelect: () => command("scrollingScreenshot"),
        },
        {
          label: "Show Bookmark Bar",
          shortcut: "mod+shift+b",
          checked: bookmarkBar(),
          onSelect: () => setBookmarkBarEnabled(!bookmarkBar()),
        },
        { type: "separator" },
        {
          label: "Zoom In",
          shortcut: "mod+plus",
          onSelect: () =>
            setZoom(
              (zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) * 1.25,
            ),
        },
        {
          label: "Zoom Out",
          shortcut: "mod+minus",
          onSelect: () =>
            setZoom(
              (zoomByOrigin()[originOf(activeTab()?.url ?? "")] ?? 1) / 1.25,
            ),
        },
        { label: "Actual Size", shortcut: "mod+0", onSelect: () => setZoom(1) },
        { type: "separator" },
        {
          label: railPinned() ? "Unpin Tabs Panel" : "Pin Tabs Panel",
          onSelect: () => toggleRailPin(),
        },
        {
          label: blocking() ? "Ad Block: On" : "Ad Block: Off",
          checked: blocking(),
          onSelect: () => setBlockingEnabled(!blocking()),
        },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { role: "close" },
        ...tabs()
          .filter((tab) => tab.mini)
          .map((tab) => ({
            label: `Mini Window: ${tab.title || tab.url || "Untitled"}`,
            onSelect: () => miniWindowRefs.get(tab.id)?.focus(),
          })),
      ],
    },
  ];

  // Persisted-library hydration, the SSH quit hook and the menu bar.
  effect(() => {
    void hydrate().then(() => {
      // The pre-hydration first tab belongs to the restored space.
      tabs.update((current) =>
        current.map((tab) => ({ ...tab, spaceId: activeSpaceId() })),
      );
    });
    Application.on("quit", () => {
      proxyRetryPending.set(false);
      SshProxy.stop();
    });
    // The red traffic light closes the window; with no windows left the
    // app quits instead of lingering in the Dock (nsh.json agrees).
    Application.setQuitMode("lastWindowClosed");
  });
  // The SSH tunnel's status stream: the kill switch's banner, the retry
  // and the diagnostics all read it. A reconnected tunnel reloads the
  // tabs, and a pending Retry restarts it once the stop lands.
  effect(() =>
    SshProxy.onStatus((next) => {
      sshStatus.set(next);
      if (next.phase !== "connecting") awaitingStartupProxy.set(false);
      if (next.phase === "connected") reloadTabs();
      if (next.phase === "stopped" && proxyRetryPending()) {
        proxyRetryPending.set(false);
        startSshTunnel();
      }
    }),
  );
  // Rebuilding the menu bar is the most expensive command the host runs —
  // every item resolves its hotkey through SkyLight — and this effect
  // re-runs with every render, so the send is gated: the spec is projected
  // to a stable key and only a real change reaches the host. Without the
  // gate the main queue drains menu rebuilds back-to-back and the window
  // beaches while idle.
  let lastMenuKey = "";
  effect(() => {
    const items = menuItems();
    const key = menuSpecKey(items);
    if (key === lastMenuKey) return;
    lastMenuKey = key;
    Menu.setApplicationMenu(items);
  });
  // Session restore: rebuild the tab list from the last run's snapshot.
  effect(() => {
    void Promise.all([
      Storage.getItem("surffish.session"),
      Storage.getItem("surffish.startup"),
      Storage.getItem("surffish.homepage"),
    ]).then(([raw, startupRaw, homepageRaw]) => {
      // The restore is async: if the user (or a test) already navigated
      // the initial New Tab page away, leave their tab list alone.
      // Replacements reuse the pristine tab's id, so anything keyed on
      // the first tab (page-1) still lines up when restore lands first.
      const current = tabs();
      if (!(
        current.length === 1 &&
        current[0].page === "newtab" &&
        current[0].url === ""
      )) {
        return;
      }
      const pristineId = current[0].id;
      let mode: StartupId = "restore";
      if (startupRaw) {
        try {
          const parsed = JSON.parse(startupRaw) as StartupId;
          if (STARTUPS.some((entry) => entry.id === parsed)) mode = parsed;
        } catch {
          // A malformed preference just restores the session.
        }
      }
      if (mode === "newtab") {
        const fresh = newTab("", undefined, false, "newtab");
        fresh.id = pristineId;
        tabs.set([fresh]);
        activeId.set(fresh.id);
        return;
      }
      if (mode === "homepage") {
        // A stored homepage opens as the single web tab; without one
        // the initial New Tab page stays.
        let storedHomepage = "";
        try {
          const parsed = JSON.parse(homepageRaw ?? "") as unknown;
          if (typeof parsed === "string") storedHomepage = parsed;
        } catch {
          // A legacy plain value falls through to the New Tab page.
        }
        if (storedHomepage.trim()) {
          const fresh = newTab(upgradeForHttpsOnly(storedHomepage.trim()));
          fresh.id = pristineId;
          tabs.set([fresh]);
          activeId.set(fresh.id);
        }
        return;
      }
      if (!raw) return;
      try {
        const session = JSON.parse(raw) as {
          tabs: {
            url: string;
            page: Tab["page"];
            isPrivate: boolean;
            pinned: boolean;
            title: string;
            groupColor?: string;
            groupId?: string;
            wakeState?: unknown;
          }[];
          activeIndex: number;
        };
        const restored = session.tabs.map((entry, index) => {
          // HTTPS-only mode: a restored http:// tab loads its https:// twin.
          const url = upgradeForHttpsOnly(entry.url);
          return {
            id: index === 0 ? pristineId : nextTabId++,
            initial: { url, private: entry.isPrivate },
            url,
            title: entry.title,
            loading: false,
            canGoBack: false,
            canGoForward: false,
            private: entry.isPrivate,
            page: entry.page,
            pinned: entry.pinned ?? false,
            audio: false,
            groupColor: entry.groupColor,
            groupId: entry.groupId,
            sleeping: false,
            crashed: false,
            // A restart restores the tab's wake snapshot too: its first
            // finished load puts the scroll and form state back.
            wakeState: parseStoredWakeState(entry.wakeState),
            lastActiveAt: Date.now(),
            spaceId: activeSpaceId(),
            mini: false,
            prerender: false,
          };
        });
        if (restored.length > 0) {
          tabs.set(restored);
          const index = Math.min(
            Math.max(session.activeIndex, 0),
            restored.length - 1,
          );
          activeId.set(restored[index].id);
        }
      } catch {
        // A malformed snapshot just leaves the default tab.
      }
    });
  });
  // A group with no tabs left is dropped.
  effect(() => {
    const used = new Set(
      tabs()
        .map((tab) => tab.groupId)
        .filter((id): id is string => Boolean(id)),
    );
    const groups = tabGroups();
    if (Object.keys(groups).every((id) => used.has(id))) return;
    queueMicrotask(() => {
      tabGroups.set(
        Object.fromEntries(
          Object.entries(tabGroups()).filter(([id]) => used.has(id)),
        ),
      );
      persistTabGroups();
    });
  });
  // Persist the session whenever tabs or the selection change. Private
  // browsing stays out of it: a restart restores neither the private tab
  // nor its place in the selection.
  effect(() => {
    // Prerenders are guesses, not tabs yet: they never enter the session.
    const persisted = tabs().filter(
      (tab) => !tab.private && !tab.prerender && tab.page !== "settings",
    );
    persist("surffish.session", {
      tabs: persisted.map((tab) => ({
        url: tab.url,
        page: tab.page,
        isPrivate: tab.private,
        pinned: tab.pinned,
        title: tab.title,
        groupColor: tab.groupColor,
        groupId: tab.groupId,
        // The wake snapshot rides the session (Electron keeps non-private
        // tabs' snapshots on disk across restarts); private tabs' stay in
        // memory only, as the filter below already keeps them out.
        wakeState: tab.wakeState,
      })),
      activeIndex: Math.max(
        0,
        persisted.findIndex((tab) => tab.id === contentTabId()),
      ),
    });
  });
  // DOM "theater" expansion (a video stretched to cover the viewport)
  // fires no fullscreen event, so the active tab is probed once a second;
  // a change steps the rail aside exactly like HTML5 fullscreen.
  effect(() => {
    const timer = setInterval(() => {
      const active = activeTab();
      if (active && active.page === "web" && !active.sleeping)
        tabRefs.get(active.id)?.command("pageExpanded");
    }, 1000);
    return () => clearInterval(timer);
  });
  // Poll media playback state so the tab audio indicator tracks play/pause
  // while pages stay loaded — and sweep idle tabs for the memory saver.
  // The native playbackState answer also carries load progress and
  // download percentages, so the poll only asks tabs that need one:
  // the active tab, loading tabs, tabs already playing, and (every 30 s)
  // every mounted tab, so a background tab starting audio is noticed.
  // Sleeping tabs have no mounted page to ask.
  effect(() => {
    let tick = 0;
    const timer = setInterval(() => {
      tick += 1;
      const fullSweep = tick % 6 === 0;
      const downloading = downloads().some(
        (entry) => entry.state === "downloading",
      );
      for (const tab of tabs()) {
        if (tab.sleeping) continue;
        const needsPoll =
          fullSweep ||
          tab.id === activeId() ||
          tab.loading ||
          tab.audio ||
          downloading;
        if (needsPoll) tabRefs.get(tab.id)?.command("playbackState");
        // The full sweep also asks each live tab for its storage
        // estimate, but only while Settings (the only place the
        // figures are shown) is open.
        if (
          fullSweep &&
          settingsOpen() &&
          tab.page === "web" &&
          /^https?:/.test(tab.url)
        ) {
          tabRefs.get(tab.id)?.command("storageEstimate");
        }
        // …and, for the active tab, reads the favicon watcher's cached
        // icon, so an SPA swapping its favicon after load still shows.
        if (fullSweep && tab.id === activeId() && tab.page === "web") {
          tabRefs.get(tab.id)?.command("faviconCached");
        }
      }
      // The watched pages' digests ride the same tick.
      const watched = watchers();
      for (const tab of tabs()) {
        if (
          watched[tab.url] !== undefined &&
          !tab.sleeping &&
          !watcherPaused()[tab.url]
        ) {
          tabRefs.get(tab.id)?.command("pageDigest");
        }
      }
      // Watched URLs with no live tab are fetched on a slower cadence.
      const liveUrls = new Set(
        tabs()
          .filter((tab) => !tab.sleeping)
          .map((tab) => tab.url),
      );
      for (const url of Object.keys(watched)) {
        if (!liveUrls.has(url) && !watcherPaused()[url])
          checkClosedWatcher(url);
      }
      const minutes = sleepMinutes();
      if (minutes > 0) {
        const cutoff = Date.now() - minutes * 60_000;
        for (const tab of tabs()) {
          if (
            tab.id !== activeId() &&
            tab.page !== "settings" &&
            !tab.sleeping &&
            !tab.prerender &&
            tab.lastActiveAt < cutoff
          ) {
            // The "last picture" is captured when the tab leaves the
            // screen (see selectTab), while its page is still mounted.
            updateTab(tab.id, { sleeping: true });
          }
        }
      }
      // Auto-archive: unused web tabs close into the Archived list.
      // Pinned, private, playing and non-web tabs are never archived.
      const after = tabArchiveAfter();
      if (after !== "off") {
        const cutoff = Date.now() - TAB_ARCHIVE_AFTER_MS[after];
        for (const tab of tabs()) {
          if (
            tab.id !== activeId() &&
            !tab.pinned &&
            !tab.private &&
            !tab.audio &&
            tab.page === "web" &&
            /^https?:\/\//i.test(tab.url) &&
            tab.lastActiveAt < cutoff
          ) {
            archiveTab(tab.id);
          }
        }
      }
      // Ad-block subscriptions refresh at most every six hours.
      const subNow = Date.now();
      for (const entry of adSubscriptions()) {
        if (
          subNow - (subscriptionChecks.get(entry.url) ?? 0) >=
          6 * 60 * 60_000
        ) {
          refreshSubscription(entry.url);
        }
      }
      // Feed refreshes ride the same tick, each feed on its own interval.
      const now = Date.now();
      for (const feed of feeds()) {
        if (
          !feedPaused()[feed.url] &&
          !feed.loading &&
          now - (feed.lastChecked ?? 0) >= feedIntervalOf(feed.url) * 60_000
        ) {
          refreshFeed(feed.url);
        }
      }
    }, 5000);
    return () => clearInterval(timer);
  });
  // Restore the automatic update checks preference (default: enabled).
  effect(() => {
    void Storage.getItem("surffish.autoupdatechecks").then((raw) => {
      if (raw === null) return;
      try {
        autoUpdateChecksEnabled.set(JSON.parse(raw) !== false);
      } catch {
        autoUpdateChecksEnabled.set(raw !== "false");
      }
    });
  });
  // Automatic update checks for the app, Bramble, and installed extensions:
  // app checks immediately at launch, extensions/Bramble wait briefly for
  // startup loading & proxy setup, and both re-check every 6 hours.
  effect(() => {
    queueMicrotask(() => {
      if (autoUpdateChecksEnabled()) checkUpdates();
    });
    const extStartupTimer = setTimeout(() => {
      if (autoUpdateChecksEnabled())
        void checkExtensionUpdates({ automatic: true });
    }, 5000);
    const interval = setInterval(() => {
      if (!autoUpdateChecksEnabled()) return;
      checkUpdates();
      void checkExtensionUpdates({ automatic: true });
    }, AUTO_UPDATE_CHECK_INTERVAL_MS);
    return () => {
      clearTimeout(extStartupTimer);
      clearInterval(interval);
    };
  });
  const pendingUpdates = computed(() => {
    const dismissed = new Set(dismissedUpdateKeys());
    const items: Array<{
      key: string;
      label: string;
      section: "about" | "extensions";
    }> = [];
    const appUpdate = updateInfo().update;
    if (appUpdate?.version) {
      const key = `app:${appUpdate.version}`;
      if (!dismissed.has(key)) {
        items.push({
          key,
          label: `Surffish ${appUpdate.version}`,
          section: "about",
        });
      }
    }
    for (const update of extensionUpdates()) {
      if (!update.updateAvailable || !update.latest) continue;
      const isBramble = update.identifier === BRAMBLE_ID;
      const key = isBramble
        ? `bramble:${update.latest}`
        : `ext:${update.identifier}:${update.latest}`;
      if (dismissed.has(key)) continue;
      items.push({
        key,
        label: `${isBramble ? "Bramble" : update.name} ${update.latest}`,
        section: "extensions",
      });
    }
    return items;
  });
  // The overlays' entrance flip: hidden at mount, visible a frame later.
  effect(() => {
    const open =
      paletteOpen() ||
      overviewOpen() ||
      certificateOpen() ||
      settingsOpen() ||
      glanceTarget() !== null;
    if (!open) {
      queueMicrotask(() => entranceFlip.set(0));
      return;
    }
    queueMicrotask(() => entranceFlip.set(0));
    const timer = setTimeout(() => entranceFlip.set(1), 24);
    return () => clearTimeout(timer);
  });

  return (
    <View
      onLayout={({ bounds }) => {
        // Guarded: an unguarded write on every layout pass re-renders
        // the band (which reads frameWidth) and loops the layout.
        if (frameWidth() !== bounds.size.width)
          frameWidth.set(bounds.size.width);
      }}
      style={{
        flex: 1,
        position: "relative",
        backgroundColor: pal().frame,
        backgroundImage: "linear-gradient(155deg, #ffffff14, #ffffff00 70%)",
      }}
    >
      {/* The top band: static at TOOLBAR_HEIGHT, the midpoint between
          the old slim and expanded modes. Nav and the site actions sit
          flat (no containers) beside the address pill. The band is drag
          space between its buttons. */}
      <View
        testID="toolbar"
        desktop={{ windowDrag: true }}
        style={{
          height: toolbarBandHeight(),
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: WINDOW_CONTROLS_WIDTH,
          paddingRight: FRAME_INSET,
          // No painted background: the band, the collapsed rail and the
          // expanded panel all show the root view's frame colour through
          // the window's single native `sidebar` backdrop. Painting the
          // band (translucent or opaque) made it render in a different
          // tone from the panel over the page, and the seam showed at
          // their junction.
        }}
      >
        {/* The nav cluster sits directly after the window-controls
            inset, against the traffic lights — no spacer between them.
            The flex spacer between the nav and the address pill is the
            band's drag space: a plain View press walks up to the band's
            windowDrag flag (a native view there would block the drag). */}
        <View style={{ flexDirection: "row", gap: 2 }}>
          <Each of={toolbarGeometry().nav} key={(id) => id}>
            {(id) => toolbarButtonView(id, "nav")}
          </Each>
        </View>
        <View testID="drag-spacer" style={{ flex: 1, minWidth: 16 }} />
        {/* The address pill: narrow when idle, wide when focused or
            typed into. The input stays mounted, so its value is always
            readable; only its width changes. */}
        <View
          testID="address-wrap"
          style={{
            width: addressPillWidth(),
            height: 22 + 8 * toolbarProgress(),
            borderRadius: 9,
            borderWidth: 1,
            borderColor:
              addressFocused() || toolbarProgress() > 0.35
                ? pal().accent
                : "transparent",
            backgroundColor:
              toolbarProgress() > 0.35 || addressExpanded()
                ? pal().chromeField
                : "transparent",
            paddingHorizontal: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <SymbolIcon
            name="magnifyingglass"
            size={12}
            color={pal().muted}
            style={{ width: 12, height: 12, pointerEvents: "none" }}
          />
          <Input
            ref={(node) => {
              addressRef = node;
            }}
            testID="omnibox"
            accessibilityLabel="Search or enter an address"
            value={address()}
            placeholder="Search or enter an address"
            selectTextOnFocus
            autoCorrect={false}
            submitBehavior="submit"
            onFocus={() => {
              addressExpanded.set(true);
              addressFocused.set(true);
              suggestionIndex.set(0);
              unbindEscape?.();
              unbindEscape = keymap.bind("escape", cancelAddress, {
                when: "always",
                forFocus: true,
              });
              unbindSuggestionKeys?.();
              unbindSuggestionKeys = keymap.bind(
                {
                  ArrowDown: () => {
                    const list = suggestions();
                    if (list.length > 0)
                      suggestionIndex.set(
                        Math.min(suggestionIndex() + 1, list.length - 1),
                      );
                  },
                  ArrowUp: () =>
                    suggestionIndex.set(Math.max(0, suggestionIndex() - 1)),
                },
                { when: "always", forFocus: true },
              );
            }}
            onBlur={() => {
              addressFocused.set(false);
              draft.set(null);
              unbindEscape?.();
              unbindEscape = undefined;
              unbindSuggestionKeys?.();
              unbindSuggestionKeys = undefined;
              addressExpanded.set(false);
            }}
            onChange={(event) => {
              draft.set(event.value);
              suggestionIndex.set(0);
              schedulePreconnect();
            }}
            onSubmit={(event) => submitAddress(event.text)}
            style={{ flex: 1, minWidth: 0, color: pal().ink, fontSize: 13 }}
          />
          {/* The bookmark star lives in the pill, on its right: always
              visible, in the slim and expanded states alike. No dragValue
              and no layout-menu context menu — it is not a toolbar
              button. */}
          <FrameButton
            size={20}
            quiet
            glyph={bookmarked() ? "★" : "☆"}
            icon={bookmarked() ? "star.fill" : "star"}
            testID="toolbar-bookmark"
            label={bookmarked() ? "Remove bookmark" : "Bookmark this tab"}
            selected={bookmarked()}
            onPress={toggleBookmark}
          />
          {address() === "" && !addressFocused() ? (
            <Text style={{ fontSize: 11, color: pal().muted }}>⌘L</Text>
          ) : null}
        </View>
        <View testID="drag-spacer" style={{ flex: 1, minWidth: 16 }} />
        <View style={{ flexDirection: "row", gap: 2 }}>
          <Each of={toolbarGeometry().actions} key={(id) => id}>
            {(id) => toolbarButtonView(id, "actions")}
          </Each>
          {quickUnlockEnabled() && quickUnlockArmed() ? (
            <FrameButton
              size={toolbarButtonSize()}
              glyph="🔑"
              icon="key.fill"
              testID="toolbar-unlock-bramble"
              label="Unlock Bramble"
              onPress={unlockBramble}
            />
          ) : null}
          <Each
            of={extensionInfos().filter(isExtensionPinned)}
            key={(info) => info.identifier}
          >
            {(info) => (
              <ExtensionButton
                buttonRef={(node) => {
                  extensionButtons.set(info().identifier, node);
                }}
                info={info()}
                hasUpdate={extensionUpdates().some(
                  (update) =>
                    update.identifier === info().identifier &&
                    update.updateAvailable,
                )}
                onPress={() => openExtension(info())}
                onContextMenu={(event) =>
                  extensionButtonMenu(info(), event.pagePosition)
                }
              />
            )}
          </Each>
          <View style={{ position: "relative" }}>
            <FrameButton
              size={toolbarButtonSize()}
              glyph="✚"
              icon="puzzlepiece.extension"
              buttonRef={(node) => {
                extensionsMenuButton = node;
              }}
              testID="toolbar-extensions"
              label="Extensions"
              onPress={extensionOverflowMenu}
            />
            {extensionUpdates().some((update) => update.updateAvailable) ? (
              <View
                testID="toolbar-extensions-update-dot"
                style={{
                  position: "absolute",
                  top: 4,
                  right: 4,
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: pal().accent,
                  pointerEvents: "none",
                }}
              />
            ) : null}
          </View>
          <FrameButton
            size={toolbarButtonSize()}
            glyph="…"
            icon="ellipsis"
            testID="toolbar-overflow"
            label="More toolbar actions"
            onPress={openToolbarOverflow}
          />
        </View>
      </View>
      {pendingUpdates().length > 0 && !pageFullscreen() ? (
        <View
          testID="update-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginLeft: pageLeft(),
            marginRight: FRAME_INSET,
            marginBottom: 6,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 10,
            gap: 10,
            backgroundColor: pal().card,
          }}
        >
          <SymbolIcon name="arrow.down.circle" size={16} color={pal().accent} />
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {pendingUpdates().length === 1
              ? `${pendingUpdates()[0].label} available`
              : `${pendingUpdates()
                  .map((item) => item.label)
                  .join(", ")} available`}
          </Text>
          <View
            role="button"
            testID="update-banner-view"
            accessibilityLabel="View updates"
            onPress={() => {
              const target = pendingUpdates().some(
                (item) => item.section === "extensions",
              )
                ? "extensions"
                : "about";
              openSettings(target);
            }}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: pal().rowSelected,
            }}
          >
            <Text
              style={{ fontSize: 12, fontWeight: "600", color: pal().accent }}
            >
              View updates
            </Text>
          </View>
          <View
            role="button"
            testID="update-banner-dismiss"
            accessibilityLabel="Dismiss update notice"
            onPress={() => {
              dismissedUpdateKeys.update((current) => [
                ...new Set([
                  ...current,
                  ...pendingUpdates().map((item) => item.key),
                ]),
              ]);
            }}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 7,
            }}
          >
            <Text style={{ fontSize: 12, color: pal().muted }}>Dismiss</Text>
          </View>
        </View>
      ) : null}
      {currentListing() && !pageFullscreen() ? (
        <View
          testID="store-listing"
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginLeft: pageLeft(),
            marginRight: FRAME_INSET,
            marginBottom: 6,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 10,
            gap: 10,
            backgroundColor: pal().card,
          }}
        >
          <SymbolIcon
            name="puzzlepiece.extension"
            size={16}
            color={pal().muted}
          />
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {installTarget() === currentListing() &&
            (storeError() || storeStatus())
              ? storeError() || storeStatus()
              : currentListing()?.startsWith("amo-slug:")
                ? STORES.firefox
                : STORES.chrome}
          </Text>
          <View
            role="button"
            testID="store-listing-install"
            accessibilityLabel={
              listingInstalled() ? "Manage extension" : "Add to Surffish"
            }
            disabled={extensionBusy()}
            onPress={() => {
              const id = currentListing();
              if (!id) return;
              if (listingInstalled()) manageExtensions();
              else void installStoreId(id);
            }}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: pal().rowSelected,
            }}
          >
            <Text
              style={{ fontSize: 12, fontWeight: "600", color: pal().accent }}
            >
              {listingInstalled() ? "Manage extension" : "Add to Surffish"}
            </Text>
          </View>
        </View>
      ) : null}
      {bookmarkBar() ? (
        <View
          testID="bookmark-bar"
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginLeft: pageLeft(),
            paddingRight: FRAME_INSET,
            paddingBottom: 6,
          }}
        >
          <Scroll horizontal style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Each
                of={bookmarks()
                  .filter((entry) => !entry.folder)
                  .slice()
                  .sort((a, b) => Number(b.pinned) - Number(a.pinned))}
                key={(entry) => entry.url}
              >
                {(entry) => (
                  <View
                    role="button"
                    accessibilityLabel={`Bookmark ${entry().title}`}
                    onPress={() => navigateTo(entry().url)}
                    onContextMenu={(event) =>
                      void Menu.popup(
                        [
                          {
                            label: "Open",
                            onSelect: () => navigateTo(entry().url),
                          },
                          {
                            label: sitePinned(entry().url)
                              ? "Unpin site"
                              : "Pin site",
                            onSelect: () =>
                              togglePinnedSite(entry().url, entry().title),
                          },
                          {
                            label: "Remove",
                            onSelect: () => removeBookmark(entry().url),
                          },
                        ],
                        event.pagePosition,
                      )
                    }
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      maxWidth: 180,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 11, color: pal().accent }}>★</Text>
                    <Text
                      style={{
                        numberOfLines: 1,
                        fontSize: 11,
                        color: pal().ink,
                      }}
                    >
                      {entry().title}
                    </Text>
                  </View>
                )}
              </Each>
              <Each of={bookmarkFolders()} key={(folder) => folder}>
                {(folder) => (
                  <View
                    role="button"
                    accessibilityLabel={`Folder ${folder()}`}
                    onPress={() => {
                      const entries = bookmarks().filter(
                        (entry) => entry.folder === folder(),
                      );
                      void Menu.popup(
                        entries.length > 0
                          ? entries.map((entry) => ({
                              label: `Open ${entry.title}`,
                              onSelect: () => navigateTo(entry.url),
                            }))
                          : [{ label: "Empty folder", disabled: true }],
                      );
                    }}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      maxWidth: 180,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text style={{ fontSize: 11, color: pal().accent }}>▸</Text>
                    <Text
                      style={{
                        numberOfLines: 1,
                        fontSize: 11,
                        color: pal().ink,
                      }}
                    >
                      {folder()}
                    </Text>
                  </View>
                )}
              </Each>
              {bookmarks().length === 0 && bookmarkFolders().length === 0 ? (
                <Text style={{ fontSize: 11, color: pal().muted }}>
                  No bookmarks yet — use the star in the address bar.
                </Text>
              ) : null}
            </View>
          </Scroll>
        </View>
      ) : null}

      {addressFocused() && suggestions().length > 0 && (
        <View
          testID="omnibox-suggestions"
          style={{
            position: "absolute",
            top: toolbarBandHeight() - 3,
            left: Math.round((frameWidth() - addressPillWidth()) / 2),
            width: addressPillWidth(),
            zIndex: 35,
            padding: 6,
            gap: 2,
            ...glassSurface(10),
          }}
        >
          <Each
            of={suggestions()}
            key={(suggestion) => `${suggestion.kind}:${suggestion.url}`}
          >
            {(suggestion) => (
              <View
                role="button"
                accessibilityLabel={`Suggestion ${suggestion().label}`}
                onPress={() => openSuggestion(suggestion())}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor:
                    `${suggestion().kind}:${suggestion().url}` ===
                    selectedSuggestionKey()
                      ? pal().rowSelected
                      : "transparent",
                }}
              >
                <Text style={{ fontSize: 12, color: pal().muted }}>
                  {SUGGESTION_GLYPHS[suggestion().kind]}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    fontSize: 12,
                    color: pal().ink,
                  }}
                >
                  {suggestion().label}
                </Text>
                <Text style={{ fontSize: 10, color: pal().muted }}>
                  {suggestion().kind}
                </Text>
              </View>
            )}
          </Each>
        </View>
      )}

      {renamingGroup() ? (
        <View
          testID="group-rename"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 41,
          }}
        >
          <View
            accessibilityLabel="Cancel group rename"
            onPress={() => renamingGroup.set(null)}
            style={{ ...scrimStyle() }}
          />
          <View
            style={{
              marginTop: 160,
              marginHorizontal: 300,
              padding: 14,
              gap: 10,
              ...glassSurface(12),
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: pal().ink }}>
              Rename group
            </Text>
            <Input
              testID="group-rename-input"
              autoFocus
              value={renamingGroup()?.draft ?? ""}
              placeholder="Group name"
              accessibilityLabel="Group name"
              autoCorrect={false}
              submitBehavior="submit"
              onChange={(event) =>
                renamingGroup.update((current) =>
                  current ? { ...current, draft: event.value } : current,
                )
              }
              onSubmit={() => submitGroupRename()}
              style={{
                height: 32,
                paddingHorizontal: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: pal().hairline,
                backgroundColor: pal().field,
                color: pal().ink,
              }}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View
                testID="group-rename-cancel"
                role="button"
                accessibilityLabel="Cancel group rename"
                onPress={() => renamingGroup.set(null)}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  height: 30,
                  paddingHorizontal: 14,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: pal().hairline,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 12, color: pal().ink }}>Cancel</Text>
              </View>
              <View
                testID="group-rename-save"
                role="button"
                accessibilityLabel="Save group name"
                onPress={() => submitGroupRename()}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  height: 30,
                  paddingHorizontal: 14,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pal().accent,
                }}
              >
                <Text style={{ fontSize: 12, color: "#ffffff" }}>Save</Text>
              </View>
            </View>
          </View>
        </View>
      ) : null}
      {paletteOpen() ? (
        <View
          testID="command-palette"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 40,
          }}
        >
          <View
            accessibilityLabel="Close command palette"
            onPress={() => paletteOpen.set(false)}
            style={{ ...scrimStyle() }}
          />
          <View
            style={{
              marginTop: 90,
              marginHorizontal: 140,
              padding: 10,
              gap: 8,
              ...glassSurface(12),
              ...entranceStyle(),
            }}
          >
            <Input
              testID="palette-input"
              autoFocus
              value={paletteQuery()}
              placeholder="Type a command…"
              accessibilityLabel="Command palette"
              autoCorrect={false}
              submitBehavior="submit"
              onFocus={() => {
                unbindPaletteKeys?.();
                unbindPaletteKeys = keymap.bind(
                  {
                    ArrowDown: () => {
                      const list = paletteMatches();
                      if (list.length > 0)
                        paletteIndex.set(
                          Math.min(paletteIndex() + 1, list.length - 1),
                        );
                    },
                    ArrowUp: () =>
                      paletteIndex.set(Math.max(0, paletteIndex() - 1)),
                    escape: () => paletteOpen.set(false),
                  },
                  { when: "always", forFocus: true },
                );
              }}
              onBlur={() => {
                unbindPaletteKeys?.();
                unbindPaletteKeys = undefined;
              }}
              onChange={(event) => {
                paletteQuery.set(event.value);
                paletteIndex.set(0);
              }}
              onSubmit={() => {
                const list = paletteMatches();
                if (list.length === 0) return;
                const chosen = list[Math.min(paletteIndex(), list.length - 1)];
                paletteOpen.set(false);
                chosen.run();
              }}
              style={{
                height: 32,
                borderRadius: 8,
                paddingHorizontal: 10,
                backgroundColor: pal().field,
                color: pal().ink,
                fontSize: 13,
              }}
            />
            <Scroll style={{ maxHeight: 320 }}>
              <Each of={paletteMatches()} key={(action) => action.label}>
                {(action) => (
                  <View
                    role="button"
                    accessibilityLabel={`Command ${action().label}`}
                    onPress={() => {
                      paletteOpen.set(false);
                      action().run();
                    }}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 7,
                      borderRadius: 6,
                      backgroundColor:
                        action().label === selectedActionLabel()
                          ? pal().rowSelected
                          : "transparent",
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      {action().label}
                    </Text>
                  </View>
                )}
              </Each>
            </Scroll>
          </View>
        </View>
      ) : null}

      {/* The kill switch's banner: while the tunnel is down with the
          switch on, traffic is blocked (Electron's ProxyDownBanner). Sites
          with a Direct rule still load — the native side excludes them from
          the proxy — and Retry brings the tunnel up now. */}
      {proxyBlocked() ? (
        <View
          testID="proxy-down-bar"
          style={{
            marginLeft: pageLeft(),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {`Proxy down – traffic blocked. Can't reach ${
              sshStatus().endpoint ?? `socks5h://127.0.0.1:${sshPort()}`
            }. Sites routed through it stay offline until it's back (kill switch); sites with a Direct rule still load.`}
          </Text>
          <FrameButton
            glyph="⟳"
            icon="arrow.clockwise"
            testID="proxy-retry"
            label="Retry proxy"
            onPress={retrySshTunnel}
          />
        </View>
      ) : null}

      {findOpen() && (
        <View
          testID="find-bar"
          style={{
            marginLeft: pageLeft(),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Input
            testID="find-input"
            value={findQuery()}
            placeholder="Find in page"
            accessibilityLabel="Find in page"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(event) => findQuery.set(event.value)}
            onSubmit={(event) => {
              // In split view the search covers both visible panes.
              const panes =
                splitActive() && splitWith() !== null
                  ? [activeId(), splitWith() as number]
                  : [activeId()];
              for (const pane of panes) {
                tabRefs.get(pane)?.command("find", { query: event.text });
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 28,
              borderRadius: 8,
              paddingHorizontal: 10,
              backgroundColor: pal().field,
              color: pal().ink,
              fontSize: 12,
            }}
          />
          <FrameButton
            glyph="‹"
            icon="chevron.backward"
            label="Previous match"
            onPress={() => {
              const panes =
                splitActive() && splitWith() !== null
                  ? [activeId(), splitWith() as number]
                  : [activeId()];
              for (const pane of panes) {
                tabRefs.get(pane)?.command("findStep", { delta: -1 });
              }
            }}
          />
          <FrameButton
            glyph="›"
            icon="chevron.forward"
            label="Next match"
            onPress={() => {
              const panes =
                splitActive() && splitWith() !== null
                  ? [activeId(), splitWith() as number]
                  : [activeId()];
              for (const pane of panes) {
                tabRefs.get(pane)?.command("findStep", { delta: 1 });
              }
            }}
          />
          <Text style={{ fontSize: 11, color: pal().muted, minWidth: 70 }}>
            {splitActive() && splitWith() !== null
              ? (() => {
                  const results = [activeId(), splitWith() as number]
                    .map((pane) => findResults()[pane])
                    .filter((result) => result !== undefined);
                  const total = results.reduce(
                    (sum, result) => sum + result.count,
                    0,
                  );
                  const current = results.find((result) => result.index >= 0);
                  return total
                    ? `${(current?.index ?? 0) + 1} of ${total}`
                    : "no matches";
                })()
              : findResult().count
                ? `${findResult().index + 1} of ${findResult().count}`
                : "no matches"}
          </Text>
          <FrameButton
            glyph="×"
            icon="xmark"
            label="Close find"
            onPress={() => findOpen.set(false)}
          />
        </View>
      )}

      {activeTab() && (permissionPrompts()[activeId()] ?? []).length > 0 ? (
        <View
          testID="permission-bar"
          style={{
            marginLeft: pageLeft(),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {`${(permissionPrompts()[activeId()] ?? [])[0].host} wants to use the ${(permissionPrompts()[activeId()] ?? [])[0].kind}`}
          </Text>
          <FrameButton
            glyph="✓"
            icon="checkmark"
            label="Allow"
            onPress={() => decidePermission(true)}
          />
          <FrameButton
            glyph="✕"
            icon="xmark"
            label="Deny"
            onPress={() => decidePermission(false)}
          />
        </View>
      ) : null}

      {/* The screen-share ask: the page's getDisplayMedia request waiting
          for the frame's decision (Electron's per-prompt consent — the
          system picker, shown after Allow, chooses what is shared). */}
      {screenShareAsk() !== null && screenShareAsk()!.tabId === activeId() ? (
        <View
          testID="screen-share-bar"
          style={{
            marginLeft: pageLeft(),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {`${screenShareAsk()!.host} wants to share your screen`}
          </Text>
          <FrameButton
            glyph="✓"
            icon="checkmark"
            label="Share screen"
            onPress={() => answerScreenShare(true)}
          />
          <FrameButton
            glyph="✕"
            icon="xmark"
            label="Don't share"
            onPress={() => answerScreenShare(false)}
          />
        </View>
      ) : null}

      {/* A non-mail external-app link from a site without an answer: the
          ask writes the site's persisted choice (Electron's per-site
          "Open external apps" switch has no prompt of its own — the NSH
          frame has no site menu to carry it). */}
      {externalAsk() !== null && externalAsk()!.tabId === activeId() ? (
        <View
          testID="external-ask-bar"
          style={{
            marginLeft: pageLeft(),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, color: pal().ink }}>
            {`${externalAsk()!.host} wants to open an external app`}
          </Text>
          <FrameButton
            glyph="↗"
            icon="arrow.up.right.square"
            label="Open"
            onPress={() => answerExternalAsk(true)}
          />
          <FrameButton
            glyph="✕"
            icon="xmark"
            label="Not now"
            onPress={() => answerExternalAsk(false)}
          />
        </View>
      ) : null}

      {certificateOpen() ? (
        <View
          testID="certificate-panel"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 40,
          }}
        >
          <View
            accessibilityLabel="Dismiss certificate"
            onPress={() => certificateOpen.set(false)}
            style={{ ...scrimStyle() }}
          />
          <View
            style={{
              marginTop: 90,
              marginHorizontal: 140,
              padding: 12,
              gap: 8,
              ...glassSurface(12),
              ...entranceStyle(),
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text
                style={{ fontSize: 14, fontWeight: "700", color: pal().ink }}
              >
                Certificate
              </Text>
              <View style={{ flex: 1 }} />
              <FrameButton
                glyph="×"
                icon="xmark"
                label="Close certificate"
                onPress={() => certificateOpen.set(false)}
              />
            </View>
            {activeTab() && certificates()[activeId()] ? (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 12, color: pal().muted }}>
                  {certificates()[activeId()].url}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: certificates()[activeId()].valid
                      ? pal().accent
                      : pal().ink,
                  }}
                >
                  {certificates()[activeId()].valid ? "Trusted" : "Not trusted"}
                </Text>
                <Each
                  of={certificates()[activeId()].chain}
                  key={(name) => name}
                >
                  {(name) => (
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      {name()}
                    </Text>
                  )}
                </Each>
              </View>
            ) : (
              <Text style={{ fontSize: 12, color: pal().muted }}>
                No certificate for this page yet.
              </Text>
            )}
          </View>
        </View>
      ) : null}

      {overviewOpen() ? (
        <View
          testID="tab-overview"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 40,
          }}
        >
          <View
            accessibilityLabel="Dismiss overview"
            onPress={() => overviewOpen.set(false)}
            style={{ ...scrimStyle() }}
          />
          <View
            style={{
              marginTop: 70,
              marginHorizontal: 100,
              padding: 12,
              gap: 10,
              ...glassSurface(12),
              ...entranceStyle(),
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text
                style={{ fontSize: 14, fontWeight: "700", color: pal().ink }}
              >
                Tabs
              </Text>
              <View style={{ flex: 1 }} />
              <FrameButton
                glyph="×"
                icon="xmark"
                label="Close overview"
                onPress={() => overviewOpen.set(false)}
              />
            </View>
            <Input
              testID="overview-search"
              value={overviewQuery()}
              placeholder="Search tabs"
              accessibilityLabel="Search tabs"
              autoCorrect={false}
              submitBehavior="submit"
              onSubmit={() => {
                const list = overviewMatches();
                const first = list[0];
                if (first) {
                  overviewOpen.set(false);
                  selectTab(first.id);
                }
              }}
              style={{
                height: 30,
                borderRadius: 8,
                paddingHorizontal: 10,
                backgroundColor: pal().field,
                color: pal().ink,
                fontSize: 12,
              }}
            />
            <Scroll style={{ maxHeight: 340 }}>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <Each of={overviewMatches()} key={(tab) => tab.id}>
                  {(tab) => (
                    <View
                      role="button"
                      accessibilityLabel={`Tab ${tab().title || tab().url || "New tab"}`}
                      onPress={() => {
                        overviewOpen.set(false);
                        // A popped-out tab comes back from its window.
                        if (tab().mini) miniWindowRefs.get(tab().id)?.close();
                        else selectTab(tab().id);
                      }}
                      onContextMenu={(event) =>
                        void Menu.popup(
                          [
                            {
                              label: "Select tab",
                              onSelect: () => {
                                overviewOpen.set(false);
                                if (tab().mini)
                                  miniWindowRefs.get(tab().id)?.close();
                                else selectTab(tab().id);
                              },
                            },
                            {
                              label: "Duplicate tab",
                              onSelect: () => duplicateTabById(tab().id),
                            },
                            {
                              label: tab().pinned ? "Unpin tab" : "Pin tab",
                              onSelect: () => pinTabById(tab().id),
                            },
                            {
                              label: "Close tab",
                              onSelect: () => {
                                if (tab().mini)
                                  miniWindowRefs.get(tab().id)?.close();
                                closeTab(tab().id);
                              },
                            },
                          ],
                          event.pagePosition,
                        )
                      }
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        width: 200,
                        padding: 10,
                        gap: 6,
                        borderRadius: 10,
                        backgroundColor:
                          tab().id === activeId()
                            ? pal().rowSelected
                            : pal().field,
                        borderWidth: 1,
                        borderColor: pal().hairline,
                      }}
                    >
                      <Text
                        style={{
                          numberOfLines: 1,
                          fontSize: 12,
                          color: pal().ink,
                        }}
                      >
                        {tab().title || tab().url || "New tab"}
                      </Text>
                      <Text
                        style={{
                          numberOfLines: 1,
                          fontSize: 10,
                          color: pal().muted,
                        }}
                      >
                        {`${tab().private ? "Private · " : ""}${tab().pinned ? "Pinned · " : ""}${cleanLinkUrl(tab().url)}`}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
              {archivedTabs().length > 0 ? (
                <View style={{ marginTop: 12, gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: pal().muted,
                    }}
                  >
                    ARCHIVED
                  </Text>
                  <Each of={archivedTabs()} key={(entry) => entry.url}>
                    {(entry) => (
                      <View
                        role="button"
                        accessibilityLabel={`Restore ${entry().title || entry().url}`}
                        onPress={() => {
                          overviewOpen.set(false);
                          restoreArchived(entry().url);
                        }}
                        onContextMenu={(event) =>
                          void Menu.popup(
                            [
                              {
                                label: "Restore",
                                onSelect: () => {
                                  overviewOpen.set(false);
                                  restoreArchived(entry().url);
                                },
                              },
                              {
                                label: "Remove from archive",
                                onSelect: () => {
                                  const rest = archivedTabs().filter(
                                    (item) => item.url !== entry().url,
                                  );
                                  archivedTabs.set(rest);
                                  persist("surffish.archived", rest);
                                },
                              },
                            ],
                            event.pagePosition,
                          )
                        }
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{ paddingVertical: 4 }}
                      >
                        <Text
                          style={{
                            numberOfLines: 1,
                            fontSize: 12,
                            color: pal().ink,
                          }}
                        >
                          {entry().title || entry().url}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              ) : null}
            </Scroll>
          </View>
        </View>
      ) : null}

      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: "row",
          // No paddingLeft: the left lane (collapsed rail / expanded
          // panel) is an in-flow sibling below, so the page docks
          // against it. Only the rail-unavailable state (Settings /
          // page fullscreen) keeps the bare frame inset.
          paddingLeft: railAvailable() ? 0 : FRAME_INSET,
          paddingRight: FRAME_INSET,
          paddingBottom: FRAME_INSET,
          position: "relative",
        }}
      >
        {railAvailable() && (
          <View
            testID="vertical-tabs"
            onMouseEnter={enterRail}
            onMouseLeave={leaveRail}
            // The rail's empty background drags the window; its icon
            // rows keep their presses.
            desktop={{ windowDrag: true }}
            style={{
              // The left lane, in flow: RAIL_WIDTH collapsed, the
              // panel's width when open, interpolated by railProgress.
              // One container swaps between the icon column and the
              // panel, so the lane stays flush at the window's left
              // edge and the page docks against whichever surface is
              // showing.
              width: railLaneWidth(),
              alignSelf: "stretch",
              overflow: "hidden",
            }}
          >
            {/* The rail: an always-visible icon column — pinned tabs
                first, then the rest — with New tab and the panel pin. */}
            <View
              onMouseEnter={enterRail}
              onMouseLeave={leaveRail}
              accessibilityElementsHidden={railProgress() > 0.5}
              disabled={railProgress() > 0.5}
              style={{
                flex: railProgress() > 0.5 ? 0 : 1,
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 3,
                paddingLeft: FRAME_INSET,
                opacity: 1 - railProgress(),
                display: railProgress() > 0.5 ? "none" : "flex",
              }}
            >
              {/* The empty rail space must drag the window: the runtime's
                  drag walk stops at a touch-handling view (this scroll)
                  before consulting ancestors, so the flag rides here —
                  the tab rows inside keep their presses. */}
              <Scroll
                style={{ flex: 1, minHeight: 0, alignSelf: "stretch" }}
                desktop={{ windowDrag: true }}
              >
                <View style={{ gap: 4 }}>
                  {pinnedSites().length > 0 ? (
                    <View>
                      {/* Pin cluster: the first pin's mark, then a "+N"
                          chip for the rest; the chip reveals the panel,
                          whose pins row is where a specific pin opens. */}
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <View
                          role="button"
                          accessibilityLabel={`Pinned site ${pinnedSites()[0].title}`}
                          onPress={() => navigateTo(pinnedSites()[0].url)}
                          onContextMenu={(event) =>
                            void Menu.popup(
                              [
                                {
                                  label: "Unpin site",
                                  onSelect: () =>
                                    togglePinnedSite(
                                      pinnedSites()[0].url,
                                      pinnedSites()[0].title,
                                    ),
                                },
                              ],
                              event.pagePosition,
                            )
                          }
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            width: 32,
                            height: 32,
                            alignItems: "center",
                            justifyContent: "center",
                            borderRadius: 8,
                            backgroundColor: pal().chromeField,
                          }}
                        >
                          <TabMark
                            tab={{
                              url: pinnedSites()[0].url,
                              favicon: tabs().find(
                                (tab) =>
                                  !tab.private &&
                                  originOf(tab.url) ===
                                    originOf(pinnedSites()[0].url),
                              )?.favicon,
                            }}
                            selected={
                              originOf(activeTab()?.url ?? "") ===
                              originOf(pinnedSites()[0].url)
                            }
                          />
                        </View>
                        {pinnedSites().length > 1 ? (
                          <View
                            role="button"
                            testID="rail-pin-cluster-more"
                            accessibilityLabel={`${pinnedSites().length - 1} more pinned sites`}
                            onPress={enterRail}
                            onContextMenu={(event) =>
                              void Menu.popup(
                                pinnedSites().map((site) => ({
                                  label: site.title || site.url,
                                  onSelect: () => addTab(site.url),
                                })),
                                event.pagePosition,
                              )
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              height: 24,
                              minWidth: 24,
                              paddingHorizontal: 6,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 12,
                              backgroundColor: pal().chromeField,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                color: pal().ink,
                              }}
                            >{`+${pinnedSites().length - 1}`}</Text>
                          </View>
                        ) : null}
                      </View>
                      <View
                        style={{
                          height: 1,
                          backgroundColor: pal().hairline,
                          marginVertical: 4,
                        }}
                      />
                    </View>
                  ) : null}
                  <Each of={orderedTabsOf(visibleTabs())} key={(tab) => tab.id}>
                    {(tab) => (
                      <View
                        role="button"
                        accessibilityLabel={`Rail tab ${tab().title || tab().url || "New tab"}`}
                        accessibilityState={{
                          selected: tab().id === activeId(),
                        }}
                        tooltip={
                          <FrameTooltip label={tab().title || tab().url} />
                        }
                        onPress={() => selectTab(tab().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        focusVisibleStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          width: 32,
                          height: 32,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: 8,
                          backgroundColor:
                            tab().id === activeId()
                              ? pal().chromeSelection
                              : "transparent",
                        }}
                      >
                        <TabMark
                          tab={tab()}
                          selected={tab().id === activeId()}
                        />
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
              <FrameButton
                glyph="+"
                icon="plus"
                label="New tab"
                onPress={() => addTabPage()}
              />
              <FrameButton
                glyph="▦"
                icon="square.grid.2x2"
                label={`Space: ${activeSpaceName()}`}
                onPress={() => {
                  const index = spaces().findIndex(
                    (space) => space.id === activeSpaceId(),
                  );
                  switchSpace(
                    spaces()[(index + 1) % Math.max(1, spaces().length)].id,
                  );
                }}
                onContextMenu={(event) =>
                  void Menu.popup(
                    [
                      ...spaces().map((space) => ({
                        label:
                          space.id === activeSpaceId()
                            ? `${space.name} ✓`
                            : space.name,
                        onSelect: () => switchSpace(space.id),
                      })),
                      { label: "New space", onSelect: () => newSpace() },
                      {
                        label: "Manage spaces…",
                        onSelect: () => openSettings("general"),
                      },
                    ],
                    event.pagePosition,
                  )
                }
              />
              <FrameButton
                glyph={railPinned() ? "◫" : "▯"}
                icon={railPinned() ? "pin.fill" : "pin"}
                testID="rail-pin"
                label={railPinned() ? "Unpin tab panel" : "Pin tab panel open"}
                selected={railPinned()}
                onPress={() => toggleRailPin()}
              />
            </View>
            {/* The rail panel, in flow in the left lane beside the
                page column: it starts directly under the band (this
                row is the first thing below it) and the page resizes
                as its width opens, so band, panel and page share one
                continuous frame. No painted background or blur
                anywhere here — the root view's frame colour over the
                window's single native `sidebar` backdrop shows
                through, so there is no tone step at the band/panel
                junction. */}
            <View
              testID="rail-panel"
              accessibilityElementsHidden={!(railProgress() > 0.5)}
              disabled={!(railProgress() > 0.5)}
              style={{
                // Width and opacity follow railProgress; past the
                // halfway point the panel takes the lane's full height
                // and pointer events, leaving the icon column the
                // whole lane before that.
                width: railPanelWidth() * railProgress(),
                flex: railProgress() > 0.5 ? 1 : 0,
                flexShrink: 0,
                overflow: "hidden",
                opacity: railProgress(),
                pointerEvents: railProgress() > 0.5 ? "auto" : "none",
              }}
            >
              <View
                testID="rail-panel-surface"
                onMouseEnter={enterRail}
                onMouseLeave={leaveRail}
                desktop={{ windowDrag: true }}
                style={{
                  width: railPanelWidth(),
                  flex: 1,
                  gap: 7,
                  paddingTop: 8,
                  paddingBottom: 8,
                  paddingLeft: 10,
                  paddingRight: 12,
                  // No painted background, glass or blur: the surface shows
                  // the root view's frame colour through the window's single
                  // native backdrop, exactly as the band above it does.
                  // Only the right hairline separates it from the page.
                  borderWidth: 0,
                  borderRightWidth: 1,
                  borderRightColor: pal().hairline,
                }}
              >
                <View
                  desktop={{ windowDrag: true }}
                  style={{
                    height: 30,
                    flexDirection: "row",
                    alignItems: "center",
                    paddingLeft: 8,
                  }}
                >
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      numberOfLines: 1,
                      fontSize: 13,
                      fontWeight: "600",
                      color: pal().ink,
                    }}
                  >
                    Tabs
                  </Text>
                  <FrameButton
                    compact
                    quiet
                    glyph={railPinned() ? "◫" : "▯"}
                    icon={railPinned() ? "pin.fill" : "pin"}
                    testID="rail-panel-pin"
                    label={
                      railPinned() ? "Unpin tab panel" : "Pin tab panel open"
                    }
                    selected={railPinned()}
                    onPress={() => toggleRailPin()}
                  />
                  <FrameButton
                    compact
                    glyph="×"
                    icon="xmark"
                    label="Close panel"
                    onPress={collapseRail}
                  />
                </View>
                {pinnedSites().length > 0 ? (
                  <Scroll
                    horizontal
                    style={{ height: 36, flexGrow: 0, flexShrink: 0 }}
                  >
                    <View style={{ flexDirection: "row", gap: 5 }}>
                      <Each of={pinnedSites()} key={(site) => site.url}>
                        {(site) => (
                          <View
                            role="button"
                            accessibilityLabel={`Pinned site ${site().title}`}
                            onPress={() => navigateTo(site().url)}
                            onContextMenu={(event) =>
                              void Menu.popup(
                                [
                                  {
                                    label: "Open in new tab",
                                    onSelect: () => addTab(site().url),
                                  },
                                  {
                                    label: "Unpin site",
                                    onSelect: () =>
                                      togglePinnedSite(
                                        site().url,
                                        site().title,
                                      ),
                                  },
                                ],
                                event.pagePosition,
                              )
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            focusVisibleStyle={{
                              backgroundColor: pal().rowHover,
                            }}
                            style={{
                              width: 36,
                              height: 34,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 9,
                              backgroundColor: pal().chromeField,
                            }}
                          >
                            <TabMark
                              tab={{
                                url: site().url,
                                favicon: tabs().find(
                                  (tab) =>
                                    !tab.private &&
                                    originOf(tab.url) === originOf(site().url),
                                )?.favicon,
                              }}
                              selected={
                                originOf(activeTab()?.url ?? "") ===
                                originOf(site().url)
                              }
                            />
                          </View>
                        )}
                      </Each>
                    </View>
                  </Scroll>
                ) : null}
                <View
                  role="button"
                  accessibilityLabel="New tab"
                  onPress={() => addTabPage()}
                  hoverStyle={{ backgroundColor: pal().rowHover }}
                  focusVisibleStyle={{ backgroundColor: pal().rowHover }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    height: 32,
                    gap: 10,
                    paddingHorizontal: 9,
                    borderRadius: 8,
                  }}
                >
                  <SymbolIcon
                    name="plus"
                    size={13}
                    weight="medium"
                    color={pal().muted}
                    style={{ width: 20, height: 14, pointerEvents: "none" }}
                  />
                  <Text style={{ fontSize: 13, color: pal().muted }}>
                    New Tab
                  </Text>
                </View>
                {selectedTabIds().length > 1 ? (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      borderRadius: 8,
                      backgroundColor: pal().chromeField,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().ink }}>
                      {`${selectedTabIds().length} tabs selected`}
                    </Text>
                    <View
                      role="button"
                      accessibilityLabel="Group selected tabs"
                      onPress={(event) =>
                        void Menu.popup(
                          [
                            ...TAB_GROUP_COLORS.map((entry) => ({
                              label: `Group: ${entry.name}`,
                              onSelect: () =>
                                setTabGroupColors(
                                  selectedTabIds(),
                                  entry.color,
                                ),
                            })),
                            {
                              label: "No group",
                              onSelect: () =>
                                setTabGroupColors(selectedTabIds(), null),
                            },
                          ],
                          event.pagePosition,
                        )
                      }
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                    >
                      <Text style={{ fontSize: 12, color: pal().ink }}>
                        Group…
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel="Clear tab selection"
                      onPress={() => selectedTabIds.set([])}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                    >
                      <Text style={{ fontSize: 12, color: pal().ink }}>
                        Clear
                      </Text>
                    </View>
                  </View>
                ) : null}
                <TabStrip
                  tabsOf={visibleTabs}
                  activeIdOf={activeId}
                  selectedIdsOf={selectedTabIds}
                  orientation="vertical"
                  onSelect={clickTab}
                  onClose={closeTab}
                  onDropTab={moveTab}
                  onGroupColor={setTabGroupColor}
                  onGroupColorAll={setGroupColorAll}
                  onToggleGroupCollapsed={toggleGroupCollapsed}
                  onSplitWith={splitWithTab}
                  onPopOut={popOutTab}
                  onSetVolume={setTabVolume}
                  onToggleMute={toggleTabMute}
                  onDuplicate={duplicateTabById}
                  onPin={pinTabById}
                  onReload={reloadTabById}
                  onBookmark={bookmarkTabById}
                  onCopyUrl={copyTabUrl}
                  onCloseOthers={closeOtherTabs}
                  onArchive={archiveTab}
                />
                {railArchiveOpen() ? (
                  <Scroll style={{ height: 150 }}>
                    <View style={{ gap: 2, paddingBottom: 4 }}>
                      <Text
                        style={{
                          fontSize: 10,
                          color: pal().muted,
                          marginBottom: 2,
                        }}
                      >
                        ARCHIVED
                      </Text>
                      <Each of={archivedTabs()} key={(entry) => entry.url}>
                        {(entry) => (
                          <View
                            role="button"
                            accessibilityLabel={`Restore ${entry().title || entry().url}`}
                            onPress={() => {
                              railArchiveOpen.set(false);
                              restoreArchived(entry().url);
                            }}
                            onContextMenu={(event) =>
                              void Menu.popup(
                                [
                                  {
                                    label: "Restore",
                                    onSelect: () => {
                                      railArchiveOpen.set(false);
                                      restoreArchived(entry().url);
                                    },
                                  },
                                  {
                                    label: "Remove from archive",
                                    onSelect: () => {
                                      const rest = archivedTabs().filter(
                                        (item) => item.url !== entry().url,
                                      );
                                      archivedTabs.set(rest);
                                      persist("surffish.archived", rest);
                                    },
                                  },
                                ],
                                event.pagePosition,
                              )
                            }
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{
                              paddingVertical: 4,
                              paddingHorizontal: 4,
                              borderRadius: 6,
                            }}
                          >
                            <Text
                              style={{
                                numberOfLines: 1,
                                fontSize: 12,
                                color: pal().ink,
                              }}
                            >
                              {entry().title || entry().url}
                            </Text>
                          </View>
                        )}
                      </Each>
                      {archivedTabs().length === 0 ? (
                        <Text style={{ fontSize: 11, color: pal().muted }}>
                          No archived tabs
                        </Text>
                      ) : null}
                    </View>
                  </Scroll>
                ) : null}
                <View style={{ height: 1, backgroundColor: pal().hairline }} />
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <View
                    role="button"
                    testID="rail-space"
                    accessibilityLabel={`Space ${activeSpaceName()}`}
                    onPress={() =>
                      void Menu.popup([
                        ...spaces().map((space) => ({
                          label:
                            space.id === activeSpaceId()
                              ? `${space.name} ✓`
                              : space.name,
                          onSelect: () => switchSpace(space.id),
                        })),
                        { label: "New space", onSelect: () => newSpace() },
                      ])
                    }
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    focusVisibleStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 6,
                      paddingVertical: 4,
                      borderRadius: 6,
                    }}
                  >
                    <SymbolIcon
                      name="square.stack"
                      size={12}
                      color={pal().muted}
                      style={{ width: 12, height: 12, pointerEvents: "none" }}
                    />
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        numberOfLines: 1,
                        fontSize: 11,
                        color: pal().ink,
                      }}
                    >
                      {activeSpaceName()}
                    </Text>
                  </View>
                  <FrameButton
                    compact
                    glyph="🗃"
                    icon="archivebox"
                    testID="rail-archive-toggle"
                    label={
                      railArchiveOpen()
                        ? "Hide archived tabs"
                        : "Show archived tabs"
                    }
                    selected={railArchiveOpen()}
                    onPress={() => railArchiveOpen.set(!railArchiveOpen())}
                  />
                  <FrameButton
                    compact
                    glyph="⚙"
                    icon="gearshape"
                    testID="rail-settings"
                    label="Settings"
                    onPress={() => {
                      collapseRail();
                      openSettings();
                    }}
                  />
                  <FrameButton
                    compact
                    glyph="⏻"
                    icon="power"
                    testID="rail-quit"
                    label="Quit Surffish"
                    onPress={() => Menu.perform("quit")}
                  />
                </View>
              </View>
              {/* The right edge drags the panel's width. */}
              <View
                testID="rail-resize"
                onMouseEnter={enterRail}
                onMouseLeave={leaveRail}
                onMouseMove={(event) => {
                  if (event.pressedButton === "left") {
                    railResizeFrom(event.pagePosition.x);
                  }
                }}
                onTouchMove={(event) => railResizeFrom(event.pageX)}
                onMouseUp={() => {
                  railResizeDrag = null;
                }}
                onTouchEnd={() => {
                  railResizeDrag = null;
                }}
                style={{
                  position: "absolute",
                  right: 0,
                  top: 0,
                  bottom: 0,
                  width: 8,
                  cursor: "col-resize",
                }}
              />
            </View>
          </View>
        )}

        {/* The page column: flex:1 beside the in-flow rail panel, so
            the page resizes (docks) as the panel opens on hover. */}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            position: "relative",
            paddingRight:
              shelfOpenSig() && !pageFullscreen() ? shelfWidth() + 8 : 0,
            transitionProperty: "opacity, transform",
            transitionDuration: 180,
            transitionTimingFunction: "ease-out",
          }}
        >
          {/* Keep web pages mounted while the Settings tab is active. */}
          <View
            style={{
              flex: 1,
              minWidth: 0,
              display: settingsOpen() ? "none" : "flex",
            }}
          >
            <View
              testID="page-inset"
              onLayout={(event) =>
                splitBounds.set({
                  x: event.bounds.origin.x,
                  width: event.bounds.size.width,
                })
              }
              style={{
                position: "relative",
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                flexDirection: splitActive() ? "row" : "column",
                // The frame provides the material. The page is a quiet
                // inset, not another elevated sheet of glass.
                borderRadius: 12,
                backgroundColor: pal().card,
              }}
            >
              {awaitingStartupProxy() && activeTab()?.page === "web" ? (
                <Text style={{ color: pal().muted, padding: 16 }}>
                  Connecting to SSH proxy…
                </Text>
              ) : null}
              <Each
                of={pageTabs()}
                key={(tab) =>
                  `${tab.id}:${tab.page}:${tab.sleeping ? "slept" : "live"}`
                }
              >
                {(tab) =>
                  tab().sleeping ? (
                    <View
                      testID={`slept-${tab().id}`}
                      style={{
                        flex: paneFlex(tab().id),
                        alignItems: "center",
                        justifyContent: "center",
                        display:
                          tab().id === activeId() || tab().id === splitWith()
                            ? "flex"
                            : "none",
                        position: "relative",
                        overflow: "hidden",
                      }}
                    >
                      {tabBitmaps()[tab().id] ? (
                        <Image
                          src={tabBitmaps()[tab().id]}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            width: "100%",
                            height: "100%",
                            opacity: 0.6,
                            transitionProperty: "opacity",
                            transitionDuration: 240,
                          }}
                        />
                      ) : null}
                      <View
                        style={{
                          backgroundColor: pal().card,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 6,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().muted }}>
                          Tab slept — select it to wake
                        </Text>
                      </View>
                    </View>
                  ) : tab().page === "newtab" ? (
                    <View
                      style={{
                        flex: paneFlex(tab().id),
                        display:
                          tab().id === activeId() || tab().id === splitWith()
                            ? "flex"
                            : "none",
                      }}
                    >
                      <NewTabView
                        onSettings={() => openSettings("appearance")}
                        bookmarks={bookmarks()}
                        recent={history()}
                        favicons={faviconMapOf(tabs())}
                        onOpen={(url) => openInTab(tab().id, url)}
                        onOpenNewTab={(url) => addTab(url)}
                      />
                    </View>
                  ) : (
                    <View
                      style={{
                        flex: paneFlex(tab().id),
                        minWidth: 0,
                        position: "relative",
                        display:
                          tab().id === activeId() || tab().id === splitWith()
                            ? "flex"
                            : "none",
                        // The page settles in: it eases up as its load
                        // finishes instead of snapping from white.
                        opacity: tab().loading ? 0.85 : 1,
                        transitionProperty: "opacity",
                        transitionDuration: 240,
                      }}
                    >
                      <TabWeb
                        ref={(node) => {
                          tabRefs.set(tab().id, node);
                        }}
                        testID={`page-${tab().id}`}
                        // A remount (a wake, a new-window request, a split)
                        // reloads where the tab actually is, not where it
                        // was created.
                        initial={
                          tab().page === "web"
                            ? { ...tab().initial, url: tab().url }
                            : tab().initial
                        }
                        active={tab().id === activeId()}
                        onOpenTab={(event) => {
                          // With Glance on, a new-window request becomes a
                          // floating sheet over the page instead of a tab.
                          if (glanceEnabled() && glanceTarget() === null) {
                            glanceTarget.set({
                              url: event.url,
                              request: event.request,
                            });
                            return;
                          }
                          addTab(event.url, false, event.request);
                        }}
                        onOpenExtensionPage={(event) => addTab(event.url)}
                        onFind={(result) => {
                          findResults.update((current) => ({
                            ...current,
                            [tab().id]: result,
                          }));
                          if (tab().id === activeId()) findResult.set(result);
                        }}
                        onDownload={(item) => recordDownload(item)}
                        onDownloadProgress={(event) =>
                          recordDownloadProgress(event.id, event.progress)
                        }
                        onDefaultBrowser={(event) =>
                          defaultBrowserState.set(event.isDefault)
                        }
                        onLibraryExported={(event) =>
                          exportedLibrary.set(event.path)
                        }
                        onStorageEstimate={(event) => {
                          // The site-data row's storage figure belongs to
                          // the page that answered, not to whatever loads
                          // after it.
                          try {
                            const host = new URL(tab().url).hostname;
                            siteStorage.set({ host, bytes: event.usage });
                            siteStorageByHost.update((current) =>
                              current[host] === event.usage
                                ? current
                                : { ...current, [host]: event.usage },
                            );
                          } catch {
                            // An address nothing can be said about: no figure.
                          }
                        }}
                        onPageDigest={(event) =>
                          recordDigest(tab().url, event.digest)
                        }
                        onSelectionText={(event) => {
                          selectionWaiters.get(tab().id)?.(event.text);
                        }}
                        onProxyTest={(event) => {
                          proxyTestResult.set(
                            event.ok
                              ? `SOCKS5 greeting accepted (${event.ms} ms).`
                              : `SOCKS probe failed: ${event.error ?? "no reply"}`,
                          );
                        }}
                        onFailed={(event) => {
                          failTab(tab().id, event.url, event.message);
                          recordNetwork({
                            url: event.url,
                            title: "",
                            status: "failed",
                            at: Date.now(),
                            error: event.message,
                          });
                        }}
                        onAudio={(event) =>
                          updateTab(tab().id, { audio: event.playing })
                        }
                        onProgress={(event) =>
                          updateTab(tab().id, { progress: event.progress })
                        }
                        onPermission={(event) =>
                          queuePermission(tab().id, event)
                        }
                        onScreenShare={(event) =>
                          handleScreenShare(tab().id, event)
                        }
                        onHistory={(event) =>
                          backForward.update((current) => ({
                            ...current,
                            [tab().id]: event,
                          }))
                        }
                        onCertificate={(event) =>
                          certificates.update((current) => ({
                            ...current,
                            [tab().id]: event,
                          }))
                        }
                        onSpeech={(event) =>
                          speechTabs.update((current) => ({
                            ...current,
                            [tab().id]: event.speaking,
                          }))
                        }
                        onSpeechVoices={(event) => {
                          speechVoicesList.set(event.voices);
                        }}
                        onReduceTransparency={(event) => {
                          reduceTransparency.set(event.enabled);
                        }}
                        onScreenshot={(event) => {
                          if (!event.saved) return;
                          const name =
                            event.path.split("/").pop() ?? event.path;
                          recordDownload({
                            id: Date.now(),
                            name,
                            state: "done",
                            path: event.path,
                          });
                        }}
                        onFavicon={(event) => {
                          updateTab(tab().id, {
                            favicon: event.url || undefined,
                          });
                          if (event.url) rememberFavicon(tab().url, event.url);
                        }}
                        onBitmap={(event) =>
                          tabBitmaps.update((current) => ({
                            ...current,
                            [tab().id]: event.data,
                          }))
                        }
                        onLocationChange={({ url }) => {
                          // Same-origin store routing can skip navigation delegate callbacks.
                          if (
                            url !== tab().url &&
                            /^https:\/\/(addons\.mozilla\.org|chromewebstore\.google\.com|chrome\.google\.com)\//.test(
                              url,
                            ) &&
                            originOf(url) === originOf(tab().url)
                          ) {
                            updateTab(tab().id, { url });
                          }
                        }}
                        onNavigation={(navigation) => {
                          const previous = tab().url;
                          // HTTPS-only: an upgradable http:// commit loads
                          // (and is recorded as) its https:// twin.
                          const url = upgradeNavigation(
                            tab().id,
                            navigation.url,
                          );
                          updateTab(tab().id, { ...navigation, url });
                          resolveTabVolume(tab().id, url);
                          if (!navigation.loading)
                            recordNetwork({
                              url,
                              title: navigation.title ?? "",
                              status: "loaded",
                              at: Date.now(),
                            });
                          if (navigation.loading) {
                            clearFailed(tab().id);
                            clearReader(tab().id);
                            clearPermissions(tab().id);
                            clearCrashed(tab().id);
                            clearExternalAsk(tab().id);
                            clearScreenShareAsk(tab().id);
                            updateTab(tab().id, { screenShare: false });
                            mutedTabs.update((current) => ({
                              ...current,
                              [tab().id]: false,
                            }));
                          } else {
                            tabRefs.get(tab().id)?.command("certificate");
                            // The wake snapshot lands on the first finished
                            // load after a wake, then drops.
                            applyWakeState(tab().id);
                          }
                          if (url !== previous) {
                            applyZoom(url);
                            applySiteBlocking(tab().id, url);
                          }
                          // Private browsing and hidden prerenders leave
                          // no history entry; background tabs record too.
                          if (
                            !navigation.loading &&
                            !tab().private &&
                            !tab().prerender
                          )
                            recordHistory(url, navigation.title);
                        }}
                        onExternalLink={(event) =>
                          handleExternalLink(tab().id, event.url)
                        }
                        onFullscreen={(event) =>
                          setPageFullscreen(tab().id, event.entering)
                        }
                        onPageExpanded={(event) =>
                          setPageFullscreen(tab().id, event.expanded)
                        }
                        onSwipe={(event) => handleSwipe(tab().id, event)}
                        onCrashed={() => crashTab(tab().id)}
                        onWakeState={(event) => {
                          const state = parseWakeState(event.state, event.url);
                          if (state) updateTab(tab().id, { wakeState: state });
                        }}
                        style={{ flex: 1 }}
                      />
                      {tab().crashed ? (
                        <View
                          testID={`crash-${tab().id}`}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 10,
                            padding: 24,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 16,
                              fontWeight: "700",
                              color: pal().ink,
                            }}
                          >
                            This page crashed
                          </Text>
                          <Text
                            style={{
                              fontSize: 12,
                              color: pal().muted,
                              textAlign: "center",
                            }}
                          >
                            {`It stopped because ${crashReasonLabel("crashed")}.`}
                            {!canAutoReload(
                              crashRecords()[tab().id] ?? emptyCrashRecord(),
                              Date.now(),
                            )
                              ? " It kept crashing when it reloaded, so Surffish stopped retrying on its own."
                              : ""}
                          </Text>
                          <Text
                            style={{
                              fontSize: 12,
                              color: pal().ink,
                              numberOfLines: 1,
                            }}
                          >
                            {tab().title || tab().url}
                          </Text>
                          {tab().title && tab().title !== tab().url ? (
                            <Text
                              style={{
                                fontSize: 11,
                                color: pal().muted,
                                numberOfLines: 1,
                              }}
                            >
                              {tab().url}
                            </Text>
                          ) : null}
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            {tab().canGoBack ? (
                              <FrameButton
                                glyph="‹"
                                icon="chevron.backward"
                                testID={`crash-back-${tab().id}`}
                                label="Go back"
                                onPress={() => goBackFromCrash(tab().id)}
                              />
                            ) : null}
                            <FrameButton
                              glyph="⟳"
                              icon="arrow.clockwise"
                              testID={`crash-reload-${tab().id}`}
                              label="Reload"
                              onPress={() => reloadCrashedTab(tab().id)}
                            />
                          </View>
                        </View>
                      ) : failedLoads()[tab().id] ? (
                        <View
                          testID={`recovery-${tab().id}`}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 10,
                            padding: 24,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 16,
                              fontWeight: "700",
                              color: pal().ink,
                            }}
                          >
                            Couldn't open this page
                          </Text>
                          <Text
                            style={{
                              fontSize: 12,
                              color: pal().muted,
                              textAlign: "center",
                            }}
                          >
                            {failedLoads()[tab().id]?.message}
                          </Text>
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <FrameButton
                              glyph="⟳"
                              icon="arrow.clockwise"
                              label="Retry"
                              onPress={() => retryTab(tab().id)}
                            />
                            {continueToHttpUrl(
                              failedLoads()[tab().id]?.url ?? "",
                            ) !== null ? (
                              <FrameButton
                                glyph="⇥"
                                icon="globe"
                                label="Continue to HTTP"
                                onPress={() => continueToHttp(tab().id)}
                              />
                            ) : null}
                            <FrameButton
                              glyph="⌂"
                              icon="house"
                              label="Go home"
                              onPress={() => retryTab(tab().id, HOME)}
                            />
                          </View>
                        </View>
                      ) : null}
                      {/* The trackpad swipe's hint card, for this tab's
                          gesture only. */}
                      <SwipeHintBadge tabId={tab().id} />
                    </View>
                  )
                }
              </Each>
              {splitActive() ? (
                <View
                  testID="split-divider"
                  onMouseMove={(event) => {
                    if (splitDrag || event.pressedButton === "left") {
                      splitDrag = true;
                      splitResizeFrom(event.pagePosition.x);
                    }
                  }}
                  onTouchMove={(event) => splitResizeFrom(event.pageX)}
                  onMouseUp={() => {
                    splitDrag = false;
                  }}
                  onTouchEnd={() => {
                    splitDrag = false;
                  }}
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${splitRatio() * 100}%`,
                    width: 16,
                    marginLeft: -8,
                    zIndex: 3,
                    backgroundColor: "transparent",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      marginHorizontal: 7,
                      backgroundColor: pal().hairline,
                    }}
                  />
                </View>
              ) : null}
              {activeTab()?.loading ? (
                <View
                  testID="load-progress"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    height: 2,
                    zIndex: 2,
                    pointerEvents: "none",
                    backgroundColor: pal().hairline,
                  }}
                >
                  <View
                    testID="load-progress-fill"
                    style={{
                      height: 2,
                      width: `${Math.round(
                        Math.max(
                          0.05,
                          Math.min(1, activeTab()?.progress ?? 0.1),
                        ) * 100,
                      )}%`,
                      backgroundColor: pal().accent,
                    }}
                  />
                </View>
              ) : null}
              {glanceTarget() !== null ? (
                <View
                  testID="glance"
                  accessibilityLabel="Glance"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: pal().frame,
                    backdropFilter: "blur(14px)",
                    justifyContent: "center",
                    padding: 24,
                    opacity: entranceFlip() ? 1 : 0,
                    transitionProperty: "opacity",
                    transitionDuration: 160,
                  }}
                  onPress={() => glanceTarget.set(null)}
                >
                  <View
                    testID="glance-card"
                    style={{
                      flex: 1,
                      overflow: "hidden",
                      gap: 6,
                      padding: 8,
                      ...glassSurface(12),
                      ...entranceStyle(),
                    }}
                    onPress={() => undefined}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Text
                        style={{
                          flex: 1,
                          minWidth: 0,
                          numberOfLines: 1,
                          fontSize: 11,
                          color: pal().muted,
                        }}
                      >
                        {glanceTarget()?.url}
                      </Text>
                      <FrameButton
                        glyph="⧉"
                        icon="rectangle.badge.plus"
                        label="Open as tab"
                        onPress={promoteGlance}
                      />
                      <FrameButton
                        glyph="×"
                        icon="xmark"
                        label="Close glance"
                        onPress={() => glanceTarget.set(null)}
                      />
                    </View>
                    <View
                      testID="glance-body"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        position: "relative",
                        display: "flex",
                      }}
                    >
                      <TabWeb
                        style={{ flex: 1, width: "100%", height: "100%" }}
                        testID="glance-page"
                        initial={{
                          url: glanceTarget()?.url ?? "",
                          request: glanceTarget()?.request,
                          private: false,
                        }}
                        active
                        onOpenTab={(event) => {
                          // A new-window request inside a sheet promotes
                          // to a real tab (the sheet keeps its own page).
                          addTab(event.url, false, event.request);
                        }}
                      />
                    </View>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
          {hasSettingsTab() ? (
            <View
              style={{
                display: settingsOpen() ? "flex" : "none",
                flex: 1,
                minWidth: 0,
                position: "relative",
                ...entranceStyle(),
              }}
            >
              <SettingsPanel
                onClose={() => closeTab(settingsId)}
                installedExtensions={installedExtensions}
                extensionInfos={extensionInfos}
                extensionUpdates={extensionUpdates}
                extensionUpdateStatus={extensionUpdateStatus}
                extensionBusy={extensionBusy}
                installExtension={installExtension}
                storeDraft={storeDraft}
                setStoreDraft={(value) => storeDraft.set(value)}
                storeError={storeError}
                storeStatus={storeStatus}
                installFromStore={installFromStore}
                browseStore={browseStore}
                removeExtension={removeExtension}
                setEnabledExtension={setEnabledExtension}
                checkExtensionUpdates={checkExtensionUpdates}
                updateExtension={updateExtension}
                quickUnlockSetup={setupQuickUnlock}
                quickUnlockUnlock={unlockBramble}
                blocking={blocking}
                setBlocking={setBlockingEnabled}
                clearHistory={clearHistory}
                setRetention={setRetention}
                translatePage={translatePage}
                toggleAdRule={toggleAdRule}
                addCustomAdRule={addCustomAdRule}
                removeCustomAdRule={removeCustomAdRule}
                addAdSubscription={addAdSubscription}
                removeAdSubscription={removeAdSubscription}
                checkDefaultBrowser={checkDefaultBrowser}
                makeDefaultBrowser={makeDefaultBrowser}
                exportLibrary={exportLibrary}
                exportBookmarksHtml={exportBookmarksHtml}
                importLibrary={importLibrary}
                importElectronProfile={importElectronProfile}
                openMiniWindowWithDefault={openMiniWindowWithDefault}
                exportNetworkHar={exportNetworkHar}
                forgetSite={forgetSiteRecords}
                testProxyConnection={testProxyConnection}
                tabs={() => tabs().filter((tab) => tab.page !== "settings")}
                activeTabId={contentTabId}
                spaces={spaces}
                activeSpaceId={activeSpaceId}
                renameSpace={renameSpace}
                deleteSpace={deleteSpace}
                newSpace={() => {
                  newSpace();
                  openSettings("general");
                }}
                switchSpace={switchSpace}
                requestSpeechVoices={() => command("speechVoices")}
              />
            </View>
          ) : null}

          {/* The right shelf: extensions / notes / library. It floats above
              the page on hover; the pin reserves its width. */}
          <View
            testID="shelf-panel"
            accessibilityElementsHidden={!shelfVisible()}
            disabled={!shelfVisible()}
            onMouseLeave={leaveShelf}
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              bottom: 0,
              width: shelfVisible() ? shelfWidth() + 8 : 0,
              overflow: "hidden",
              zIndex: 30,
              opacity: shelfVisible() ? 1 : 0,
              pointerEvents: shelfVisible() ? "auto" : "none",
              transitionProperty: "opacity, transform",
              transitionDuration: 180,
              transitionTimingFunction: "ease-out",
            }}
          >
            <View
              onMouseEnter={enterShelf}
              style={{
                flex: 1,
                width: shelfWidth(),
                marginLeft: 8,
                padding: 12,
                gap: 12,
                borderRadius: 12,
                backgroundColor: shelfOpenSig() ? "transparent" : pal().flyout,
                boxShadow: shelfOpenSig()
                  ? undefined
                  : `0 8px 24px ${pal().shadow}`,
              }}
            >
              {/* Header + one scrollable row of segment tabs. */}
              <View style={{ gap: 10 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "600",
                      color: pal().ink,
                    }}
                  >
                    {SHELF_SEGMENT_LABELS[shelfPanel()]}
                  </Text>
                  <FrameButton
                    compact
                    glyph="×"
                    icon="xmark"
                    label="Close shelf"
                    onPress={() => {
                      shelfOpenSig.set(false);
                      shelfHoverSig.set(false);
                    }}
                  />
                </View>
                <ShelfSegmentTabs
                  segments={SHELF_SEGMENTS}
                  active={shelfPanel()}
                  onSelect={(segment) => shelfPanel.set(segment)}
                />
              </View>
              <Scroll style={{ flex: 1 }}>
                {activeShelf() === "ai" ? (
                  <View style={{ gap: 8 }}>
                    <View style={{ gap: 4 }}>
                      {aiMessages().length === 0 ? (
                        <Text style={{ fontSize: 12, color: pal().muted }}>
                          Ask the local AI — it answers through an
                          OpenAI-compatible server you point Settings at.
                        </Text>
                      ) : null}
                      <Each of={aiMessages()} key={(message) => message.id}>
                        {(message) => (
                          <View
                            style={{
                              paddingVertical: 5,
                              paddingHorizontal: 8,
                              borderRadius: 8,
                              alignSelf:
                                message().role === "user"
                                  ? "flex-end"
                                  : "flex-start",
                              maxWidth: "92%",
                              backgroundColor:
                                message().role === "user"
                                  ? pal().rowSelected
                                  : pal().field,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: pal().ink }}>
                              {message().text}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Input
                        testID="ai-input"
                        value={aiDraft()}
                        placeholder="Ask the local AI…"
                        accessibilityLabel="AI prompt"
                        autoCorrect={false}
                        onChange={(event) => aiDraft.set(event.value)}
                        onSubmit={() => sendAiMessage()}
                        style={{
                          flex: 1,
                          borderRadius: 8,
                          paddingHorizontal: 8,
                          paddingVertical: 6,
                          backgroundColor: pal().field,
                          color: pal().ink,
                          fontSize: 12,
                        }}
                      />
                      <FrameButton
                        glyph="↑"
                        icon="arrow.up"
                        label="Send AI message"
                        onPress={sendAiMessage}
                      />
                    </View>
                  </View>
                ) : activeShelf() === "notes" ? (
                  <Input
                    testID="notes-input"
                    multiline
                    submitBehavior="newline"
                    value={notes()}
                    placeholder="Notes for this browser…"
                    onChange={(event) => {
                      notes.set(event.value);
                      persist("surffish.notes", event.value);
                    }}
                    style={{
                      flex: 1,
                      minHeight: 160,
                      borderRadius: 8,
                      padding: 8,
                      backgroundColor: pal().field,
                      color: pal().ink,
                      fontSize: 12,
                    }}
                  />
                ) : activeShelf() === "bookmarks" ? (
                  <View style={{ gap: 6 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "flex-end",
                      }}
                    >
                      <FrameButton
                        compact
                        glyph="+"
                        icon="plus"
                        testID="new-bookmark-folder"
                        label="New bookmark folder"
                        onPress={newBookmarkFolder}
                      />
                    </View>
                    {bookmarks().length === 0 ? (
                      <Text style={{ fontSize: 12, color: pal().muted }}>
                        No bookmarks yet — use the star in the address bar.
                      </Text>
                    ) : null}
                    <Each
                      of={bookmarksByFolder()}
                      key={(group) => group.folder}
                    >
                      {(group) => (
                        <View style={{ gap: 2 }}>
                          {group().folder ? (
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "700",
                                color: pal().muted,
                              }}
                            >
                              {group().folder}
                            </Text>
                          ) : null}
                          <Each of={group().entries} key={(entry) => entry.url}>
                            {(entry) => (
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 6,
                                }}
                                onContextMenu={(event) =>
                                  void Menu.popup(
                                    [
                                      {
                                        label: "Open",
                                        onSelect: () => navigateTo(entry().url),
                                      },
                                      {
                                        label: "Open in new tab",
                                        onSelect: () => addTab(entry().url),
                                      },
                                      {
                                        label: "Copy link address",
                                        onSelect: () =>
                                          void Clipboard.writeText(
                                            entry().url,
                                          ).catch(() => undefined),
                                      },
                                      {
                                        label: "Remove",
                                        onSelect: () =>
                                          removeBookmark(entry().url),
                                      },
                                      ...bookmarkFolders().map((folder) => ({
                                        label: `Move to ${folder}`,
                                        onSelect: () =>
                                          moveBookmarkTo(entry().url, folder),
                                      })),
                                      {
                                        label: "Move to top level",
                                        onSelect: () =>
                                          moveBookmarkTo(entry().url, ""),
                                      },
                                    ],
                                    event.pagePosition,
                                  )
                                }
                              >
                                <View
                                  role="button"
                                  accessibilityLabel={`Open ${entry().title}`}
                                  onPress={() => navigateTo(entry().url)}
                                  hoverStyle={{
                                    backgroundColor: pal().rowHover,
                                  }}
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    paddingVertical: 4,
                                  }}
                                >
                                  <Text
                                    style={{
                                      numberOfLines: 1,
                                      fontSize: 12,
                                      color: pal().ink,
                                    }}
                                  >
                                    {entry().title}
                                  </Text>
                                </View>
                                <FrameButton
                                  compact
                                  glyph={entry().pinned ? "★" : "☆"}
                                  icon={entry().pinned ? "star.fill" : "star"}
                                  label={`Pin ${entry().title}`}
                                  selected={entry().pinned}
                                  onPress={() => togglePin(entry().url)}
                                />
                                <FrameButton
                                  compact
                                  glyph="×"
                                  icon="xmark"
                                  label={`Remove ${entry().title}`}
                                  onPress={() => removeBookmark(entry().url)}
                                />
                              </View>
                            )}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </View>
                ) : activeShelf() === "history" ? (
                  <View style={{ gap: 6 }}>
                    <Input
                      testID="history-search"
                      value={historyQuery()}
                      placeholder="Search history"
                      accessibilityLabel="Search history"
                      autoCorrect={false}
                      onChange={(event) => historyQuery.set(event.value)}
                      style={{
                        borderRadius: 8,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        backgroundColor: pal().field,
                        color: pal().ink,
                        fontSize: 12,
                      }}
                    />
                    <Each of={historyByHost()} key={(group) => group.host}>
                      {(group) => (
                        <View style={{ gap: 2 }}>
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: "700",
                              color: pal().muted,
                            }}
                          >
                            {group().host}
                          </Text>
                          <Each
                            of={group().entries}
                            key={(entry) => `${entry.at}${entry.url}`}
                          >
                            {(entry) => (
                              <View
                                role="button"
                                accessibilityLabel={`Open ${entry().title}`}
                                onPress={() => navigateTo(entry().url)}
                                onContextMenu={(event) =>
                                  void Menu.popup(
                                    [
                                      {
                                        label: "Open",
                                        onSelect: () => navigateTo(entry().url),
                                      },
                                      {
                                        label: "Open in new tab",
                                        onSelect: () => addTab(entry().url),
                                      },
                                      {
                                        label: "Bookmark",
                                        onSelect: () => {
                                          if (
                                            !bookmarks().some(
                                              (bookmark) =>
                                                bookmark.url === entry().url,
                                            )
                                          ) {
                                            bookmarks.update((current) => [
                                              ...current,
                                              {
                                                url: entry().url,
                                                title:
                                                  entry().title || entry().url,
                                                pinned: false,
                                              },
                                            ]);
                                            persist(
                                              "surffish.bookmarks",
                                              bookmarks(),
                                            );
                                          }
                                        },
                                      },
                                      {
                                        label: "Copy link address",
                                        onSelect: () =>
                                          void Clipboard.writeText(
                                            entry().url,
                                          ).catch(() => undefined),
                                      },
                                      {
                                        label: "Remove from history",
                                        onSelect: () =>
                                          removeHistoryEntry(entry().url),
                                      },
                                    ],
                                    event.pagePosition,
                                  )
                                }
                                hoverStyle={{ backgroundColor: pal().rowHover }}
                                style={{ paddingVertical: 4 }}
                              >
                                <Text
                                  style={{
                                    numberOfLines: 1,
                                    fontSize: 12,
                                    color: pal().ink,
                                  }}
                                >
                                  {entry().title || entry().url}
                                </Text>
                              </View>
                            )}
                          </Each>
                        </View>
                      )}
                    </Each>
                    <FrameButton
                      glyph="⌫"
                      icon="delete.left"
                      label="Clear history"
                      onPress={clearHistory}
                    />
                  </View>
                ) : activeShelf() === "downloads" ? (
                  <View style={{ gap: 6 }} testID="downloads-list">
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <FrameButton
                        compact
                        glyph="🧹"
                        icon="trash"
                        label="Clear finished downloads"
                        onPress={clearFinishedDownloads}
                      />
                      <FrameButton
                        compact
                        glyph="📂"
                        icon="folder"
                        label="Open Downloads folder"
                        onPress={openDownloadsFolder}
                      />
                    </View>
                    {downloads().length === 0 ? (
                      <Text style={{ fontSize: 12, color: pal().muted }}>
                        No downloads yet.
                      </Text>
                    ) : null}
                    <Each of={downloads()} key={(item) => item.id}>
                      {(item) => (
                        <View
                          onContextMenu={(event) =>
                            void Menu.popup(
                              [
                                ...(item().state === "downloading"
                                  ? [
                                      {
                                        label: "Cancel download",
                                        onSelect: () => cancelDownload(item()),
                                      },
                                    ]
                                  : []),
                                ...(item().state === "done" && item().path
                                  ? [
                                      {
                                        label: "Reveal in Finder",
                                        onSelect: () => revealDownload(item()),
                                      },
                                    ]
                                  : []),
                                {
                                  label: "Remove from downloads",
                                  onSelect: () => removeDownload(item().id),
                                },
                              ],
                              event.pagePosition,
                            )
                          }
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <View
                            style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}
                          >
                            <Text
                              style={{
                                numberOfLines: 1,
                                fontSize: 12,
                                color:
                                  item().state === "failed"
                                    ? pal().muted
                                    : pal().ink,
                              }}
                            >
                              {item().name}
                            </Text>
                            <Text
                              style={{
                                fontSize: 10,
                                color: pal().muted,
                              }}
                            >
                              {item().state === "downloading"
                                ? item().progress === undefined
                                  ? "downloading…"
                                  : `downloading… ${Math.round((item().progress ?? 0) * 100)}%`
                                : item().state === "done"
                                  ? item().path
                                  : item().path === "cancelled"
                                    ? "cancelled"
                                    : `failed — ${item().path}`}
                            </Text>
                          </View>
                          {item().state === "downloading" ? (
                            <FrameButton
                              compact
                              glyph="×"
                              icon="xmark"
                              testID={`cancel-download-${item().id}`}
                              label={`Cancel ${item().name}`}
                              onPress={() => cancelDownload(item())}
                            />
                          ) : null}
                          {item().state === "done" ? (
                            <FrameButton
                              compact
                              glyph="↩"
                              icon="arrow.uturn.backward"
                              label={`Reveal ${item().name}`}
                              onPress={() => revealDownload(item())}
                            />
                          ) : null}
                        </View>
                      )}
                    </Each>
                  </View>
                ) : activeShelf() === "reading" ? (
                  <View style={{ gap: 6 }}>
                    <View
                      role="button"
                      accessibilityLabel="Add current page to reading list"
                      onPress={addCurrentToReading}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        alignSelf: "flex-start",
                        paddingHorizontal: 8,
                        paddingVertical: 6,
                        borderRadius: 6,
                        backgroundColor: pal().rowSelected,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().accent }}>
                        + Add current
                      </Text>
                    </View>
                    <Each of={reading()} key={(entry) => entry.url}>
                      {(entry) => (
                        <View
                          onContextMenu={(event) =>
                            void Menu.popup(
                              [
                                {
                                  label: "Open",
                                  onSelect: () => navigateTo(entry().url),
                                },
                                {
                                  label: "Open in new tab",
                                  onSelect: () => addTab(entry().url),
                                },
                                {
                                  label: entry().read
                                    ? "Mark unread"
                                    : "Mark read",
                                  onSelect: () =>
                                    toggleReadingRead(entry().url),
                                },
                                {
                                  label: "Remove from reading list",
                                  onSelect: () => removeReading(entry().url),
                                },
                              ],
                              event.pagePosition,
                            )
                          }
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <View
                            role="button"
                            accessibilityLabel={`Open ${entry().title}`}
                            onPress={() => navigateTo(entry().url)}
                            hoverStyle={{ backgroundColor: pal().rowHover }}
                            style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}
                          >
                            <Text
                              style={{
                                numberOfLines: 1,
                                fontSize: 12,
                                color: entry().read ? pal().muted : pal().ink,
                              }}
                            >
                              {entry().title}
                            </Text>
                          </View>
                          <FrameButton
                            compact
                            glyph={entry().read ? "●" : "○"}
                            icon={entry().read ? "circle.fill" : "circle"}
                            label={`Mark ${entry().read ? "unread" : "read"}`}
                            onPress={() => toggleReadingRead(entry().url)}
                          />
                          <FrameButton
                            compact
                            glyph="×"
                            icon="xmark"
                            label={`Remove ${entry().title}`}
                            onPress={() => removeReading(entry().url)}
                          />
                        </View>
                      )}
                    </Each>
                  </View>
                ) : activeShelf() === "feeds" ? (
                  <View style={{ gap: 10 }}>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Input
                        testID="feed-input"
                        value={feedDraft()}
                        placeholder="Feed URL…"
                        accessibilityLabel="Feed URL"
                        autoCorrect={false}
                        onChange={(event) => feedDraft.set(event.value)}
                        onSubmit={() => addFeed(feedDraft())}
                        style={{
                          flex: 1,
                          borderRadius: 8,
                          paddingHorizontal: 8,
                          paddingVertical: 6,
                          backgroundColor: pal().field,
                          color: pal().ink,
                          fontSize: 12,
                        }}
                      />
                      <FrameButton
                        compact
                        glyph="＋"
                        icon="plus"
                        testID="feed-add"
                        label="Add feed"
                        onPress={() => addFeed(feedDraft())}
                      />
                    </View>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <FrameButton
                        compact
                        glyph="🔎"
                        icon="magnifyingglass"
                        label="Discover feeds on this page"
                        onPress={() => {
                          const url = activeTab()?.url ?? "";
                          discoverFeedsForPage(url);
                        }}
                      />
                    </View>
                    {discoveringFeeds() ? (
                      <Text style={{ fontSize: 11, color: pal().muted }}>
                        Looking for feeds…
                      </Text>
                    ) : null}
                    <Each of={discoveredFeeds()} key={(feed) => feed.url}>
                      {(feed) => (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              numberOfLines: 1,
                              fontSize: 12,
                              color: pal().ink,
                            }}
                          >
                            {feed().title}
                          </Text>
                          <FrameButton
                            compact
                            glyph="＋"
                            icon="plus"
                            label={`Add discovered feed ${feed().title}`}
                            onPress={() => {
                              addFeed(feed().url);
                              discoveredFeeds.update((current) =>
                                current.filter(
                                  (entry) => entry.url !== feed().url,
                                ),
                              );
                            }}
                          />
                        </View>
                      )}
                    </Each>
                    <Each of={feeds()} key={(feed) => feed.url}>
                      {(feed) => (
                        <View style={{ gap: 4 }}>
                          <View
                            onContextMenu={(event) =>
                              void Menu.popup(
                                [
                                  {
                                    label: "Refresh feed",
                                    onSelect: () => refreshFeed(feed().url),
                                  },
                                  {
                                    label: "Mark all read",
                                    onSelect: () => markFeedRead(feed().url),
                                  },
                                  {
                                    label: feedPaused()[feed().url]
                                      ? "Resume feed"
                                      : "Pause feed",
                                    onSelect: () =>
                                      setFeedPaused(
                                        feed().url,
                                        !feedPaused()[feed().url],
                                      ),
                                  },
                                  {
                                    label: "Remove feed",
                                    onSelect: () => removeFeed(feed().url),
                                  },
                                ],
                                event.pagePosition,
                              )
                            }
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <Text
                              style={{
                                flex: 1,
                                numberOfLines: 1,
                                fontSize: 12,
                                color: pal().ink,
                              }}
                            >
                              {feed().title || feed().url}
                              {unreadFeedCount(feed()) > 0
                                ? ` (${unreadFeedCount(feed())} unread)`
                                : ""}
                            </Text>
                            <FrameButton
                              compact
                              glyph="◷"
                              label={`Refresh interval ${feedIntervalOf(feed().url)} minutes for ${feed().title || feed().url}`}
                              onPress={() => {
                                const options = FEED_INTERVAL_OPTIONS;
                                const index = Math.max(
                                  0,
                                  options.findIndex(
                                    (option) =>
                                      option.minutes ===
                                      feedIntervalOf(feed().url),
                                  ),
                                );
                                setFeedInterval(
                                  feed().url,
                                  options[(index + 1) % options.length].minutes,
                                );
                              }}
                            />
                            <FrameButton
                              compact
                              glyph="⟳"
                              icon="arrow.clockwise"
                              label={`Refresh ${feed().title || feed().url}`}
                              onPress={() => refreshFeed(feed().url)}
                            />
                            <FrameButton
                              compact
                              glyph={feedPaused()[feed().url] ? "▶" : "⏸"}
                              label={
                                feedPaused()[feed().url]
                                  ? `Resume ${feed().title || feed().url}`
                                  : `Pause ${feed().title || feed().url}`
                              }
                              onPress={() =>
                                setFeedPaused(
                                  feed().url,
                                  !feedPaused()[feed().url],
                                )
                              }
                            />
                            <FrameButton
                              compact
                              glyph="✓"
                              label={`Mark ${feed().title || feed().url} read`}
                              onPress={() => markFeedRead(feed().url)}
                            />
                            <FrameButton
                              compact
                              glyph="×"
                              icon="xmark"
                              label={`Remove ${feed().title || feed().url}`}
                              onPress={() => removeFeed(feed().url)}
                            />
                          </View>
                          {feed().loading ? (
                            <Text style={{ fontSize: 11, color: pal().muted }}>
                              Fetching…
                            </Text>
                          ) : null}
                          {feed().error ? (
                            <Text style={{ fontSize: 11, color: pal().muted }}>
                              {feed().error}
                            </Text>
                          ) : null}
                          <Each of={feed().items} key={(item) => item.link}>
                            {(item) => (
                              <View
                                role="button"
                                accessibilityLabel={item().title}
                                onPress={() => openFeedItem(item())}
                                onContextMenu={(event) =>
                                  void Menu.popup(
                                    [
                                      {
                                        label: "Open",
                                        onSelect: () => openFeedItem(item()),
                                      },
                                      {
                                        label: "Open in new tab",
                                        onSelect: () => addTab(item().link),
                                      },
                                      {
                                        label: "Copy link address",
                                        onSelect: () =>
                                          void Clipboard.writeText(
                                            item().link,
                                          ).catch(() => undefined),
                                      },
                                    ],
                                    event.pagePosition,
                                  )
                                }
                                hoverStyle={{
                                  backgroundColor: pal().rowHover,
                                }}
                                style={{ paddingVertical: 3 }}
                              >
                                <Text
                                  style={{
                                    numberOfLines: 1,
                                    fontSize: 12,
                                    color: readLinks()[item().link]
                                      ? pal().muted
                                      : pal().ink,
                                  }}
                                >
                                  {item().title}
                                </Text>
                              </View>
                            )}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </View>
                ) : null}
              </Scroll>
            </View>
            {/* The left edge drags the panel's width. */}
            <View
              testID="shelf-resize"
              onMouseMove={(event) => {
                if (event.pressedButton === "left") {
                  shelfResizeFrom(event.pagePosition.x);
                }
              }}
              onTouchMove={(event) => shelfResizeFrom(event.pageX)}
              onMouseUp={() => {
                shelfResizeDrag = null;
              }}
              onTouchEnd={() => {
                shelfResizeDrag = null;
              }}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: 24,
              }}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Surffish NSH"
    titleBar={{ style: "hidden", height: TOOLBAR_HEIGHT, controls: "system" }}
    backdrop="sidebar"
    defaultSize={{ width: 1100, height: 760 }}
    minSize={{ width: 710, height: 420 }}
  >
    <App />
  </Window>
));
