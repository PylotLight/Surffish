import { Notifications, openUrl, type ViewStyle } from "nsh";
import { checkForUpdate, type AppUpdate } from "nsh/updater";
import { SshProxy } from "surffish-nsh-native";
import {
  activeSpaceId,
  adExceptions,
  adSubscriptions,
  adSubscriptionsVersion,
  aiDraft,
  aiMessages,
  aiSettings,
  clockFormat,
  clockScale,
  closedWatcherChecks,
  cloudflareRewrite,
  customQuickLinks,
  discoveredFeeds,
  discoveringFeeds,
  entranceFlip,
  externalApps,
  externalAsk,
  faviconCache,
  feedDraft,
  feedIntervals,
  feeds,
  httpsExceptions,
  networkLog,
  newTabAmPmOnly,
  newTabDateFormat,
  newTabForecastDays,
  newTabPrimaryTz,
  newTabSeconds,
  newTabShowAmPm,
  newTabWeatherProvider,
  newTabWeatherSize,
  newTabWeatherUnits,
  notificationPermission,
  notifiedUpdateKeys,
  persist,
  persistFeeds,
  proxyKill,
  proxyRetryPending,
  readLinks,
  refreshFeed,
  renamingGroup,
  savedSiteVolumes,
  screenShareAsk,
  searchEngine,
  searchKeywords,
  setExternalAppChoice,
  setSiteRoutes,
  setSshReconnect,
  setToolbarLayoutState,
  siteRoutes,
  spaces,
  sshStatus,
  startSshTunnel,
  subscriptionChecks,
  tabGroups,
  tabVolumeOrigins,
  tabVolumes,
  toolbarLayout,
  translationTarget,
  uiFont,
  updateChannel,
  updateInfo,
  watcherHistory,
  watchers,
  worldClocks,
  zoomByOrigin,
} from "./state";
import type { FeedEntry, NetworkLogEntry, Tab, ToolbarButtonId } from "./types";
import {
  CLOCK_SCALES,
  DEFAULT_TOOLBAR_LAYOUT,
  FEED_INTERVAL_OPTIONS,
  MAX_CUSTOM_SEARCH_ENGINES,
  PROXY_DOWN_PHASES,
  SEARCH_URLS,
  WORLD_CLOCK_OPTIONS,
  cloneToolbarLayout,
  cloudflareChallengeTarget,
  devicePrefers12,
  discoverFeedLinks,
  httpsUpgradeTarget,
  isLoopbackRouteHost,
  makeSearchEngineId,
  manualZoneOffset,
  normalizeHttpsExceptions,
  normalizeSearchKeyword,
  normalizeSiteRoutePattern,
  normalizeTabVolume,
  parseAdblockList,
  parseKeywordSearch,
  validateCustomSearchEngine,
  withSiteRouteForPattern,
  zoneOffsetFor,
} from "./util";

let aiMessageSeq = 0;

