// Surffish NSH — the PoC's browser frame: a slim seamless chrome (toolbar +
// tab strips + a left rail and a right shelf), one WKWebView per tab (the
// Rust `surffish.tab` component, with the shared WKWebExtensionController and
// ad-block rules behind it), persisted library stores and a Settings surface.
import {
  appInfo,
  cleanup,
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
  Keychain,
  SshProxy,
  WebExtensions,
  BrowserImport,
  SiteData,
  type ProxyPhase,
  type ProxyStatus,
} from "surffish-nsh-native";
import adblockRules from "./ext/surffish-nsh-native/adblock.json";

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
  /** `newtab` tabs render the built-in page instead of a WKWebView. */
  page: "web" | "newtab";
  /** Pinned tabs cluster at the start of the strip as icon-only rows. */
  pinned: boolean;
  /** Whether the tab's media is playing (audio indicator). */
  audio: boolean;
  /** Tab-group colour; tabs sharing a colour form one group. */
  groupColor?: string;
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
  /** The page's declared icon URL (the native side reads it on finish);
   *  absent until a page with an icon loads. */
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
    openTab: { url: string; active: boolean; request: number };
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
    failed: { url: string; message: string };
    audio: { playing: boolean };
    progress: { progress: number };
    permission: { id: number; host: string; kind: string };
    history: { back: NavItem[]; forward: NavItem[] };
    certificate: { url: string; valid: boolean; chain: string[] };
    favicon: { url: string };
    speech: { speaking: boolean };
    screenshot: { saved: boolean; path: string };
    crashed: { reason: string };
    wakeState: { url: string; state: unknown };
    /** A navigation the native side cancelled: an external-app scheme
     *  (mailto:, tel:, a deep link), for the frame's per-scheme policy. */
    externalLink: { url: string; scheme: string };
    /** The page's HTML5 fullscreen flipped (a video going fullscreen). */
    fullscreen: { entering: boolean };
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
    "openTab",
    "find",
    "download",
    "downloadProgress",
    "defaultBrowser",
    "libraryExported",
    "pageDigest",
    "failed",
    "audio",
    "progress",
    "permission",
    "history",
    "certificate",
    "favicon",
    "speech",
    "screenshot",
    "crashed",
    "wakeState",
    "externalLink",
    "fullscreen",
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
const SHELF_WIDTH = 250;
const SHELF_GRACE_MS = 320;
const HISTORY_LIMIT = 500;
const REOPEN_LIMIT = 20;

type ShelfPanel =
  | "extensions"
  | "ai"
  | "notes"
  | "bookmarks"
  | "history"
  | "downloads"
  | "reading"
  | "feeds";
const SHELF_SEGMENTS: ShelfPanel[] = [
  "extensions",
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
    frame: "#0c1725a6",
    field: "#0b152b52",
    panel: "#c0dcff0d",
    card: "#111e31c4",
    hairline: "#e1f0ff21",
    glassTint: "#9fc8ff12",
    shadow: "#00000045",
  },
  light: {
    ink: "#1b2733",
    muted: "#5c6c7d",
    accent: "#0e7569",
    rowHover: "#1b273314",
    rowSelected: "#0e756922",
    frame: "#e9eef6b4",
    field: "#ffffffb3",
    panel: "#1b273308",
    card: "#ffffffcf",
    hairline: "#1b273321",
    glassTint: "#ffffff4d",
    shadow: "#1b273329",
  },
};

const pal = (): Palette => PALETTES[theme()];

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
const railPinned = signal(false);
const setRailPinned = (enabled: boolean) => {
  railPinned.set(enabled);
  persist("surffish.rail", enabled);
};

// The panels' widths: persisted and resizable via their edge handles.
const SHELF_MIN_WIDTH = 180;
const SHELF_MAX_WIDTH = 460;
const RAIL_PANEL_WIDTH = 186;
const RAIL_MIN_WIDTH = 140;
const RAIL_MAX_WIDTH = 300;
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
    selector?: string;
  };
  action: { type: string; selector?: string };
}
const AD_RULES: AdRule[] = adblockRules;
const adRuleLabel = (rule: AdRule): string =>
  rule.trigger.selector ?? rule.trigger["url-filter"] ?? "rule";
const disabledRules = signal<number[]>([]);
// Whether Surffish opens the system's http/https links (native check).
const defaultBrowserState = signal<boolean | null>(null);
// Where the last library export landed (native writes the JSON file).
const exportedLibrary = signal<string | null>(null);
// The page behind Settings' own storage estimate (navigator.storage.
// estimate on that page; null: unknown). The site-data row shows it for
// its host, as Electron does for the page it opened Settings from.
const siteStorage = signal<{ host: string; bytes: number | null } | null>(null);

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

