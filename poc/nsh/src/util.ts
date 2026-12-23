import type { ProxyPhase } from "surffish-nsh-native";
import adblockRules from "../ext/surffish-nsh-native/adblock.json";
import type {
  AdRule,
  AiProvider,
  AiSettings,
  Bookmark,
  ClockFormat,
  ClockScaleId,
  CustomSearchEngine,
  DiscoveredFeed,
  FeedItem,
  HistoryEntry,
  ImportSource,
  ImportedHistoryEntry,
  ImportedNode,
  KeywordSearchMatch,
  NewTabThemeId,
  RetentionId,
  SearchEngineId,
  ShelfPanel,
  SiteDataRow,
  SiteRoute,
  StartupId,
  Store,
  Suggestion,
  Tab,
  TabArchiveAfter,
  TabGroup,
  ToolbarButtonDef,
  ToolbarButtonId,
  ToolbarLayoutState,
  UiFontId,
  WeatherCity,
} from "./types";

// The tab-group palette: a colour per group, named for the context menu.
export const TAB_GROUP_COLORS: { color: string; name: string }[] = [
  { color: "#3b82f6", name: "Blue" },
  { color: "#ef4444", name: "Red" },
  { color: "#22c55e", name: "Green" },
  { color: "#eab308", name: "Yellow" },
  { color: "#ec4899", name: "Pink" },
  { color: "#8b5cf6", name: "Purple" },
];

export const HOME = "https://example.com";

export const BRAMBLE_ID = "bramble-extension-vault-stable";

export const SHELF_WIDTH = 250;

export const SHELF_GRACE_MS = 320;

export const HISTORY_LIMIT = 500;

export const REOPEN_LIMIT = 20;

export const SHELF_SEGMENTS: ShelfPanel[] = [
  "ai",
  "notes",
  "bookmarks",
  "history",
  "downloads",
  "reading",
  "feeds",
];

export const STORES: Record<Store, string> = {
  firefox: "Firefox Add-ons",
  chrome: "Chrome Web Store",
};

export const STORE_URLS = {
  firefox: "https://addons.mozilla.org/firefox/extensions/",
  chrome: "https://chromewebstore.google.com/category/extensions",
};

export function extensionSource(identifier: string): string {
  if (identifier === BRAMBLE_ID) return "Bramble · GitHub releases";
  if (identifier.startsWith("amo:")) return STORES.firefox;
  if (/^[a-p]{32}$/.test(identifier)) return STORES.chrome;
  return "Local";
}

/** A pasted Mozilla slug resolves to a stable GUID before registration. */
export function storeExtensionId(text: string): string | null {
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

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: "echo",
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "",
};

export const AI_PROVIDERS: { id: AiProvider; label: string }[] = [
  { id: "echo", label: "Echo" },
  { id: "openai", label: "OpenAI-compatible" },
];

// The panels' widths: persisted and resizable via their edge handles.
export const SHELF_MIN_WIDTH = 180;

export const SHELF_MAX_WIDTH = 460;

// The top band is static at a fixed height between the old slim
// (28pt) and expanded (46pt) modes: roomy enough for the address pill
// and buttons without the hover-expansion animation.
export const TOOLBAR_HEIGHT = 37;

export const WINDOW_CONTROLS_WIDTH = 82;

export const FRAME_INSET = 8;

export const RAIL_WIDTH = 48;

export const RAIL_PANEL_WIDTH = 252;

export const RAIL_MIN_WIDTH = 140;

export const RAIL_MAX_WIDTH = 300;

export const TOOLBAR_BUTTON_SIZE = 24;

export const TOOLBAR_GAP = 8;

export const ADDRESS_MIN_WIDTH = 160;

export const clampWidth = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const AD_RULES: AdRule[] = adblockRules;

export const adRuleLabel = (rule: AdRule): string =>
  rule.trigger.selector ?? rule.trigger["url-filter"] ?? "rule";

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

export const parseAdblockList = (text: string): AdRule[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .map(parseAdblockRule)
    .filter((rule): rule is AdRule => rule !== null);

export const normalizeTabVolume = (value: unknown): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
};