export const sendAiMessage = () => {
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

export const recordNetwork = (entry: NetworkLogEntry) => {
  networkLog.update((current) => [...current.slice(-199), entry]);
};

export const buildHar = (): string => {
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

export const activeSpaceName = (): string =>
  spaces().find((space) => space.id === activeSpaceId())?.name ?? "Space 1";

export const spaceNameOf = (id: number): string =>
  spaces().find((space) => space.id === id)?.name ?? "";

export const refreshSubscription = (url: string): void => {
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

/** Records a level and remembers it per origin (the App-level
 *  `setTabVolume` also pushes it to the tab's web view). */
export const recordTabVolume = (id: number, volume: number) => {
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

export const isWatching = (url: string | undefined): boolean =>
  url !== undefined && watchers()[url] !== undefined;

export const toggleWatch = (url: string) => {
  watchers.update((current) => {
    const next = { ...current };
    if (next[url] !== undefined) delete next[url];
    else next[url] = null;
    persist("surffish.watchers", next);
    return next;
  });
};

export const recordDigest = (url: string, digest: string) => {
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

export const checkClosedWatcher = (url: string, force = false) => {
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

/** Answer the pending ask: the site's choice persists, and an allowed
 *  site's link opens right away. */
export const answerExternalAsk = (allowed: boolean): void => {
  const ask = externalAsk();
  if (!ask) return;
  externalAsk.set(null);
  setExternalAppChoice(ask.origin, allowed);
  if (allowed) openExternalUrl(ask.url);
};

export const resetExternalApps = (): void => {
  externalApps.set({});
  persist("surffish.externalapps", {});
};

/** A navigation away from the asking page drops its ask (the permission
 *  bar's behaviour). */
export const clearExternalAsk = (tabId: number): void => {
  if (externalAsk()?.tabId === tabId) externalAsk.set(null);
};

export const clearScreenShareAsk = (tabId: number): void => {
  if (screenShareAsk()?.tabId === tabId) screenShareAsk.set(null);
};

export const feedIntervalOf = (url: string): number =>
  FEED_INTERVAL_OPTIONS.some(
    (option) => option.minutes === feedIntervals()[url],
  )
    ? feedIntervals()[url]
    : 60;

export const unreadFeedCount = (feed: FeedEntry): number =>
  feed.items.filter((item) => !readLinks()[item.link]).length;

export const addFeed = (url: string): void => {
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

export const removeFeed = (url: string): void => {
  feeds.update((current) => current.filter((feed) => feed.url !== url));
  persistFeeds();
};

export const discoverFeedsForPage = (pageUrl: string) => {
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

export const markFeedRead = (url: string): void => {
  const feed = feeds().find((entry) => entry.url === url);
  if (!feed) return;
  readLinks.update((current) => {
    const next = { ...current };
    for (const item of feed.items) next[item.link] = 1;
    return next;
  });
  persist("surffish.feedread", readLinks());
};

const effectiveUse12 = (): boolean =>
  clockFormat() === "12h" || (clockFormat() === "auto" && devicePrefers12());

export const addCustomQuickLink = (url: string, title: string) => {
  const trimmed = url.trim();
  if (!trimmed || customQuickLinks().some((link) => link.url === trimmed))
    return;
  customQuickLinks.update((current) => [
    ...current,
    { url: trimmed, title: title.trim() || trimmed },
  ]);
  persist("surffish.newtab.customlinks", customQuickLinks());
};

export const removeCustomQuickLink = (url: string) => {
  customQuickLinks.update((current) =>
    current.filter((link) => link.url !== url),
  );
  persist("surffish.newtab.customlinks", customQuickLinks());
};

export const moveCustomQuickLink = (url: string, delta: -1 | 1) => {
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

/** The forecast-days setting, capped by what the provider returns
 *  (wttr.in 3, OpenWeather 5, the rest 7). */
export const forecastDayLimit = (): number =>
  Math.min(
    newTabForecastDays(),
    newTabWeatherProvider() === "wttrin"
      ? 3
      : newTabWeatherProvider() === "open-weather"
        ? 5
        : 7,
  );

export const weatherFontSize = (): number =>
  newTabWeatherSize() === "small"
    ? 11
    : newTabWeatherSize() === "large"
      ? 14
      : 12;

/** Display temperature: weather is fetched metric, converted here. */
export const weatherTemp = (celsius: number): string =>
  newTabWeatherUnits() === "f"
    ? `${Math.round((celsius * 9) / 5 + 32)}°F`
    : `${Math.round(celsius)}°C`;

export const translationUrl = (value: string): string | null => {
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

export const clockScaleOf = (): number =>
  CLOCK_SCALES.find((entry) => entry.id === clockScale())?.scale ?? 1;

// NSH's font styles sit on text, so the choice scopes to the New Tab
// page's typography; Maple Mono must be installed to show.
export const newTabFont = (): string | undefined =>
  uiFont() === "maple-mono" ? "Maple Mono" : undefined;

export const entranceStyle = (): Partial<ViewStyle> => ({
  opacity: entranceFlip() ? 1 : 0,
  transform: entranceFlip() ? "scale(1)" : "scale(0.97) translateY(-8px)",
  transitionProperty: "opacity, transform",
  transitionDuration: 160,
  transitionTimingFunction: "ease-out",
});

export const requestNotifications = () => {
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

export const notifyUpdateAvailable = (
  key: string,
  title: string,
  body: string,
) => {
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

export const checkUpdates = () => {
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

export const proxyBlocked = (): boolean =>
  proxyKill() && PROXY_DOWN_PHASES.includes(sshStatus().phase);

/** The kill switch row's state line, as Electron's settings row shows it. */
export const proxyKillStateHint = (): string => {
  if (!proxyKill()) return "";
  const phase = sshStatus().phase;
  if (phase === "stopped") return " Turns on when the SSH proxy is running.";
  if (proxyBlocked()) return " Proxy unreachable: traffic is blocked now.";
  if (phase === "connected") return " Watching: proxy reachable.";
  return " Checking the proxy…";
};

export const stopSshTunnel = (): void => {
  setSshReconnect(false);
  proxyRetryPending.set(false);
  SshProxy.stop();
};

export const retrySshTunnel = (): void => {
  const phase = sshStatus().phase;
  if (phase === "stopped" || phase === "failed") {
    startSshTunnel();
    return;
  }
  proxyRetryPending.set(true);
  SshProxy.stop();
};

/** Add one rule from the row's input; the message is the row's error, or
 *  null when the rule landed. */
export const addSiteRouteFrom = (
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

/** Settings' ◀ ▶ and the right-click menu's Move items: one step within the
 *  button's side. Electron drags buttons to reorder; the band has no drag. */
export const shiftToolbarButton = (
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

export const toggleToolbarButtonHidden = (id: ToolbarButtonId): void => {
  const layout = toolbarLayout();
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((other) => other !== id)
    : [...layout.hidden, id];
  setToolbarLayoutState({ ...layout, hidden });
};

export const resetToolbarLayout = (): void => {
  setToolbarLayoutState(cloneToolbarLayout(DEFAULT_TOOLBAR_LAYOUT));
};

/** Null on success, otherwise the settings form's error message. */
export function addSearchKeyword(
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

export function removeSearchKeyword(id: string): void {
  const next = searchKeywords().filter((engine) => engine.id !== id);
  searchKeywords.set(next);
  persist("surffish.keywords", next);
}

export function addHttpsException(host: string): void {
  const next = normalizeHttpsExceptions([...httpsExceptions(), host]);
  httpsExceptions.set(next);
  persist("surffish.httpsexceptions", next);
}

/** The https:// twin of an http:// navigation when the mode upgrades it; otherwise the URL itself. */
export function upgradeForHttpsOnly(url: string): string {
  return httpsUpgradeTarget(url, new Set(httpsExceptions())) ?? url;
}

/** Final navigation URL: HTTPS-only upgrade, then the opt-in Cloudflare rewrite. */
export function rewriteNavigationUrl(url: string): string {
  const upgraded = upgradeForHttpsOnly(url);
  return cloudflareRewrite()
    ? (cloudflareChallengeTarget(upgraded) ?? upgraded)
    : upgraded;
}

/** Hand a validated external-app URL to the OS (mail, dialer, chat and
 *  meeting apps, …): NSH's `openUrl` is NSWorkspace on macOS. A missing
 *  handler resolves `opened: false` — the tab simply stays where it was. */
export function openExternalUrl(url: string): void {
  void openUrl(url).catch(() => undefined);
}

export function addressTarget(text: string): string | null {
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

export const persistTabGroups = (): void =>
  persist("surffish.tabgroups", tabGroups());

export const openGroupRename = (id: string): void =>
  renamingGroup.set({ id, draft: tabGroups()[id]?.name ?? "" });

export const submitGroupRename = (): void => {
  const target = renamingGroup();
  if (!target) return;
  tabGroups.update((current) => ({
    ...current,
    [target.id]: { ...current[target.id]!, name: target.draft.trim() },
  }));
  persistTabGroups();
  renamingGroup.set(null);
};

export const rememberFavicon = (url: string, dataUri: string): void => {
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

export function faviconMapOf(tabs: Tab[]): Record<string, string> {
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

// ---- New Tab clock formatting ---------------------------------------------

export function formatClock(date: Date, timeZone?: string): string {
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
export function zoneOffsetLabel(date: Date, timeZone: string): string {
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

export function formatDate(date: Date): string {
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

export const addWorldClock = (tz: string) => {
  if (worldClocks().length >= 8 || worldClocks().some((zone) => zone.tz === tz))
    return;
  const option = WORLD_CLOCK_OPTIONS.find((zone) => zone.tz === tz);
  if (!option) return;
  worldClocks.update((current) => [...current, option]);
  persist("surffish.newtab.worldclocks", worldClocks());
};

export const removeWorldClock = (tz: string) => {
  worldClocks.update((current) => current.filter((zone) => zone.tz !== tz));
  persist("surffish.newtab.worldclocks", worldClocks());
};

export const renameWorldClock = (tz: string, name: string) => {
  worldClocks.update((current) =>
    current.map((zone) =>
      zone.tz === tz ? { ...zone, name: name.trim() || zone.name } : zone,
    ),
  );
  persist("surffish.newtab.worldclocks", worldClocks());
};

export const moveWorldClock = (tz: string, delta: -1 | 1) => {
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

export function zoneTime(date: Date, timeZone: string): string {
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
export function zoneDayLabel(date: Date, timeZone: string): string {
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

export function zoneDifferenceLabel(date: Date, timeZone: string): string {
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

/** Saved per-site choices (zoom, ad-block exception, external-app consent,
 *  HTTPS exception) for a host, from the same maps the frame applies. */
export function savedChoicesForHost(host: string): string[] {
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
