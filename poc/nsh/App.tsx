// Surffish NSH — the PoC's browser frame: a slim seamless chrome (toolbar +
// tab strips + a left rail and a right shelf), one WKWebView per tab (the
// Rust `surffish.tab` component, with the shared WKWebExtensionController and
// ad-block rules behind it), persisted library stores and a Settings surface.
import {
  Clipboard,
  cleanup,
  computed,
  effect,
  Image,
  keymap,
  mount,
  Picker,
  Scroll,
  signal,
  Storage,
  Text,
  View,
  type InputRef,
  type NativeComponentRef,
  type ViewRef,
} from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Input } from "nsh/base";
import {
  Application,
  Menu,
  Window,
  type MenuItem,
  type WindowRef,
} from "nsh/desktop";
import { SshProxy, WebExtensions, BrowserImport } from "surffish-nsh-native";
import {
  ExtensionButton,
  FrameButton,
  FrameTooltip,
  ShelfSegmentTabs,
  SwipeHintBadge,
  TabMark,
  TabStrip,
} from "./src/components";
import {
  canAutoReload,
  crashReasonLabel,
  emptyCrashRecord,
  recordAutoReload,
  recordCrash,
} from "./src/crash";
import {
  activeSpaceName,
  addFeed,
  addHttpsException,
  addressTarget,
  answerExternalAsk,
  buildHar,
  checkClosedWatcher,
  checkUpdates,
  clearExternalAsk,
  clearScreenShareAsk,
  discoverFeedsForPage,
  entranceStyle,
  faviconMapOf,
  feedIntervalOf,
  isWatching,
  markFeedRead,
  notifyUpdateAvailable,
  openExternalUrl,
  persistTabGroups,
  proxyBlocked,
  recordDigest,
  recordNetwork,
  recordTabVolume,
  refreshSubscription,
  rememberFavicon,
  removeFeed,
  retrySshTunnel,
  rewriteNavigationUrl,
  sendAiMessage,
  shiftToolbarButton,
  submitGroupRename,
  toggleToolbarButtonHidden,
  toggleWatch,
  translationUrl,
  unreadFeedCount,
  upgradeForHttpsOnly,
} from "./src/helpers";
import { SymbolIcon, TabWeb } from "./src/native";
import { NewTabView } from "./src/newtab";
import { SettingsPanel } from "./src/settings";
import {
  activeSpaceId,
  adExceptions,
  adSubscriptions,
  adSubscriptionsVersion,
  aiDraft,
  aiMessages,
  allocateSpace,
  archivedTabs,
  autoUpdateChecksEnabled,
  awaitingStartupProxy,
  backForward,
  bookmarkBar,
  bookmarkFolders,
  bookmarks,
  certificateOpen,
  certificates,
  commandPaletteEnabled,
  crashRecords,
  customAdRules,
  decodeFlag,
  defaultBrowserState,
  disabledRules,
  discoveredFeeds,
  discoveringFeeds,
  dismissedUpdateKeys,
  downloads,
  endRailResize,
  endShelfResize,
  entranceFlip,
  exportedLibrary,
  externalApps,
  externalAsk,
  failedLoads,
  feedDraft,
  feedPaused,
  feeds,
  findOpen,
  findQuery,
  findResult,
  findResults,
  forgetQuickUnlock,
  fullscreenTabs,
  glanceEnabled,
  glanceTarget,
  history,
  homepage,
  httpsOnly,
  httpsUpgrades,
  hydrate,
  importOpen,
  lastDownloadFinishedAt,
  miniDefaultUrl,
  miniOpacity,
  miniShortcut,
  mutedTabs,
  newTabPage,
  nextSettingsJumpSequence,
  notes,
  overviewOpen,
  overviewQuery,
  paletteIndex,
  paletteOpen,
  paletteQuery,
  permissionPrompts,
  persist,
  pinnedSites,
  preconnectEnabled,
  proxyRetryPending,
  proxyTestResult,
  pruneHistory,
  quickUnlockArmed,
  quickUnlockBiometryOnly,
  quickUnlockBusy,
  quickUnlockEnabled,
  quickUnlockStatus,
  railPanelWidth,
  railPinned,
  railResizeFrom,
  readLinks,
  readerTabs,
  reading,
  reduceTransparency,
  refreshFeed,
  renamingGroup,
  restoreNextSpaceId,
  retention,
  savedSiteVolumes,
  screenShareAsk,
  searchEngine,
  searchKeywords,
  setBookmarkBarEnabled,
  setFeedInterval,
  setFeedPaused,
  setRailPinned,
  setToolbarLayoutState,
  settingsJump,
  shelfResizeFrom,
  shelfResizing,
  shelfWidth,
  siteStorage,
  siteStorageByHost,
  sleepMinutes,
  spaceSelections,
  spaces,
  speechRate,
  speechTabs,
  speechVoice,
  speechVoicesList,
  splitRatio,
  sshPort,
  sshStatus,
  startSshTunnel,
  subscriptionChecks,
  swipeCommits,
  swipeHint,
  switchToOpenTab,
  tabArchiveAfter,
  tabGroups,
  tabVolumeOrigins,
  toolbarLayout,
  translationTarget,
  updateInfo,
  watcherPaused,
  watchers,
  zoomByOrigin,
} from "./src/state";
import {
  frameSurface,
  glassSurface,
  nativeFrameGlass,
  pal,
  scrimStyle,
} from "./src/theme";
import type {
  AdRule,
  Bookmark,
  DownloadItem,
  ExtensionInfo,
  ExtensionUpdateResult,
  FeedItem,
  HistoryEntry,
  InstalledExtension,
  ReadingItem,
  RetentionId,
  ShelfPanel,
  StartupId,
  Store,
  Suggestion,
  SwipeEvent,
  Tab,
  TabGroup,
  ToolbarButtonId,
  ToolbarButtonSpec,
} from "./src/types";
import {
  ADDRESS_MIN_WIDTH,
  AD_RULES,
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  BRAMBLE_ID,
  FEED_INTERVAL_OPTIONS,
  FRAME_INSET,
  HISTORY_LIMIT,
  HOME,
  RAIL_WIDTH,
  REOPEN_LIMIT,
  SEARCH_URLS,
  SHELF_GRACE_MS,
  SHELF_SEGMENTS,
  SHELF_SEGMENT_LABELS,
  STARTUPS,
  STORES,
  STORE_URLS,
  SUGGESTION_GLYPHS,
  SWIPE_MIN_COMMIT_PROGRESS,
  TAB_ARCHIVE_AFTER_MS,
  TAB_GROUP_COLORS,
  TOOLBAR_BUTTONS,
  TOOLBAR_BUTTON_SIZE,
  TOOLBAR_GAP,
  TOOLBAR_HEIGHT,
  WINDOW_CONTROLS_WIDTH,
  cleanLinkUrl,
  extensionSource,
  externalProtocolScheme,
  httpFallbackUrl,
  isLocalOrPrivateHost,
  isPageSafeExternalScheme,
  normalizeTabVolume,
  orderedTabsOf,
  parseKeywordSearch,
  prerenderUrlSkip,
  resolveExternalProtocolTarget,
  sameNavigationUrl,
  storeExtensionId,
} from "./src/util";
import { parseStoredWakeState, parseWakeState, sameWakePage } from "./src/wake";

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
  // ⌘L expands the field before the native input receives focus.
  const addressExpanded = signal(false);
  const toolbarButtonSize = (): number => TOOLBAR_BUTTON_SIZE + 3;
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
  const shelfResizeHover = signal(false);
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
  const extensionLoadStatus = signal("");
  const installExtension = async () => {
    if (extensionBusy()) return;
    extensionBusy.set(true);
    extensionLoadStatus.set("Choose an extension folder or ZIP…");
    try {
      const path = await WebExtensions.pick();
      if (!path) {
        extensionLoadStatus.set("Selection cancelled.");
        return;
      }
      extensionLoadStatus.set("Loading extension…");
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
      extensionLoadStatus.set(
        `${result.name} loaded. Open it from the Extensions menu.`,
      );
    } catch (error) {
      extensionLoadStatus.set(`Could not load extension. ${String(error)}`);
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
      // Legacy profiles stored String(enabled): decode both shapes.
      let stored: unknown = true;
      try {
        stored = JSON.parse(raw ?? "true");
      } catch {
        stored = true;
      }
      if (!decodeFlag(stored, true)) {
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
    if (section) settingsJump.set({ section, at: nextSettingsJumpSequence() });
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
    const space = allocateSpace();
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
                openRequestedTab(event);
              }}
              onMagnify={(event) => {
                if (event.phase !== "end") return;
                const origin = originOf(
                  tabs().find((t) => t.id === id)?.url ?? "",
                );
                if (!origin) return;
                zoomByOrigin.update((map) => {
                  const next = { ...map, [origin]: event.factor };
                  persist("surffish.zoom", next);
                  return next;
                });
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
  // A new-window request from a page or the native menu: ⌘+click (or
  // any background request) opens behind the current tab, the browser's
  // own cmd-click behaviour; otherwise Glance's sheet takes it while
  // Glance is on, and a fresh tab takes it otherwise.
  const openRequestedTab = (event: {
    url: string;
    request?: number;
    background?: boolean;
  }) => {
    if (event.background) {
      const previous = activeId();
      addTab(event.url, false, event.request);
      selectTab(previous);
      return;
    }
    if (glanceEnabled() && glanceTarget() === null) {
      glanceTarget.set({ url: event.url, request: event.request });
      return;
    }
    addTab(event.url, false, event.request);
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
  // Keep the URL centered when both button groups fit. In narrow windows
  // move it just enough to clear navigation and pinned actions.
  const toolbarGeometry = computed(() => {
    const nav = toolbarSideButtons("nav");
    const actions = toolbarSideButtons("actions");
    const step = toolbarButtonSize() + 2;
    const fixed = 2 + Number(quickUnlockEnabled() && quickUnlockArmed());

    const room =
      frameWidth() -
      WINDOW_CONTROLS_WIDTH -
      FRAME_INSET -
      fixed * step -
      4 * TOOLBAR_GAP -
      ADDRESS_MIN_WIDTH;
    const pins = extensionInfos()
      .filter(isExtensionPinned)
      .slice(0, Math.max(0, Math.floor((room - nav.length * step) / 32)));
    const direct = Math.max(0, Math.floor((room - pins.length * 32) / step));
    const visibleNav = nav.slice(0, direct);
    const visibleActions = actions.slice(
      0,
      Math.max(0, direct - visibleNav.length),
    );
    const left =
      WINDOW_CONTROLS_WIDTH + Math.max(0, visibleNav.length * step - 2);
    const right =
      FRAME_INSET +
      (visibleActions.length + fixed) * step +
      pins.length * 32 -
      2;
    const minX = left + 2 * TOOLBAR_GAP;
    const end = frameWidth() - right - 2 * TOOLBAR_GAP;
    const maxWidth = end - minX;
    const width = Math.min(addressExpanded() ? 560 : 380, maxWidth);
    const x = Math.max(minX, Math.min((frameWidth() - width) / 2, end - width));
    return {
      pins,
      width,
      x,
      leadingSpace: x - left - TOOLBAR_GAP,
      nav: visibleNav,
      actions: visibleActions,
      overflow: [
        ...nav.slice(visibleNav.length),
        ...actions.slice(visibleActions.length),
      ],
    };
  });
  /** Run an extension's toolbar action (its popup). Direct module
   *  call, so it works from the New Tab page. Popups anchor to a real
   *  WKWebView, so on a fresh launch with no web tab yet, materialize
   *  a blank web tab first and dispatch once it has mounted. */
  const extensionButtons = new Map<string, ViewRef>();
  let extensionsMenuButton: ViewRef | undefined;
  let extensionActionPending = false;
  // The blank tab a fresh-launch press materialises as the popover's
  // anchor: once the popup is gone and the tab never loaded anything,
  // close it and hand the focus back where it was.
  let blankAnchorId: number | undefined;
  let blankAnchorPrev = 0;
  const watchBlankAnchor = (blankId: number, previous: number) => {
    const stop = setInterval(() => {
      if (WebExtensions.popupShown()) return;
      clearInterval(stop);
      const blank = tabs().find((tab) => tab.id === blankId);
      if (!blank || blank.url !== "about:blank") return;
      closeTab(blankId);
      if (activeId() !== previous && tabs().some((tab) => tab.id === previous))
        selectTab(previous);
    }, 400);
  };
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
      if (blankAnchorId !== undefined)
        watchBlankAnchor(blankAnchorId, blankAnchorPrev);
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
    blankAnchorPrev = activeId();
    addTab("about:blank");
    const freshId = tabs().find(
      (tab) => tab.page === "web" && !tab.mini && !before.has(tab.id),
    )?.id;
    blankAnchorId = freshId;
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
    const updates = pendingUpdates();
    if (updates.length) {
      section([
        ...updates.map((item) => ({
          label: `${item.label} available`,
          symbol: "arrow.down.circle",
          onSelect: () => openSettings(item.section),
        })),
        {
          label: "Dismiss update notice",
          onSelect: () =>
            dismissedUpdateKeys.update((current) => [
              ...new Set([...current, ...updates.map((item) => item.key)]),
            ]),
        },
      ]);
    }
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
    persist("surffish.blocking", enabled);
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
          restoreNextSpaceId(data.spaces);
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
    // The gesture ended: the dragged page eases back to rest — on a
    // committed swipe it settles as the navigation loads — instead of
    // snapping from wherever the fingers left it.
    const dragged = swipeHint();
    if (dragged?.tabId === tabId) {
      swipeHint.set({ ...dragged, settling: true });
      // The settling style carries the ease-back transition; it stays
      // until the transition finishes so nothing snaps at the end.
      setTimeout(() => {
        swipeHint.update((current) =>
          current?.tabId === tabId && current.settling ? null : current,
        );
      }, 260);
    }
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

  // The swipe drags the page itself: while the gesture runs the page
  // follows the fingers toward the direction it would navigate; the
  // settle eases it back to rest with a transition instead of snapping.
  const swipePageTransform = (tabId: number) => {
    const hint = swipeHint();
    if (!hint || hint.tabId !== tabId) return {};
    if (hint.settling)
      return {
        transform: "translateX(0px)",
        transitionProperty: "opacity, transform",
        transitionDuration: 220,
      };
    const sign = hint.direction === "back" ? 1 : -1;
    const offset = sign * Math.min(1, hint.progress) * 96;
    return { transform: `translateX(${offset.toFixed(1)}px)` };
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
      // A quit's restore should carry each page's scroll and form state,
      // not the last tab-leave's: snapshot the live tabs while they
      // still are.
      for (const tab of tabs()) {
        if (tab.page === "web" && !tab.private && !tab.sleeping)
          tabRefs.get(tab.id)?.command("captureState");
      }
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
        // The full sweep also keeps every live tab's wake snapshot
        // current (scroll and form state), so the session on disk — and
        // whatever a quit restores — carries where each page actually
        // was, not where it last left the screen.
        if (fullSweep && tab.page === "web" && !tab.private) {
          tabRefs.get(tab.id)?.command("captureState");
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
        ...frameSurface(),
      }}
    >
      {/* Keep the same input mounted as the sidebar opens and closes. */}
      <View
        testID="toolbar"
        desktop={{ windowDrag: true }}
        style={{
          height: TOOLBAR_HEIGHT,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: WINDOW_CONTROLS_WIDTH,
          paddingRight: FRAME_INSET,
        }}
      >
        <View
          testID="drag-spacer"
          style={{
            width: toolbarGeometry().leadingSpace,
            alignSelf: "stretch",
          }}
        />
        <View
          style={{ flexDirection: "row", gap: 2, marginRight: TOOLBAR_GAP }}
        >
          <Each of={toolbarGeometry().nav} key={(id) => id}>
            {(id) => toolbarButtonView(id, "nav")}
          </Each>
        </View>
        {/* A translucent fill lets the frame supply the glass. Keep the
            focus ring inside the same bounds as the toolbar buttons. */}
        <View
          testID="address-wrap"
          style={{
            width: toolbarGeometry().width,
            height: toolbarButtonSize(),
            borderRadius: 8,
            backgroundColor: pal().chromeField,
            borderWidth: 1,
            borderColor: addressFocused() ? pal().accent : "transparent",
            transitionProperty: "colors",
            transitionDuration: 120,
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
            style={{
              flex: 1,
              minWidth: 0,
              color: pal().ink,
              placeholderColor: pal().muted,
              fontSize: 13,
            }}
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
        <View
          testID="drag-spacer"
          style={{ flex: 1, minWidth: 2 * TOOLBAR_GAP, alignSelf: "stretch" }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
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
          <Each of={toolbarGeometry().pins} key={(info) => info.identifier}>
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
          <View style={{ position: "relative" }}>
            <FrameButton
              size={toolbarButtonSize()}
              glyph="…"
              icon="ellipsis"
              testID="toolbar-overflow"
              label={
                pendingUpdates().length
                  ? "More toolbar actions, updates available"
                  : "More toolbar actions"
              }
              onPress={openToolbarOverflow}
            />
            {pendingUpdates().length > 0 ? (
              <View
                testID="toolbar-update-dot"
                style={{
                  position: "absolute",
                  top: 3,
                  right: 2,
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: pal().accent,
                  pointerEvents: "none",
                }}
              />
            ) : null}
          </View>
        </View>
      </View>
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
            borderRadius: 11,
            borderWidth: 1,
            borderColor: pal().hairline,
            gap: 10,
            backgroundColor: pal().card,
            backgroundImage: "linear-gradient(160deg, #ffffff18, #ffffff04)",
            backdropFilter: "blur(24px) saturate(1.45)",
            boxShadow: `0 6px 20px ${pal().shadow}, inset 0 1px 0 #ffffff1c`,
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
            top: TOOLBAR_HEIGHT,
            left: Math.round(toolbarGeometry().x),
            width: toolbarGeometry().width,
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
                paddingTop: 3,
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
                          borderRadius: 9,
                          borderWidth: 1,
                          borderColor:
                            tab().id === activeId()
                              ? pal().hairline
                              : "transparent",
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
              <View
                style={{
                  width: 30,
                  height: 1,
                  marginVertical: 5,
                  backgroundColor: pal().hairline,
                }}
              />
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
            {/* Both sidebar states show the window's shared material. */}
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
                  paddingTop: 3,
                  paddingBottom: 8,
                  paddingLeft: 10,
                  paddingRight: 12,
                  borderWidth: 0,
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
                    {`Tabs  ·  ${visibleTabs().length}`}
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
                    borderRadius: 10,
                    backgroundColor: pal().field,
                    borderWidth: 1,
                    borderColor: pal().hairline,
                  }}
                >
                  <SymbolIcon
                    name="plus"
                    size={13}
                    weight="medium"
                    color={pal().accent}
                    style={{ width: 20, height: 14, pointerEvents: "none" }}
                  />
                  <Text style={{ flex: 1, fontSize: 13, color: pal().ink }}>
                    New Tab
                  </Text>
                  {railPanelWidth() >= 172 ? (
                    <Text style={{ fontSize: 11, color: pal().muted }}>⌘T</Text>
                  ) : null}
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
                  endRailResize();
                }}
                onTouchEnd={() => {
                  endRailResize();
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
                // The frame provides the material. The page is a clean
                // rounded sheet framed inside the continuous glass shell.
                borderRadius: 12,
                borderWidth: 1,
                borderColor: pal().hairline,
                backgroundColor: pal().card,
                boxShadow: `0 10px 30px ${pal().shadow}, inset 0 1px 0 #ffffff16`,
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
                      testID={`web-surface-${tab().id}`}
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
                        ...swipePageTransform(tab().id),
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
                          // floating sheet over the page instead of a tab;
                          // ⌘+click bypasses it for a background tab.
                          openRequestedTab(event);
                        }}
                        onMagnify={(event) => {
                          // The pinch's finished factor becomes the
                          // page's per-origin zoom, as ⌘+/⌘− would.
                          if (event.phase !== "end") return;
                          const origin = originOf(
                            tabs().find((t) => t.id === tab().id)?.url ?? "",
                          );
                          if (!origin) return;
                          zoomByOrigin.update((map) => {
                            const next = { ...map, [origin]: event.factor };
                            persist("surffish.zoom", next);
                            return next;
                          });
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
                extensionLoadStatus={extensionLoadStatus}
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
            {/* The left edge drags the panel's width, and shows its grip:
                a faint line at rest, lit while hovered or dragged, so the
                edge reads as resizable before anyone grabs it. */}
            <View
              testID="shelf-resize"
              onMouseEnter={() => shelfResizeHover.set(true)}
              onMouseLeave={() => {
                shelfResizeHover.set(false);
                endShelfResize();
              }}
              onMouseMove={(event) => {
                if (event.pressedButton === "left") {
                  shelfResizeFrom(event.pagePosition.x);
                }
              }}
              onTouchMove={(event) => shelfResizeFrom(event.pageX)}
              onMouseUp={() => {
                endShelfResize();
              }}
              onTouchEnd={() => {
                endShelfResize();
              }}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: 24,
              }}
            >
              <View
                testID="shelf-resize-grip"
                style={{
                  position: "absolute",
                  left: 9,
                  top: "50%",
                  marginTop: -14,
                  width: 3,
                  height: 28,
                  borderRadius: 2,
                  backgroundColor:
                    shelfResizing() || shelfResizeHover()
                      ? pal().accent
                      : pal().hairline,
                  opacity: shelfResizing() || shelfResizeHover() ? 1 : 0.8,
                  transitionProperty: "colors, opacity",
                  transitionDuration: 120,
                }}
              />
            </View>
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
    transparent
    backdrop={nativeFrameGlass ? "none" : "sidebar"}
    defaultSize={{ width: 1100, height: 760 }}
    minSize={{ width: 710, height: 420 }}
  >
    <App />
  </Window>
));