// Per-tab mute (the Cast half): the recorded state of the active page's
// media; a navigation resets it (the new page's media starts unmuted).
const mutedTabs = signal<Record<number, boolean>>({});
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
  }
  watchers.update((current) => ({ ...current, [url]: digest }));
  persist("surffish.watchers", watchers());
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
}
const feeds = signal<FeedEntry[]>([]);
const readLinks = signal<Record<string, number>>({});
const feedDraft = signal("");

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
      feed.url === url ? { ...feed, loading: true, error: undefined } : feed,
    ),
  );
  void fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    })
    .then((xml) => {
      const parsed = parseFeed(xml);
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

// The brand's triple-click easter egg (Electron's click burst): three
// clicks in a gap trip a fish across the screen, with a swim phase so
// the transition has its first frame before it moves.
const EGG_GAP_MS = 700;
const eggActive = signal(false);
const eggSwim = signal(false);
let eggBurst = { clicks: 0, lastAt: Number.NEGATIVE_INFINITY };
let eggSwimTimer: ReturnType<typeof setTimeout> | undefined;
let eggHideTimer: ReturnType<typeof setTimeout> | undefined;
const brandPressed = (): void => {
  const now = Date.now();
  eggBurst =
    now - eggBurst.lastAt <= EGG_GAP_MS
      ? { clicks: eggBurst.clicks + 1, lastAt: now }
      : { clicks: 1, lastAt: now };
  if (eggBurst.clicks < 3) return;
  eggBurst = { clicks: 0, lastAt: Number.NEGATIVE_INFINITY };
  eggActive.set(true);
  // The swim waits a frame so the fish has its first (still) frame.
  if (eggSwimTimer) clearTimeout(eggSwimTimer);
  eggSwimTimer = setTimeout(() => eggSwim.set(true), 80);
  if (eggHideTimer) clearTimeout(eggHideTimer);
  eggHideTimer = setTimeout(() => {
    eggActive.set(false);
    eggSwim.set(false);
  }, 4000);
};

// Bramble quick unlock: the PIN lives in the app's keychain (the Rust
// Keychain module); Touch ID — or the device's passcode — gates opening
// Bramble's popup.
const QUICK_UNLOCK_SERVICE = "com.pylotlight.surffish-nsh-frame";
const quickUnlockPin = signal<string | null>(null);
const quickUnlockDraft = signal("");
const quickUnlockStatus = signal("");
const quickUnlockSetupOpen = signal(false);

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
const sleepMinutes = signal(0);
const setSleepMinutes = (minutes: number) => {
  sleepMinutes.set(minutes);
  persist("surffish.tabsleep", minutes);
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

type ClockFormat = "12h" | "24h";
const CLOCK_FORMATS: { id: ClockFormat; label: string }[] = [
  { id: "12h", label: "12-hour" },
  { id: "24h", label: "24-hour" },
];
const clockFormat = signal<ClockFormat>("24h");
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
type ClockScaleId = "s" | "m" | "l";
const CLOCK_SCALES: { id: ClockScaleId; label: string; scale: number }[] = [
  { id: "s", label: "Small", scale: 0.8 },
  { id: "m", label: "Normal", scale: 1 },
  { id: "l", label: "Large", scale: 1.3 },
];
const clockScale = signal<ClockScaleId>("m");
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
const settingsOpen = signal(false);
const findOpen = signal(false);
const findQuery = signal("");
const findResult = signal<{ count: number; index: number }>({
  count: 0,
  index: -1,
});
const paletteOpen = signal(false);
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
const checkUpdates = () => {
  if (updateInfo().checking) return;
  updateInfo.set({ checking: true, update: null, error: "" });
  checkForUpdate()
    .then((update) => updateInfo.set({ checking: false, update, error: "" }))
    .catch((error) =>
      updateInfo.set({ checking: false, update: null, error: String(error) }),
    );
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
const sshLan = signal(false);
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

const startSshTunnel = (): void => {
  SshProxy.start(sshTarget(), sshPort(), sshLan());
  sshStatus.set(SshProxy.status());
};

const retrySshTunnel = (): void => {
  const phase = sshStatus().phase;
  if (phase === "stopped" || phase === "failed") {
    try {
      startSshTunnel();
    } catch {
      // The Settings row shows the input's error.
    }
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
    shelfWidthRaw,
    railWidthRaw,
    glanceRaw,
    sleepRaw,
    spacesRaw,
    spaceRaw,
    watchersRaw,
    feedsRaw,
    feedReadRaw,
    keywordsRaw,
    httpsOnlyRaw,
    httpsExceptionsRaw,
    toolbarRaw,
    externalAppsRaw,
    proxyKillRaw,
    siteRoutesRaw,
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
    Storage.getItem("surffish.shelfwidth"),
    Storage.getItem("surffish.railwidth"),
    Storage.getItem("surffish.glance"),
    Storage.getItem("surffish.tabsleep"),
    Storage.getItem("surffish.spaces"),
    Storage.getItem("surffish.space"),
    Storage.getItem("surffish.watchers"),
    Storage.getItem("surffish.feeds"),
    Storage.getItem("surffish.feedread"),
    Storage.getItem("surffish.keywords"),
    Storage.getItem("surffish.httpsonly"),
    Storage.getItem("surffish.httpsexceptions"),
    Storage.getItem("surffish.toolbar"),
    Storage.getItem("surffish.externalapps"),
    Storage.getItem("surffish.proxykill"),
    Storage.getItem("surffish.siteroutes"),
  ]);
  const parse = <T,>(raw: string | null, fallback: T): T => {
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  theme.set(parse(themeRaw, "dark"));
  searchEngine.set(parse(searchRaw, "duckduckgo"));
  searchKeywords.set(parseCustomSearchEngines(parse(keywordsRaw, null)));
  httpsOnly.set(parse(httpsOnlyRaw, false));
  httpsExceptions.set(normalizeHttpsExceptions(parse(httpsExceptionsRaw, [])));
  retention.set(parse<RetentionId>(retentionRaw, "never"));
  bookmarkBar.set(parse(bookmarkBarRaw, false));
  railPinned.set(parse(railRaw, false));
  pinnedSites.set(parse(pinnedSitesRaw, []));
  adExceptions.set(parse(adExceptionsRaw, {}));
  externalApps.set(parse(externalAppsRaw, {}));
  toolbarLayout.set(parseToolbarLayoutState(parse(toolbarRaw, null)));
  homepage.set(homepageRaw && homepageRaw.trim() ? homepageRaw : HOME);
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
  const scaleId = parse<ClockScaleId>(clockScaleRaw, "m");
  clockScale.set(
    CLOCK_SCALES.some((entry) => entry.id === scaleId) ? scaleId : "m",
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
  const sleepId = parse<number>(sleepRaw, 0);
  sleepMinutes.set(
    SLEEP_OPTIONS.some((entry) => entry.minutes === sleepId) ? sleepId : 0,
  );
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
  watchers.set(parse<Record<string, string | null>>(watchersRaw, {}));
  // The keychain read answers the stored PIN (a test's stand-in may wrap
  // it in a promise; anything not a string counts as nothing stored).
  const storedPin: unknown = Keychain.read(QUICK_UNLOCK_SERVICE, "bramble-pin");
  quickUnlockPin.set(typeof storedPin === "string" ? storedPin : null);
  const loadedFeeds = parse<{ url: string; title: string }[]>(feedsRaw, []);
  feeds.set(
    loadedFeeds.map((feed) => ({
      url: feed.url,
      title: feed.title,
      items: [],
    })),
  );
  readLinks.set(parse<Record<string, number>>(feedReadRaw, {}));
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
// active tab); they stay hidden until the layout shows them. The brand mark
// is not a toolbar item — like Electron's, it stays pinned at the band's
// start.

type ToolbarButtonId =
  | "back"
  | "forward"
  | "reload"
  | "home"
  | "reader"
  | "speak"
  | "screenshot"
  | "bookmark"
  | "reading"
  | "adshield"
  | "mute"
  | "history"
  | "extensions"
  | "downloads"
  | "theme"
  | "shelf"
  | "vertical"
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
  },
  reader: {
    label: "Reader mode",
    hint: "The richest article in a readable column; web pages only.",
    icon: "book",
    side: "nav",
    webOnly: true,
  },
  speak: {
    label: "Read aloud",
    hint: "Reads the page aloud with the system voice; web pages only.",
    icon: "speaker.wave.2",
    side: "nav",
    webOnly: true,
  },
  screenshot: {
    label: "Screenshot",
    hint: "Saves a snapshot of the page; web pages only.",
    icon: "camera",
    side: "nav",
    webOnly: true,
  },
  bookmark: {
    label: "Bookmark this tab",
    hint: "Bookmarks the active tab (Electron's Bookmarks slot).",
    icon: "star",
    side: "actions",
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
  },
  history: {
    label: "History",
    hint: "Opens the shelf's history panel.",
    icon: "clock.arrow.circlepath",
    side: "actions",
    hiddenByDefault: true,
  },
  extensions: {
    label: "Extensions",
    hint: "Opens the shelf's extensions panel.",
    icon: "puzzlepiece.extension",
    side: "actions",
    hiddenByDefault: true,
  },
  downloads: {
    label: "Downloads",
    hint: "Opens the shelf's downloads panel.",
    icon: "arrow.down.circle",
    side: "actions",
    hiddenByDefault: true,
  },
  theme: {
    label: "Theme switch",
    hint: "Switches the frame between dark and light.",
    icon: "circle.lefthalf.filled",
    side: "actions",
  },
  shelf: {
    label: "Shelf toggle",
    hint: "Pins the right shelf open.",
    icon: "sidebar.right",
    side: "actions",
  },
  vertical: {
    label: "Tabs orientation",
    hint: "Pins or unpins the tabs panel.",
    glyph: "◫",
    side: "actions",
  },
  split: {
    label: "Split view",
    hint: "Shows a second tab beside the active one.",
    icon: "rectangle.split.2x1",
    side: "actions",
  },
  settings: {
    label: "Settings",
    hint: "Opens Settings.",
    icon: "gearshape",
    side: "actions",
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
  "bookmark",
  "reading",
  "adshield",
  "mute",
  "history",
  "extensions",
  "downloads",
  "theme",
  "shelf",
  "vertical",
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

const TOOLBAR_LAYOUT_VERSION = 1;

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
  label: string;
  glyph: string;
  /** An SF Symbol name; when set it is drawn instead of the glyph. */
  icon?: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  compact?: boolean;
  testID?: string;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onContextMenu?: (event: { pagePosition: { x: number; y: number } }) => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      tooltip={<FrameTooltip label={props.label} />}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      onContextMenu={props.onContextMenu}
      disabled={props.disabled}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      focusVisibleStyle={{ backgroundColor: pal().rowHover }}
      style={{
        width: props.compact ? 24 : 30,
        height: props.compact ? 24 : 30,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: props.selected ? pal().rowSelected : "transparent",
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      {props.icon ? (
        <SymbolIcon
          name={props.icon}
          size={props.compact ? 13 : 16}
          color={
            props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : pal().ink
          }
          weight="medium"
          style={{
            width: props.compact ? 13 : 16,
            height: props.compact ? 13 : 16,
            // Decorative: the press belongs to the button around it, and
            // a native component's view would otherwise take the click on
            // its own rectangle (the icon sits at the button's centre).
            pointerEvents: "none",
          }}
        />
      ) : (
        <Text
          style={{
            fontSize: props.compact ? 13 : 16,
            color: props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : pal().ink,
          }}
        >
          {props.glyph}
        </Text>
      )}
    </View>
  );
}

// Pinned tabs cluster at the start of a strip; within each group the
// insertion order is kept.
function orderedTabsOf(list: Tab[]): Tab[] {
  return list
    .map((tab, index) => ({ tab, index }))
    .sort(
      (a, b) =>
        Number(b.tab.pinned) - Number(a.tab.pinned) || a.index - b.index,
    )
    .map((entry) => entry.tab);
}

/** Host -> favicon URL from every open tab that has reported one; the
 *  New Tab tiles and history rows draw their real site icons from it. */
function faviconMapOf(tabs: Tab[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const tab of tabs) {
    if (!tab.favicon) continue;
    try {
      const hostname = new URL(tab.url).hostname.replace(/^www\./, "");
      if (hostname && !map[hostname]) map[hostname] = tab.favicon;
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
        borderRadius: 10,
        borderWidth: props.selected ? 1 : 0,
        borderColor: pal().accent,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: "700",
          color: props.selected ? pal().accent : pal().muted,
        }}
      >
        {hostInitial(props.tab.url)}
      </Text>
      {props.tab.favicon &&
      /\.(png|jpe?g|webp|gif|avif)$/i.test(
        props.tab.favicon.split(/[?#]/)[0],
      ) ? (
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
      ) : null}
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

function TabStrip(props: {
  tabsOf: () => Tab[];
  activeIdOf: () => number;
  orientation: "horizontal" | "vertical";
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
  onDropTab: (draggedId: number, targetId: number) => void;
  onGroupColor: (tabId: number, color: string | null) => void;
  onSplitWith: (tabId: number) => void;
  onPopOut: (tabId: number) => void;
}) {
  const horizontal = () => props.orientation === "horizontal";
  // Pinned tabs cluster at the start; within each group the insertion
  // order is kept. Called inside the JSX so each read becomes a binding.
  const ordered = (): Tab[] => orderedTabsOf(props.tabsOf());
  return (
    // The horizontal strip's empty space is a window-drag region, as a
    // title bar's would be; the tab rows themselves keep their presses
    // (the runtime's drag walk stops at a pressable view before
    // consulting ancestors, and at the scroll's own touch handling
    // before the strip wrapper — so the flag goes on the scroll itself).
    <Scroll
      horizontal={horizontal()}
      desktop={{ windowDrag: horizontal() }}
      style={{ flex: 1, minWidth: 0 }}
    >
      <View
        role="tablist"
        style={{ flexDirection: horizontal() ? "row" : "column", gap: 4 }}
      >
        <Each of={ordered()} key={(tab) => tab.id}>
          {(tab) => (
            <TabRow
              tab={tab()}
              selected={tab().id === props.activeIdOf()}
              horizontal={horizontal()}
              onSelect={() => props.onSelect(tab().id)}
              onClose={() => props.onClose(tab().id)}
              onDropTab={(draggedId) => props.onDropTab(draggedId, tab().id)}
              onGroupColor={(color) => props.onGroupColor(tab().id, color)}
              onSplitWith={() => props.onSplitWith(tab().id)}
              onPopOut={() => props.onPopOut(tab().id)}
            />
          )}
        </Each>
      </View>
    </Scroll>
  );
}

function TabRow(props: {
  tab: Tab;
  selected: boolean;
  horizontal: boolean;
  onSelect: () => void;
  onClose: () => void;
  onDropTab: (draggedId: number) => void;
  onGroupColor: (color: string | null) => void;
  onSplitWith: () => void;
  onPopOut: () => void;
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
            {
              label: "Pop Out to Mini Window",
              onSelect: () => props.onPopOut(),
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
        minHeight: 32,
        backgroundColor: props.selected ? pal().rowSelected : "transparent",
        borderRadius: 8,
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      <View
        role="tab"
        accessibilityLabel={title()}
        accessibilityState={{ selected: props.selected }}
        tooltip={<FrameTooltip label={props.tab.url} />}
        onPress={props.onSelect}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        focusVisibleStyle={{ backgroundColor: pal().rowHover }}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          height: 32,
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
              fontSize: 12,
              color: props.selected ? pal().ink : pal().muted,
            }}
          >
            {title()}
          </Text>
        )}
      </View>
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

function formatClock(date: Date): string {
  const use12 = clockFormat() === "12h";
  let hours = date.getHours();
  let suffix = "";
  if (use12) {
    suffix = hours >= 12 ? " PM" : " AM";
    hours = hours % 12 || 12;
  }
  const hh = use12 ? hours.toString() : hours.toString().padStart(2, "0");
  const mm = date.getMinutes().toString().padStart(2, "0");
  return `${hh}:${mm}${suffix}`;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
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

const WORLD_CLOCK = [
  { name: "London", tz: "Europe/London" },
  { name: "New York", tz: "America/New_York" },
  { name: "Tokyo", tz: "Asia/Tokyo" },
];

function weatherGlyph(code: number): string {
  if (code === 0) return "☀️";
  if (code <= 3) return "⛅";
  if (code === 45 || code === 48) return "🌫";
  if (code >= 51 && code <= 67) return "🌧";
  if (code >= 71 && code <= 77) return "🌨";
  if (code >= 80 && code <= 82) return "🌦";
  if (code >= 95) return "⛈";
  return "🌡";
}

function zoneTime(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: clockFormat() === "12h",
      timeZone,
    }).format(date);
  } catch {
    // A runtime without the zone database still shows the local time.
    return formatClock(date);
  }
}

/// The built-in New Tab page: a clock, a search box and quick links
/// (pinned bookmarks first, then recent history). Rendered by NSH, not WebKit.
/** One row of the shelf's segment grid: equal chips, the active one
 *  selected. Split into rows by the caller so the eight segments form
 *  an even 4×2 grid at any shelf width. */
function ShelfSegmentRow(props: {
  segments: ShelfPanel[];
  active: ShelfPanel;
  onSelect: (segment: ShelfPanel) => void;
}) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      <Each of={props.segments} key={(segment) => segment}>
        {(segment) => (
          <View
            role="button"
            accessibilityLabel={`Segment ${segment()}`}
            onPress={() => props.onSelect(segment())}
            hoverStyle={{ backgroundColor: pal().rowHover }}
            focusVisibleStyle={{ backgroundColor: pal().rowHover }}
            style={{
              flex: 1,
              height: 28,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 2,
              borderRadius: 8,
              borderWidth: 1,
              borderColor:
                props.active === segment() ? pal().hairline : "transparent",
              backgroundColor:
                props.active === segment() ? pal().rowSelected : "transparent",
              transitionProperty: "colors",
              transitionDuration: 120,
            }}
          >
            <Text
              style={{
                numberOfLines: 1,
                fontSize: 11,
                color: props.active === segment() ? pal().accent : pal().muted,
              }}
            >
              {segment()}
            </Text>
          </View>
        )}
      </Each>
    </View>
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
  bookmarks: Bookmark[];
  recent: HistoryEntry[];
  /** Host -> favicon URL, gathered from open tabs; tiles fall back to a
   *  monogram when their host has none yet. */
  favicons?: Record<string, string>;
  onOpen: (url: string) => void;
  onSearch: (text: string) => void;
}) {
  const now = signal(new Date());
  effect(() => {
    const timer = setInterval(() => now.set(new Date()), 30_000);
    return () => clearInterval(timer);
  });
  // Weather: Open-Meteo current conditions for a persisted preset city.
  const city = signal<WeatherCity>(WEATHER_CITIES[0]);
  const weather = signal<{ temp: number; code: number } | null>(null);
  const weatherFailed = signal(false);
  const loadWeather = (target: WeatherCity) => {
    city.set(target);
    weatherFailed.set(false);
    void Storage.setItem("surffish.weather", target.id).catch(() => undefined);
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
  };
  effect(() => {
    void Storage.getItem("surffish.weather").then((raw) => {
      const saved = WEATHER_CITIES.find((entry) => entry.id === raw);
      loadWeather(saved ?? WEATHER_CITIES[0]);
    });
  });
  // Pinned bookmarks first, then recent history. Called inside the JSX so
  // the read becomes a binding (a snapshot here would go stale).
  const links = (): (Bookmark | HistoryEntry)[] =>
    [
      ...props.bookmarks
        .slice()
        .sort((a, b) => Number(b.pinned) - Number(a.pinned)),
      ...props.recent.filter(
        (entry) =>
          !props.bookmarks.some((bookmark) => bookmark.url === entry.url),
      ),
    ].slice(0, 8);

  const glass = () => ({
    borderWidth: 1,
    borderColor: pal().hairline,
    backgroundColor: theme() === "dark" ? "#17233170" : "#ffffff90",
    backgroundImage: "linear-gradient(155deg, #ffffff16, #ffffff03)",
    boxShadow: "0 12px 32px #00000038, inset 0 1px 0 #ffffff16",
    backdropFilter: "blur(24px)",
  });
  const host = (url: string): string => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  const condition = (code: number): string => {
    if (code === 0) return "Clear";
    if (code <= 3) return "Cloudy";
    if (code === 45 || code === 48) return "Fog";
    if (code >= 51 && code <= 67) return "Rain";
    if (code >= 71 && code <= 77) return "Snow";
    if (code >= 80 && code <= 82) return "Showers";
    if (code >= 95) return "Thunderstorms";
    return "Current conditions";
  };

  return (
    <View
      testID="newtab"
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        backgroundColor: newTabBackground(),
        backgroundImage: newTabGlow(),
      }}
    >
      <View
        style={{ width: "100%", maxWidth: 800, alignItems: "center", gap: 20 }}
      >
        <View style={{ alignItems: "center", gap: 2 }}>
          <Text
            testID="newtab-clock"
            style={{
              fontSize: 64 * clockScaleOf(),
              fontWeight: "200",
              letterSpacing: -2,
              color: pal().ink,
              fontFamily: newTabFont(),
            }}
          >
            {formatClock(now())}
          </Text>
          <Text
            style={{
              fontSize: 14,
              letterSpacing: 0.4,
              color: pal().muted,
              fontFamily: newTabFont(),
            }}
          >
            {formatDate(now())}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Each of={WORLD_CLOCK} key={(zone) => zone.tz}>
            {(zone) => (
              <View
                style={{
                  ...glass(),
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  alignItems: "center",
                  gap: 2,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "500",
                    color: pal().ink,
                    fontFamily: newTabFont(),
                  }}
                >
                  {zoneTime(now(), zone().tz)}
                </Text>
                <Text
                  style={{
                    fontSize: 10,
                    color: pal().muted,
                    fontFamily: newTabFont(),
                  }}
                >
                  {zone().name}
                </Text>
              </View>
            )}
          </Each>
        </View>
        <Input
          testID="newtab-search"
          value=""
          placeholder="Search or enter an address"
          accessibilityLabel="Search or enter an address"
          autoCorrect={false}
          submitBehavior="submit"
          onSubmit={(event) => props.onSearch(event.text)}
          focusStyle={{
            borderColor: pal().accent,
            boxShadow: `0 0 0 3px ${pal().accent}55, 0 12px 32px #00000038`,
          }}
          style={{
            ...glass(),
            width: "100%",
            maxWidth: 620,
            height: 54,
            borderRadius: 20,
            paddingHorizontal: 20,
            color: pal().ink,
            fontSize: 16,
          }}
        />
        <View
          style={{
            ...glass(),
            borderRadius: 18,
            paddingHorizontal: 18,
            paddingVertical: 12,
            alignItems: "center",
            gap: 10,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              style={{
                fontSize: 25,
                fontWeight: "200",
                color: pal().ink,
                fontFamily: newTabFont(),
              }}
            >
              {weatherFailed()
                ? "Weather unavailable"
                : weather()
                  ? `${weatherGlyph(weather()!.code)} ${Math.round(weather()!.temp)}°`
                  : "Weather…"}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: pal().muted,
                fontFamily: newTabFont(),
              }}
            >
              {weather() && !weatherFailed()
                ? `${city().name} · ${condition(weather()!.code)}`
                : city().name}
            </Text>
          </View>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: 5,
            }}
          >
            <Each of={WEATHER_CITIES} key={(entry) => entry.id}>
              {(entry) => (
                <View
                  role="button"
                  accessibilityLabel={`Weather city ${entry().name}`}
                  onPress={() => loadWeather(entry())}
                  hoverStyle={{ backgroundColor: pal().rowHover }}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 12,
                    backgroundColor:
                      city().id === entry().id
                        ? pal().rowSelected
                        : "#ffffff08",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10,
                      color:
                        city().id === entry().id ? pal().accent : pal().muted,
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
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 10,
            justifyContent: "center",
            maxWidth: 720,
          }}
        >
          <Each of={links()} key={(link) => link.url}>
            {(link) => (
              <View
                role="button"
                accessibilityLabel={`Open ${link().title}`}
                onPress={() => props.onOpen(link().url)}
                hoverStyle={{
                  transform: "translateY(-2px)",
                  backgroundColor: pal().rowHover,
                  boxShadow: "0 16px 36px #00000045",
                }}
                style={{
                  ...glass(),
                  width: 164,
                  gap: 7,
                  padding: 12,
                  borderRadius: 16,
                  transitionProperty: "transform, box-shadow",
                  transitionDuration: 150,
                }}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pal().rowSelected,
                  }}
                >
                  {props.favicons?.[host(link().url)] &&
                  /\.(png|jpe?g|webp|gif|avif)$/i.test(
                    props.favicons[host(link().url)].split(/[?#]/)[0],
                  ) ? (
                    <View
                      style={{
                        position: "relative",
                        width: 20,
                        height: 20,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: "bold",
                          color: pal().accent,
                        }}
                      >
                        {(link().title || host(link().url) || "?")
                          .slice(0, 1)
                          .toUpperCase()}
                      </Text>
                      <Image
                        src={props.favicons[host(link().url)]}
                        fadeDuration={120}
                        style={{
                          position: "absolute",
                          left: 0,
                          top: 0,
                          width: 20,
                          height: 20,
                        }}
                      />
                    </View>
                  ) : (
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: "bold",
                        color: pal().accent,
                      }}
                    >
                      {(link().title || host(link().url) || "?")
                        .slice(0, 1)
                        .toUpperCase()}
                    </Text>
                  )}
                </View>
                <Text
                  style={{
                    numberOfLines: 1,
                    fontSize: 12,
                    fontWeight: "600",
                    color: pal().ink,
                    fontFamily: newTabFont(),
                  }}
                >
                  {link().title}
                </Text>
                <Text
                  style={{
                    numberOfLines: 1,
                    fontSize: 10,
                    color: pal().muted,
                    fontFamily: newTabFont(),
                  }}
                >
                  {host(link().url)}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </View>
  );
}

