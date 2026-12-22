import {
  appInfo,
  Clipboard,
  effect,
  Image,
  Scroll,
  signal,
  Text,
  View,
  type ViewRef,
} from "nsh";
import { Input, Switch } from "nsh/base";
import { Menu } from "nsh/desktop";
import { installAndRestart } from "nsh/updater";
import { BrowserImport, SiteData } from "surffish-nsh-native";
import adblockRules from "../ext/surffish-nsh-native/adblock.json";
import {
  DiagnosticsTabRow,
  FrameButton,
  ImportSourceRowView,
  SettingRow,
  SiteDataRowView,
  SiteRouteRowView,
  StyledSwitch,
  ToolbarSettingsRow,
} from "./components";
import {
  activeSpaceName,
  addCustomQuickLink,
  addSearchKeyword,
  addSiteRouteFrom,
  addWorldClock,
  checkClosedWatcher,
  checkUpdates,
  moveCustomQuickLink,
  moveWorldClock,
  proxyBlocked,
  proxyKillStateHint,
  refreshSubscription,
  removeCustomQuickLink,
  removeSearchKeyword,
  removeWorldClock,
  renameWorldClock,
  requestNotifications,
  resetExternalApps,
  resetToolbarLayout,
  spaceNameOf,
  stopSshTunnel,
  toggleWatch,
} from "./helpers";
import { SymbolIcon } from "./native";
import {
  adExceptions,
  adSubscriptions,
  aiSettings,
  archivedTabs,
  autoUpdateChecksEnabled,
  bookmarkBar,
  bookmarkFolders,
  bookmarks,
  clockFormat,
  clockScale,
  cloudflareRewrite,
  commandPaletteEnabled,
  customAdRules,
  customQuickLinks,
  defaultBrowserState,
  disabledRules,
  downloads,
  exportedLibrary,
  externalApps,
  feeds,
  frameOpacity,
  glanceEnabled,
  history,
  homepage,
  httpsOnly,
  importBusy,
  importMessage,
  importOpen,
  importPreview,
  importSelected,
  importSources,
  importWithBookmarks,
  importWithHistory,
  miniDefaultUrl,
  miniOpacity,
  miniShortcut,
  networkLog,
  newTabAmPmOnly,
  newTabClockPosition,
  newTabClockVerticalPosition,
  newTabClockWeight,
  newTabDateFormat,
  newTabForecastDays,
  newTabGreeting,
  newTabHideClock,
  newTabHideDate,
  newTabIconSize,
  newTabLinksPerRow,
  newTabMonoDigits,
  newTabPage,
  newTabPhotoBlur,
  newTabPhotoDim,
  newTabPrimaryTz,
  newTabSeconds,
  newTabShowAmPm,
  newTabShowDifferences,
  newTabShowLabels,
  newTabShowMostVisited,
  newTabShowOffsets,
  newTabTheme,
  newTabVerticalPosition,
  newTabWeatherEnabled,
  newTabWeatherPosition,
  newTabWeatherProvider,
  newTabWeatherSize,
  newTabWeatherUnits,
  notificationPermission,
  openWeatherKey,
  persist,
  preconnectEnabled,
  proxyKill,
  proxyTestResult,
  quickUnlockArmed,
  quickUnlockBiometryOnly,
  quickUnlockBusy,
  quickUnlockEnabled,
  quickUnlockStatus,
  reading,
  retention,
  searchEngine,
  searchKeywords,
  setAiSettings,
  setAutoUpdateChecksEnabled,
  setBookmarkBarEnabled,
  setClockFormat,
  setClockScale,
  setCloudflareRewrite,
  setCommandPaletteEnabled,
  setFrameOpacity,
  setGlanceEnabled,
  setHomepage,
  setHttpsOnly,
  setMiniDefaultUrl,
  setMiniOpacity,
  setMiniShortcut,
  setNewTabAmPmOnly,
  setNewTabClockPosition,
  setNewTabClockVerticalPosition,
  setNewTabClockWeight,
  setNewTabDateFormat,
  setNewTabForecastDays,
  setNewTabGreeting,
  setNewTabIconSize,
  setNewTabLinksPerRow,
  setNewTabMonoDigits,
  setNewTabPage,
  setNewTabPhotoBlur,
  setNewTabPhotoDim,
  setNewTabPrimaryTz,
  setNewTabShowAmPm,
  setNewTabShowDifferences,
  setNewTabShowLabels,
  setNewTabShowMostVisited,
  setNewTabShowOffsets,
  setNewTabTheme,
  setNewTabVerticalPosition,
  setNewTabWeatherEnabled,
  setNewTabWeatherPosition,
  setNewTabWeatherProvider,
  setNewTabWeatherSize,
  setNewTabWeatherUnits,
  setOpenWeatherKey,
  setProxyKillEnabled,
  setQuickUnlockBiometryOnly,
  setQuickUnlockEnabled,
  setSiteRoutes,
  setSleepMinutes,
  setSpeechRate,
  setSpeechVoice,
  setSshReconnect,
  setStartup,
  setTabArchiveSettings,
  setTranslationTarget,
  setUiFont,
  setUpdateChannel,
  setWatcherPaused,
  settingsJump,
  siteDataMessage,
  siteDataSites,
  siteRoutes,
  siteStorage,
  siteStorageByHost,
  sleepMinutes,
  spaces,
  speechRate,
  speechVoice,
  speechVoicesList,
  sshInputError,
  sshLan,
  sshPort,
  sshReconnect,
  sshStatus,
  sshTarget,
  startSshTunnel,
  startup,
  swipeCommits,
  switchToOpenTab,
  tabArchiveAfter,
  tabArchivePrompted,
  toolbarLayout,
  translationTarget,
  uiFont,
  updateChannel,
  updateInfo,
  watcherHistory,
  watcherPaused,
  watchers,
  worldClocks,
  zoomByOrigin,
} from "./state";
import { brambleIcon, pal } from "./theme";
import type {
  ClockPositionId,
  ExtensionInfo,
  ExtensionUpdateResult,
  ImportSource,
  ImportedHistoryEntry,
  ImportedNode,
  InstalledExtension,
  NewTabDateFormatId,
  RetentionId,
  SearchEngineId,
  Space,
  Store,
  Tab,
} from "./types";
import {
  AD_RULES,
  AI_PROVIDERS,
  BRAMBLE_ID,
  CLOCK_FORMATS,
  CLOCK_SCALES,
  HISTORY_LIMIT,
  NEW_TAB_THEMES,
  RETENTIONS,
  SEARCH_URLS,
  SLEEP_OPTIONS,
  STARTUPS,
  STORES,
  TAB_ARCHIVE_AFTER_OPTIONS,
  TRANSLATION_LANGUAGES,
  UI_FONTS,
  WORLD_CLOCK_OPTIONS,
  adRuleLabel,
  extensionSource,
  importErrorMessage,
  isDefaultToolbarLayout,
  mergeImportedBookmarks,
  mergeImportedHistory,
  parseImportHistory,
  parseImportSources,
  parseImportTree,
  parseSiteDataList,
  sampleImportTitles,
  storeExtensionId,
  withSiteRouteForPattern,
} from "./util";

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

export function SettingsPanel(props: {
  onClose: () => void;
  installedExtensions: () => InstalledExtension[];
  extensionInfos: () => ExtensionInfo[];
  extensionUpdates: () => ExtensionUpdateResult[];
  extensionUpdateStatus: () => string;
  extensionLoadStatus: () => string;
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
                  {props.extensionLoadStatus() ? (
                    <Text
                      testID="extension-load-status"
                      style={{ fontSize: 13, color: pal().ink }}
                    >
                      {props.extensionLoadStatus()}
                    </Text>
                  ) : null}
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