export const originOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
};

/** A committed swipe navigates only when it went far enough to be on
 *  purpose (src/shared/swipe-intent.ts's minCommitProgress). */
export const SWIPE_MIN_COMMIT_PROGRESS = 0.12;

export const FEED_INTERVAL_OPTIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 180, label: "3 hours" },
  { minutes: 720, label: "12 hours" },
];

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
export const parseFeed = (
  xml: string,
): { title: string; items: FeedItem[] } => {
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

const FEED_LINK_TYPES: Record<string, string> = {
  "application/rss+xml": "rss",
  "application/atom+xml": "atom",
  "application/feed+json": "json",
  "application/rdf+xml": "rss",
};

export const discoverFeedLinks = (
  html: string,
  baseUrl: string,
): DiscoveredFeed[] => {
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

// Memory saver: idle tabs unload their page after this many minutes (0: off).
export const SLEEP_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: "Off" },
  { minutes: 5, label: "5 minutes" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
];

export const TAB_ARCHIVE_AFTER_MS: Record<
  Exclude<TabArchiveAfter, "off">,
  number
> = {
  "12h": 12 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

export const TAB_ARCHIVE_AFTER_OPTIONS: {
  id: TabArchiveAfter;
  label: string;
}[] = [
  { id: "off", label: "Never" },
  { id: "12h", label: "After 12 hours" },
  { id: "24h", label: "After a day" },
  { id: "7d", label: "After a week" },
];

export const STARTUPS: { id: StartupId; label: string }[] = [
  { id: "restore", label: "Restore session" },
  { id: "newtab", label: "New tab" },
  { id: "homepage", label: "Homepage" },
];

export const CLOCK_FORMATS: { id: ClockFormat; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "12h", label: "12-hour" },
  { id: "24h", label: "24-hour" },
];

/** Whether "auto" resolves to a 12-hour clock: the device's hour cycle. */
export const devicePrefers12 = (): boolean => {
  try {
    const cycle = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
    }).resolvedOptions().hourCycle;
    return cycle === "h11" || cycle === "h12";
  } catch {
    return false;
  }
};