function SettingRow(props: {
  label: string;
  hint?: string;
  children: JSX.Element;
}) {
  return (
    <View style={{ gap: 4, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 13, color: pal().ink, minWidth: 150 }}>
          {props.label}
        </Text>
        {props.children}
      </View>
      {props.hint ? (
        <Text style={{ fontSize: 11, color: pal().muted, paddingLeft: 160 }}>
          {props.hint}
        </Text>
      ) : null}
    </View>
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

/** One site's row of Settings → Cookies and site data (extracted: `Each`
 *  rows track the signal reads made in JSX attribute expressions). */
function SiteDataRowView(props: {
  host: string;
  cookies: number;
  classes: string[];
  storage: { bytes: number | null } | null;
  onClear: (host: string) => void;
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
const SETTINGS_SECTIONS: { id: string; label: string }[] = [
  { id: "general", label: "General" },
  { id: "appearance", label: "Appearance" },
  { id: "extensions", label: "Extensions" },
  { id: "privacy", label: "Privacy" },
  { id: "connection", label: "Connection" },
  { id: "diagnostics", label: "Diagnostics" },
  { id: "about", label: "About" },
];

// A jump request: open Settings at one section (the palette's Diagnostics
// entry and Shift+Esc raise it; the panel reveals and forgets each request).
const settingsJump = signal<{ section: string; at: number } | null>(null);
let settingsJumpSeq = 0;

function SettingsPanel(props: {
  onClose: () => void;
  extensionStatus: () => string;
  brambleState: () => "unloaded" | "loading" | "loaded";
  loadBramble: () => void;
  quickUnlockSetup: () => void;
  quickUnlockUnlock: () => void;
  blocking: () => boolean;
  setBlocking: (enabled: boolean) => void;
  clearHistory: () => void;
  setRetention: (id: RetentionId) => void;
  translatePage: () => void;
  toggleAdRule: (index: number) => void;
  checkDefaultBrowser: () => void;
  makeDefaultBrowser: () => void;
  exportLibrary: () => void;
  importLibrary: () => void;
  /** Forgetting a site also drops the frame's own records for it (zoom,
   *  the ad exception, the external-app choice), as Electron's does. */
  forgetSite: (host: string) => void;
  /** The Diagnostics section lists every tab and its state. */
  tabs: () => Tab[];
  activeTabId: () => number;
}) {
  const target = sshTarget;
  const port = sshPort;
  const lan = sshLan;
  const status = sshStatus;
  const inputError = signal("");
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

  // Section navigation: each header holds a ref; a nav chip reveals it,
  // scrolling the settings pane to that section.
  const sectionRefs: Record<string, ViewRef | undefined> = {};
  const jumpToSection = (id: string) => sectionRefs[id]?.reveal();

  // A jump request (the palette's Diagnostics entry, Shift+Esc) reveals its
  // section once the panel has mounted it.
  let handledJump: number | null = null;
  effect(() => {
    const jump = settingsJump();
    if (!jump || jump.at === handledJump) return;
    handledJump = jump.at;
    queueMicrotask(() => jumpToSection(jump.section));
  });

  // The SSH row's status stream lives app-wide (the root subscribes): the
  // kill switch's banner and the diagnostics read the same signal.
  const start = () => {
    inputError.set("");
    try {
      SshProxy.start(target(), port(), lan());
      status.set(SshProxy.status());
    } catch (error) {
      inputError.set(error instanceof Error ? error.message : String(error));
    }
  };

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
        <Text style={{ fontSize: 20, fontWeight: "700", color: pal().ink }}>
          Settings
        </Text>
        <FrameButton
          glyph="×"
          icon="xmark"
          label="Close settings"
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
          height: 30,
          borderRadius: 8,
          paddingHorizontal: 10,
          backgroundColor: pal().field,
          color: pal().ink,
          fontSize: 12,
        }}
      />
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        <Each of={SETTINGS_SECTIONS} key={(section) => section.id}>
          {(section) => (
            <View
              role="button"
              accessibilityLabel={`Section ${section().label}`}
              onPress={() => jumpToSection(section().id)}
              hoverStyle={{ backgroundColor: pal().rowHover }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: pal().field,
              }}
            >
              <Text style={{ fontSize: 12, color: pal().ink }}>
                {section().label}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 6, maxWidth: 640 }}>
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
              testID="section-general"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                GENERAL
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
          {shows("search keywords", "keyword", "bang", "omnibox", "engine") ? (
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
                      borderRadius: 6,
                      color: pal().ink,
                      fontSize: 12,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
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
                      borderRadius: 6,
                      color: pal().ink,
                      fontSize: 12,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                    }}
                  />
                  <Input
                    value={keywordTemplateDraft()}
                    onChange={(event) => keywordTemplateDraft.set(event.value)}
                    testID="keyword-template-input"
                    accessibilityLabel="New keyword URL"
                    placeholder="https://…%s"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{
                      width: 180,
                      backgroundColor: pal().field,
                      borderRadius: 6,
                      color: pal().ink,
                      fontSize: 12,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                    }}
                  />
                  <View
                    role="button"
                    testID="keyword-add"
                    accessibilityLabel="Add search keyword"
                    onPress={addKeywordFromForm}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                  backgroundColor: glanceEnabled() ? pal().accent : pal().field,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                  borderRadius: 6,
                  color: pal().ink,
                  fontSize: 13,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
                          backgroundColor: importWithBookmarks()
                            ? pal().rowSelected
                            : pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().ink }}>
                          {importWithBookmarks() ? "✓ Bookmarks" : "Bookmarks"}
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
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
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
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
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
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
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
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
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

          {shows("theme", "dark", "light", "tint", "appearance") ? (
            <View
              ref={(node) => {
                sectionRefs.appearance = node;
              }}
              testID="section-appearance"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                APPEARANCE
              </Text>
            </View>
          ) : null}
          {shows("theme", "dark", "light", "tint", "appearance") ? (
            <SettingRow
              label="Theme"
              hint="The frame's tint; pages keep their own."
            >
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Each of={["dark", "light"] as Theme[]} key={(id) => id}>
                  {(id) => (
                    <View
                      role="button"
                      accessibilityLabel={`Theme ${id()}`}
                      onPress={() => {
                        theme.set(id());
                        persist("surffish.theme", id());
                      }}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
                        backgroundColor:
                          theme() === id() ? pal().rowSelected : pal().field,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
          {shows("bramble", "extension", "ads", "ad block", "blocking") ? (
            <View
              ref={(node) => {
                sectionRefs.extensions = node;
              }}
              testID="section-extensions"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                EXTENSIONS
              </Text>
            </View>
          ) : null}
          {shows("bramble", "extension") ? (
            <SettingRow label="Bramble" hint={props.extensionStatus()}>
              <View
                role="button"
                accessibilityLabel={
                  props.brambleState() === "loaded" ? "Bramble" : "Load Bramble"
                }
                onPress={props.loadBramble}
                disabled={props.brambleState() === "loading"}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: pal().rowSelected,
                }}
              >
                <Text style={{ fontSize: 12, color: pal().accent }}>
                  {props.brambleState() === "loaded"
                    ? "Bramble"
                    : "Load Bramble"}
                </Text>
              </View>
            </SettingRow>
          ) : null}
          {shows("bramble", "extension", "quick unlock", "touch id", "pin") ? (
            <SettingRow
              label="Bramble quick unlock"
              hint={
                quickUnlockPin() === null
                  ? "Arm a PIN in the app's keychain; Touch ID (or the passcode) opens Bramble's popup."
                  : quickUnlockStatus() ||
                    "The PIN lives in the keychain; Touch ID (or the passcode) opens Bramble's popup."
              }
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                {quickUnlockPin() === null && quickUnlockSetupOpen() ? (
                  <Input
                    testID="quick-unlock-pin"
                    value={quickUnlockDraft()}
                    placeholder="PIN"
                    accessibilityLabel="Quick unlock PIN"
                    autoCorrect={false}
                    onChange={(event) => quickUnlockDraft.set(event.value)}
                    onSubmit={() => props.quickUnlockSetup()}
                    style={{
                      width: 90,
                      borderRadius: 8,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      backgroundColor: pal().field,
                      color: pal().ink,
                      fontSize: 12,
                    }}
                  />
                ) : null}
                {quickUnlockPin() === null ? (
                  <FrameButton
                    compact
                    glyph="🔑"
                    icon="key.fill"
                    testID="quick-unlock-setup"
                    label={
                      quickUnlockSetupOpen()
                        ? "Save PIN"
                        : "Set up quick unlock"
                    }
                    onPress={() => {
                      if (quickUnlockSetupOpen()) props.quickUnlockSetup();
                      else quickUnlockSetupOpen.set(true);
                    }}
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                        onPress={() => setAiSettings({ provider: entry().id })}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 6,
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
                        borderRadius: 6,
                        color: pal().ink,
                        fontSize: 12,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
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
                        borderRadius: 6,
                        color: pal().ink,
                        fontSize: 12,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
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
              testID="section-privacy"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                PRIVACY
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
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: pal().rowSelected,
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().accent }}>
                    Export
                  </Text>
                </View>
                <View
                  role="button"
                  accessibilityLabel="Import library"
                  onPress={props.importLibrary}
                  hoverStyle={{ backgroundColor: pal().rowHover }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: pal().rowSelected,
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().accent }}>
                    Import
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
              hint="History; bookmarks and notes stay."
            >
              <View
                role="button"
                accessibilityLabel="Clear history now"
                onPress={props.clearHistory}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: pal().rowSelected,
                }}
              >
                <Text style={{ fontSize: 12, color: pal().accent }}>
                  Clear history
                </Text>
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
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: pal().rowSelected,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: pal().accent }}>
                      Clear all
                    </Text>
                  </View>
                </View>
                {siteDataSites() !== null ? (
                  <Each of={siteDataSites()!} key={(site) => site.host}>
                    {(site) => (
                      <SiteDataRowView
                        host={site().host}
                        cookies={site().cookies}
                        classes={site().classes}
                        storage={
                          siteStorage() !== null &&
                          siteStorage()!.host === site().host
                            ? { bytes: siteStorage()!.bytes }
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
          ) ? (
            <View
              ref={(node) => {
                sectionRefs.connection = node;
              }}
              testID="section-connection"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                CONNECTION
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
                inputError() ||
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
                  onChange={(event) => target.set(event.value)}
                  readonly={active()}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="SSH target"
                  placeholder="SSH alias or user@host"
                  style={{
                    backgroundColor: pal().field,
                    borderRadius: 6,
                    color: pal().ink,
                    fontSize: 13,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    width: 180,
                  }}
                />
                <Input
                  value={port()}
                  onChange={(event) => port.set(event.value)}
                  readonly={active()}
                  accessibilityLabel="SOCKS port"
                  placeholder="Port"
                  style={{
                    backgroundColor: pal().field,
                    borderRadius: 6,
                    color: pal().ink,
                    fontSize: 13,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    width: 60,
                  }}
                />
                <Switch
                  checked={lan()}
                  disabled={active()}
                  onChange={(event) => lan.set(event.checked)}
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
                  accessibilityLabel={
                    active() ? "Stop SSH proxy" : "Start SSH proxy"
                  }
                  onPress={active() ? () => SshProxy.stop() : start}
                  disabled={status().phase === "stopping"}
                  hoverStyle={{ backgroundColor: pal().rowHover }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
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

          {shows("kill switch", "kill", "blocked", "traffic", "proxy down") ? (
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
                      borderRadius: 6,
                      color: pal().ink,
                      fontSize: 13,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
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
                            routeChoice() === "direct" ? "Direct ✓" : "Direct",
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
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
              testID="section-diagnostics"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                DIAGNOSTICS
              </Text>
            </View>
          ) : null}
          {shows("diagnostics", "health", "status", "task manager", "tabs") ? (
            <View style={{ gap: 6, paddingVertical: 4 }}>
              <Text style={{ fontSize: 11, color: pal().muted }}>
                What the frame can see of itself. WebKit exposes no per-process
                CPU or memory, so this reports the frame's own state rather than
                a task manager's numbers.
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

          {shows("about", "version", "poc") ? (
            <View
              ref={(node) => {
                sectionRefs.about = node;
              }}
              testID="section-about"
            >
              <Text
                style={{ fontSize: 12, fontWeight: "700", color: pal().muted }}
              >
                ABOUT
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
              hint="Checks the app's GitHub releases for a newer build."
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: pal().rowSelected,
                  }}
                >
                  <Text style={{ fontSize: 12, color: pal().accent }}>
                    Check for updates
                  </Text>
                </View>
                {updateInfo().update?.canInstall ? (
                  <View
                    role="button"
                    accessibilityLabel="Install update"
                    onPress={() => {
                      void installAndRestart().catch(() => undefined);
                    }}
                    hoverStyle={{ backgroundColor: pal().rowHover }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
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
        </View>
      </Scroll>
    </View>
  );
}

// ---- the app --------------------------------------------------------------

function App() {
  let nextTabId = 1;
  const newTab = (
    url = HOME,
    request?: number,
    isPrivate = false,
    page: Tab["page"] = "web",
    pinned = false,
  ): Tab => ({
    id: nextTabId++,
    initial: { url, request, private: isPrivate },
    url,
    title: "",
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
  });
  const first = newTab();
  const tabs = signal<Tab[]>([first]);
  const activeId = signal(first.id);
  const draft = signal<string | null>(null);
  const addressFocused = signal(false);
  // Split view: the partner tab shown beside the active one (null = off).
  const splitWith = signal<number | null>(null);
  const shelfOpenSig = signal(false);
  const shelfHoverSig = signal(false);
  const shelfPanel = signal<ShelfPanel>("extensions");
  const historyQuery = signal("");
  const extensionStatus = signal("Bramble not loaded");
  const brambleState = signal<"unloaded" | "loading" | "loaded">("unloaded");
  const blocking = signal(true);
  const closedTabs = signal<Tab[]>([]);
  const tabRefs = new Map<number, NativeComponentRef>();
  let addressRef: InputRef | undefined;
  let shelfHideTimer: ReturnType<typeof setTimeout> | undefined;
  let railHideTimer: ReturnType<typeof setTimeout> | undefined;
  let unbindEscape: (() => void) | undefined;
  let unbindSuggestionKeys: (() => void) | undefined;
  let unbindPaletteKeys: (() => void) | undefined;

  const activeShelf = (): ShelfPanel => shelfPanel();
  const shelfOpen = (): boolean => shelfOpenSig() || shelfHoverSig();

  const activeTab = () => tabs().find((tab) => tab.id === activeId());
  // The omnibox shows the clean link: no tracking parameters.
  const address = () => draft() ?? cleanLinkUrl(activeTab()?.url ?? "");
  const command = (name: string, args?: Record<string, unknown>) =>
    tabRefs.get(activeId())?.command(name, args);
  const updateTab = (id: number, changes: Partial<Tab>) => {
    tabs.update((current) =>
      current.map((tab) => (tab.id === id ? { ...tab, ...changes } : tab)),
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
    zoomByOrigin.update((map) => {
      const next = { ...map, [originOf(url)]: clamped };
      persist("surffish.zoom", next);
      return next;
    });
    command("zoom", { factor: clamped });
  };

  const cancelAddress = () => {
    draft.set(null);
    addressRef?.blur();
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
  const openSuggestion = (suggestion: Suggestion) => {
    if (
      suggestion.kind === "tab" &&
      suggestion.tabId !== undefined &&
      suggestion.tabId !== activeId()
    ) {
      selectTab(suggestion.tabId);
    } else {
      // HTTPS-only mode: an http:// suggestion loads its https:// twin.
      const url = upgradeForHttpsOnly(suggestion.url);
      updateTab(activeId(), { url, page: "web" });
      command("load", { url });
    }
    cancelAddress();
  };
  // Settings → Diagnostics (the palette entry and Shift+Esc, as Electron's
  // task manager): open Settings and reveal its Diagnostics section.
  const openDiagnostics = () => {
    settingsJump.set({ section: "diagnostics", at: ++settingsJumpSeq });
    settingsOpen.set(true);
  };
  keymap.bind(
    "mod+l",
    () => {
      addressRef?.focus();
      addressRef?.setSelection(0, address().length);
    },
    { when: "always" },
  );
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
    const chosen = highlightedSuggestion();
    if (chosen) {
      openSuggestion(chosen);
      return;
    }
    const url = addressTarget(text);
    if (url) {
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
    }
    const entering = tabs().find((tab) => tab.id === id);
    activeId.set(id);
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
  // The strips show the active space's tabs (minus popped-out ones).
  const visibleTabs = (): Tab[] =>
    tabs().filter((tab) => tab.spaceId === activeSpaceId() && !tab.mini);
  const switchSpace = (id: number) => {
    if (!spaces().some((space) => space.id === id)) return;
    activeSpaceId.set(id);
    persist("surffish.space", id);
    const own = tabs().filter((tab) => tab.spaceId === id);
    if (own.length > 0) {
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
  // Mini windows: a tab pops out of the strip into a small window of its
  // own. It keeps its place in the tab list, flagged `mini`, until the
  // window closes and hands it back. The page area mounts every tab but
  // the popped-out ones (the mini window mounts its own).
  const pageTabs = (): Tab[] => tabs().filter((tab) => !tab.mini);
  const miniWindowRefs = new Map<number, WindowRef>();
  const miniWindowBody = (id: number): JSX.Element => {
    const tab = () => tabs().find((entry) => entry.id === id);
    return (
      <View
        style={{
          flex: 1,
          flexDirection: "column",
          backgroundColor: pal().frame,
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
              bookmarks={bookmarks()}
              recent={history()}
              favicons={faviconMapOf(tabs())}
              onOpen={(url) => openInTab(id, url)}
              onSearch={(text) => {
                const url = addressTarget(text);
                if (url) openInTab(id, url);
              }}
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
                // A navigation commits into a fresh page: any crash ends.
                // (The wake snapshot waits for the tab's return to the
                // browser — the mini window's web view takes no commands.)
                if (navigation.loading) {
                  clearCrashed(id);
                  clearScreenShareAsk(id);
                  updateTab(id, { screenShare: false });
                }
              }}
              onFavicon={(event) =>
                updateTab(id, { favicon: event.url || undefined })
              }
              onOpenTab={(event) => addTab(event.url, false, event.request)}
              onDownload={(item) => recordDownload(item)}
              onDownloadProgress={(event) =>
                recordDownloadProgress(event.id, event.progress)
              }
              onFailed={(event) => failTab(id, event.url, event.message)}
              onCrashed={() => crashTab(id)}
              onWakeState={(event) => {
                const state = parseWakeState(event.state, event.url);
                if (state) updateTab(id, { wakeState: state });
              }}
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
    if (!tab || tab.mini) return;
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
  const addTab = (
    url = HOME,
    isPrivate = false,
    request?: number,
    pinned = false,
  ) => {
    // HTTPS-only mode: a new tab loads its https:// twin.
    const tab = newTab(
      upgradeForHttpsOnly(url),
      request,
      isPrivate,
      "web",
      pinned,
    );
    tabs.update((current) => [...current, tab]);
    selectTab(tab.id);
  };
  const addTabPage = () => {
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
  const setTabGroupColor = (tabId: number, color: string | null) => {
    updateTab(tabId, { groupColor: color ?? undefined });
  };
  const splitActive = (): boolean => splitWith() !== null;
  const toggleSplitView = () => {
    if (splitWith() !== null) {
      splitWith.set(null);
      return;
    }
    const list = visibleTabs();
    if (list.length < 2) return;
    const activeIndex = list.findIndex((tab) => tab.id === activeId());
    const partner = list[(activeIndex + 1) % list.length];
    splitWith.set(partner ? partner.id : null);
  };
  const splitWithTab = (id: number) => {
    if (id === activeId()) return;
    splitWith.set(id);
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
      closing?.private ? stack : [closing, ...stack].slice(0, REOPEN_LIMIT),
    );
    tabs.set(remaining);
    if (activeId() === id) {
      selectTab(remaining[Math.min(index, remaining.length - 1)].id);
    }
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
            page: archived.page,
            private: archived.private,
            pinned: archived.pinned,
          },
          ...stack,
        ].slice(0, 50);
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
      tabs.update((current) => [...current, tab]);
      selectTab(tab.id);
      // Keep the archived title until the page's own navigation reports one.
      updateTab(tab.id, { title: entry.title });
    }
  };
  const duplicateTab = () => {
    const tab = activeTab();
    if (tab) addTab(tab.url, tab.private, tab.initial.request, tab.pinned);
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
    const starred = bookmarked();
    const siteBlocked = siteAdBlocked(activeTab()?.url ?? "");
    const dark = theme() === "dark";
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
        onPress: () => command(speechOn ? "stopSpeak" : "speak"),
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
      bookmark: {
        label: starred ? "Remove bookmark" : "Bookmark this tab",
        glyph: starred ? "★" : "☆",
        icon: starred ? "star.fill" : "star",
        testID: "toolbar-bookmark",
        selected: starred,
        onPress: toggleBookmark,
        onContextMenu: toolbarButtonMenu("bookmark"),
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
      extensions: {
        label: "Extensions",
        glyph: "🧩",
        icon: "puzzlepiece.extension",
        testID: "toolbar-extensions",
        onPress: () => openShelfPanel("extensions"),
        onContextMenu: toolbarButtonMenu("extensions"),
      },
      downloads: {
        label: "Downloads",
        glyph: "⬇",
        icon: "arrow.down.circle",
        testID: "toolbar-downloads",
        onPress: () => openShelfPanel("downloads"),
        onContextMenu: toolbarButtonMenu("downloads"),
      },
      theme: {
        label: dark ? "Switch to light" : "Switch to dark",
        glyph: dark ? "◐" : "◑",
        icon: "circle.lefthalf.filled",
        testID: "toolbar-theme",
        onPress: () => {
          const next = dark ? "light" : "dark";
          theme.set(next);
          persist("surffish.theme", next);
        },
        onContextMenu: toolbarButtonMenu("theme"),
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
      vertical: {
        label: railPinned() ? "Unpin tabs panel" : "Pin tabs panel",
        glyph: "◫",
        testID: "toolbar-vertical",
        selected: railPinned(),
        onPress: () => setRailPinned(!railPinned()),
        onContextMenu: toolbarButtonMenu("vertical"),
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
        onPress: () => settingsOpen.set(!settingsOpen()),
        onContextMenu: toolbarButtonMenu("settings"),
      },
    };
  };
  /** The side's visible buttons, in the layout's order: hidden ones drop
   *  out, and the web-only trio needs a web page. */
  const toolbarSideButtons = (side: "nav" | "actions"): ToolbarButtonId[] => {
    const layout = toolbarLayout();
    const web = activeTab()?.page === "web";
    return layout[side].filter(
      (id) =>
        !layout.hidden.includes(id) && (!TOOLBAR_BUTTONS[id].webOnly || web),
    );
  };
  /** One toolbar button, drawn from its spec. NSH tracks signal reads at
   *  JSX-expression granularity, so every attribute asks the spec factory
   *  again: each expression becomes its own binding and the button updates
   *  when any of the state it reads changes. */
  const toolbarButtonView = (id: () => ToolbarButtonId): JSX.Element => {
    const spec = (): ToolbarButtonSpec => toolbarSpecs()[id()];
    return (
      <FrameButton
        label={spec().label}
        glyph={spec().glyph}
        icon={spec().icon}
        testID={spec().testID}
        selected={spec().selected}
        disabled={spec().disabled}
        onPress={spec().onPress}
        onMouseEnter={spec().onMouseEnter}
        onMouseLeave={spec().onMouseLeave}
        onContextMenu={spec().onContextMenu}
      />
    );
  };

  // The vertical-tabs rail: an always-visible icon column whose panel
  // pops out on hover (with a grace period) or stays with its pin.
  const railHover = signal(false);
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
  const railVisible = (): boolean => railOpen() && !pageFullscreen();
  const shelfVisible = (): boolean => shelfOpen() && !pageFullscreen();
  const enterRail = () => {
    if (railHideTimer) {
      clearTimeout(railHideTimer);
      railHideTimer = undefined;
    }
    railHover.set(true);
  };
  const leaveRail = () => {
    if (railHideTimer) clearTimeout(railHideTimer);
    railHideTimer = setTimeout(() => {
      railHover.set(false);
      railHideTimer = undefined;
    }, SHELF_GRACE_MS);
  };
  const collapseRail = () => {
    railHover.set(false);
    setRailPinned(false);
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
    const tab = activeTab();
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
    if (!tab) return;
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
    const target = upgradeForHttpsOnly(url);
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
    // HTTPS-only mode: the navigation loads its https:// twin.
    const target = upgradeForHttpsOnly(url);
    updateTab(tab.id, { url: target, page: "web" });
    command("load", { url: target });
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
    // HTTPS-only mode: the navigation loads its https:// twin.
    const target = upgradeForHttpsOnly(url);
    updateTab(id, {
      url: target,
      page: "web",
      initial: { ...tab.initial, url: target },
    });
    tabRefs.get(id)?.command("load", { url: target });
  };
  const translatePage = () => {
    const tab = activeTab();
    if (!tab) return;
    const url = translationUrl(tab.url);
    if (url) navigateTo(url);
  };
  const toggleMute = () => {
    const id = activeId();
    const next = !mutedTabs()[id];
    mutedTabs.update((current) => ({ ...current, [id]: next }));
    tabRefs.get(id)?.command("setMuted", { muted: next });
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
  const toggleAdRule = (index: number) => {
    const next = disabledRules().includes(index)
      ? disabledRules().filter((entry) => entry !== index)
      : [...disabledRules(), index];
    disabledRules.set(next);
    persist("surffish.adrules", next);
    const rules = AD_RULES.filter((_, position) => !next.includes(position));
    for (const tab of tabRefs.values()) {
      tab.command("setRules", { rules: JSON.stringify(rules) });
    }
  };
  const checkDefaultBrowser = () => {
    for (const tab of tabRefs.values()) tab.command("defaultBrowser");
  };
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
  const importLibrary = () => {
    void Picker.pickFiles({
      filters: [{ name: "JSON", extensions: ["json"] }],
    })
      .then(async (files) => {
        const file = files[0]?.file;
        if (!file) return;
        const data = JSON.parse(await file.text()) as Partial<{
          bookmarks: Bookmark[];
          bookmarkFolders: string[];
          notes: string;
          reading: ReadingItem[];
          history: HistoryEntry[];
        }>;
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
      label: theme() === "dark" ? "Switch to light" : "Switch to dark",
      keywords: "theme dark light",
      run: () => {
        const next = theme() === "dark" ? "light" : "dark";
        theme.set(next);
        persist("surffish.theme", next);
      },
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
      run: () => setRailPinned(!railPinned()),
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
      run: () => command(speechTabs()[activeId()] ? "stopSpeak" : "speak"),
    },
    {
      label: "Screenshot",
      keywords: "screenshot capture snapshot shot",
      run: () => command("screenshot"),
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
      label: "Translate page",
      keywords: "translate translation language google",
      run: () => translatePage(),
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
        settingsOpen.set(true);
        importOpen.set(true);
        settingsJump.set({ section: "general", at: ++settingsJumpSeq });
      },
    },
    {
      label: "Settings",
      keywords: "settings preferences",
      run: () => settingsOpen.set(true),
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
    downloads.update((current) =>
      current.map((entry) =>
        entry.id === id && entry.state === "downloading"
          ? { ...entry, progress }
          : entry,
      ),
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

  const loadBramble = async () => {
    if (brambleState() === "loaded") {
      command("bramble");
      return;
    }
    if (brambleState() === "loading") return;
    brambleState.set("loading");
    extensionStatus.set("Loading Bramble…");
    try {
      const result = JSON.parse(await WebExtensions.load(BRAMBLE_PATH)) as {
        name?: string;
        version?: string;
        permissions?: string[];
        hosts?: string[];
      };
      extensionStatus.set(
        `${result.name ?? "Bramble"} ${result.version ?? ""}`.trim() +
          ` loaded · permissions: ${result.permissions?.join(", ") || "none"} · sites: ${result.hosts?.join(", ") || "none"}`,
      );
      brambleState.set("loaded");
    } catch (error) {
      brambleState.set("unloaded");
      extensionStatus.set(String(error));
    }
  };
  // Quick unlock: arm a PIN in the keychain, then open Bramble's popup
  // behind Touch ID (or the passcode).
  const setupQuickUnlock = () => {
    const pin = quickUnlockDraft().trim();
    if (!pin) return;
    void Keychain.store(QUICK_UNLOCK_SERVICE, "bramble-pin", pin)
      .then(() => {
        quickUnlockPin.set(pin);
        quickUnlockDraft.set("");
        quickUnlockSetupOpen.set(false);
        quickUnlockStatus.set("Quick unlock armed.");
      })
      .catch((error: unknown) => quickUnlockStatus.set(String(error)));
  };
  const unlockBramble = () => {
    void Keychain.touchId()
      .then((passed) => {
        if (passed) {
          quickUnlockStatus.set("");
          command("bramble");
        } else {
          quickUnlockStatus.set("Touch ID didn't match.");
        }
      })
      .catch((error: unknown) => quickUnlockStatus.set(String(error)));
  };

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
          onSelect: () => settingsOpen.set(true),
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
          shortcut: "mod+shift+j",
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
          label: "Pop Out to Mini Window",
          onSelect: () => popOutTab(activeId()),
        },
        {
          label: "Read Aloud",
          onSelect: () =>
            command(speechTabs()[activeId()] ? "stopSpeak" : "speak"),
        },
        {
          label: "Screenshot",
          onSelect: () => command("screenshot"),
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
          onSelect: () => setRailPinned(!railPinned()),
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
    Application.on("quit", () => SshProxy.stop());
  });
  // The SSH tunnel's status stream: the kill switch's banner, the retry
  // and the diagnostics all read it. A reconnected tunnel reloads the
  // tabs, and a pending Retry restarts it once the stop lands.
  effect(() =>
    SshProxy.onStatus((next) => {
      sshStatus.set(next);
      if (next.phase === "connected") reloadTabs();
      if (next.phase === "stopped" && proxyRetryPending()) {
        proxyRetryPending.set(false);
        try {
          startSshTunnel();
        } catch {
          // The Settings row shows the input's error.
        }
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
    ]).then(([raw, startupRaw]) => {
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
        tabs.set([fresh]);
        activeId.set(fresh.id);
        return;
      }
      if (mode === "homepage" || !raw) return;
      try {
        const session = JSON.parse(raw) as {
          tabs: {
            url: string;
            page: Tab["page"];
            isPrivate: boolean;
            pinned: boolean;
            title: string;
            groupColor?: string;
            wakeState?: unknown;
          }[];
          activeIndex: number;
        };
        const restored = session.tabs.map((entry) => {
          // HTTPS-only mode: a restored http:// tab loads its https:// twin.
          const url = upgradeForHttpsOnly(entry.url);
          return {
            id: nextTabId++,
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
            sleeping: false,
            crashed: false,
            // A restart restores the tab's wake snapshot too: its first
            // finished load puts the scroll and form state back.
            wakeState: parseStoredWakeState(entry.wakeState),
            lastActiveAt: Date.now(),
            spaceId: activeSpaceId(),
            mini: false,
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
  // Persist the session whenever tabs or the selection change. Private
  // browsing stays out of it: a restart restores neither the private tab
  // nor its place in the selection.
  effect(() => {
    const persisted = tabs().filter((tab) => !tab.private);
    const active = tabs().findIndex((tab) => tab.id === activeId());
    persist("surffish.session", {
      tabs: persisted.map((tab) => ({
        url: tab.url,
        page: tab.page,
        isPrivate: tab.private,
        pinned: tab.pinned,
        title: tab.title,
        groupColor: tab.groupColor,
        // The wake snapshot rides the session (Electron keeps non-private
        // tabs' snapshots on disk across restarts); private tabs' stay in
        // memory only, as the filter below already keeps them out.
        wakeState: tab.wakeState,
      })),
      activeIndex: Math.max(
        0,
        persisted.findIndex((tab) => tab.id === activeId()),
      ),
    });
  });
  // Poll media playback state so the tab audio indicator tracks play/pause
  // while pages stay loaded — and sweep idle tabs for the memory saver.
  effect(() => {
    const timer = setInterval(() => {
      for (const tab of tabRefs.values()) tab.command("playbackState");
      // The watched pages' digests ride the same tick.
      const watched = watchers();
      for (const tab of tabs()) {
        if (watched[tab.url] !== undefined) {
          tabRefs.get(tab.id)?.command("pageDigest");
        }
      }
      const minutes = sleepMinutes();
      if (minutes > 0) {
        const cutoff = Date.now() - minutes * 60_000;
        for (const tab of tabs()) {
          if (
            tab.id !== activeId() &&
            !tab.sleeping &&
            tab.lastActiveAt < cutoff
          ) {
            updateTab(tab.id, { sleeping: true });
          }
        }
      }
    }, 3000);
    return () => clearInterval(timer);
  });
  // One update check at launch (Electron waits 30 s; the PoC checks now).
  // The microtask keeps the write out of the effect's own run.
  effect(() => {
    queueMicrotask(checkUpdates);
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
      entranceFlip.set(0);
      return;
    }
    entranceFlip.set(0);
    const timer = setTimeout(() => entranceFlip.set(1), 24);
    return () => clearTimeout(timer);
  });

  return (
    <View
      macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}
      style={{
        flex: 1,
        backgroundColor: pal().frame,
        // A sheen across the continuous frame: light from above, depth
        // below — the vibrancy still shows through the translucent fill.
        backgroundImage:
          "linear-gradient(168deg, #ffffff0a, #ffffff02 34%, #00000000 55%, #00000014)",
      }}
    >
      {/* One continuous top band: nav + omnibox + the right-side actions. */}
      <View
        testID="toolbar"
        desktop={{ windowDrag: true }}
        style={{
          height: 52,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 88,
          paddingRight: 6,
          gap: 2,
        }}
      >
        {/* The brand: triple-click it for the fish (the easter egg). */}
        <View
          role="button"
          testID="brand"
          accessibilityLabel="Surffish"
          onPress={() => brandPressed()}
          hoverStyle={{ backgroundColor: pal().rowHover }}
          style={{
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 6,
          }}
        >
          <Text style={{ fontSize: 15 }}>🐟</Text>
        </View>
        {/* The toolbar draws from the persisted layout: hidden buttons drop
            out and the order follows it. The band's empty space stays a
            window-drag region; the buttons keep their presses (the drag
            walk stops at a pressable view). */}
        <Each of={toolbarSideButtons("nav")} key={(id) => id}>
          {(id) => toolbarButtonView(id)}
        </Each>
        <View
          testID="address-wrap"
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            marginHorizontal: 10,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: addressFocused() ? pal().accent : pal().hairline,
            backgroundColor: pal().field,
            paddingHorizontal: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            // Recessed: an inner shadow, and an accent glow while focused.
            boxShadow: addressFocused()
              ? `inset 0 1px 3px #00000026, 0 0 0 3px ${pal().rowSelected}`
              : "inset 0 1px 3px #00000026",
            transitionProperty: "colors",
            transitionDuration: 140,
          }}
        >
          <Text style={{ fontSize: 16, color: pal().muted }}>⌕</Text>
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
            }}
            onChange={(event) => {
              draft.set(event.value);
              suggestionIndex.set(0);
            }}
            onSubmit={(event) => submitAddress(event.text)}
            style={{ flex: 1, minWidth: 0, color: pal().ink, fontSize: 13 }}
          />
          <Text style={{ fontSize: 11, color: pal().muted }}>⌘L</Text>
        </View>
        <Each of={toolbarSideButtons("actions")} key={(id) => id}>
          {(id) => toolbarButtonView(id)}
        </Each>
      </View>

      {activeTab()?.loading ? (
        <View
          testID="load-progress"
          style={{
            height: 2,
            backgroundColor: pal().hairline,
            overflow: "hidden",
          }}
        >
          <View
            testID="load-progress-fill"
            style={{
              height: 2,
              width: `${Math.round(
                Math.max(0.05, Math.min(1, activeTab()?.progress ?? 0.1)) * 100,
              )}%`,
              backgroundColor: pal().accent,
            }}
          />
        </View>
      ) : null}

      {bookmarkBar() ? (
        <View
          testID="bookmark-bar"
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 12,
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
                  No bookmarks yet — use the star in the toolbar.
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
            top: 52,
            left: 88,
            right: 8,
            zIndex: 30,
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
            onSubmit={(event) => command("find", { query: event.text })}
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
            onPress={() => command("findStep", { delta: -1 })}
          />
          <FrameButton
            glyph="›"
            icon="chevron.forward"
            label="Next match"
            onPress={() => command("findStep", { delta: 1 })}
          />
          <Text style={{ fontSize: 11, color: pal().muted, minWidth: 70 }}>
            {findResult().count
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
          paddingBottom: 8,
          // The panels position against this row: unpinned they float
          // above the page (the page never reflows on hover); pinned, the
          // content column reserves their width.
          position: "relative",
        }}
      >
        {!settingsOpen() && !pageFullscreen() && (
          <View
            testID="vertical-tabs"
            onMouseEnter={enterRail}
            onMouseLeave={leaveRail}
            // The rail's empty background drags the window; its icon
            // rows keep their presses.
            desktop={{ windowDrag: true }}
            style={{ width: 52, flexDirection: "row", gap: 8, paddingRight: 8 }}
          >
            {/* The rail: an always-visible icon column — pinned tabs
                first, then the rest — with New tab and the panel pin. */}
            <View
              onMouseEnter={enterRail}
              onMouseLeave={leaveRail}
              accessibilityElementsHidden={railVisible()}
              disabled={railVisible()}
              style={{
                width: 44,
                gap: 4,
                display: railVisible() ? "none" : "flex",
              }}
            >
              {/* The empty rail space must drag the window: the runtime's
                  drag walk stops at a touch-handling view (this scroll)
                  before consulting ancestors, so the flag rides here —
                  the tab rows inside keep their presses. */}
              <Scroll style={{ flex: 1 }} desktop={{ windowDrag: true }}>
                <View style={{ gap: 4 }}>
                  {pinnedSites().length > 0 ? (
                    <View style={{ gap: 4 }}>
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
                            style={{
                              width: 36,
                              height: 36,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 8,
                              backgroundColor: pal().field,
                            }}
                          >
                            <TabMark
                              tab={{
                                url: site().url,
                                favicon: tabs().find(
                                  (tab) =>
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
                      <View
                        style={{
                          height: 1,
                          backgroundColor: pal().hairline,
                          marginVertical: 2,
                        }}
                      />
                    </View>
                  ) : null}
                  <Each of={orderedTabsOf(visibleTabs())} key={(tab) => tab.id}>
                    {(tab) => (
                      <View
                        role="button"
                        accessibilityLabel={`Rail tab ${tab().title || tab().url || "New tab"}`}
                        tooltip={
                          <FrameTooltip label={tab().title || tab().url} />
                        }
                        onPress={() => selectTab(tab().id)}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          width: 36,
                          height: 36,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: 8,
                          backgroundColor:
                            tab().id === activeId()
                              ? pal().rowSelected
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
                glyph={railPinned() ? "◫" : "▯"}
                icon={railPinned() ? "pin.fill" : "pin"}
                testID="rail-pin"
                label={railPinned() ? "Unpin tab panel" : "Pin tab panel open"}
                selected={railPinned()}
                onPress={() => setRailPinned(!railPinned())}
              />
            </View>
          </View>
        )}

        {/* The rail sits flush with the window's left edge (Electron's
            `left: 0`); the content column keeps the card's gap whenever
            the rail is away. Pinned panels reserve their width — the page
            reflows once, on purpose; hover-floated ones float above a
            stable page instead. */}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            position: "relative",
            paddingLeft:
              !settingsOpen() && !pageFullscreen()
                ? railPinned() && railVisible()
                  ? Math.max(0, railPanelWidth() - 52) + 8
                  : 0
                : 8,
            paddingRight:
              shelfOpenSig() && !pageFullscreen() ? shelfWidth() + 8 : 0,
            transitionProperty: "opacity, transform",
            transitionDuration: 180,
            transitionTimingFunction: "ease-out",
          }}
        >
          {/* The page host stays mounted whatever the frame does: Settings
              overlays it, so forms, history, scroll and media survive
              opening it. */}
          <View
            style={{
              flex: 1,
              minWidth: 0,
              display: settingsOpen() ? "none" : "flex",
            }}
          >
            <View
              style={{
                position: "relative",
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                flexDirection: splitActive() ? "row" : "column",
                // The page stays a glass card inset from the band: a hairline
                // edge, a soft elevation, and the page's own pixels on top.
                ...glassSurface(10),
              }}
            >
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
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        display:
                          tab().id === activeId() || tab().id === splitWith()
                            ? "flex"
                            : "none",
                      }}
                    >
                      <Text style={{ fontSize: 12, color: pal().muted }}>
                        Tab slept — select it to wake
                      </Text>
                    </View>
                  ) : tab().page === "newtab" ? (
                    <View
                      style={{
                        flex: 1,
                        display:
                          tab().id === activeId() || tab().id === splitWith()
                            ? "flex"
                            : "none",
                      }}
                    >
                      <NewTabView
                        bookmarks={bookmarks()}
                        recent={history()}
                        favicons={faviconMapOf(tabs())}
                        onOpen={(url) => openInTab(tab().id, url)}
                        onSearch={(text) => {
                          const url = addressTarget(text);
                          if (url) openInTab(tab().id, url);
                        }}
                      />
                    </View>
                  ) : (
                    <View
                      style={{
                        flex: 1,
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
                        onFind={(result) => {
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
                            siteStorage.set({
                              host: new URL(tab().url).hostname,
                              bytes: event.usage,
                            });
                          } catch {
                            // An address nothing can be said about: no figure.
                          }
                        }}
                        onPageDigest={(event) =>
                          recordDigest(tab().url, event.digest)
                        }
                        onFailed={(event) =>
                          failTab(tab().id, event.url, event.message)
                        }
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
                        onFavicon={(event) =>
                          updateTab(tab().id, {
                            favicon: event.url || undefined,
                          })
                        }
                        onNavigation={(navigation) => {
                          const previous = tab().url;
                          // HTTPS-only: an upgradable http:// commit loads
                          // (and is recorded as) its https:// twin.
                          const url = upgradeNavigation(
                            tab().id,
                            navigation.url,
                          );
                          updateTab(tab().id, { ...navigation, url });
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
                          // Private browsing leaves no history entry.
                          if (tab().id === activeId() && !tab().private)
                            recordHistory(url, navigation.title);
                        }}
                        onExternalLink={(event) =>
                          handleExternalLink(tab().id, event.url)
                        }
                        onFullscreen={(event) =>
                          setPageFullscreen(tab().id, event.entering)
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
                      />
                    </View>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
          {settingsOpen() ? (
            <View
              style={{
                flex: 1,
                minWidth: 0,
                position: "relative",
                // Above the rail/shelf panels (zIndex 30): Settings covers
                // the frame's floats, like the palette and the overview.
                zIndex: 40,
                ...entranceStyle(),
              }}
            >
              <SettingsPanel
                onClose={() => settingsOpen.set(false)}
                extensionStatus={extensionStatus}
                brambleState={brambleState}
                loadBramble={loadBramble}
                quickUnlockSetup={setupQuickUnlock}
                quickUnlockUnlock={unlockBramble}
                blocking={blocking}
                setBlocking={setBlockingEnabled}
                clearHistory={clearHistory}
                setRetention={setRetention}
                translatePage={translatePage}
                toggleAdRule={toggleAdRule}
                checkDefaultBrowser={checkDefaultBrowser}
                makeDefaultBrowser={makeDefaultBrowser}
                exportLibrary={exportLibrary}
                importLibrary={importLibrary}
                forgetSite={forgetSiteRecords}
                tabs={tabs}
                activeTabId={activeId}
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
                padding: 10,
                gap: 10,
                ...glassSurface(10),
              }}
            >
              {/* Header + an even 4×2 segment grid: the eight segments
                  never wrap raggedly at any shelf width. */}
              <View style={{ gap: 6 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: pal().muted,
                    }}
                  >
                    {shelfPanel().toUpperCase()}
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
                <ShelfSegmentRow
                  segments={SHELF_SEGMENTS.slice(0, 4)}
                  active={shelfPanel()}
                  onSelect={(segment) => shelfPanel.set(segment)}
                />
                <ShelfSegmentRow
                  segments={SHELF_SEGMENTS.slice(4, 8)}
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
                        No bookmarks yet — use the star in the toolbar.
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
                    {downloads().length === 0 ? (
                      <Text style={{ fontSize: 12, color: pal().muted }}>
                        No downloads yet.
                      </Text>
                    ) : null}
                    <Each of={downloads()} key={(item) => item.id}>
                      {(item) => (
                        <View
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
                    <Each of={feeds()} key={(feed) => feed.url}>
                      {(feed) => (
                        <View style={{ gap: 4 }}>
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
                              {feed().title || feed().url}
                            </Text>
                            <FrameButton
                              compact
                              glyph="⟳"
                              icon="arrow.clockwise"
                              label={`Refresh ${feed().title || feed().url}`}
                              onPress={() => refreshFeed(feed().url)}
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
                ) : (
                  <View
                    style={{
                      gap: 8,
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: pal().field,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "600",
                        color: pal().ink,
                      }}
                    >
                      Bramble
                    </Text>
                    <Text
                      accessibilityLiveRegion="polite"
                      style={{ fontSize: 12, color: pal().muted }}
                    >
                      {extensionStatus()}
                    </Text>
                    <View
                      role="button"
                      accessibilityLabel={
                        brambleState() === "loaded" ? "Bramble" : "Load Bramble"
                      }
                      onPress={loadBramble}
                      disabled={brambleState() === "loading"}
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
                        {brambleState() === "loaded"
                          ? "Bramble"
                          : "Load Bramble"}
                      </Text>
                    </View>
                    {quickUnlockPin() === null ? (
                      quickUnlockSetupOpen() ? (
                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <Input
                            testID="shelf-quick-unlock-pin"
                            value={quickUnlockDraft()}
                            placeholder="PIN"
                            accessibilityLabel="Quick unlock PIN"
                            autoCorrect={false}
                            onChange={(event) =>
                              quickUnlockDraft.set(event.value)
                            }
                            onSubmit={() => setupQuickUnlock()}
                            style={{
                              width: 80,
                              borderRadius: 8,
                              paddingHorizontal: 8,
                              paddingVertical: 6,
                              backgroundColor: pal().field,
                              color: pal().ink,
                              fontSize: 12,
                            }}
                          />
                          <View
                            role="button"
                            accessibilityLabel="Save PIN"
                            onPress={setupQuickUnlock}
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
                              Save PIN
                            </Text>
                          </View>
                        </View>
                      ) : (
                        <View
                          role="button"
                          accessibilityLabel="Set up quick unlock"
                          onPress={() => quickUnlockSetupOpen.set(true)}
                          hoverStyle={{ backgroundColor: pal().rowHover }}
                          style={{
                            alignSelf: "flex-start",
                            paddingHorizontal: 8,
                            paddingVertical: 6,
                            borderRadius: 6,
                            backgroundColor: pal().field,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: pal().muted }}>
                            Quick unlock…
                          </Text>
                        </View>
                      )
                    ) : (
                      <View
                        role="button"
                        accessibilityLabel="Unlock Bramble"
                        onPress={unlockBramble}
                        hoverStyle={{ backgroundColor: pal().rowHover }}
                        style={{
                          alignSelf: "flex-start",
                          paddingHorizontal: 8,
                          paddingVertical: 6,
                          borderRadius: 6,
                          backgroundColor: pal().field,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: pal().muted }}>
                          Unlock Bramble
                        </Text>
                      </View>
                    )}
                    <View
                      role="button"
                      accessibilityLabel={
                        blocking() ? "Ad block: On" : "Ad block: Off"
                      }
                      onPress={() => setBlockingEnabled(!blocking())}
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
                        {blocking() ? "Ad block: On" : "Ad block: Off"}
                      </Text>
                    </View>
                  </View>
                )}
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
          {/* The panel floats above the page on hover (the page never
              reflows) and the pin turns that float into reserved width. */}
          <View
            testID="rail-panel"
            accessibilityElementsHidden={!railVisible()}
            disabled={!railVisible()}
            style={{
              position: "absolute",
              // The content column starts after the 52pt rail.
              left: !settingsOpen() && !pageFullscreen() ? -52 : 0,
              top: 0,
              bottom: 0,
              width: railVisible() ? railPanelWidth() : 0,
              overflow: "hidden",
              zIndex: 30,
              opacity: railVisible() ? 1 : 0,
              pointerEvents: railVisible() ? "auto" : "none",
              transitionProperty: "opacity, transform",
              transitionDuration: 180,
              transitionTimingFunction: "ease-out",
            }}
          >
            <View
              onMouseEnter={enterRail}
              onMouseLeave={leaveRail}
              style={{
                width: railPanelWidth(),
                // Fill the panel: the tab list takes the slack and the
                // footer stays pinned to the bottom.
                flex: 1,
                gap: 4,
                paddingRight: 24,
                // Flush with the window's left edge: a full-bleed glass
                // material, no corners, no elevation.
                ...glassSurface(0, false),
                borderWidth: 0,
              }}
            >
              <View
                desktop={{ windowDrag: true }}
                style={{
                  height: 32,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingLeft: 7,
                }}
              >
                <Text style={{ fontSize: 11, color: pal().muted }}>
                  {`${activeSpaceName()} · TABS`}
                </Text>
                <FrameButton
                  glyph={railPinned() ? "◫" : "▯"}
                  icon={railPinned() ? "pin.fill" : "pin"}
                  testID="rail-panel-pin"
                  label={
                    railPinned() ? "Unpin tab panel" : "Pin tab panel open"
                  }
                  selected={railPinned()}
                  onPress={() => setRailPinned(!railPinned())}
                />
                <FrameButton
                  glyph="×"
                  icon="xmark"
                  label="Close panel"
                  onPress={collapseRail}
                />
              </View>
              <View style={{ flexDirection: "row", gap: 4 }}>
                <Each of={pinnedSites()} key={(site) => site.url}>
                  {(site) => (
                    <View
                      role="button"
                      accessibilityLabel={`Pinned site ${site().title}`}
                      onPress={() => navigateTo(site().url)}
                      hoverStyle={{ backgroundColor: pal().rowHover }}
                      style={{
                        width: 32,
                        height: 32,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: 8,
                      }}
                    >
                      <TabMark
                        tab={{
                          url: site().url,
                          favicon: tabs().find(
                            (tab) => originOf(tab.url) === originOf(site().url),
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
              <TabStrip
                tabsOf={visibleTabs}
                activeIdOf={activeId}
                orientation="vertical"
                onSelect={selectTab}
                onClose={closeTab}
                onDropTab={moveTab}
                onGroupColor={setTabGroupColor}
                onSplitWith={splitWithTab}
                onPopOut={popOutTab}
              />
              <FrameButton
                glyph="+"
                icon="plus"
                label="New tab"
                onPress={() => addTabPage()}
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
              <View style={{ flexDirection: "row", gap: 4 }}>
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
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 6,
                    paddingVertical: 4,
                    borderRadius: 6,
                    backgroundColor: pal().field,
                  }}
                >
                  <Text style={{ fontSize: 11, color: pal().accent }}>◫</Text>
                  <Text
                    style={{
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
                <View style={{ flex: 1 }} />
                <FrameButton
                  compact
                  glyph="⚙"
                  icon="gearshape"
                  testID="rail-settings"
                  label="Settings"
                  onPress={() => {
                    collapseRail();
                    settingsOpen.set(true);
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
                width: 24,
              }}
            />
          </View>
        </View>
      </View>

      {/* The easter egg: a fish swims across the screen (bubbles trail). */}
      <View
        testID="brand-egg"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 60,
          pointerEvents: "none",
          display: eggActive() ? "flex" : "none",
        }}
      >
        <View
          style={{
            position: "absolute",
            top: "42%",
            left: 0,
            transform: eggSwim()
              ? "translateX(1400px) rotate(6deg)"
              : "translateX(-90px)",
            transitionProperty: "transform",
            transitionDuration: "3600ms",
            transitionTimingFunction: "ease-in-out",
          }}
        >
          <Text style={{ fontSize: 34 }}>🐟</Text>
        </View>
        <Text
          style={{
            position: "absolute",
            top: "38%",
            left: 40,
            fontSize: 14,
            animationName: "pulse",
            animationDuration: "900ms",
            animationIterationCount: 4,
          }}
        >
          🫧
        </Text>
        <Text
          style={{
            position: "absolute",
            top: "48%",
            left: 90,
            fontSize: 10,
            animationName: "pulse",
            animationDuration: "1100ms",
            animationDelay: "300ms",
            animationIterationCount: 3,
          }}
        >
          🫧
        </Text>
        <Text
          style={{
            position: "absolute",
            top: "44%",
            right: 60,
            fontSize: 16,
            animationName: "pulse",
            animationDuration: "1300ms",
            animationDelay: "600ms",
            animationIterationCount: 3,
          }}
        >
          ✨
        </Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Surffish NSH"
    titleBar={{ style: "hidden", height: 52, controls: "system" }}
    backdrop="sidebar"
    defaultSize={{ width: 1100, height: 760 }}
    minSize={{ width: 710, height: 420 }}
  >
    <App />
  </Window>
));