// Page translation (Electron's shared/translation.ts): Google Translate's
// page-translation URL and the persisted target language.
export const TRANSLATION_LANGUAGES: { code: string; label: string }[] = [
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

export const CLOCK_SCALES: {
  id: ClockScaleId;
  label: string;
  scale: number;
}[] = [
  { id: "50", label: "50%", scale: 0.5 },
  { id: "75", label: "75%", scale: 0.75 },
  { id: "100", label: "100%", scale: 1 },
  { id: "125", label: "125%", scale: 1.25 },
  { id: "150", label: "150%", scale: 1.5 },
  { id: "175", label: "175%", scale: 1.75 },
  { id: "200", label: "200%", scale: 2 },
  { id: "250", label: "250%", scale: 2.5 },
];

export const NEW_TAB_THEMES: { id: NewTabThemeId; label: string }[] = [
  { id: "card", label: "Card" },
  { id: "dim", label: "Dim" },
  { id: "tint", label: "Tint" },
];

export const UI_FONTS: { id: UiFontId; label: string }[] = [
  { id: "system", label: "System" },
  { id: "maple-mono", label: "Maple Mono" },
];

export const RETENTIONS: Record<RetentionId, number> = {
  never: 0,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
  "1y": 365 * 86_400_000,
};

// Periodic automatic update checks (app, Bramble, and installed extensions).
export const AUTO_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Phases in which the tunnel is down or coming up. With the kill switch
 *  on, traffic is blocked through them (Electron's blocking states); a
 *  stopped tunnel is the proxy switched off, not down. */
export const PROXY_DOWN_PHASES: ProxyPhase[] = [
  "connecting",
  "retrying",
  "failed",
];

/** Lower-case, no trailing dot, brackets off an IPv6 literal (Electron's
 *  normalizeHost). */
function normalizeRouteHost(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  while (value.endsWith(".")) value = value.slice(0, -1);
  return value;
}

export function isLoopbackRouteHost(host: string): boolean {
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
export function normalizeSiteRoutePattern(raw: string): string | null {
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
export function siteRouteSuffix(pattern: string): string {
  return pattern.startsWith("*.") ? pattern.slice(2) : pattern;
}

/** Set (or with null, remove) the rule for one pattern, keeping order. */
export function withSiteRouteForPattern(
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
export function parseSiteRoutes(raw: unknown): SiteRoute[] {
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

export const TOOLBAR_BUTTONS: Record<ToolbarButtonId, ToolbarButtonDef> = {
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
    hint: "Shows or hides the right shelf — its own button on the band, as easy to reach as the overflow's entry.",
    icon: "sidebar.right",
    side: "actions",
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

// 6: the shelf toggle rides the band by default (no longer hidden).
const TOOLBAR_LAYOUT_VERSION = 6;

export const cloneToolbarLayout = (
  layout: ToolbarLayoutState,
): ToolbarLayoutState => ({
  version: TOOLBAR_LAYOUT_VERSION,
  nav: [...layout.nav],
  actions: [...layout.actions],
  hidden: [...layout.hidden],
});

export const DEFAULT_TOOLBAR_LAYOUT: ToolbarLayoutState = {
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

export function parseToolbarLayoutState(value: unknown): ToolbarLayoutState {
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

export function isDefaultToolbarLayout(layout: ToolbarLayoutState): boolean {
  return (
    layout.nav.every((id, index) => id === DEFAULT_TOOLBAR_LAYOUT.nav[index]) &&
    layout.actions.every(
      (id, index) => id === DEFAULT_TOOLBAR_LAYOUT.actions[index],
    ) &&
    DEFAULT_HIDDEN_TOOLBAR_BUTTONS.every((id) => layout.hidden.includes(id)) &&
    layout.hidden.every((id) => DEFAULT_HIDDEN_TOOLBAR_BUTTONS.includes(id))
  );
}

export const SEARCH_URLS: Record<SearchEngineId, (query: string) => string> = {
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
export function cleanLinkUrl(input: string): string {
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

export const MAX_CUSTOM_SEARCH_ENGINES = 50;

const MAX_NAME_LENGTH = 60;

const MAX_KEYWORD_LENGTH = 24;

const MAX_TEMPLATE_LENGTH = 2048;

const KEYWORD_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export const DEFAULT_CUSTOM_SEARCH_ENGINES: readonly CustomSearchEngine[] = [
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

export function normalizeSearchKeyword(value: unknown): string {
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
export function validateCustomSearchEngine(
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
export function parseCustomSearchEngines(value: unknown): CustomSearchEngine[] {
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
export function parseKeywordSearch(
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
export function makeSearchEngineId(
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
export function isLocalOrPrivateHost(hostnameInput: string): boolean {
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

export function normalizeHttpsExceptions(input: unknown): string[] {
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
export function httpsUpgradeTarget(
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
export function httpFallbackUrl(httpsUrl: string): string | null {
  try {
    const parsed = new URL(httpsUrl);
    if (parsed.protocol !== "https:") return null;
    return httpsUrl.trim().replace(/^https:/i, "http:");
  } catch {
    return null;
  }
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

export function cloudflareChallengeTarget(url: string): string | null {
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
export function externalProtocolScheme(value: string): string | null {
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme.length < 2 || BLOCKED_EXTERNAL_SCHEMES.has(scheme)) return null;
  return scheme;
}

export function isPageSafeExternalScheme(scheme: string): boolean {
  return PAGE_SAFE_EXTERNAL_SCHEMES.has(scheme.toLowerCase());
}

/** Address-bar input that names an external app handler (a typed mailto:,
 *  tel:, magnet: or any other app scheme), canonicalized for the OS, or
 *  null. Typing the scheme is the consent, as in Chrome's omnibox;
 *  host:port input (example.com:8443) is not a scheme, and input with
 *  whitespace is ordinary search text. */
export function resolveExternalProtocolTarget(input: string): string | null {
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
export function prerenderUrlSkip(value: string): string | null {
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
export function sameNavigationUrl(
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

export const SUGGESTION_GLYPHS: Record<Suggestion["kind"], string> = {
  url: "↗",
  search: "⌕",
  tab: "◎",
  bookmark: "★",
  history: "⏱",
};

// Pinned tabs cluster at the start of a strip; within each group the
// insertion order is kept. A tab group's members gather at the first
// member's position, so a group always draws as one contiguous run.
export function orderedTabsOf(list: Tab[]): Tab[] {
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

export const groupLabel = (group: TabGroup): string => {
  if (group.name) return group.name;
  const entry = TAB_GROUP_COLORS.find((item) => item.color === group.color);
  return entry ? `${entry.name} group` : "Group";
};

/** A tab with no declared icon shows its host's initial, or N for a new tab. */
export function hostInitial(url: string): string {
  const host = url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/:?#]/)[0];
  const letter = host.match(/[a-z0-9]/i)?.[0];
  return letter ? letter.toUpperCase() : "N";
}

export const WEATHER_CITIES: WeatherCity[] = [
  { id: "london", name: "London", lat: 51.5, lon: -0.12 },
  { id: "new-york", name: "New York", lat: 40.71, lon: -74.01 },
  { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.69 },
  { id: "berlin", name: "Berlin", lat: 52.52, lon: 13.4 },
  { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21 },
  { id: "paris", name: "Paris", lat: 48.86, lon: 2.35 },
];

export const WORLD_CLOCK_DEFAULTS = [
  { name: "London", tz: "Europe/London" },
  { name: "New York", tz: "America/New_York" },
  { name: "Tokyo", tz: "Asia/Tokyo" },
];

export const WORLD_CLOCK_OPTIONS = [
  ...WORLD_CLOCK_DEFAULTS,
  { name: "Los Angeles", tz: "America/Los_Angeles" },
  { name: "Paris", tz: "Europe/Paris" },
  { name: "Berlin", tz: "Europe/Berlin" },
  { name: "Singapore", tz: "Asia/Singapore" },
  { name: "Sydney", tz: "Australia/Sydney" },
];

export function weatherGlyph(code: number): string {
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
export function manualZoneOffset(tz: string, date: Date): number | null {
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

/** Difference from the primary time zone, e.g. "+5h" / "−4h" / "+5.5h". */
export function zoneOffsetFor(date: Date, timeZone: string): number | null {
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

/// The built-in New Tab page: a clock, a search box and quick links
/// (pinned bookmarks first, then recent history). Rendered by NSH, not WebKit.
/** The shelf's segment tabs: one horizontally scrollable row of
 *  icon + Capitalized-label pills, sized to their text instead of an
 *  even grid, so no label clips at any shelf width. */
export const SHELF_SEGMENT_LABELS: Record<ShelfPanel, string> = {
  ai: "AI",
  notes: "Notes",
  bookmarks: "Bookmarks",
  history: "History",
  downloads: "Downloads",
  reading: "Reading",
  feeds: "Feeds",
};

export const SHELF_SEGMENT_ICONS: Record<ShelfPanel, string> = {
  ai: "sparkles",
  notes: "note.text",
  bookmarks: "star",
  history: "clock.arrow.circlepath",
  downloads: "arrow.down.circle",
  reading: "text.bookmarked",
  feeds: "rss",
};

export function parseSiteDataList(raw: string): SiteDataRow[] {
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

export function parseImportSources(raw: string): ImportSource[] {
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

export function parseImportTree(raw: string): ImportedNode[] {
  try {
    const parsed = JSON.parse(raw) as ImportedNode[];
    return Array.isArray(parsed)
      ? parsed.filter((node) => !!node && typeof node.title === "string")
      : [];
  } catch {
    return [];
  }
}

export function parseImportHistory(raw: string): ImportedHistoryEntry[] {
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

export function importErrorMessage(reason: unknown): string {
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
export function mergeImportedBookmarks(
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
export function mergeImportedHistory(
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
export function sampleImportTitles(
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

export function describeSiteData(site: {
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
